import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { takeawaysForTopic, topicPath, topicsWithTakeaways, type TopicTakeaway } from "./topics.ts";

function row(partial: Partial<TopicTakeaway> & { item_id: number }): TopicTakeaway {
  return {
    takeaway: "t",
    topics: [],
    created_at: "2026-12-10T00:00:00Z",
    items: { title: "Title", url: "https://example.com" },
    ...partial,
  };
}

const paper = row({
  item_id: 1,
  takeaway: "attention replaces recurrence",
  topics: ["transformers", "attention"],
  created_at: "2026-12-11T00:00:00Z",
});
const essay = row({ item_id: 2, topics: ["Attention", "writing"], created_at: "2026-12-12T00:00:00Z" });

describe("topics with takeaways (stage 16)", () => {
  it("lists a takeaway under each of its item's topics, most takeaways first", () => {
    assert.deepEqual(topicsWithTakeaways([paper, essay]), [
      { name: "attention", count: 2 },
      { name: "transformers", count: 1 },
      { name: "writing", count: 1 },
    ]);
  });
  it("counts an item once even if it repeats a topic, and skips topics left blank", () => {
    const odd = row({ item_id: 3, topics: ["a", "A", " "] });
    assert.deepEqual(topicsWithTakeaways([odd]), [{ name: "a", count: 1 }]);
  });
  it("lists nothing when no takeaway has topics", () => {
    assert.deepEqual(topicsWithTakeaways([row({ item_id: 4, topics: [] })]), []);
  });
});

describe("one topic's takeaways (stage 16)", () => {
  it("shows the takeaway on each of its topics' pages, newest first, ignoring case", () => {
    assert.deepEqual(takeawaysForTopic([paper, essay], "ATTENTION").map((r) => r.item_id), [2, 1]);
    assert.deepEqual(takeawaysForTopic([paper, essay], "transformers").map((r) => r.item_id), [1]);
  });
  it("is empty for a topic with no takeaways", () => {
    assert.deepEqual(takeawaysForTopic([paper], "cooking"), []);
  });
});

describe("topic links", () => {
  it("encodes the name so spaces and slashes survive", () => {
    assert.equal(topicPath("machine translation"), "/topics/machine%20translation");
    assert.equal(topicPath("a/b"), "/topics/a%2Fb");
  });
});
