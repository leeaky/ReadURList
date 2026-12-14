"""Warranty: a Telegram send that times out must not lose a link or leave "Saving…" as the last word."""
import asyncio
from types import SimpleNamespace

import pytest
from telegram.error import TimedOut

from readurlist.bot import build_app
from readurlist.bot.handlers import handle_message
from readurlist.config import Settings

SETTINGS = Settings(telegram_bot_token="1:x", telegram_user_id=1, groq_api_key="x")
NOTICE = "Saved. The reply timed out, so it may not have reached you. Send the link again to see it."


def _run(monkeypatch, text, fails):
    """fails(reply) says which replies time out. Returns (links saved, replies that got through)."""
    saved: list[str] = []

    def fake_ingest(url, llm, settings, **marks):
        saved.append(url)
        return SimpleNamespace(id=len(saved), kind="essay", ingest_status="ready", title="T", snapshot="S"), True

    monkeypatch.setattr("readurlist.bot.handlers.ingest_url", fake_ingest)
    sent: list[str] = []

    async def reply_text(reply, **kwargs):
        if fails(reply):
            raise TimedOut()
        sent.append(reply)

    update = SimpleNamespace(effective_user=SimpleNamespace(id=1),
                             message=SimpleNamespace(text=text, reply_text=reply_text))
    context = SimpleNamespace(application=SimpleNamespace(bot_data={"settings": SETTINGS, "llm": None}))
    asyncio.run(handle_message(update, context))
    return saved, sent


def test_a_timed_out_reply_says_the_link_was_saved(monkeypatch):
    saved, sent = _run(monkeypatch, "https://example.com/a", lambda reply: reply.startswith("*T*"))
    assert sent == ["Saving…", NOTICE]


def test_the_other_links_are_still_saved(monkeypatch):
    saved, sent = _run(monkeypatch, "https://example.com/a https://example.com/b",
                       lambda reply: reply.startswith("1/2 *T*"))
    assert saved == ["https://example.com/a", "https://example.com/b"]
    assert sent[1] == f"1/2 {NOTICE}" and sent[-1].startswith("2/2 *T*")


def test_a_link_is_saved_even_when_saving_times_out(monkeypatch):
    saved, sent = _run(monkeypatch, "https://example.com/a", lambda reply: reply == "Saving…")
    assert saved == ["https://example.com/a"] and sent[-1].startswith("*T*")


def test_nothing_gets_through_and_nothing_breaks(monkeypatch):
    saved, sent = _run(monkeypatch, "https://example.com/a", lambda reply: True)
    assert saved == ["https://example.com/a"] and sent == []


@pytest.mark.parametrize("name", ["read_timeout", "write_timeout", "connect_timeout"])
def test_sends_wait_longer_than_the_5_second_default(monkeypatch, name):
    seen: dict[str, float] = {}
    from telegram.ext import ApplicationBuilder

    real = getattr(ApplicationBuilder, name)
    monkeypatch.setattr(ApplicationBuilder, name, lambda self, value: seen.update({name: value}) or real(self, value))
    build_app(SETTINGS, None)
    assert seen == {name: 30}


def test_a_failed_save_whose_error_times_out_says_so(monkeypatch):
    def boom(url, llm, settings, **marks):
        raise RuntimeError("no")

    sent: list[str] = []

    async def reply_text(reply, **kwargs):
        if "that URL: " in reply:
            raise TimedOut()
        sent.append(reply)

    monkeypatch.setattr("readurlist.bot.handlers.ingest_url", boom)
    update = SimpleNamespace(effective_user=SimpleNamespace(id=1),
                             message=SimpleNamespace(text="https://example.com/a", reply_text=reply_text))
    context = SimpleNamespace(application=SimpleNamespace(bot_data={"settings": SETTINGS, "llm": None}))
    asyncio.run(handle_message(update, context))
    assert sent == ["Saving…", "Couldn't save that URL. Send the link again."]
