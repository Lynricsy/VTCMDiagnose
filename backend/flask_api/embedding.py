"""SiliconFlow BGE-M3 embedding manager for symptom vector matching.

Provides semantic similarity search over TCM symptom names using
the Pro/BAAI/bge-m3 model via SiliconFlow API.
"""

import hashlib
import logging
import os
import time
from pathlib import Path
from typing import List, Optional, Tuple

import numpy as np
import requests

logger = logging.getLogger(__name__)

_CACHE_DIR = Path(__file__).resolve().parent.parent / "cache"
_CACHE_FILE = _CACHE_DIR / "symptom_embeddings.npz"


class EmbeddingManager:
    """Manages symptom name embeddings with SiliconFlow BGE-M3 API."""

    def __init__(
        self,
        api_key: Optional[str] = None,
        api_url: str = "https://api.siliconflow.cn/v1/embeddings",
        model: str = "Pro/BAAI/bge-m3",
        cache_dir: Optional[Path] = None,
    ):
        self.api_key = api_key or os.getenv("SILICONFLOW_API_KEY", "")
        self.api_url = api_url
        self.model = model
        self.cache_dir = cache_dir or _CACHE_DIR
        self.cache_file = self.cache_dir / "symptom_embeddings.npz"

        # Runtime state
        self._symptom_names: List[str] = []
        self._embedding_matrix: Optional[np.ndarray] = None  # shape: (N, 1024)
        self._name_to_idx: dict = {}
        self._ready = False

    @property
    def ready(self) -> bool:
        return self._ready and self._embedding_matrix is not None

    def warmup(self, symptom_names: List[str], kb_hash: str = "") -> bool:
        """Pre-compute and cache embeddings for all symptom names.

        Args:
            symptom_names: List of canonical symptom names from Neo4j
            kb_hash: Hash of symptom names for cache invalidation

        Returns:
            True if warmup succeeded, False if degraded (no API key, API error)
        """
        if not self.api_key:
            logger.warning(
                "EmbeddingManager: No SILICONFLOW_API_KEY — vector matching disabled"
            )
            return False

        if not symptom_names:
            logger.warning("EmbeddingManager: Empty symptom list — skipping warmup")
            return False

        # Try loading from disk cache first
        cache_hash = kb_hash or self._compute_hash(symptom_names)
        if self._load_cache(cache_hash):
            logger.info(
                "EmbeddingManager: Loaded %d embeddings from cache (hash=%s)",
                len(self._symptom_names),
                cache_hash[:12],
            )
            self._ready = True
            return True

        # Compute embeddings via API
        logger.info(
            "EmbeddingManager: Computing embeddings for %d symptoms via API...",
            len(symptom_names),
        )
        start = time.time()
        try:
            embeddings = self._batch_embed(symptom_names)
        except Exception as e:
            logger.error("EmbeddingManager: API embedding failed: %s", e)
            return False

        if len(embeddings) != len(symptom_names):
            logger.error(
                "EmbeddingManager: Embedding count mismatch: %d names vs %d embeddings",
                len(symptom_names),
                len(embeddings),
            )
            return False

        self._symptom_names = list(symptom_names)
        self._embedding_matrix = np.array(embeddings, dtype=np.float32)
        self._name_to_idx = {name: i for i, name in enumerate(self._symptom_names)}

        elapsed = time.time() - start
        logger.info(
            "EmbeddingManager: Embedded %d symptoms in %.1fs, matrix shape=%s",
            len(self._symptom_names),
            elapsed,
            self._embedding_matrix.shape,
        )

        # Persist to disk
        self._save_cache(cache_hash)
        self._ready = True
        return True

    def find_similar(self, query: str, top_k: int = 10) -> List[Tuple[str, float]]:
        """Find top-k most similar symptom names for a query string.

        Args:
            query: User input symptom text
            top_k: Number of results to return

        Returns:
            List of (symptom_name, cosine_similarity) sorted by similarity desc.
            Returns empty list if not ready or query embedding fails.
        """
        if not self.ready:
            return []

        matrix = self._embedding_matrix
        if matrix is None:
            return []

        try:
            query_vec = self._embed_single(query)
        except Exception as e:
            logger.warning(
                "EmbeddingManager: Query embedding failed for '%s': %s", query, e
            )
            return []

        similarities = self._cosine_similarity(query_vec, matrix)
        top_indices = np.argsort(similarities)[::-1][:top_k]

        results = []
        for idx in top_indices:
            score = float(similarities[idx])
            if score > 0:  # Only include positive similarities
                results.append((self._symptom_names[idx], score))

        return results

    def _batch_embed(self, texts: List[str], batch_size: int = 32) -> List[List[float]]:
        """Embed texts in batches via SiliconFlow API.

        Args:
            texts: List of texts to embed
            batch_size: Number of texts per API call (max recommended: 128)

        Returns:
            List of embedding vectors (each 1024-dim)
        """
        all_embeddings: List[List[float]] = []
        headers = {
            "Authorization": f"Bearer {self.api_key}",
            "Content-Type": "application/json",
        }

        for i in range(0, len(texts), batch_size):
            batch = texts[i : i + batch_size]
            payload = {
                "model": self.model,
                "input": batch,
                "encoding_format": "float",
            }

            resp = requests.post(
                self.api_url,
                json=payload,
                headers=headers,
                timeout=60,
            )
            resp.raise_for_status()
            data = resp.json()

            # Sort by index to maintain order
            batch_embeds = sorted(data["data"], key=lambda x: x["index"])
            all_embeddings.extend([item["embedding"] for item in batch_embeds])

            if i + batch_size < len(texts):
                logger.debug(
                    "EmbeddingManager: Batch %d/%d complete",
                    i // batch_size + 1,
                    (len(texts) + batch_size - 1) // batch_size,
                )

        return all_embeddings

    def _embed_single(self, text: str) -> np.ndarray:
        """Embed a single text string. Returns 1-D numpy array."""
        headers = {
            "Authorization": f"Bearer {self.api_key}",
            "Content-Type": "application/json",
        }
        payload = {
            "model": self.model,
            "input": [text],
            "encoding_format": "float",
        }
        resp = requests.post(
            self.api_url,
            json=payload,
            headers=headers,
            timeout=30,
        )
        resp.raise_for_status()
        data = resp.json()
        return np.array(data["data"][0]["embedding"], dtype=np.float32)

    @staticmethod
    def _cosine_similarity(query: np.ndarray, matrix: np.ndarray) -> np.ndarray:
        """Compute cosine similarity between query vector and matrix rows."""
        # Normalize
        query_norm = query / (np.linalg.norm(query) + 1e-10)
        norms = np.linalg.norm(matrix, axis=1, keepdims=True) + 1e-10
        matrix_norm = matrix / norms
        return matrix_norm @ query_norm

    @staticmethod
    def _compute_hash(names: List[str]) -> str:
        """Compute SHA-256 hash of sorted symptom names for cache invalidation."""
        joined = "\n".join(sorted(names))
        return hashlib.sha256(joined.encode("utf-8")).hexdigest()

    def _load_cache(self, expected_hash: str) -> bool:
        """Load embeddings from disk if hash matches."""
        if not self.cache_file.exists():
            return False

        try:
            cached = np.load(self.cache_file, allow_pickle=True)
            cached_hash = str(cached.get("hash", ""))
            if cached_hash != expected_hash:
                logger.info(
                    "EmbeddingManager: Cache hash mismatch (cached=%s, expected=%s) — recomputing",
                    cached_hash[:12],
                    expected_hash[:12],
                )
                return False

            self._symptom_names = list(cached["names"])
            self._embedding_matrix = cached["embeddings"].astype(np.float32)
            self._name_to_idx = {name: i for i, name in enumerate(self._symptom_names)}
            return True
        except Exception as e:
            logger.warning("EmbeddingManager: Cache load failed: %s", e)
            return False

    def _save_cache(self, cache_hash: str) -> None:
        """Save embeddings to disk."""
        try:
            if self._embedding_matrix is None:
                logger.warning(
                    "EmbeddingManager: Skip cache save because embeddings are empty"
                )
                return

            self.cache_dir.mkdir(parents=True, exist_ok=True)
            np.savez_compressed(
                self.cache_file,
                names=np.array(self._symptom_names, dtype=object),
                embeddings=self._embedding_matrix,
                hash=np.array(cache_hash),
            )
            logger.info("EmbeddingManager: Cache saved to %s", self.cache_file)
        except Exception as e:
            logger.warning("EmbeddingManager: Cache save failed: %s", e)
