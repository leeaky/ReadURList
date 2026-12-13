import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  facetItemsFromPicks,
  filterItems,
  itemMatchesFilter,
  itemsMatchingSubjects,
  subjectsFromItems,
  tagsFromItems,
  tagsInSelectedSubjects,
  uniqueTopics,
  type FilterState,
  type FilterableItem,
} from "./filters.ts";

function item(partial: Partial<FilterableItem> & { title: string }): FilterableItem {
  return {
    snapshot: "",
    subject: "",
    topics: [],
    url: "",
    read_at: null,
    ...partial,
  };
}

const empty: FilterState = {
  search: "",
  selectedSubjects: [],
  selectedTags: [],
  status: null,
};

describe("itemMatchesFilter", () => {
  it("matches search against title, snapshot, and topics, case-insensitive", () => {
    const graph = item({
      title: "Graphify Launch",
      snapshot: "A knowledge graph tool.",
      topics: ["agentic workflows"],
    });
    assert.equal(itemMatchesFilter(graph, { ...empty, search: "graphify" }), true);
    assert.equal(itemMatchesFilter(graph, { ...empty, search: "KNOWLEDGE" }), true);
    assert.equal(itemMatchesFilter(graph, { ...empty, search: "Agentic" }), true);
    assert.equal(itemMatchesFilter(graph, { ...empty, search: "vector" }), false);
  });

  it("matches search against URL when matchUrl is true", () => {
    const row = item({ title: "Stub", url: "https://example.com/graphify-launch" });
    assert.equal(itemMatchesFilter(row, { ...empty, search: "graphify" }), false);
    assert.equal(
      itemMatchesFilter(row, { ...empty, search: "graphify", matchUrl: true }),
      true,
    );
  });

  it("ORs selected subjects and ORs selected tags, ANDs the sets together", () => {
    const a = item({
      title: "A",
      subject: "AI Agents",
      topics: ["claude code", "cli"],
    });
    const b = item({
      title: "B",
      subject: "Developer Tools",
      topics: ["open source"],
    });
    const subjects = { ...empty, selectedSubjects: ["AI Agents", "ML Research"] };
    assert.equal(itemMatchesFilter(a, subjects), true);
    assert.equal(itemMatchesFilter(b, subjects), false);

    const tags = { ...empty, selectedTags: ["cli", "open source"] };
    assert.equal(itemMatchesFilter(a, tags), true);
    assert.equal(itemMatchesFilter(b, tags), true);

    const both = {
      ...empty,
      selectedSubjects: ["AI Agents"],
      selectedTags: ["open source"],
    };
    assert.equal(itemMatchesFilter(a, both), false);
    assert.equal(itemMatchesFilter(b, both), false);
  });

  it("filters unread and read by read_at", () => {
    const unread = item({ title: "U", read_at: null });
    const read = item({ title: "R", read_at: "2026-08-27T00:00:00Z" });
    assert.equal(itemMatchesFilter(unread, { ...empty, status: "unread" }), true);
    assert.equal(itemMatchesFilter(read, { ...empty, status: "unread" }), false);
    assert.equal(itemMatchesFilter(unread, { ...empty, status: "read" }), false);
    assert.equal(itemMatchesFilter(read, { ...empty, status: "read" }), true);
  });

  it("treats skipped items as out of the unread queue", () => {
    const skipped = item({
      title: "S",
      read_at: null,
      skipped_at: "2026-09-01T00:00:00Z",
    });
    const queued = item({ title: "Q", read_at: null, skipped_at: null });
    assert.equal(itemMatchesFilter(skipped, { ...empty, status: "unread" }), false);
    assert.equal(itemMatchesFilter(queued, { ...empty, status: "unread" }), true);
    assert.equal(itemMatchesFilter(skipped, { ...empty, status: "skipped" }), true);
    assert.equal(itemMatchesFilter(queued, { ...empty, status: "skipped" }), false);
  });

  it("Unread 3+ months: saved 3 calendar months ago or since the last Later or Keep", () => {
    const now = new Date("2026-12-11T12:00:00Z");
    const essay = item({ title: "Essay", created_at: "2026-08-20T00:00:00Z" });
    const later = item({
      title: "Paper",
      created_at: "2026-07-01T00:00:00Z",
      later_at: "2026-11-30T00:00:00Z",
    });
    const recent = item({ title: "Recent", created_at: "2026-10-01T00:00:00Z" });
    const skipped = item({
      title: "Skipped",
      created_at: "2026-01-01T00:00:00Z",
      skipped_at: "2026-02-01T00:00:00Z",
    });
    const read = item({ title: "Read", created_at: "2026-01-01T00:00:00Z", read_at: "2026-02-01T00:00:00Z" });
    const state = { ...empty, status: "letgo" as const, now };
    assert.equal(itemMatchesFilter(essay, state), true);
    assert.equal(itemMatchesFilter(later, state), false);
    assert.equal(itemMatchesFilter(recent, state), false);
    assert.equal(itemMatchesFilter(skipped, state), false);
    assert.equal(itemMatchesFilter(read, state), false);
  });

  it("Later or Keep restarts the clock: back in the filter on the 3-month date", () => {
    const later = item({
      title: "Paper",
      created_at: "2026-07-01T00:00:00Z",
      later_at: "2026-11-30T00:00:00Z",
    });
    const at = (iso: string) => ({ ...empty, status: "letgo" as const, now: new Date(iso) });
    assert.equal(itemMatchesFilter(later, at("2027-02-27T23:00:00Z")), false);
    assert.equal(itemMatchesFilter(later, at("2027-02-28T00:00:00Z")), true);
    const kept = item({
      title: "Essay",
      created_at: "2026-08-20T00:00:00Z",
      later_at: "2026-12-11T09:00:00Z",
    });
    assert.equal(itemMatchesFilter(kept, at("2027-03-10T00:00:00Z")), false);
    assert.equal(itemMatchesFilter(kept, at("2027-03-11T09:00:00Z")), true);
  });

  it("a Later date older than the save date never pulls the clock back", () => {
    const odd = item({
      title: "Odd",
      created_at: "2026-11-01T00:00:00Z",
      later_at: "2026-01-01T00:00:00Z",
    });
    assert.equal(
      itemMatchesFilter(odd, { ...empty, status: "letgo", now: new Date("2026-12-11T00:00:00Z") }),
      false,
    );
  });
});

describe("let-go clock and Restore", () => {
  it("restoring from Skipped restarts the 3-month clock", () => {
    const restored = item({
      title: "Restored",
      created_at: "2026-01-01T00:00:00Z",
      restored_at: "2026-12-01T00:00:00Z",
    });
    const at = (iso: string) => ({ ...empty, status: "letgo" as const, now: new Date(iso) });
    assert.equal(itemMatchesFilter(restored, at("2026-12-11T00:00:00Z")), false);
    assert.equal(itemMatchesFilter(restored, at("2027-03-01T00:00:00Z")), true);
  });
});

describe("filterItems", () => {
  it("returns only matching items in original order", () => {
    const items = [
      item({ title: "Keep", subject: "AI Agents", topics: ["cli"] }),
      item({ title: "Drop", subject: "Startups", topics: ["funding"] }),
      item({ title: "Also", subject: "AI Agents", topics: ["tool use"] }),
    ];
    const out = filterItems(items, { ...empty, selectedSubjects: ["AI Agents"] });
    assert.deepEqual(
      out.map((row) => row.title),
      ["Keep", "Also"],
    );
  });
});

describe("subjectsFromItems", () => {
  it("counts non-empty subjects and sorts by name", () => {
    const items = [
      item({ title: "1", subject: "AI Agents" }),
      item({ title: "2", subject: "Developer Tools" }),
      item({ title: "3", subject: "AI Agents" }),
      item({ title: "4", subject: "  " }),
    ];
    assert.deepEqual(subjectsFromItems(items), [
      { name: "AI Agents", count: 2 },
      { name: "Developer Tools", count: 1 },
    ]);
  });
});

describe("tagsFromItems", () => {
  it("counts topics by frequency and sorts by count then name", () => {
    const items = [
      item({ title: "1", topics: ["cli", "open source"] }),
      item({ title: "2", topics: ["cli"] }),
      item({ title: "3", topics: ["open source", "ux"] }),
      item({ title: "4", topics: null }),
    ];
    assert.deepEqual(tagsFromItems(items, 2), [
      { tag: "cli", count: 2 },
      { tag: "open source", count: 2 },
    ]);
    assert.deepEqual(
      tagsFromItems(items).map((row) => row.tag),
      ["cli", "open source", "ux"],
    );
  });

  it("returns every tag when there are more than 18", () => {
    const items = Array.from({ length: 20 }, (_, i) =>
      item({ title: String(i), topics: [`tag-${String(i).padStart(2, "0")}`] }),
    );
    assert.equal(tagsFromItems(items).length, 20);
  });

  it("counts a repeated tag on one article once", () => {
    const items = [
      item({
        title: "Kronos",
        topics: ["financial markets", "llm", "financial markets"],
      }),
    ];
    assert.deepEqual(tagsFromItems(items), [
      { tag: "financial markets", count: 1 },
      { tag: "llm", count: 1 },
    ]);
  });
});

describe("uniqueTopics", () => {
  it("keeps first spelling and drops later duplicates", () => {
    assert.deepEqual(
      uniqueTopics(["macroeconomics", "debt cycles", "Macroeconomics", ""]),
      ["macroeconomics", "debt cycles"],
    );
  });
});

describe("facetItemsFromPicks", () => {
  it("builds Today facets from ranked picks, not the rest of the corpus", () => {
    const pick = item({ title: "Pick", subject: "AI", topics: ["cli"] });
    const other = item({ title: "Other", subject: "Health", topics: ["health"] });
    const facets = facetItemsFromPicks([{ item: pick }]);
    assert.deepEqual(
      subjectsFromItems(facets).map((row) => row.name),
      ["AI"],
    );
    assert.deepEqual(
      tagsFromItems(facets).map((row) => row.tag),
      ["cli"],
    );
    assert.equal(subjectsFromItems([pick, other]).some((row) => row.name === "Health"), true);
  });
});

describe("itemsMatchingSubjects", () => {
  it("returns every item when no topic is selected", () => {
    const items = [
      item({ title: "A", subject: "finance", topics: ["markets"] }),
      item({ title: "B", subject: "health", topics: ["diet"] }),
    ];
    assert.equal(itemsMatchingSubjects(items, []).length, 2);
  });

  it("keeps items whose subject is in the selection", () => {
    const items = [
      item({ title: "A", subject: "finance", topics: ["markets"] }),
      item({ title: "B", subject: "health", topics: ["diet"] }),
      item({ title: "C", subject: "finance", topics: ["debt"] }),
    ];
    assert.deepEqual(
      itemsMatchingSubjects(items, ["finance"]).map((row) => row.title),
      ["A", "C"],
    );
  });
});

describe("tagsInSelectedSubjects", () => {
  it("lists only tags on articles in the selected topic, with in-topic counts", () => {
    const items = [
      item({ title: "A", subject: "finance", topics: ["markets", "debt"] }),
      item({ title: "B", subject: "health", topics: ["diet", "markets"] }),
      item({ title: "C", subject: "finance", topics: ["markets"] }),
    ];
    assert.deepEqual(tagsInSelectedSubjects(items, ["finance"]), [
      { tag: "markets", count: 2 },
      { tag: "debt", count: 1 },
    ]);
  });

  it("lists every tag when no topic is selected", () => {
    const items = [
      item({ title: "A", subject: "finance", topics: ["markets"] }),
      item({ title: "B", subject: "health", topics: ["diet"] }),
    ];
    assert.deepEqual(
      tagsInSelectedSubjects(items, []).map((row) => row.tag),
      ["diet", "markets"],
    );
  });
});

describe("search covers takeaways, subject, keywords and gists (stage 16)", () => {
  const paper = item({
    title: "Attention Is All You Need",
    subject: "Machine Learning",
    topics: ["transformers", "attention"],
    keywords: ["self-attention", "encoder"],
    takeaways: { takeaway: "recurrence is replaced; the base of every LLM since" },
    gist: {
      problem: "Sequence models are slow to train.",
      idea: "Use attention for machine translation.",
      builds_on: "Recurrent networks.",
      why_it_matters: "It scaled.",
    },
  });
  const find = (search: string) => itemMatchesFilter(paper, { ...empty, search });

  it("finds an item by its topics", () => {
    assert.equal(find("transformers"), true);
    assert.equal(find("attention"), true);
  });
  it("finds it by takeaway, as one row or a list", () => {
    assert.equal(find("every LLM"), true);
    assert.equal(
      itemMatchesFilter(item({ title: "x", takeaways: [{ takeaway: "lists work too" }] }), { ...empty, search: "lists work" }),
      true,
    );
  });
  it("finds it by subject, keyword and gist", () => {
    assert.equal(find("machine learning"), true);
    assert.equal(find("encoder"), true);
    assert.equal(find("machine translation"), true);
  });
  it("does not search fetched article text", () => {
    const withText = { ...paper, extracted_text: "zebra crossing secret" } as FilterableItem;
    assert.equal(itemMatchesFilter(withText, { ...empty, search: "zebra" }), false);
  });
});
