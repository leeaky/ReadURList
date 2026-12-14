"""Stage 17: the day's list fills the budget, highest score first, each item that still fits."""
from datetime import datetime, timedelta, timezone

import pytest

from readurlist.rank.score import GIST_MINUTES, RankItem, build_day_list, item_minutes

NOW = datetime(2026, 11, 1, 7, 0, tzinfo=timezone.utc)


def words(minutes: int) -> int:
    return minutes * 230  # the reading-time rate (effort.WORDS_PER_MINUTE)


def _item(id: int, subject: str, *, minutes: int | None = 5, kind: str | None = None,
          days_ago: float = 1) -> RankItem:
    created = NOW - timedelta(days=days_ago)
    return RankItem(id=id, subject=subject, topics=[], keywords=[], created_at=created,
                    read_at=None, priority=3,
                    word_count=None if minutes is None else words(minutes), kind=kind)


def _ids(day) -> list[int]:
    return [p.item_id for p in day.picks]


def test_a_gist_and_an_unknown_length_count_as_15_minutes():
    assert item_minutes(_item(1, "a", kind="paper", minutes=300)) == GIST_MINUTES == 15
    assert item_minutes(_item(3, "a", minutes=None)) == GIST_MINUTES  # unknown length: as a gist


def test_a_short_essay_costs_15_minutes_and_a_long_one_its_reading_time():
    assert item_minutes(_item(1, "a", minutes=3)) == 15
    assert item_minutes(_item(2, "a", minutes=40)) == 40


@pytest.mark.parametrize(("budget", "most"), [(60, 4), (30, 2)])
def test_many_short_essays_fill_only_the_budget_in_15_minute_steps(budget, most):
    items = [_item(i, f"s{i}", minutes=3, days_ago=i) for i in range(1, 14)]
    day = build_day_list(items, now=NOW, budget_minutes=budget)
    assert len(day.picks) == most


def test_30_minutes_with_three_gists_and_essays_of_12_and_40():
    items = [
        _item(1, "p1", kind="paper", days_ago=1),
        _item(2, "p2", kind="paper", days_ago=2),
        _item(3, "p3", kind="paper", days_ago=3),
        _item(4, "e1", minutes=12, days_ago=4),
        _item(5, "e2", minutes=40, days_ago=5),
    ]
    day = build_day_list(items, now=NOW, budget_minutes=30)
    assert _ids(day) == [1, 2]  # two gists; the rest don't fit
    assert sum(p.minutes for p in day.picks) <= 30


def test_one_hour_gists_score_highest_then_both_gists_and_the_8_minute_essay():
    items = [
        _item(1, "p1", kind="paper", days_ago=0),
        _item(2, "p2", kind="paper", days_ago=1),
        _item(3, "long", minutes=40, days_ago=4),
        _item(4, "short", minutes=8, days_ago=6),
    ]
    day = build_day_list(items, now=NOW, budget_minutes=60)
    assert _ids(day) == [1, 2, 4]
    assert sum(p.minutes for p in day.picks) == 45  # the 8-minute essay counts 15


def test_one_hour_the_40_minute_essay_scores_highest_then_a_gist_and_no_more():
    items = [
        _item(1, "long", minutes=40, days_ago=0),
        _item(2, "p1", kind="paper", days_ago=1),
        _item(3, "p2", kind="paper", days_ago=2),
        _item(4, "short", minutes=8, days_ago=6),
    ]
    day = build_day_list(items, now=NOW, budget_minutes=60)
    assert _ids(day) == [1, 2]  # 55 minutes; the second gist and the 8-minute essay don't fit
    assert sum(p.minutes for p in day.picks) == 55


def test_an_item_that_does_not_fit_is_passed_over_for_one_that_does():
    items = [
        _item(1, "big", minutes=40, days_ago=0),
        _item(2, "bigger", minutes=30, days_ago=1),
        _item(3, "small", minutes=5, days_ago=2),
    ]
    day = build_day_list(items, now=NOW, budget_minutes=60)
    assert _ids(day) == [1, 3]  # 2 doesn't fit after 1, but 3 still does


def test_picks_are_ranked_in_score_order_with_no_sections():
    items = [_item(i, f"s{i}", minutes=4, days_ago=i) for i in range(1, 5)]
    day = build_day_list(items, now=NOW, budget_minutes=60)
    assert [p.rank for p in day.picks] == [1, 2, 3, 4]
    assert all(p.section is None for p in day.picks)


def test_two_per_subject_still_holds():
    items = [_item(i, "llms", minutes=4, days_ago=i) for i in range(1, 6)]
    day = build_day_list(items, now=NOW, budget_minutes=60)
    assert _ids(day) == [1, 2]
    assert day.capped == {3, 4, 5}  # would have fit, but llms already had two


def test_an_item_longer_than_the_whole_budget_is_marked_too_long():
    items = [_item(1, "a", minutes=40, days_ago=0), _item(2, "b", minutes=5, days_ago=1)]
    day = build_day_list(items, now=NOW, budget_minutes=30)
    assert _ids(day) == [2]
    assert day.too_long == {1}


def test_every_unread_item_gets_a_score():
    items = [_item(i, "llms", minutes=4, days_ago=i) for i in range(1, 5)]
    day = build_day_list(items, now=NOW, budget_minutes=30)
    assert set(day.scores) == {1, 2, 3, 4}


def test_paused_builds_no_list():
    items = [_item(1, "a")]
    day = build_day_list(items, now=NOW, budget_minutes=None)
    assert day.picks == [] and day.scores == {}
