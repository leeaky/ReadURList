// The daily budget (build map stage 17): 30 minutes, 1 hour or paused.
// The worker's src/readurlist/budget.py holds the same three values.
export const BUDGETS = ["30", "60", "paused"] as const;
export type Budget = (typeof BUDGETS)[number];

export const BUDGET_LABELS: Record<Budget, string> = {
  "30": "30 minutes",
  "60": "1 hour",
  paused: "Paused",
};

export const DEFAULT_BUDGET: Budget = "30";

export function parseBudget(value: unknown): Budget | null {
  return BUDGETS.find((b) => b === value) ?? null;
}

export const BUDGET_MINUTES: Record<Budget, number | null> = { "30": 30, "60": 60, paused: null };

/** Under the switch: the list is built once a day, so a change shows from the next list. */
export function budgetNote(setting: Budget, listBudget: Budget | null): string | null {
  if (listBudget == null || setting === listBudget) return null;
  const built = listBudget === "paused" ? "today is paused" : `today's was built for ${BUDGET_LABELS[listBudget]}`;
  return `Applies from tomorrow's list; ${built}.`;
}

/** The line under the switch: the note, and why card times need not add up to the list total. */
export function budgetHint(setting: Budget, listBudget: Budget | null): string {
  const note = budgetNote(setting, listBudget) ?? "Stays until you change it.";
  return `${note} Each item counts as at least 15 minutes, an Explore item as 60.`;
}
