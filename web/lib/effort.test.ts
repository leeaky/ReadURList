import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { READY_CORPUS_SELECT } from "./corpus.ts";
import { allHref, effortLabel, effortOf, kindCount, kindFromParam, kindLabel, matchesKind } from "./effort.ts";

describe("effort label", () => {
  it("is short under 15 minutes at 230 words a minute, long from 15", () => {
    assert.equal(effortOf(3449), "short");
    assert.equal(effortOf(3450), "long");
    assert.equal(effortOf(null), null);
  });

  it("reads like 'Short · 4 min'", () => {
    assert.equal(effortLabel(920), "Short · 4 min");
    assert.equal(effortLabel(4830), "Long · 21 min");
    assert.equal(effortLabel(10), "Short · 1 min");
    assert.equal(effortLabel(null), null);
  });

  it("All loads each item's word count", () => {
    assert.match(READY_CORPUS_SELECT, /\bword_count\b/);
  });
});

describe("paper or essay (stage 14)", () => {
  it("labels a paper by its gist and an essay by its reading time", () => {
    assert.equal(kindLabel({ kind: "paper", gist_status: "done", word_count: 9000 }), "Paper · gist 15 min");
    assert.equal(kindLabel({ kind: "paper", gist_status: "waiting_pdf" }), "Paper · gist waiting");
    assert.equal(kindLabel({ kind: "paper", gist_status: null }), "Paper · gist waiting");
    assert.equal(kindLabel({ kind: "essay", word_count: 2760 }), "Essay · 12 min");
    assert.equal(kindLabel({ kind: null, word_count: 230 }), "Essay · 1 min");
    assert.equal(kindLabel({ kind: "essay", word_count: null }), "Essay");
  });

  it("All loads each item's kind and gist status", () => {
    assert.match(READY_CORPUS_SELECT, /\bkind\b/);
    assert.match(READY_CORPUS_SELECT, /\bgist_status\b/);
  });

  it("keeps everything when no kind is chosen", () => {
    assert.equal(matchesKind({ kind: "paper" }, null), true);
    assert.equal(matchesKind({ kind: null }, null), true);
  });

  it("matches papers or essays; an item not yet marked counts as an essay", () => {
    assert.equal(matchesKind({ kind: "paper" }, "paper"), true);
    assert.equal(matchesKind({ kind: "paper" }, "essay"), false);
    assert.equal(matchesKind({ kind: "essay" }, "essay"), true);
    assert.equal(matchesKind({ kind: null }, "essay"), true);
    assert.equal(matchesKind({}, "paper"), false);
  });

  it("reads the kind from the address and ignores anything else", () => {
    assert.equal(kindFromParam("paper"), "paper");
    assert.equal(kindFromParam("essay"), "essay");
    assert.equal(kindFromParam("long"), null);
    assert.equal(kindFromParam(undefined), null);
  });

  it("counts what All shows by its kind", () => {
    assert.equal(kindCount(8, "paper"), "8 papers");
    assert.equal(kindCount(1, "paper"), "1 paper");
    assert.equal(kindCount(21, "essay"), "21 essays");
    assert.equal(kindCount(30, null), "30 articles");
  });

  it("builds chip links that keep the other filter", () => {
    assert.equal(allHref(null, null), "/all");
    assert.equal(allHref("unread", null), "/all?status=unread");
    assert.equal(allHref(null, "paper"), "/all?kind=paper");
    assert.equal(allHref("unread", "essay"), "/all?status=unread&kind=essay");
  });
});
