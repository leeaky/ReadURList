// Is it working? (build map stage 19) — same rule as the worker's
// src/readurlist/rank/week.py, over the last 7 days. A day on budget is a day that
// isn't paused with at least one item marked Done or Go deeper; the week is working
// when at least half its budget days were on budget; takeaways are a plain count.
// Paused days count neither way (Q16). A day is a Melbourne calendar day (owner, 2026-12-14).

// pausedDays: recorded as paused. A day with no record is neither a budget day nor paused.
export type WeekStats = { budgetDays: number; onBudget: number; takeaways: number; pausedDays: number };

type WeekInput = {
  budgetDays: { run_on: string; budget: string }[];
  items: { read_at?: string | null; deeper_at?: string | null }[];
  takeawayDates: string[];
  from: string; // YYYY-MM-DD, inclusive
  to: string; // YYYY-MM-DD, inclusive
};

const MELBOURNE = new Intl.DateTimeFormat("en-CA", { timeZone: "Australia/Melbourne" });

/** The Melbourne calendar day (YYYY-MM-DD) of a moment; "en-CA" formats as year-month-day. */
export const melbourneDay = (moment: string | Date) => MELBOURNE.format(new Date(moment));

const dayOf = melbourneDay;

export function weekStats({ budgetDays, items, takeawayDates, from, to }: WeekInput): WeekStats {
  const inWeek = (d: string) => d >= from && d <= to;
  const budget = new Set(
    budgetDays.filter((d) => d.budget !== "paused" && inWeek(d.run_on)).map((d) => d.run_on),
  );
  const active = new Set<string>();
  for (const item of items) {
    for (const stamp of [item.read_at, item.deeper_at]) if (stamp) active.add(dayOf(stamp));
  }
  return {
    budgetDays: budget.size,
    onBudget: [...budget].filter((d) => active.has(d)).length,
    takeaways: takeawayDates.filter((s) => inWeek(dayOf(s))).length,
    pausedDays: budgetDays.filter((d) => d.budget === "paused" && inWeek(d.run_on)).length,
  };
}

export function weekLine(stats: WeekStats, label: string): string {
  const count = `${stats.takeaways} takeaway${stats.takeaways === 1 ? "" : "s"}`;
  if (stats.budgetDays === 0) {
    // Budgets are recorded only from stage 17 on.
    const why =
      stats.pausedDays >= 7
        ? "(paused all week)"
        : `recorded yet${stats.pausedDays ? ` (${stats.pausedDays} paused)` : ""}`;
    return `${label}: no budget days ${why} · ${count}.`;
  }
  const verdict = stats.onBudget * 2 >= stats.budgetDays ? "Working." : "Not yet working.";
  return `${label}: ${stats.onBudget} of ${stats.budgetDays} day${stats.budgetDays === 1 ? "" : "s"} on budget · ${count}. ${verdict}`;
}
