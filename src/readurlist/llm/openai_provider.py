from __future__ import annotations

import logging
import time
from typing import Any, Optional

import httpx
from openai import APIConnectionError, APIStatusError, OpenAI, RateLimitError

from readurlist.llm.base import LLMProvider

logger = logging.getLogger(__name__)

_MAX_ATTEMPTS = 3
_BACKOFF_SEC = 2.0
_RETRY_STATUS = {408, 429, 500, 502, 503, 504}


class OpenAIProvider(LLMProvider):
    """OpenAI chat completions, for the gist writer (stage 14). Never sends tools.

    No temperature is sent: some OpenAI models accept only their default."""

    def __init__(self, api_key: str, *, http_client: httpx.Client | None = None) -> None:
        self._client = OpenAI(api_key=api_key, http_client=http_client, max_retries=0)
        self.last_usage: dict[str, int] | None = None

    def complete(
        self,
        prompt: str,
        *,
        model: str,
        system: Optional[str] = None,
        schema: Optional[dict[str, Any]] = None,
        temperature: float = 0.3,
    ) -> str:
        messages: list[dict[str, str]] = []
        if system:
            messages.append({"role": "system", "content": system})
        messages.append({"role": "user", "content": prompt})
        kwargs: dict[str, Any] = {"model": model, "messages": messages}
        if schema is not None:
            kwargs["response_format"] = {
                "type": "json_schema",
                "json_schema": {
                    "name": schema.get("name", "result"),
                    "strict": True,
                    "schema": schema.get("schema", schema),
                },
            }
        for attempt in range(1, _MAX_ATTEMPTS + 1):
            try:
                response = self._client.chat.completions.create(**kwargs)
            except (RateLimitError, APIStatusError, APIConnectionError) as exc:
                status = getattr(exc, "status_code", None)
                retryable = isinstance(exc, APIConnectionError) or status in _RETRY_STATUS
                if _out_of_credits(exc) or not retryable or attempt == _MAX_ATTEMPTS:
                    raise
                wait = _BACKOFF_SEC * (2 ** (attempt - 1))
                logger.warning("OpenAI %s (attempt %s/%s); retry in %.0fs", status or "no answer", attempt, _MAX_ATTEMPTS, wait)
                time.sleep(wait)
                continue
            usage = response.usage
            self.last_usage = (
                {"prompt_tokens": usage.prompt_tokens, "completion_tokens": usage.completion_tokens} if usage else None
            )
            return response.choices[0].message.content or ""
        raise RuntimeError("unreachable")


def _out_of_credits(exc: BaseException) -> bool:
    """OpenAI's answer when the account has no credit left (HTTP 429, code insufficient_quota)."""
    body = getattr(exc, "body", None)
    err = body.get("error", body) if isinstance(body, dict) else None
    return isinstance(err, dict) and err.get("code") == "insufficient_quota"
