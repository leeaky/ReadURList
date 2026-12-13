"""A digest longer than one Telegram message goes out in parts (warranty, 2026-12-14)."""

import asyncio
from datetime import date, datetime, timedelta
from types import SimpleNamespace

import pytest

import readurlist.rank.run as run_module
from readurlist.bot.handlers import handle_digest
from readurlist.config import Settings
from readurlist.db import DailyPick, DayBudget, DigestRun, FallenOff, Item, get_session, init_db
from readurlist.rank.digest import split_message
from readurlist.rank.run import format_digest, run_digest_job

MON = date(2026, 12, 14)
SITE = "https://readurlist.example"
LIMIT = 4096


class _Bot:
    def __init__(self, fail_on: int | None = None):
        self.sent = []
        self.fail_on = fail_on

    async def send_message(self, **kwargs):
        if len(self.sent) + 1 == self.fail_on:
            raise RuntimeError("Telegram is down")
        self.sent.append(kwargs)


class _Monday(date):
    @classmethod
    def today(cls):
        return MON


def _day(monkeypatch, tmp_path, *, picks: int, fallen: int = 0) -> None:
    """Today's list as ranked; ranking itself is left out so the sizes are exact."""
    init_db(f"sqlite:///{tmp_path / 't.db'}")
    session = get_session()
    session.add(DayBudget(run_on=MON, budget="60"))
    rows = []
    for n in range(1, picks + fallen + 1):
        item = Item(url=f"https://example.com/a-fairly-long-article-address/{n}",
                    title=f"Title {n} " + "t" * 80, snapshot="s" * 300, subject="a",
                    topics=[], keywords=[], extracted_text="x", priority=3,
                    ingest_status="ready", created_at=datetime.now().astimezone() - timedelta(days=3),
                    word_count=1000)
        session.add(item)
        session.flush()
        if n <= picks:
            rows.append(DailyPick(run_on=MON, item_id=item.id, rank=n, score=50,
                                  reason="You keep saving a (9 unread in a)"))
        else:
            session.add(FallenOff(run_on=MON, item_id=item.id, cause="outscored", points_before=50))
    session.add_all(rows)
    session.add(Item(url="https://example.com/p", title="p", subject="", topics=[], keywords=[],
                     ingest_status="pending_body", created_at=datetime.now().astimezone()))
    session.commit()
    session.close()
    monkeypatch.setattr(run_module, "date", _Monday)
    monkeypatch.setattr(run_module, "persist_ranking", lambda: rows)


def _send(bot) -> bool:
    settings = Settings(telegram_bot_token="x", telegram_user_id=1, groq_api_key="x",
                        database_url="sqlite://", site_url=SITE)
    return asyncio.run(run_digest_job(bot, settings))


def _bodies(parts: list[str]) -> list[str]:
    """The parts without their "1/2" lines, which must be there and count up."""
    for n, part in enumerate(parts, 1):
        assert part.startswith(f"{n}/{len(parts)}\n")
    return [p.split("\n", 1)[1] for p in parts]


def _recorded() -> bool:
    session = get_session()
    try:
        return session.get(DigestRun, MON) is not None
    finally:
        session.close()


def test_a_long_monday_digest_goes_out_in_parts_split_between_picks(tmp_path, monkeypatch):
    _day(monkeypatch, tmp_path, picks=15, fallen=3)
    whole = format_digest(MON, SITE)
    assert len(whole) > LIMIT
    bot = _Bot()

    assert _send(bot) is True

    parts = [m["text"] for m in bot.sent]
    assert len(parts) >= 2
    assert all(len(p) <= LIMIT for p in parts)
    assert "\n".join(_bodies(parts)) == whole
    assert all(m["chat_id"] == 1 and m["disable_web_page_preview"] is True for m in bot.sent)
    for n in range(1, 16):  # title and Why of each pick land in the same part
        part = next(p for p in parts if f"Title {n} " in p)
        block = part[part.index(f"Title {n} "):]
        assert "Why: " in block.split("\n\n")[0]
    for marker in ("Fallen off since", "Last week:", "Unfetched:"):
        assert sum(marker in p for p in parts) == 1
    assert _recorded()


def test_a_short_digest_is_one_message_unchanged(tmp_path, monkeypatch):
    _day(monkeypatch, tmp_path, picks=3)
    bot = _Bot()
    assert _send(bot) is True
    # Spelled out, so it is checked against the single message sent before the split.
    picks = "".join(
        f"{n}. Title {n} {'t' * 80}\nEssay · 4 min\n{'s' * 237}…\n"
        f"Why: You keep saving a (9 unread in a)\n\n"
        for n in (1, 2, 3)
    )
    expected = (
        f"Today's reads · budget 1 hour\nChange it on Today: {SITE}/\n\n{picks}\n"
        "Last week: no budget days (paused all week) · 0 takeaways.\n\n"
        f"Unfetched: 1 waiting (1 page to paste): {SITE}/unfetched"
    )
    assert [m["text"] for m in bot.sent] == [expected]


def test_an_oversize_fallen_off_list_still_fits_each_message(tmp_path, monkeypatch):
    _day(monkeypatch, tmp_path, picks=1, fallen=150)
    whole = format_digest(MON, SITE)
    bot = _Bot()
    assert _send(bot) is True
    parts = [m["text"] for m in bot.sent]
    assert all(len(p) <= LIMIT for p in parts)
    assert "\n".join(_bodies(parts)) == whole  # cut at line ends, nothing lost


def test_a_single_line_longer_than_a_message_is_cut():
    from readurlist.rank.digest import split_message

    parts = split_message(["head", "x" * 9000, "tail"], limit=LIMIT)
    assert all(len(p) <= LIMIT for p in parts)
    assert "".join(_bodies(parts)).replace("\n", "") == "head" + "x" * 9000 + "tail"


def test_a_failed_part_leaves_the_day_unrecorded(tmp_path, monkeypatch):
    _day(monkeypatch, tmp_path, picks=15)
    bot = _Bot(fail_on=2)
    with pytest.raises(run_module.PartlySent):
        _send(bot)
    assert len(bot.sent) == 1
    assert not _recorded()


def test_no_message_is_blank():
    from readurlist.rank.digest import split_message

    for blocks in (["x" * LIMIT + "\n\ntail"], ["x" * LIMIT, ""]):
        parts = split_message(blocks, limit=LIMIT)
        assert all(body.strip() for body in _bodies(parts))
        assert all(len(p) <= LIMIT for p in parts)


def test_a_digest_of_exactly_one_message_is_not_numbered():
    from readurlist.rank.digest import split_message

    assert split_message(["x" * LIMIT], limit=LIMIT) == ["x" * LIMIT]


class _Message:
    def __init__(self):
        self.replies = []

    async def reply_text(self, text):
        self.replies.append(text)


def _digest_command(bot) -> list[str]:
    settings = Settings(telegram_bot_token="x", telegram_user_id=1, groq_api_key="x",
                        database_url="sqlite://", site_url=SITE)
    message = _Message()
    update = SimpleNamespace(effective_user=SimpleNamespace(id=1), message=message)
    context = SimpleNamespace(bot=bot, application=SimpleNamespace(
        bot_data={"settings": settings, "llm": None}))
    asyncio.run(handle_digest(update, context))
    return message.replies


def test_digest_command_says_how_far_a_failed_send_got(tmp_path, monkeypatch):
    _day(monkeypatch, tmp_path, picks=15)
    bot = _Bot(fail_on=2)
    total = len(split_message(run_module._digest_blocks(MON, SITE)))
    assert _digest_command(bot) == [
        "Running ranking…",
        f"Sent 1 of {total} parts. Send /digest to resend the whole list.",
    ]
    assert not _recorded()


def test_digest_command_reports_the_error_when_nothing_was_sent(tmp_path, monkeypatch):
    _day(monkeypatch, tmp_path, picks=15)
    assert _digest_command(_Bot(fail_on=1))[-1] == "Digest failed: Telegram is down"
