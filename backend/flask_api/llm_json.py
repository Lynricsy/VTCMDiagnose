"""Robust JSON extraction from LLM responses.

LLMs frequently wrap valid JSON in Markdown code fences or add
surrounding prose.  This module provides a single, reusable helper
that handles every common variant before falling back to ``json.loads``.

Handled formats
---------------
- Plain JSON:                 ``{"key": "value"}``
- Fenced with lang tag:       ````json\\n{...}\\n```` ``
- Fenced, no newline:         ````json{...}```` ``  (the most common edge case)
- Fenced, no lang tag:        `````\\n{...}\\n```` ``
- Uppercase lang tag:         ````JSON{...}```` ``
- Prose around JSON:          ``Sure! Here is … {"key": "value"} … hope this helps``
"""

import json
import logging
import re
from typing import Any

logger = logging.getLogger(__name__)

# ── regex: match ```json ... ``` or ``` ... ``` ──────────────────────
# Handles optional language tag (json/JSON), optional whitespace/newlines
# between the tag and the payload, and optional whitespace before closing fence.
_FENCE_RE = re.compile(
    r"```(?:json|JSON)?\s*(.*?)\s*```",
    re.DOTALL,
)

# ── regex: find the first top-level JSON object or array ─────────────
_BARE_JSON_RE = re.compile(
    r"(\{[^{}]*(?:\{[^{}]*\}[^{}]*)*\}|\[[^\[\]]*(?:\[[^\[\]]*\][^\[\]]*)*\])",
    re.DOTALL,
)


def strip_json_fences(text: str) -> str:
    """Strip Markdown code fences and surrounding prose, return the JSON body.

    Parameters
    ----------
    text : str
        Raw LLM output that *should* contain JSON somewhere.

    Returns
    -------
    str
        The extracted JSON string (not yet parsed).  If no fence or bare
        JSON object/array is detected, the original text (stripped) is
        returned so that the caller's ``json.loads`` produces the normal
        error for genuinely broken output.
    """
    if not text:
        return text

    stripped = text.strip()

    # 1) Try fence extraction first — most reliable signal.
    fence_match = _FENCE_RE.search(stripped)
    if fence_match:
        return fence_match.group(1).strip()

    # 2) If the whole string is already valid-looking JSON, return as-is.
    if stripped.startswith(("{", "[")):
        return stripped

    # 3) Prose wrapper — look for a bare JSON object/array embedded in text.
    bare_match = _BARE_JSON_RE.search(stripped)
    if bare_match:
        return bare_match.group(1).strip()

    # 4) Give up — return stripped original so json.loads raises normally.
    return stripped


def parse_llm_json(text: str) -> Any:
    """Extract and parse JSON from an LLM response string.

    Combines :func:`strip_json_fences` with ``json.loads`` and logs a
    warning when fence-stripping was necessary (useful for monitoring
    prompt drift).

    Parameters
    ----------
    text : str
        Raw LLM output.

    Returns
    -------
    Any
        The parsed JSON value (dict, list, str, number, bool, or None).

    Raises
    ------
    json.JSONDecodeError
        If the text does not contain valid JSON even after stripping.
    ValueError
        If *text* is empty / None.
    """
    if not text:
        raise ValueError("Empty LLM response — cannot parse JSON")

    cleaned = strip_json_fences(text)

    raw_stripped = text.strip()
    fence_was_stripped = cleaned != raw_stripped

    result = json.loads(cleaned)

    if fence_was_stripped:
        logger.debug(
            "Stripped non-JSON wrapper from LLM response "
            "(original length=%d, cleaned length=%d)",
            len(raw_stripped),
            len(cleaned),
        )

    return result
