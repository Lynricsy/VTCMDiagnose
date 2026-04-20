import json
import os
from typing import Any, Dict, Optional


DEFAULT_CONFIG_PATH = os.path.join(os.path.dirname(__file__), "config.json")


def _read_json(path: str) -> Dict[str, Any]:
    with open(path, "r", encoding="utf-8") as f:
        data = json.load(f)
        return data if isinstance(data, dict) else {}


def load_file_config(config_path: Optional[str] = None) -> Dict[str, Any]:
    """Load an optional JSON configuration file.

    - Return an empty dict if the file is missing or invalid.
    - Use flask_api/config.json in the current directory by default.
    """

    path = config_path or DEFAULT_CONFIG_PATH
    if not path:
        return {}

    if not os.path.exists(path):
        return {}

    try:
        return _read_json(path)
    except Exception:
        return {}


def load_runtime_config(config_path: Optional[str] = None) -> Dict[str, Any]:
    """Load backend runtime configuration with environment overrides.

    Priority order: environment variables > config.json > defaults.
    """

    file_cfg = load_file_config(config_path)

    openai_cfg = (
        (file_cfg.get("openai_config") or {}) if isinstance(file_cfg, dict) else {}
    )
    model_cfg = (
        (file_cfg.get("model_config") or {}) if isinstance(file_cfg, dict) else {}
    )
    symptom_check = (
        file_cfg.get("symptom_check") if isinstance(file_cfg, dict) else None
    )

    openai_base_url = (
        os.getenv("ARK_OPENAI_BASE_URL")
        or (openai_cfg.get("base_url") if isinstance(openai_cfg, dict) else None)
        or "https://ark.cn-beijing.volces.com/api/v3"
    )
    openai_api_key = (
        os.getenv("VOLC_ARK_API_KEY")
        or (openai_cfg.get("api_key") if isinstance(openai_cfg, dict) else None)
        or ""
    )
    model_name = (
        os.getenv("ARK_MODEL_NAME")
        or (model_cfg.get("model_name") if isinstance(model_cfg, dict) else None)
        or "ep-20250301144706-dq8w4"
    )

    # Optional bot endpoint used by /answer.
    bot_base_url = (
        os.getenv("ARK_BOT_BASE_URL") or "https://ark.cn-beijing.volces.com/api/v3/bots"
    )
    bot_model = os.getenv("ARK_BOT_MODEL") or "bot-20250901120010-fm8rd"

    # Optional image generation model.
    image_model = os.getenv("ARK_IMAGE_MODEL") or "doubao-seedream-3-0-t2i-250415"

    cfg: Dict[str, Any] = {
        "openai_config": {"base_url": openai_base_url, "api_key": openai_api_key},
        "model_config": {"model_name": model_name},
        "bot_config": {"base_url": bot_base_url, "model": bot_model},
        "image_config": {"model": image_model},
    }
    if symptom_check is not None:
        cfg["symptom_check"] = symptom_check

    return cfg
