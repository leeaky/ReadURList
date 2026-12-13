import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  fallenOffWords,
  pointsLine,
  reasonWords,
  waitingLine,
} from "./today.ts";

describe("Today pick details", () => {
  it("keeps the reason's words and drops the points in brackets", () => {
    assert.equal(
      reasonWords("You keep saving Programming: 5 unread (subject 65 + recency 34 = 99)"),
      "You keep saving Programming: 5 unread",
    );
    assert.equal(
      reasonWords("You keep saving AI (129 unread in AI) (subject 65 + recency 25 = 90)"),
      "You keep saving AI (129 unread in AI)",
    );
    assert.equal(reasonWords("Saved today (subject 20 + recency 35 = 55)"), "Saved today");
    assert.equal(reasonWords("Plain reason"), "Plain reason");
  });

  it("shows the two parts and their total", () => {
    assert.equal(pointsLine(65, 34), "subject 65 + recency 34 = 99 points");
    assert.equal(pointsLine(null, 34), null);
  });
});

describe("Fallen off", () => {
  it("names the cause in words and the points before and after", () => {
    assert.deepEqual(
      fallenOffWords({ cause: "outscored", points_before: 74, points_after: 72 }),
      { cause: "outscored by newer saves", points: "74 → 72 points" },
    );
    assert.deepEqual(
      fallenOffWords({ cause: "subject_full", points_before: 60, points_after: 58 }),
      { cause: "its subject already has two picks", points: "60 → 58 points" },
    );
  });

  it("says in words when an item is longer than the whole budget", () => {
    assert.equal(
      fallenOffWords({ cause: "too_long", points_before: 80, points_after: 78 }).cause,
      "longer than your budget",
    );
  });

  it("shows only the points before when the link is no longer scored", () => {
    assert.deepEqual(
      fallenOffWords({ cause: "read", points_before: 99, points_after: null }),
      { cause: "you read it", points: "was 99 points" },
    );
    assert.equal(
      fallenOffWords({ cause: "skipped", points_before: 50, points_after: null }).cause,
      "you skipped it",
    );
    assert.equal(
      fallenOffWords({ cause: "gone", points_before: 50, points_after: null }).cause,
      "no longer in the pile",
    );
  });
});

describe("what waits on Unfetched (stage 14 UX review, now under the list)", () => {
  it("counts papers and pages to paste apart, in plain words", () => {
    assert.equal(waitingLine(2, 1), "3 waiting on Unfetched (2 papers, 1 page to paste).");
    assert.equal(waitingLine(1, 0), "1 waiting on Unfetched (1 paper).");
    assert.equal(waitingLine(0, 2), "2 waiting on Unfetched (2 pages to paste).");
  });

  it("is empty when nothing waits", () => {
    assert.equal(waitingLine(0, 0), null);
  });
});
