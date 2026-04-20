import logging
import json
import re
from typing import Dict, Any, Optional
from openai import OpenAI

from config_loader import load_runtime_config
from llm_json import strip_json_fences

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)


class SyndromeExtractor:
    def __init__(self, config_path: str = "flask_api/config.json"):
        self.config = load_runtime_config(config_path)
        self._validate_config()
        self.client = self._init_client()

    def _validate_config(self) -> None:
        openai_cfg = self.config.get("openai_config") or {}
        model_cfg = self.config.get("model_config") or {}

        api_key = (openai_cfg.get("api_key") or "").strip()
        model_name = (model_cfg.get("model_name") or "").strip()

        if not api_key:
            raise ValueError(
                "Missing LLM API Key: set env VOLC_ARK_API_KEY or fill openai_config.api_key in flask_api/config.json"
            )
        if not model_name:
            raise ValueError(
                "Missing LLM model ID: set env ARK_MODEL_NAME or fill model_config.model_name in flask_api/config.json"
            )

    def _init_client(self) -> OpenAI:
        return OpenAI(
            base_url=self.config["openai_config"]["base_url"],
            api_key=self.config["openai_config"]["api_key"],
        )

    def _call_model(self, prompt: str) -> Optional[str]:
        try:
            response = self.client.chat.completions.create(
                messages=[{"role": "user", "content": prompt}],
                model=self.config["model_config"]["model_name"],
            )
            return response.choices[0].message.content
        except Exception as e:
            logger.error(f"Model call failed: {str(e)}")
            return None

    @staticmethod
    def _clean_response(response: str) -> str:
        cleaned = strip_json_fences(response)
        return cleaned.replace("\\", "")

    @staticmethod
    def _filter_syndromes(syndrome_list: list) -> list:
        return [
            s
            for s in syndrome_list
            if not any(kw in s.get("name", "") for kw in ["pulse", "tongue", "coating"])
        ]

    def extract(self, description: str) -> Dict[str, Any]:
        result = {
            "success": False,
            "original_text": description,
            "syndromes": [],
            "formatted": "{}",
            "error": None,
        }

        try:
            prompt = (
                f"Extract the syndrome information from the following sentence and return the result strictly in JSON format, without any additional explanation. "
                f"Each syndrome should contain the following fields: "
                f"- name (syndrome name) "
                f"- affected_area "
                f"- gender "
                f"- severity "
                f'Note: Return only JSON content, no additional explanation.\nNow extract syndrome information from: "{description}"'
            )

            raw_response = self._call_model(prompt)
            if not raw_response:
                raise ValueError("Model returned empty response")

            cleaned_response = self._clean_response(raw_response)
            logger.debug(f"Cleaned response: {cleaned_response}")

            try:
                parsed_data = json.loads(cleaned_response)

                if isinstance(parsed_data, dict) and "syndrome_info" in parsed_data:
                    syndrome_list = parsed_data["syndrome_info"]
                elif isinstance(parsed_data, list):
                    syndrome_list = parsed_data
                else:
                    raise ValueError(
                        f"Unrecognized response structure: {type(parsed_data)}"
                    )

                if not isinstance(syndrome_list, list):
                    syndrome_list = [syndrome_list]

            except json.JSONDecodeError as e:
                logger.warning(
                    f"JSON parse failed, raw content: {cleaned_response[:200]}"
                )
                raise ValueError(f"Invalid JSON format: {str(e)}")

            filtered_data = self._filter_syndromes(syndrome_list)

            if filtered_data:
                formatted_items = [f"'{s['name']}'" for s in filtered_data]
                formatted_str = f"{{ {', '.join(formatted_items)} }}"
            else:
                formatted_str = "{}"

            result.update(
                {
                    "success": True,
                    "syndromes": filtered_data,
                    "formatted": formatted_str,
                }
            )

        except Exception as e:
            result["error"] = f"{type(e).__name__}: {str(e)}"
            logger.error(f"Processing failed: {description[:30]}... | Error: {str(e)}")

        return result


if __name__ == "__main__":
    extractor = SyndromeExtractor()

    text = "Patient is a 35-year-old female with scanty menstruation, dark color, accompanied by soreness and weakness of the lumbar region and knees."

    print(f"\nTest text: {text}")
    result = extractor.extract(text)
    print(json.dumps(result, indent=2, ensure_ascii=False))
