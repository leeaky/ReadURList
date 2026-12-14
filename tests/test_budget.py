"""Stage 17: the daily budget (30 minutes, 1 hour or paused) is stored, used by the ranking job and shown in Telegram."""
import asyncio
from datetime import date, datetime, timedelta, timezone

import readurlist.rank.run as run_module
from readurlist.budget import get_budget
from readurlist.config import Settings
from readurlist.db import BudgetSetting, DailyPick, DayBudget, FallenOff, Item, get_session, init_db
from readurlist.rank.run import format_digest, persist_ranking, run_digest_job

DAY1 = datetime(2026, 11, 1, 7, 0, tzinfo=timezone.utc)
DAY2 = DAY1 + timedelta(days=1)
SITE = "https://readurlist.example"


def _db(tmp_path):
    init_db(f"sqlite:///{tmp_path / 't.db'}")


def _add(n: int, minutes: int, *, saved: datetime = DAY1, kind: str | None = None,
         gist_status: str | None = None) -> int:
    session = get_session()
    item = Item(url=f"https://example.com/{n}", title=f"Title {n}", snapshot="s", subject=f"s{n}",
                topics=[], keywords=[], extracted_text="x", priority=3, ingest_status="ready",
                created_at=saved, word_count=minutes * 230, kind=kind, gist_status=gist_status)
    session.add(item)
    session.commit()
    item_id = item.id
    session.close()
    return item_id


def _set(budget: str) -> None:
    session = get_session()
    session.merge(BudgetSetting(id=1, budget=budget))
    session.commit()
    session.close()


def test_the_budget_defaults_to_30_minutes(tmp_path):
    _db(tmp_path)
    session = get_session()
    assert get_budget(session) == "30"
    session.close()


def test_a_30_minute_day_stops_at_30_and_records_the_budget(tmp_path):
    _db(tmp_path)
    for n in range(1, 5):
        _add(n, 12, saved=DAY1 - timedelta(days=n))
    picks = persist_ranking(now=DAY1)
    assert len(picks) == 2  # each 12-minute essay counts 15
    session = get_session()
    assert session.get(DayBudget, DAY1.date()).budget == "30"
    session.close()


def test_one_hour_takes_more(tmp_path):
    _db(tmp_path)
    _set("60")
    for n in range(1, 7):
        _add(n, 12, saved=DAY1 - timedelta(days=n))
    assert len(persist_ranking(now=DAY1)) == 4  # each essay counts at least 15 minutes


def test_a_paper_waiting_for_its_gist_is_never_on_the_list(tmp_path):
    _db(tmp_path)
    _set("60")
    waiting = _add(1, 5, kind="paper", gist_status="waiting_pdf")
    gist = _add(2, 5, kind="paper", gist_status="done", saved=DAY1 - timedelta(days=3))
    ids = {p.item_id for p in persist_ranking(now=DAY1)}
    assert ids == {gist} and waiting not in ids


def test_paused_has_no_list_no_fallen_off_and_is_recorded(tmp_path):
    _db(tmp_path)
    _add(1, 10)
    persist_ranking(now=DAY1)
    _set("paused")
    assert persist_ranking(now=DAY2) == []
    session = get_session()
    assert session.query(DailyPick).filter(DailyPick.run_on == DAY2.date()).count() == 0
    assert session.query(FallenOff).filter(FallenOff.run_on == DAY2.date()).count() == 0
    assert session.get(DayBudget, DAY2.date()).budget == "paused"  # stage 19 reads this back
    session.close()


def test_a_rebuild_keeps_the_days_budget_until_tomorrow(tmp_path):
    # /digest rebuilds today's list; the owner's "from tomorrow" means it keeps today's budget.
    _db(tmp_path)
    for n in range(1, 5):
        _add(n, 12, saved=DAY1 - timedelta(days=n))
    assert len(persist_ranking(now=DAY1)) == 2  # 30 minutes
    _set("paused")
    assert len(persist_ranking(now=DAY1)) == 2  # still the 30-minute list
    session = get_session()
    assert session.get(DayBudget, DAY1.date()).budget == "30"
    session.close()
    assert persist_ranking(now=DAY2) == []  # tomorrow follows the setting


def test_a_paused_day_stays_paused_after_the_setting_changes(tmp_path):
    _db(tmp_path)
    _add(1, 10)
    _set("paused")
    assert persist_ranking(now=DAY1) == []
    _set("60")
    assert persist_ranking(now=DAY1) == []
    assert len(persist_ranking(now=DAY2)) == 1


def test_unpausing_gives_a_list_again_and_updates_the_day_record(tmp_path):
    _db(tmp_path)
    _add(1, 10)
    _set("paused")
    persist_ranking(now=DAY1)
    _set("60")
    assert len(persist_ranking(now=DAY2)) == 1
    session = get_session()
    assert {r.run_on: r.budget for r in session.query(DayBudget)} == {DAY1.date(): "paused", DAY2.date(): "60"}
    session.close()


def test_an_item_longer_than_the_budget_falls_off_as_too_long(tmp_path):
    _db(tmp_path)
    _set("60")
    big = _add(1, 40, saved=DAY1)
    _add(2, 5, saved=DAY1 - timedelta(days=5))
    assert big in {p.item_id for p in persist_ranking(now=DAY1)}
    _set("30")
    persist_ranking(now=DAY2)
    session = get_session()
    row = session.query(FallenOff).filter(FallenOff.run_on == DAY2.date(), FallenOff.item_id == big).one()
    assert row.cause == "too_long"
    session.close()
    text = format_digest(DAY2.date(), SITE)
    assert "longer than your budget" in text


def test_the_telegram_list_has_the_budget_and_a_link_to_today_at_the_top_and_no_sections(tmp_path):
    _db(tmp_path)
    _set("60")
    _add(1, 12)
    persist_ranking(now=DAY1)
    text = format_digest(DAY1.date(), SITE)
    top = text.split("\n\n")[0]
    assert top.startswith("Today's reads")
    assert "1 hour" in top and f"{SITE}/" in top
    assert "Short reads" not in text and "Long read" not in text
    assert text.index("1 hour") < text.index("Title 1")


def test_the_budget_line_has_no_link_without_a_site_url(tmp_path):
    _db(tmp_path)
    _add(1, 12)
    persist_ranking(now=DAY1)
    top = format_digest(DAY1.date(), "").split("\n\n")[0]
    assert "30 minutes" in top and "http" not in top


class _Bot:
    def __init__(self):
        self.sent = []

    async def send_message(self, **kwargs):
        self.sent.append(kwargs)


class _Tuesday(date):
    @classmethod
    def today(cls):
        return date(2026, 11, 3)


def _settings():
    return Settings(telegram_bot_token="x", telegram_user_id=1, groq_api_key="x",
                    database_url="sqlite://", site_url=SITE)


def test_paused_telegram_sends_nothing(tmp_path, monkeypatch):
    _db(tmp_path)
    monkeypatch.setattr(run_module, "date", _Tuesday)  # a paused Monday sends the week line (stage 19)
    _set("paused")
    _add(1, 12, saved=datetime.now(timezone.utc))
    bot = _Bot()
    assert asyncio.run(run_digest_job(bot, _settings())) is False  # type: ignore[arg-type]
    assert bot.sent == []


def test_unpaused_telegram_still_sends(tmp_path):
    _db(tmp_path)
    _add(1, 12, saved=datetime.now(timezone.utc))
    bot = _Bot()
    assert asyncio.run(run_digest_job(bot, _settings())) is True  # type: ignore[arg-type]
    assert "30 minutes" in bot.sent[0]["text"]
