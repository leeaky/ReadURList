"""Stage 19: is it working = days on budget and takeaways (owner, 2026-12-10, Q16)."""
import asyncio
from datetime import date, datetime, timedelta, timezone

import readurlist.rank.run as run_module
from readurlist.config import Settings
from readurlist.db import (
    BudgetSetting, DailyPick, DayBudget, Item, Takeaway, get_session, init_db,
)
from readurlist.rank.run import format_digest, run_digest_job
from readurlist.rank.week import MELBOURNE, WeekStats, week_line, week_stats

MON = date(2026, 11, 2)  # a Monday
START = MON - timedelta(days=7)
END = MON - timedelta(days=1)
SITE = "https://readurlist.example"


def _at(day: date) -> datetime:
    return datetime(day.year, day.month, day.day, 12, 0, tzinfo=MELBOURNE).astimezone(timezone.utc)


def _day(n: int) -> date:
    return START + timedelta(days=n)


def _budget(day: date, budget: str = "30") -> None:
    session = get_session()
    session.merge(DayBudget(run_on=day, budget=budget))
    session.commit()
    session.close()


def _item(n: int, *, read=None, deeper=None) -> int:
    session = get_session()
    item = Item(url=f"https://example.com/{n}", title=f"T{n}", snapshot="s", subject="a",
                topics=[], keywords=[], extracted_text="x", priority=3, ingest_status="ready",
                created_at=_at(START - timedelta(days=30)), read_at=read, deeper_at=deeper,
                word_count=100)
    session.add(item)
    session.commit()
    item_id = item.id
    session.close()
    return item_id


def _takeaway(item_id: int, day: date) -> None:
    session = get_session()
    session.add(Takeaway(item_id=item_id, takeaway="t", created_at=_at(day)))
    session.commit()
    session.close()


def _db(tmp_path):
    init_db(f"sqlite:///{tmp_path / 't.db'}")


def test_three_of_five_budget_days_with_two_paused_and_two_takeaways(tmp_path):
    _db(tmp_path)
    for n in range(5):
        _budget(_day(n))
    _budget(_day(5), "paused")
    _budget(_day(6), "paused")
    a = _item(1, read=_at(_day(0)))
    _item(2, read=_at(_day(1)))
    _item(3, deeper=_at(_day(2)))  # Go deeper counts like Done
    _item(4, read=_at(_day(5)))  # read on a paused day: counts neither way
    _takeaway(a, _day(0))
    b = _item(5, read=_at(_day(0)))  # second item the same day: still one day
    _takeaway(b, _day(1))

    stats = week_stats(START, END)
    assert stats == WeekStats(budget_days=5, on_budget=3, takeaways=2, paused_days=2)
    assert week_line(stats) == "Last week: 3 of 5 days on budget · 2 takeaways. Working."


def test_a_day_is_a_melbourne_day(tmp_path):
    _db(tmp_path)
    _budget(_day(0))
    _budget(_day(1))
    late = datetime(_day(0).year, _day(0).month, _day(0).day, 23, 30, tzinfo=MELBOURNE).astimezone(timezone.utc)  # 12:30 UTC on the 0th
    early = datetime(_day(1).year, _day(1).month, _day(1).day, 0, 30, tzinfo=MELBOURNE).astimezone(timezone.utc)  # 13:30 UTC on the 0th
    _item(1, read=late)
    _item(2, deeper=early)
    assert week_stats(START, END) == WeekStats(budget_days=2, on_budget=2, takeaways=0)


def test_two_of_five_is_not_working():
    stats = WeekStats(budget_days=5, on_budget=2, takeaways=0)
    assert week_line(stats) == "Last week: 2 of 5 days on budget · 0 takeaways. Not yet working."


def test_half_passes_and_one_takeaway_is_singular():
    stats = WeekStats(budget_days=4, on_budget=2, takeaways=1)
    assert week_line(stats) == "Last week: 2 of 4 days on budget · 1 takeaway. Working."


def test_all_paused_week_has_no_verdict_but_counts_takeaways():
    stats = WeekStats(budget_days=0, on_budget=0, takeaways=2, paused_days=7)
    assert week_line(stats) == "Last week: no budget days (paused all week) · 2 takeaways."


def test_days_with_no_record_are_not_called_paused(tmp_path):
    _db(tmp_path)
    stats = week_stats(START, END)
    assert week_line(stats) == "Last week: no budget days recorded yet · 0 takeaways."


def test_some_recorded_paused_days_and_the_rest_unrecorded(tmp_path):
    _db(tmp_path)
    _budget(_day(5), "paused")
    _budget(_day(6), "paused")
    _budget(START - timedelta(days=1), "paused")  # outside the week
    stats = week_stats(START, END)
    assert stats.paused_days == 2
    assert week_line(stats) == "Last week: no budget days recorded yet (2 paused) · 0 takeaways."


def test_days_outside_the_week_are_ignored(tmp_path):
    _db(tmp_path)
    _budget(START - timedelta(days=1))
    _budget(_day(0))
    _item(1, read=_at(START - timedelta(days=1)))
    _item(2, deeper=_at(MON))
    assert week_stats(START, END) == WeekStats(budget_days=1, on_budget=0, takeaways=0)


class _Bot:
    def __init__(self):
        self.sent = []

    async def send_message(self, **kwargs):
        self.sent.append(kwargs)


def _settings():
    return Settings(telegram_bot_token="x", telegram_user_id=1, groq_api_key="x",
                    database_url="sqlite://", site_url=SITE)


class _FakeDate(date):
    today_value = MON

    @classmethod
    def today(cls):
        return cls.today_value


def _set_today(monkeypatch, day: date) -> None:
    _FakeDate.today_value = day
    monkeypatch.setattr(run_module, "date", _FakeDate)
    real = run_module.persist_ranking
    noon = datetime(day.year, day.month, day.day, 12, 0).astimezone()
    monkeypatch.setattr(run_module, "persist_ranking", lambda: real(now=noon))


def _pause() -> None:
    session = get_session()
    session.merge(BudgetSetting(id=1, budget="paused"))
    session.commit()
    session.close()


def test_monday_list_ends_with_last_weeks_line(tmp_path):
    _db(tmp_path)
    _budget(_day(0))
    _item(1, read=_at(_day(0)))
    session = get_session()
    other = _item(2)
    session.add(DailyPick(run_on=MON, item_id=other, rank=1, score=50, reason="r"))
    session.commit()
    session.close()
    _budget(MON)
    monday = format_digest(MON, "")
    assert monday.splitlines()[-1] == "Last week: 1 of 1 day on budget · 0 takeaways. Working."
    tuesday = MON + timedelta(days=1)
    session = get_session()
    session.add(DailyPick(run_on=tuesday, item_id=other, rank=1, score=50, reason="r"))
    session.commit()
    session.close()
    assert "Last week" not in format_digest(tuesday, "")


def test_paused_monday_still_sends_the_line_alone(tmp_path, monkeypatch):
    _db(tmp_path)
    _set_today(monkeypatch, MON)
    _budget(_day(0))
    _item(1, read=_at(_day(0)))
    _pause()
    bot = _Bot()
    assert asyncio.run(run_digest_job(bot, _settings())) is True  # type: ignore[arg-type]
    assert [m["text"] for m in bot.sent] == ["Last week: 1 of 1 day on budget · 0 takeaways. Working."]
    # once only
    assert asyncio.run(run_digest_job(bot, _settings())) is False  # type: ignore[arg-type]
    assert len(bot.sent) == 1


def test_monday_with_an_empty_pile_still_sends_the_line(tmp_path, monkeypatch):
    _db(tmp_path)
    _set_today(monkeypatch, MON)
    _budget(_day(0))
    _item(1, read=_at(_day(0)))
    session = get_session()
    session.query(Item).update({Item.skipped_at: _at(START)})  # nothing left to rank
    session.commit()
    session.close()
    bot = _Bot()
    assert asyncio.run(run_digest_job(bot, _settings())) is True  # type: ignore[arg-type]
    assert [m["text"] for m in bot.sent] == ["Last week: 1 of 1 day on budget · 0 takeaways. Working."]


def test_paused_tuesday_sends_nothing(tmp_path, monkeypatch):
    _db(tmp_path)
    _set_today(monkeypatch, MON + timedelta(days=1))
    _item(1)
    _pause()
    bot = _Bot()
    assert asyncio.run(run_digest_job(bot, _settings())) is False  # type: ignore[arg-type]
    assert bot.sent == []
