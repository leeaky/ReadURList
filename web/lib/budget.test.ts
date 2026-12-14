import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  BUDGET_LABELS,
  BUDGETS,
  BUDGET_MINUTES,
  budgetHint,
  budgetNote,
  parseBudget,
} from "./budget.ts";
import { pickMinutes, plannedLine } from "./effort.ts";

describe("Daily budget", () => {
  it("is 30 minutes, 1 hour or paused", () => {
    assert.deepEqual([...BUDGETS], ["30", "60", "paused"]);
    assert.deepEqual(BUDGETS.map((b) => BUDGET_LABELS[b]), ["30 minutes", "1 hour", "Paused"]);
  });

  it("accepts only those three values", () => {
    assert.equal(parseBudget("30"), "30");
    assert.equal(parseBudget("60"), "60");
    assert.equal(parseBudget("paused"), "paused");
    assert.equal(parseBudget("45"), null);
    assert.equal(parseBudget(""), null);
    assert.equal(parseBudget(null), null);
    assert.equal(parseBudget(30), null);
  });

  it("counts a gist as 15 minutes and a long essay as its reading time", () => {
    assert.equal(pickMinutes({ kind: "paper", gist_status: "done", word_count: 10000 }), 15);
    assert.equal(pickMinutes({ kind: null, word_count: 9200 }), 40);
    assert.equal(pickMinutes({ kind: "essay", word_count: null }), 15); // unknown length counts as a gist
  });

  it("counts an essay as at least 15 minutes", () => {
    assert.equal(pickMinutes({ kind: "essay", word_count: 690 }), 15);
    assert.equal(pickMinutes({ kind: null, word_count: 9200 }), 40);
    const short = [1, 2, 3, 4].map(() => ({ kind: "essay", word_count: 690 }));
    assert.equal(plannedLine(short, BUDGET_MINUTES["60"]), "60 of 60 minutes");
  });

  it("says how much of the budget the list uses", () => {
    const items = [
      { kind: "paper", gist_status: "done", word_count: 9000 },
      { kind: "paper", gist_status: "done", word_count: 9000 },
      { kind: "essay", word_count: 4600 },
    ];
    assert.equal(plannedLine(items, BUDGET_MINUTES["60"]), "50 of 60 minutes");
    assert.equal(plannedLine(items.slice(0, 1), BUDGET_MINUTES["30"]), "15 of 30 minutes");
    assert.equal(plannedLine([], BUDGET_MINUTES["60"]), null);
    assert.equal(plannedLine(items, BUDGET_MINUTES.paused), null);
  });

  it("always says that each item counts as at least 15 minutes", () => {
    assert.equal(budgetHint("60", "60"), "Stays until you change it. Each item counts as at least 15 minutes, an Explore item as 60.");
    assert.equal(
      budgetHint("60", "30"),
      "Applies from tomorrow's list; today's was built for 30 minutes. Each item counts as at least 15 minutes, an Explore item as 60.",
    );
  });

  it("says when a change applies from tomorrow's list", () => {
    assert.equal(budgetNote("60", "30"), "Applies from tomorrow's list; today's was built for 30 minutes.");
    assert.equal(budgetNote("30", "paused"), "Applies from tomorrow's list; today is paused.");
    assert.equal(budgetNote("paused", "60"), "Applies from tomorrow's list; today's was built for 1 hour.");
    assert.equal(budgetNote("30", "30"), null);
    assert.equal(budgetNote("30", null), null); // no list built yet: nothing to compare
  });
});
