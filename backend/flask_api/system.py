# pyright: reportMissingImports=false, reportMissingModuleSource=false

import hashlib
import json
import logging
import os
import random
import re
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from rapidfuzz import fuzz
from typing import Any, Dict, List, Optional, Set, Tuple

from openai import OpenAI
from py2neo import Graph

from config_loader import load_runtime_config
from db import get_graph
from embedding import EmbeddingManager
from llm_json import parse_llm_json, strip_json_fences


logger = logging.getLogger(__name__)

_CJK_PATTERN = re.compile(r"[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]")
_NOISE_WORDS_PATTERN = re.compile(
    r"\b(i|have|has|had|feel|feels|am|is|are|my|a|an|the|of|to|for|very|"
    r"often|sometimes|recently|been|with|and|also|but)\b",
    re.IGNORECASE,
)
_SPECIFIC_FACTOR_KEYWORDS = ("tongue", "coating", "pulse")

# Module-level symptom KB cache to avoid repeated Neo4j queries.
_kb_cache: Optional[dict] = None


def warmup_symptom_kb(graph: "Graph") -> None:
    """Warm up the symptom knowledge base from Neo4j."""
    global _kb_cache
    query = """
    MATCH (n)
    WHERE n.name IS NOT NULL AND n:Symptom
    RETURN DISTINCT n.name AS name
    """
    records = graph.run(query).data()
    names = [str(record.get("name", "")).strip() for record in records]
    names = _dedup_keep_order([name for name in names if name])
    hash_val = hashlib.sha256("\n".join(sorted(names)).encode("utf-8")).hexdigest()
    _kb_cache = {"symptom_names": names, "hash": hash_val}

    # Warm up the embedding layer and semantic index.
    embedding_mgr = EmbeddingManager()
    if embedding_mgr.warmup(names, kb_hash=hash_val):
        _kb_cache["embedding_manager"] = embedding_mgr
        logger.info("EmbeddingManager warmed up successfully")
    else:
        _kb_cache["embedding_manager"] = None
        logger.warning("EmbeddingManager warmup failed — vector matching disabled")

    logger.info("Symptom KB warmed up: %d symptoms, hash=%s", len(names), hash_val[:12])


def get_kb_hash() -> str:
    """Return the cached KB hash, or an empty string when unavailable."""
    if _kb_cache is not None:
        return _kb_cache["hash"]
    return ""


def _dedup_keep_order(items: List[str]) -> List[str]:
    seen: Set[str] = set()
    output: List[str] = []
    for item in items:
        if item not in seen:
            seen.add(item)
            output.append(item)
    return output


def _normalize_string_list(raw: Any) -> List[str]:
    if raw is None:
        return []
    if not isinstance(raw, list):
        raw = list(raw)
    cleaned = [str(item).strip() for item in raw if str(item).strip()]
    return _dedup_keep_order(cleaned)


class SymptomExtractor:
    def __init__(self, config: Dict[str, Any]):
        self.config = config
        self.client = self._init_client()

    def _init_client(self) -> Optional[OpenAI]:
        """Initialize OpenAI client when API key is available."""
        openai_cfg = self.config.get("openai_config") or {}
        api_key = str(openai_cfg.get("api_key", "")).strip()
        if not api_key:
            return None
        return OpenAI(
            base_url=openai_cfg.get(
                "base_url", "https://ark.cn-beijing.volces.com/api/v3"
            ),
            api_key=api_key,
        )

    def _call_model(self, prompt: str, *, system: str = "") -> Optional[str]:
        """Call LLM. Returns None on any failure."""
        if self.client is None:
            return None

        messages = []
        if system:
            messages.append({"role": "system", "content": system})
        messages.append({"role": "user", "content": prompt})

        start = time.time()
        try:
            response = self.client.chat.completions.create(
                messages=messages,  # type: ignore[arg-type]
                model=self.config["model_config"]["model_name"],
                temperature=0.1,
            )
            elapsed = (time.time() - start) * 1000.0
            logger.info(
                "LLM.extract call ok model=%s elapsed_ms=%.1f",
                self.config["model_config"]["model_name"],
                elapsed,
            )
            return response.choices[0].message.content
        except Exception as exc:
            elapsed = (time.time() - start) * 1000.0
            logger.error(
                "LLM.extract call failed elapsed_ms=%.1f err=%s", elapsed, str(exc)
            )
            return None

    @staticmethod
    def _parse_symptom_json(response_content: str) -> List[str]:
        """Parse model output to a symptom string list."""
        payload = strip_json_fences(response_content)

        parsed = json.loads(payload)
        if isinstance(parsed, list):
            return _normalize_string_list(parsed)

        if isinstance(parsed, dict):
            for key in ("symptoms", "symptom_list", "items"):
                if key in parsed:
                    return _normalize_string_list(parsed.get(key))

        raise ValueError("Model output is not a symptom list")

    @staticmethod
    def _fallback_extract(description: str) -> List[str]:
        """Fallback extraction without LLM dependency."""
        lowered = description.lower()
        # keep separators so we can split by common conjunctions
        normalized = re.sub(r"[^a-z0-9,;./\s-]", " ", lowered)
        parts = re.split(r",|;|/|\band\b|\bwith\b|\bplus\b|\bwhile\b", normalized)

        symptoms: List[str] = []
        for part in parts:
            cleaned = _NOISE_WORDS_PATTERN.sub(" ", part)
            cleaned = " ".join(cleaned.strip(" .-").split())
            if len(cleaned) >= 3:
                symptoms.append(cleaned)

        return _dedup_keep_order(symptoms)[:10]

    def process_description(self, description: str) -> List[str]:
        """Extract symptoms from a free-text English description."""
        if not description or not str(description).strip():
            raise ValueError("Description is required")

        if _CJK_PATTERN.search(description):
            raise ValueError("Description must be English text")

        system_instruction = (
            "You are a medical symptom extraction assistant.\n"
            "Rules:\n"
            "1. Extract EACH symptom as a SEPARATE item — never merge multiple symptoms into one.\n"
            "2. Use standard medical terminology but stay close to the patient's wording.\n"
            '3. Include severity/duration qualifiers when present (e.g. "persistent fever" not just "fever").\n'
            "4. Include general constitutional symptoms like fatigue, lethargy, malaise, weakness.\n"
            '5. Do NOT paraphrase — "fever" must stay "fever", not "body heat" or "elevated temperature".\n'
            "6. If the patient describes multiple symptoms joined by 'and', 'but', or commas, extract each one separately.\n"
            "7. Return ONLY a JSON array of English symptom strings, no extra text.\n\n"
            "Examples:\n"
            '  Input: "I have a headache and feel nauseous"\n'
            '  Output: ["headache", "nausea"]\n\n'
            '  Input: "I\'ve had a persistent fever and feel lethargic"\n'
            '  Output: ["persistent fever", "lethargy"]\n\n'
            '  Input: "My throat is sore, I have a runny nose, and I\'ve been coughing"\n'
            '  Output: ["sore throat", "runny nose", "cough"]'
        )

        request_content = f"Extract symptoms from: {description}"

        t0 = time.time()
        response_content = self._call_model(request_content, system=system_instruction)
        if response_content:
            try:
                extracted = self._parse_symptom_json(response_content)
                if extracted:
                    elapsed = (time.time() - t0) * 1000.0
                    logger.info(
                        "step.extract elapsed_ms=%.1f source=llm count=%s",
                        elapsed,
                        len(extracted),
                    )
                    return extracted
            except Exception:
                logger.warning("Failed to parse extraction response, fallback enabled")

        fallback = self._fallback_extract(description)
        elapsed = (time.time() - t0) * 1000.0
        logger.info(
            "step.extract elapsed_ms=%.1f source=fallback count=%s",
            elapsed,
            len(fallback),
        )
        if not fallback:
            raise ValueError("Unable to extract symptoms from description")
        return fallback


class SyndromeMatcher:
    def __init__(self, graph: Graph):
        self.graph = graph
        self.symptom_kb = self._load_symptom_kb()

    def _load_symptom_kb(self) -> List[str]:
        """Load symptom names from the local English graph."""
        if _kb_cache is not None:
            return _kb_cache["symptom_names"]
        query = """
        MATCH (n)
        WHERE n.name IS NOT NULL AND n:Symptom
        RETURN DISTINCT n.name AS name
        """
        records = self.graph.run(query).data()
        names = [str(record.get("name", "")).strip() for record in records]
        return _dedup_keep_order([name for name in names if name])

    @staticmethod
    def _similarity(left: str, right: str) -> float:
        left_norm = left.lower().strip()
        right_norm = right.lower().strip()
        if not left_norm or not right_norm:
            return 0.0
        if left_norm == right_norm:
            return 1.0
        if left_norm in right_norm or right_norm in left_norm:
            return 0.95
        return fuzz.token_set_ratio(left_norm, right_norm) / 100.0

    def _compute_similarity(
        self, symptom_names: List[str], kb_names: List[str]
    ) -> Dict[str, List[Tuple[str, float]]]:
        """Compute multi-signal similarity: vector pre-filter + fuzzy."""
        t0 = time.time()
        symptoms = _normalize_string_list(symptom_names)
        knowledge_base = _normalize_string_list(kb_names)
        if not symptoms or not knowledge_base:
            return {name: [] for name in symptoms}

        embedding_mgr: Optional[EmbeddingManager] = None
        if _kb_cache is not None:
            embedding_mgr = _kb_cache.get("embedding_manager")

        matches: Dict[str, List[Tuple[str, float]]] = {}
        for symptom in symptoms:
            symptom_lower = symptom.lower().strip()

            exact_hit: Optional[Tuple[str, float]] = None
            for name in knowledge_base:
                name_lower = name.lower().strip()
                if symptom_lower == name_lower:
                    exact_hit = (name, 1.0)
                    break
                if symptom_lower in name_lower or name_lower in symptom_lower:
                    if exact_hit is None or 0.95 > exact_hit[1]:
                        exact_hit = (name, 0.95)

            if exact_hit and exact_hit[1] == 1.0:
                matches[symptom] = [(exact_hit[0], 1.0)]
                continue

            scored_candidates: Dict[str, Tuple[float, float]] = {}

            if embedding_mgr is not None and embedding_mgr.ready:
                vector_results = embedding_mgr.find_similar(symptom, top_k=10)
                for vname, vscore in vector_results:
                    scored_candidates[vname] = (vscore, 0.0)

            for cand_name in list(scored_candidates.keys()):
                fscore = self._similarity(symptom, cand_name)
                v, _ = scored_candidates[cand_name]
                scored_candidates[cand_name] = (v, fscore)

            if embedding_mgr is None or not embedding_mgr.ready:
                for name in knowledge_base:
                    if name not in scored_candidates:
                        fscore = self._similarity(symptom, name)
                        scored_candidates[name] = (0.0, fscore)
            else:
                for name in knowledge_base:
                    if name not in scored_candidates:
                        fscore = self._similarity(symptom, name)
                        if fscore >= 0.75:
                            scored_candidates[name] = (0.0, fscore)

            final_scores: List[Tuple[str, float]] = []
            for name, (vscore, fscore) in scored_candidates.items():
                if vscore >= 0.6 and fscore >= 0.6:
                    combined = 0.6 * vscore + 0.4 * fscore
                else:
                    combined = max(vscore, fscore)
                final_scores.append((name, combined))

            if exact_hit:
                found = False
                for i, (n, s) in enumerate(final_scores):
                    if n == exact_hit[0]:
                        final_scores[i] = (n, max(s, exact_hit[1]))
                        found = True
                        break
                if not found:
                    final_scores.append(exact_hit)

            final_scores.sort(key=lambda item: item[1], reverse=True)
            matches[symptom] = final_scores

        elapsed = (time.time() - t0) * 1000.0
        logger.info(
            "matching.similarity input=%s kb=%s vector=%s elapsed_ms=%.1f",
            len(symptoms),
            len(knowledge_base),
            "enabled" if (embedding_mgr and embedding_mgr.ready) else "disabled",
            elapsed,
        )
        return matches

    def match_zhenghou_by_name(
        self,
        user_symptom_names: List[str],
        general_threshold: float = 0.75,
        specific_threshold: float = 0.9,
    ) -> Dict[str, List[Dict[str, Any]]]:
        """Match extracted symptom names to symptom names in Neo4j."""
        symptoms = _normalize_string_list(user_symptom_names)
        kb_names = self.symptom_kb

        t0 = time.time()
        similarity_scores = self._compute_similarity(symptoms, kb_names)

        final_results: Dict[str, List[Dict[str, Any]]] = {}
        for symptom, scores in similarity_scores.items():
            threshold = (
                specific_threshold
                if any(
                    keyword in symptom.lower() for keyword in _SPECIFIC_FACTOR_KEYWORDS
                )
                else general_threshold
            )
            matched = [
                {"name": name, "similarity_score": score}
                for name, score in scores
                if score >= threshold
            ]
            final_results[symptom] = matched

        elapsed = (time.time() - t0) * 1000.0
        logger.info(
            "matching.final input=%s matched_keys=%s elapsed_ms=%.1f",
            len(symptoms),
            len(final_results),
            elapsed,
        )
        return final_results


class SymptomChecker:
    def __init__(self, config: Dict[str, Any]):
        self.config = config
        self.client = self._init_client()
        self.symptom_check = self._load_symptom_check_config(config)

    def _init_client(self) -> Optional[OpenAI]:
        """Initialize OpenAI client when API key is available."""
        openai_cfg = self.config.get("openai_config") or {}
        api_key = str(openai_cfg.get("api_key", "")).strip()
        if not api_key:
            return None
        return OpenAI(
            base_url=openai_cfg.get(
                "base_url", "https://ark.cn-beijing.volces.com/api/v3"
            ),
            api_key=api_key,
        )

    def _load_symptom_check_config(self, config: Dict[str, Any]) -> Dict[str, Any]:
        """Load checker thresholds with env override support."""
        defaults = {
            "low_threshold": 0.6,
            "high_threshold": 0.9,
            "max_concurrency": 8,
            "retry": {"max_retries": 2, "base_delay": 0.5, "max_delay": 4.0},
        }

        cfg = (config or {}).get("symptom_check")
        if cfg is None:
            try:
                cfg_path = os.path.join(os.path.dirname(__file__), "config.json")
                if os.path.exists(cfg_path):
                    with open(cfg_path, "r", encoding="utf-8") as file:
                        file_cfg = json.load(file)
                    cfg = file_cfg.get("symptom_check")
            except Exception:
                cfg = None

        low = float((cfg or {}).get("low_threshold", defaults["low_threshold"]))
        high = float((cfg or {}).get("high_threshold", defaults["high_threshold"]))
        max_conc = int((cfg or {}).get("max_concurrency", defaults["max_concurrency"]))
        retry_cfg = (cfg or {}).get("retry", {})
        max_retries = int(
            retry_cfg.get("max_retries", defaults["retry"]["max_retries"])
        )
        base_delay = float(retry_cfg.get("base_delay", defaults["retry"]["base_delay"]))
        max_delay = float(retry_cfg.get("max_delay", defaults["retry"]["max_delay"]))

        def env_float(key: str, current: float) -> float:
            value = os.getenv(key)
            try:
                return float(value) if value is not None and value != "" else current
            except Exception:
                return current

        def env_int(key: str, current: int) -> int:
            value = os.getenv(key)
            try:
                return int(value) if value is not None and value != "" else current
            except Exception:
                return current

        low = env_float("SYMPTOM_CHECK_LOW_THRESHOLD", low)
        high = env_float("SYMPTOM_CHECK_HIGH_THRESHOLD", high)
        max_conc = env_int("SYMPTOM_CHECK_MAX_CONCURRENCY", max_conc)
        max_retries = env_int("SYMPTOM_CHECK_RETRY_MAX_RETRIES", max_retries)
        base_delay = env_float("SYMPTOM_CHECK_RETRY_BASE_DELAY", base_delay)
        max_delay = env_float("SYMPTOM_CHECK_RETRY_MAX_DELAY", max_delay)

        return {
            "low_threshold": low,
            "high_threshold": high,
            "max_concurrency": max(1, max_conc),
            "retry": {
                "max_retries": max(0, max_retries),
                "base_delay": max(0.0, base_delay),
                "max_delay": max(0.0, max_delay),
            },
        }

    def _call_model(self, prompt: str) -> Optional[str]:
        """Call LLM for symptom verification."""
        if self.client is None:
            return None

        start = time.time()
        try:
            response = self.client.chat.completions.create(
                messages=[{"role": "user", "content": prompt}],
                model=self.config["model_config"]["model_name"],
            )
            elapsed = (time.time() - start) * 1000.0
            logger.info(
                "LLM.check call ok model=%s elapsed_ms=%.1f",
                self.config["model_config"]["model_name"],
                elapsed,
            )
            return response.choices[0].message.content
        except Exception as exc:
            elapsed = (time.time() - start) * 1000.0
            logger.error(
                "LLM.check call failed elapsed_ms=%.1f err=%s", elapsed, str(exc)
            )
            return None

    def _check_one_symptom_with_retry(
        self, patient_description: str, symptom: Dict[str, Any]
    ) -> Dict[str, Any]:
        """Single symptom check with exponential backoff retries."""
        request_content = (
            "You are a clinical assistant. Decide if the symptom is explicitly present "
            "in the patient description.\n"
            f"Patient description: {patient_description}\n"
            f"Symptom: {symptom['name']}\n"
            'Return strictly as JSON: {"is_mentioned": true|false}'
        )

        retries = 0
        max_retries = self.symptom_check["retry"]["max_retries"]
        base_delay = self.symptom_check["retry"]["base_delay"]
        max_delay = self.symptom_check["retry"]["max_delay"]

        while True:
            try:
                response_content = self._call_model(request_content)
                if not response_content:
                    raise RuntimeError("empty model response")
                try:
                    result = parse_llm_json(response_content)
                except (json.JSONDecodeError, ValueError):
                    logger.error(
                        "Non-JSON checker response: %s", response_content.strip()
                    )
                    result = {"is_mentioned": False}
                return {"symptom": symptom, "accuracy_check": result}
            except Exception as exc:
                if retries >= max_retries:
                    logger.error(
                        "Symptom check retries exhausted symptom=%s err=%s",
                        symptom.get("name"),
                        str(exc),
                    )
                    return {
                        "symptom": symptom,
                        "accuracy_check": {"is_mentioned": False},
                    }
                delay = min(max_delay, base_delay * (2**retries))
                delay = delay * (0.8 + 0.4 * random.random())
                time.sleep(delay)
                retries += 1

    def check_symptom_accuracy(
        self, patient_description: str, matched_symptoms: List[Dict[str, Any]]
    ) -> List[Dict[str, Any]]:
        """Validate whether matched symptoms are mentioned in the description."""
        start_ts = time.time()
        results: List[Dict[str, Any]] = []

        low_th = self.symptom_check["low_threshold"]
        high_th = self.symptom_check["high_threshold"]

        skipped_high = 0
        skipped_low = 0
        mid_list: List[Dict[str, Any]] = []

        for symptom in matched_symptoms or []:
            score = float(symptom.get("similarity_score", 0.0))
            if score >= high_th:
                results.append(
                    {"symptom": symptom, "accuracy_check": {"is_mentioned": True}}
                )
                skipped_high += 1
            elif score <= low_th:
                results.append(
                    {"symptom": symptom, "accuracy_check": {"is_mentioned": False}}
                )
                skipped_low += 1
            else:
                mid_list.append(symptom)

        checked_mid: List[Dict[str, Any]] = []
        if mid_list:
            if self.client is None:
                # Without LLM, keep middle-score candidates to avoid dropping all signal.
                checked_mid = [
                    {"symptom": symptom, "accuracy_check": {"is_mentioned": True}}
                    for symptom in mid_list
                ]
            else:
                max_workers = max(1, int(self.symptom_check["max_concurrency"]))
                with ThreadPoolExecutor(max_workers=max_workers) as executor:
                    futures = [
                        executor.submit(
                            self._check_one_symptom_with_retry,
                            patient_description,
                            symptom,
                        )
                        for symptom in mid_list
                    ]
                    for future in as_completed(futures):
                        try:
                            checked_mid.append(future.result())
                        except Exception as exc:
                            logger.error(
                                "Concurrent symptom check failed: %s", str(exc)
                            )

        results.extend(checked_mid)

        elapsed = (time.time() - start_ts) * 1000.0
        logger.info(
            "symptom_check total=%s high_skip=%s low_skip=%s mid_checked=%s elapsed_ms=%.1f",
            len(matched_symptoms or []),
            skipped_high,
            skipped_low,
            len(mid_list),
            elapsed,
        )
        return results

    def main(
        self, patient_description: str, matched_data: Dict[str, List[Dict[str, Any]]]
    ) -> Dict[str, List[Dict[str, Any]]]:
        checked_results: Dict[str, List[Dict[str, Any]]] = {}
        for syndrome_key, matched_symptoms in (matched_data or {}).items():
            if not matched_symptoms:
                continue

            accuracy_result = self.check_symptom_accuracy(
                patient_description, matched_symptoms
            )
            filtered_symptoms = [
                {
                    "name": result["symptom"]["name"],
                    "similarity_score": result["symptom"]["similarity_score"],
                }
                for result in accuracy_result
                if result["accuracy_check"].get("is_mentioned", False)
            ]
            if filtered_symptoms:
                checked_results[syndrome_key] = filtered_symptoms
        return checked_results


def get_related_zhengxing_by_syndromes(
    checked_data: Dict[str, List[Dict[str, Any]]],
    zhenghou_to_zhengxing: Dict[str, List[str]],
    zhengxing_to_zhenghou: Dict[str, List[str]],
) -> Dict[str, List[str]]:
    """Keep legacy helper for compatibility."""
    result_dict: Dict[str, List[str]] = {}
    _ = zhengxing_to_zhenghou
    for symptom_group in checked_data.values():
        for symptom_item in symptom_group:
            name = symptom_item["name"]
            if name not in zhenghou_to_zhengxing:
                continue
            for zhengxing in zhenghou_to_zhengxing[name]:
                result_dict.setdefault(zhengxing, [])
                result_dict[zhengxing].append(name)
                result_dict[zhengxing] = list(set(result_dict[zhengxing]))
    return result_dict


def format_set_for_display(data: Dict[str, List[str]]) -> str:
    """Format key/list map for debugging output."""
    formatted_items = []
    for key, values in data.items():
        formatted_values = ", ".join(f'"{value}"' for value in sorted(values))
        formatted_items.append(f"{key}: [{formatted_values}]")
    return "\n".join(formatted_items)


def query_knowledge_base(symptom_names: Set[str], graph: Graph) -> Dict[str, List[str]]:
    """Query candidate TCM patterns from local English Neo4j graph."""
    t0 = time.time()

    if not symptom_names:
        logger.info("kb.query symptom_count=0 pattern_count=0 elapsed_ms=0.0")
        return {}

    query = """
    MATCH (symptom)
    WHERE symptom.name IN $symptomNames AND symptom:Symptom
    MATCH (pattern)-[:HAS_SYMPTOM]->(symptom)
    WHERE pattern:TCMPattern
    WITH DISTINCT pattern
    MATCH (pattern)-[:HAS_SYMPTOM]->(related)
    WHERE related:Symptom
    RETURN pattern.name AS patternName, collect(DISTINCT related.name) AS symptoms
    """
    records = graph.run(query, symptomNames=list(symptom_names)).data()

    result: Dict[str, List[str]] = {}
    for record in records:
        pattern_name = str(record.get("patternName", "")).strip()
        if not pattern_name:
            continue
        result[pattern_name] = _normalize_string_list(record.get("symptoms", []))

    elapsed = (time.time() - t0) * 1000.0
    logger.info(
        "kb.query symptom_count=%s pattern_count=%s elapsed_ms=%.1f",
        len(symptom_names),
        len(result),
        elapsed,
    )
    return result


def extract_and_normalize_symptoms(
    user_input: str,
    graph: Optional[Graph] = None,
    general_threshold: float = 0.75,
    specific_threshold: float = 0.9,
    similarity_threshold: float = 0.60,
    fallback_threshold: float = 0.40,
) -> List[str]:
    """Extract symptoms from English input and normalize to graph symptom names."""
    config = load_runtime_config()
    graph_instance = graph or get_graph()

    extractor = SymptomExtractor(config)
    extracted = extractor.process_description(user_input)
    import sys

    print(
        f"[DEBUG extract_and_normalize] extracted={extracted}",
        file=sys.stderr,
        flush=True,
    )
    if not extracted:
        return []

    matcher = SyndromeMatcher(graph_instance)
    matching_result = matcher.match_zhenghou_by_name(
        extracted, general_threshold, specific_threshold
    )

    checker = SymptomChecker(config)
    accuracy_result = checker.main(user_input, matching_result)

    # Precompute similarity scores for per-symptom fallback.
    similarity_scores = matcher._compute_similarity(extracted, matcher.symptom_kb)

    normalized: Set[str] = set()
    fallback_count = 0

    for extracted_symptom, symptom_group in accuracy_result.items():
        # Primary path: keep the highest-scoring candidate above the threshold.
        best_name = ""
        best_score = 0.0
        for symptom_item in symptom_group:
            score = float(symptom_item.get("similarity_score", 0.0))
            if score >= similarity_threshold and score > best_score:
                best_name = str(symptom_item.get("name", "")).strip()
                best_score = score

        if best_name:
            normalized.add(best_name)
            continue

        # If the primary path fails, fall back to relaxed matching.
        fallback_count += 1
        resolved_name: Optional[str] = None

        # Fallback layer 1: best candidate from matching_result.
        matched_list = matching_result.get(extracted_symptom, [])
        if matched_list:
            top_match = matched_list[0]
            top_name = str(top_match.get("name", "")).strip()
            top_score = float(top_match.get("similarity_score", 0.0))
            if top_name and top_score >= fallback_threshold:
                resolved_name = top_name

        # Fallback layer 2: precomputed similarity candidates.
        if resolved_name is None:
            top_candidates = similarity_scores.get(extracted_symptom, [])
            if top_candidates:
                fb_name, fb_score = top_candidates[0]
                fb_name = str(fb_name).strip()
                if fb_name and float(fb_score) >= fallback_threshold:
                    resolved_name = fb_name

        # Fallback layer 3: preserve the raw extracted symptom text.
        if resolved_name is None:
            resolved_name = (
                extracted_symptom.strip() if extracted_symptom.strip() else None
            )

        if resolved_name:
            normalized.add(resolved_name)

    if fallback_count > 0:
        logger.info(
            "normalize.per_symptom_fallback total=%s fallback_count=%s threshold=%.2f fallback_threshold=%.2f",
            len(accuracy_result),
            fallback_count,
            similarity_threshold,
            fallback_threshold,
        )

    return sorted(item for item in normalized if item)


def system_main(user_input: str) -> Tuple[Dict[str, Set[str]], Set[str]]:
    """Main diagnosis entry for English-native extraction/matching flow."""
    start_ts = time.time()
    graph = get_graph()

    normalized_symptoms = set(extract_and_normalize_symptoms(user_input, graph=graph))
    pattern_symptoms = query_knowledge_base(normalized_symptoms, graph)

    pattern_symptoms_set: Dict[str, Set[str]] = {
        key: set(values) for key, values in pattern_symptoms.items()
    }

    total_ms = (time.time() - start_ts) * 1000.0
    logger.info(
        "system_main symptom_count=%s pattern_count=%s elapsed_ms=%.1f",
        len(normalized_symptoms),
        len(pattern_symptoms_set),
        total_ms,
    )
    return pattern_symptoms_set, normalized_symptoms
