"use client";

import { useState, useTransition } from "react";
import { setBudget } from "@/app/actions";
import { BUDGET_LABELS, BUDGETS, budgetNote, type Budget } from "@/lib/budget";

/** The daily budget (stage 17): a three-way switch that stays until you change it. */
export function BudgetSwitch({
  setting,
  listBudget,
}: {
  setting: Budget;
  listBudget: Budget | null;
}) {
  const [current, setCurrent] = useState<Budget>(setting);
  const [pending, startTransition] = useTransition();
  const note = budgetNote(current, listBudget);

  function choose(next: Budget) {
    if (next === current) return;
    setCurrent(next);
    startTransition(async () => {
      await setBudget(next);
    });
  }

  return (
    <section className="budget" aria-label="Daily budget">
      <h2 className="today-heading" id="budget-label">
        Daily budget
      </h2>
      <div className="budget-switch" role="group" aria-labelledby="budget-label">
        {BUDGETS.map((budget) => (
          <button
            key={budget}
            type="button"
            className="btn btn-secondary"
            aria-pressed={current === budget}
            disabled={pending}
            onClick={() => choose(budget)}
          >
            {BUDGET_LABELS[budget]}
          </button>
        ))}
      </div>
      <p className="text-muted budget-note" role="status">
        {note ?? "Stays until you change it."}
      </p>
    </section>
  );
}
