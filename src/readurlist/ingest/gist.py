"""Papers get a gist (build map stage 14): the problem, the idea, what it builds on
or challenges, and why it matters, in about 800 words, written from the paper's own
text. The paper's text is never stored; only the gist is.

R-0003: the tripwire runs on the paper first, the text goes in as untrusted data, no
tools are offered, and the answer must fit the fixed shape or it is refused.
"""
from __future__ import annotations

import json
import re

from readurlist.config import Settings
from readurlist.effort import word_count
from readurlist.ingest.summarize import AnswerRejected
from readurlist.ingest.untrusted import assess, wrap_untrusted
from readurlist.llm.base import LLMProvider

GIST_PARTS = ("problem", "idea", "builds_on", "why_it_matters")
MAX_GIST_WORDS = 1200  # about 800 asked for; well past that is refused
MAX_PAPER_CHARS = 200_000  # bounds the cost of one gist

GIST_SYSTEM = (
    "You explain research papers to one curious reader who is not a specialist. "
    "From the paper given as data, write its gist in plain language, about 800 words in all:\n"
    "- problem: the problem the paper takes on, and why it was hard or open;\n"
    "- idea: the main idea or method, explained so the reader understands how it works;\n"
    "- builds_on: the earlier work it builds on or challenges;\n"
    "- why_it_matters: what it changes, and for whom.\n"
    "Use only what the paper says. Answer in the JSON shape given."
)

GIST_SCHEMA = {
    "name": "paper_gist",
    "schema": {
        "type": "object",
        "properties": {part: {"type": "string"} for part in GIST_PARTS},
        "required": list(GIST_PARTS),
        "additionalProperties": False,
    },
}


class GistHeld(Exception):
    """The paper's text trips the tripwire; it waits for the owner's Release."""

    def __init__(self, signals: list[str]) -> None:
        super().__init__(", ".join(signals))
        self.signals = signals


class OutOfCredits(Exception):
    """The gist writer's account has no credit left: gists pause until it's switched."""

    def __init__(self) -> None:
        super().__init__("OpenAI credits are used up")


_PART_NAMES = {
    "problem": "the problem",
    "idea": "the idea",
    "builds_on": "what it builds on or challenges",
    "why_it_matters": "why it matters",
}


def failure_reason(exc: BaseException) -> str:
    """Why a gist failed, in plain words, for Unfetched and Telegram (stage 14 (f))."""
    from openai import APIConnectionError, APIStatusError

    if isinstance(exc, OutOfCredits):
        return str(exc)
    if isinstance(exc, APIStatusError):
        return f"OpenAI was unavailable ({exc.status_code})"
    if isinstance(exc, APIConnectionError):
        return "OpenAI could not be reached"
    if isinstance(exc, AnswerRejected):
        text = str(exc)
        if part := re.match(r"gist part (\w+) is", text):
            return f"The gist came back incomplete (missing: {_PART_NAMES.get(part.group(1), part.group(1))})"
        if words := re.match(r"gist is (\d+) words", text):
            return f"The gist came back too long ({words.group(1)} words)"
        return "The gist came back in the wrong shape"
    return f"Something went wrong ({exc})"[:300]


def gist_writer(settings: Settings) -> LLMProvider | None:
    """The provider that writes gists, or None while it isn't set up."""
    if settings.gist_provider != "openai":
        raise ValueError(f"gist provider {settings.gist_provider!r} isn't built yet; use 'openai'")
    if not (settings.model_gist and settings.openai_api_key):
        return None
    from readurlist.llm.openai_provider import OpenAIProvider

    return OpenAIProvider(settings.openai_api_key)


def _check_gist(data: object) -> dict[str, str]:
    if not isinstance(data, dict):
        raise AnswerRejected("gist is not an object")
    gist: dict[str, str] = {}
    for part in GIST_PARTS:
        value = data.get(part)
        if not isinstance(value, str) or not value.strip():
            raise AnswerRejected(f"gist part {part} is missing or empty")
        gist[part] = value.strip()
    words = sum(word_count(v) for v in gist.values())
    if words > MAX_GIST_WORDS:
        raise AnswerRejected(f"gist is {words} words, over {MAX_GIST_WORDS}")
    return gist


def write_gist(
    llm: LLMProvider, *, model: str, url: str, title: str, text: str, tripwire: bool = True
) -> dict[str, str]:
    """The paper's gist. Raises GistHeld on a tripwire hit, AnswerRejected on a bad answer.

    tripwire=False only for a paper you released on Unfetched."""
    if tripwire:
        scan = assess(f"{title}\n{text}", count_invisible=False)  # the text is a PDF's
        if scan.suspicious:
            raise GistHeld(scan.signals)
    prompt = wrap_untrusted(f"Title: {title}\n\nPaper text:\n{text[:MAX_PAPER_CHARS]}", url)
    try:
        raw = llm.complete(prompt, model=model, system=GIST_SYSTEM, schema=GIST_SCHEMA)
    except Exception as exc:
        from readurlist.llm.openai_provider import _out_of_credits

        if _out_of_credits(exc):
            raise OutOfCredits() from exc
        raise
    try:
        return _check_gist(json.loads(raw))
    except json.JSONDecodeError as exc:
        raise AnswerRejected("gist is not JSON") from exc
