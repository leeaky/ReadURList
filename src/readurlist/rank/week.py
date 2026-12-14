"""Is it working? (build map stage 19; replaces stage 10's read rate)

A day on budget is a day that wasn't paused with at least one item marked Done or Go
deeper. The week is working when at least half its budget days were on budget. Takeaways
are a plain count with no pass mark. Paused days count neither way (owner, 2026-12-10, Q16).
A day is the calendar day in Melbourne (owner, 2026-12-14). Go deeper keeps only each item's latest time, so an earlier
Go deeper on an item that was taken deeper again later isn't counted on its first day.
"""
from __future__ import annotations

from dataclasses import dataclass
from datetime import date, datetime, timezone
from zoneinfo import ZoneInfo

from readurlist.db import DayBudget, Item, Takeaway, get_session

MELBOURNE = ZoneInfo("Australia/Melbourne")


@dataclass(frozen=True)
class WeekStats:
    budget_days: int
    on_budget: int
    takeaways: int
    paused_days: int = 0  # recorded as paused; a day with no record is neither


def _local_day(value: datetime) -> date:
    # SQLite hands datetimes back without a zone; they were stored as UTC.
    if value.tzinfo is None:
        value = value.replace(tzinfo=timezone.utc)
    return value.astimezone(MELBOURNE).date()


def week_stats(start: date, end: date) -> WeekStats:
    """Days from start to end (inclusive)."""
    session = get_session()
    try:
        records = session.query(DayBudget).filter(DayBudget.run_on >= start, DayBudget.run_on <= end).all()
        budget_days = {row.run_on for row in records if row.budget != "paused"}
        active: set[date] = set()
        for item in session.query(Item).filter(
            (Item.read_at.is_not(None)) | (Item.deeper_at.is_not(None))
        ):
            for stamp in (item.read_at, item.deeper_at):
                if stamp is not None:
                    active.add(_local_day(stamp))
        takeaways = sum(
            1
            for row in session.query(Takeaway)
            if start <= _local_day(row.created_at) <= end
        )
        return WeekStats(len(budget_days), len(budget_days & active), takeaways, len(records) - len(budget_days))
    finally:
        session.close()


def week_line(stats: WeekStats, label: str = "Last week") -> str:
    count = f"{stats.takeaways} takeaway{'' if stats.takeaways == 1 else 's'}"
    if stats.budget_days == 0:
        if stats.paused_days >= 7:
            why = "(paused all week)"
        else:  # budgets are recorded only from stage 17 on
            why = "recorded yet" + (f" ({stats.paused_days} paused)" if stats.paused_days else "")
        return f"{label}: no budget days {why} · {count}."
    verdict = "Working." if stats.on_budget * 2 >= stats.budget_days else "Not yet working."
    return f"{label}: {stats.on_budget} of {stats.budget_days} day{'' if stats.budget_days == 1 else 's'} on budget · {count}. {verdict}"
