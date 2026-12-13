"""The daily budget (build map stage 17): 30 minutes, 1 hour or paused."""
from __future__ import annotations

from readurlist.db import BudgetSetting

DEFAULT_BUDGET = "30"
BUDGET_MINUTES: dict[str, int | None] = {"30": 30, "60": 60, "paused": None}
BUDGET_WORDS = {"30": "30 minutes", "60": "1 hour", "paused": "paused"}


def get_budget(session) -> str:
    """The saved budget; 30 minutes until the owner sets one."""
    row = session.get(BudgetSetting, 1)
    return row.budget if row and row.budget in BUDGET_MINUTES else DEFAULT_BUDGET
