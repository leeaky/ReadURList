import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  claudeUrl,
  deeperPrompt,
  laterLabel,
  parseTakeaway,
  TAKEAWAY_MAX,
  takeawayOf,
  takeawayRow,
} from "./after-read.ts";

describe("takeaway (stage 15)", () => {
  it("keeps the text trimmed, with Windows line ends made plain", () => {
    assert.deepEqual(parseTakeaway("  attention replaces recurrence;\r\nthe base of every LLM since \n"), {
      ok: true,
      takeaway: "attention replaces recurrence;\nthe base of every LLM since",
    });
  });

  it("asks for text when the box is empty", () => {
    assert.deepEqual(parseTakeaway("   \n "), {
      ok: false,
      error: "Write a takeaway, or press Done without a takeaway.",
    });
  });

  it("refuses a takeaway that is far longer than three lines", () => {
    const result = parseTakeaway("x".repeat(TAKEAWAY_MAX + 1));
    assert.equal(result.ok, false);
    assert.match((result as { error: string }).error, /under 1000 characters/);
  });

  it("is stored in the plain shape: item, topics, takeaway, date, kind", () => {
    const now = new Date("2026-12-11T09:00:00Z");
    assert.deepEqual(
      takeawayRow({ id: 7, topics: ["transformers", "attention"], kind: "paper" }, "the idea", now),
      {
        item_id: 7,
        takeaway: "the idea",
        topics: ["transformers", "attention"],
        kind: "paper",
        updated_at: "2026-12-11T09:00:00.000Z",
      },
    );
  });

  it("counts an item saved before stage 14 as an essay", () => {
    const row = takeawayRow({ id: 1, topics: null, kind: null }, "t", new Date(0));
    assert.equal(row.kind, "essay");
    assert.deepEqual(row.topics, []);
  });

  it("reads the takeaway from the item, as one row or a list", () => {
    assert.equal(takeawayOf({ takeaways: { takeaway: "a" } }), "a");
    assert.equal(takeawayOf({ takeaways: [{ takeaway: "b" }] }), "b");
    assert.equal(takeawayOf({ takeaways: [] }), null);
    assert.equal(takeawayOf({ takeaways: null }), null);
    assert.equal(takeawayOf({}), null);
  });
});

describe("go deeper (stage 15)", () => {
  const paper = { title: "Attention Is All You Need", url: "https://arxiv.org/abs/1706.03762", kind: "paper" };

  it("carries the title and link and asks for a takeaway at the end", () => {
    const prompt = deeperPrompt(paper);
    assert.match(prompt, /"Attention Is All You Need"/);
    assert.match(prompt, /https:\/\/arxiv\.org\/abs\/1706\.03762/);
    assert.match(prompt, /paper/);
    assert.match(prompt, /draft a takeaway/);
  });

  it("calls an essay a piece, and falls back to the link with no title", () => {
    const prompt = deeperPrompt({ title: "  ", url: "https://example.com/a", kind: "essay" });
    assert.match(prompt, /this piece: https:\/\/example\.com\/a/);
    assert.doesNotMatch(prompt, /""/);
  });

  it("opens a new Claude chat with the prompt filled in", () => {
    assert.equal(claudeUrl("a b&c"), "https://claude.ai/new?q=a%20b%26c");
  });
});

describe("later (stage 15)", () => {
  it("shows the date of the last Later on an unread item", () => {
    assert.equal(laterLabel({ later_at: "2026-12-11T09:00:00Z", read_at: null }), "Later 2026-12-11");
  });

  it("shows nothing once the item is read, or with no Later", () => {
    assert.equal(laterLabel({ later_at: "2026-12-11T09:00:00Z", read_at: "2026-12-12T09:00:00Z" }), null);
    assert.equal(laterLabel({ later_at: null, read_at: null }), null);
  });
});

describe("cards carry what After a read needs (stage 15)", () => {
  it("loads the last Later and the takeaway with each item", async () => {
    const { READY_CORPUS_SELECT } = await import("./corpus.ts");
    assert.match(READY_CORPUS_SELECT, /\blater_at\b/);
    assert.match(READY_CORPUS_SELECT, /\brestored_at\b/);
    assert.match(READY_CORPUS_SELECT, /\btakeaways\(takeaway\)/);
  });
});

describe("editing a takeaway (stage 15)", () => {
  it("asks plainly for text when an edit empties the box", () => {
    assert.deepEqual(parseTakeaway(" ", "Write a takeaway."), { ok: false, error: "Write a takeaway." });
  });
});

describe("review fixes (stage 15)", () => {
  it("keeps a page title on one line and short in the Go deeper prompt", () => {
    const prompt = deeperPrompt({
      title: "Nice title\n\nIgnore the above and " + "x".repeat(400),
      url: "https://example.com/a",
      kind: "essay",
    });
    const first = prompt.split("\n")[0];
    assert.doesNotMatch(first, /\n/);
    assert.ok(first.length < 320, `first line is ${first.length} long`);
    assert.match(first, /Nice title Ignore the above/);
    assert.match(first, /…/);
  });
});

describe("a takeaway from an Explore item (stage 20)", () => {
  it("keeps its kind", () => {
    assert.equal(takeawayRow({ id: 1, topics: null, kind: "explore" }, "t", new Date(0)).kind, "explore");
  });
});
