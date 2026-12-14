import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { melbourneDay, weekLine, weekStats } from "./week.ts";

const FROM = "2026-10-26";
const TO = "2026-11-01";
const day = (n: number) => `2026-10-${26 + n}`; // 26th to 31st, then n=6 is 1 Nov
const at = (iso: string) => `${iso}T12:00:00Z`;

describe("7-day numbers", () => {
  it("3 of 5 budget days with something Done or taken deeper, 2 paused days, 2 takeaways", () => {
    const days = [
      ...[0, 1, 2, 3, 4].map((n) => ({ run_on: day(n), budget: "30" })),
      { run_on: "2026-10-31", budget: "paused" },
      { run_on: "2026-11-01", budget: "paused" },
    ];
    const items = [
      { read_at: at(day(0)), deeper_at: null },
      { read_at: at(day(0)), deeper_at: null }, // same day again: one day
      { read_at: at(day(1)), deeper_at: null },
      { read_at: null, deeper_at: at(day(2)) }, // Go deeper counts like Done
      { read_at: at("2026-10-31"), deeper_at: null }, // paused day: neither way
    ];
    const stats = weekStats({
      budgetDays: days,
      items,
      takeawayDates: [at(day(0)), at(day(1))],
      from: FROM,
      to: TO,
    });
    assert.deepEqual(stats, { budgetDays: 5, onBudget: 3, takeaways: 2, pausedDays: 2 });
  });

  it("counts a day in Melbourne, not UTC", () => {
    // 00:30 on the 28th in Melbourne (AEDT) is 13:30 UTC on the 27th
    assert.equal(melbourneDay("2026-10-27T13:30:00Z"), "2026-10-28");
    assert.equal(melbourneDay("2026-06-27T13:30:00Z"), "2026-06-27"); // AEST in winter: 23:30 same day
    const stats = weekStats({
      budgetDays: [{ run_on: "2026-10-28", budget: "30" }],
      items: [{ read_at: "2026-10-27T13:30:00Z", deeper_at: null }],
      takeawayDates: ["2026-10-27T13:30:00Z"],
      from: FROM,
      to: TO,
    });
    assert.deepEqual(stats, { budgetDays: 1, onBudget: 1, takeaways: 1, pausedDays: 0 });
  });

  it("ignores days and takeaways outside the window", () => {
    const stats = weekStats({
      budgetDays: [{ run_on: "2026-10-25", budget: "30" }, { run_on: day(0), budget: "60" }],
      items: [{ read_at: at("2026-10-25"), deeper_at: at("2026-11-02") }],
      takeawayDates: [at("2026-10-25")],
      from: FROM,
      to: TO,
    });
    assert.deepEqual(stats, { budgetDays: 1, onBudget: 0, takeaways: 0, pausedDays: 0 });
  });
});

describe("7-day line", () => {
  it("says working at half or more, not yet below", () => {
    assert.equal(
      weekLine({ budgetDays: 5, onBudget: 3, takeaways: 2, pausedDays: 2 }, "Last 7 days"),
      "Last 7 days: 3 of 5 days on budget · 2 takeaways. Working.",
    );
    assert.equal(
      weekLine({ budgetDays: 5, onBudget: 2, takeaways: 0, pausedDays: 0 }, "Last 7 days"),
      "Last 7 days: 2 of 5 days on budget · 0 takeaways. Not yet working.",
    );
    assert.equal(
      weekLine({ budgetDays: 4, onBudget: 2, takeaways: 1, pausedDays: 0 }, "Last 7 days"),
      "Last 7 days: 2 of 4 days on budget · 1 takeaway. Working.",
    );
  });
  it("says 1 day, not 1 days, for a single budget day", () => {
    assert.equal(
      weekLine({ budgetDays: 1, onBudget: 1, takeaways: 0, pausedDays: 0 }, "Last 7 days"),
      "Last 7 days: 1 of 1 day on budget · 0 takeaways. Working.",
    );
  });
  it("has no verdict when every day was paused", () => {
    assert.equal(
      weekLine({ budgetDays: 0, onBudget: 0, takeaways: 2, pausedDays: 7 }, "Last 7 days"),
      "Last 7 days: no budget days (paused all week) · 2 takeaways.",
    );
  });
  it("doesn't call days with no record paused", () => {
    assert.equal(
      weekLine({ budgetDays: 0, onBudget: 0, takeaways: 0, pausedDays: 0 }, "Last 7 days"),
      "Last 7 days: no budget days recorded yet · 0 takeaways.",
    );
    assert.equal(
      weekLine({ budgetDays: 0, onBudget: 0, takeaways: 0, pausedDays: 2 }, "Last 7 days"),
      "Last 7 days: no budget days recorded yet (2 paused) · 0 takeaways.",
    );
  });

});
