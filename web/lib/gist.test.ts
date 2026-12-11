import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  GIST_WAITING,
  gistSections,
  isPaperWaiting,
  markPaperFields,
  notPaperFields,
  onTodayList,
  paperNext,
  paperReason,
  paperUploadFields,
  paperUploadGuard,
  HELD_PAPER,
  heldPaperIds,
  releaseAllWords,
} from "./gist.ts";

const GIST = {
  problem: "Recurrence is slow.",
  idea: "Attention alone.",
  builds_on: "Encoder-decoder models.",
  why_it_matters: "Base of later LLMs.",
};

describe("gist page (stage 14)", () => {
  it("gives the four parts in order, with their headings", () => {
    assert.deepEqual(gistSections(GIST), [
      { heading: "The problem", text: "Recurrence is slow." },
      { heading: "The idea", text: "Attention alone." },
      { heading: "What it builds on or challenges", text: "Encoder-decoder models." },
      { heading: "Why it matters", text: "Base of later LLMs." },
    ]);
  });

  it("has no sections while there is no complete gist", () => {
    assert.deepEqual(gistSections(null), []);
    assert.deepEqual(gistSections({ problem: "only one" }), []);
    assert.deepEqual(gistSections("text" as unknown), []);
  });
});

describe("Today keeps papers off until their gist is written", () => {
  it("shows essays and papers with a gist", () => {
    assert.equal(onTodayList({ kind: "essay", gist_status: null }), true);
    assert.equal(onTodayList({ kind: null }), true);
    assert.equal(onTodayList({ kind: "paper", gist_status: "done" }), true);
  });

  it("hides a paper still waiting for its gist", () => {
    for (const status of ["waiting_pdf", "failed", "held", "queued", null]) {
      assert.equal(onTodayList({ kind: "paper", gist_status: status }), false);
    }
  });
});

describe("This is a paper (stage 14 (a))", () => {
  it("marks an essay as a paper that waits for its PDF", () => {
    assert.deepEqual(markPaperFields({ ingest_status: "ready", kind: "essay", pdf_url: null }), {
      kind: "paper",
      gist_status: "waiting_pdf",
    });
    assert.deepEqual(markPaperFields({ ingest_status: "ready", kind: null }), {
      kind: "paper",
      gist_status: "waiting_pdf",
    });
  });

  it("queues the gist when the PDF is already known", () => {
    assert.deepEqual(markPaperFields({ ingest_status: "ready", kind: "essay", pdf_url: "https://x.org/a.pdf" }), {
      kind: "paper",
      gist_status: "queued",
    });
  });

  it("refuses an item that is already a paper or isn't ready", () => {
    assert.equal(markPaperFields({ ingest_status: "ready", kind: "paper" }), null);
    assert.equal(markPaperFields({ ingest_status: "pending_body", kind: "essay" }), null);
    assert.equal(markPaperFields(null), null);
  });
});

describe("Papers waiting on Unfetched (stage 14 (e))", () => {
  it("lists a paper until its gist is done", () => {
    for (const status of ["waiting_pdf", "failed", "held", "queued", "released"]) {
      assert.equal(isPaperWaiting({ kind: "paper", gist_status: status }), true);
    }
    assert.equal(isPaperWaiting({ kind: "paper", gist_status: "done" }), false);
    assert.equal(isPaperWaiting({ kind: "paper", gist_status: null }), false);
    assert.equal(isPaperWaiting({ kind: "essay", gist_status: "failed" }), false);
    assert.deepEqual(GIST_WAITING, ["waiting_pdf", "failed", "held", "queued", "released"]);
  });

  it("says why each paper waits", () => {
    assert.equal(paperReason({ gist_status: "waiting_pdf", pdf_url: "https://x.org/a.pdf" }), "PDF blocked: upload it");
    assert.equal(paperReason({ gist_status: "waiting_pdf", pdf_url: null }), "No PDF found: upload it");
    assert.equal(paperReason({ gist_status: "queued" }), "Gist is written at the next daily run");
    assert.equal(paperReason({ gist_status: "released" }), "Gist is written at the next daily run");
    assert.equal(
      paperReason({ gist_status: "failed", gist_note: "gist failed: OpenAI was unavailable (503)" }),
      "Gist failed: OpenAI was unavailable (503). Retried at the next daily run.",
    );
    assert.equal(paperReason({ gist_status: "failed", gist_note: null }), "Gist failed. Retried at the next daily run.");
  });

  it("takes an upload for a paper waiting for its PDF or whose gist failed", () => {
    const paper = { ingest_status: "ready", kind: "paper" };
    assert.equal(paperUploadGuard({ ...paper, gist_status: "waiting_pdf" }), null);
    assert.equal(paperUploadGuard({ ...paper, gist_status: "failed" }), null);
    assert.equal(paperUploadGuard({ ...paper, gist_status: "done" }), "This paper isn't waiting for its PDF.");
    assert.equal(paperUploadGuard({ ...paper, gist_status: "held" }), "This paper isn't waiting for its PDF.");
    assert.equal(paperUploadGuard({ ingest_status: "ready", kind: "essay", gist_status: null }), "This paper isn't waiting for its PDF.");
    assert.equal(paperUploadGuard(null), "This paper isn't waiting for its PDF.");
  });

  it("queues the upload's text for the worker's gist", () => {
    assert.deepEqual(paperUploadFields("words"), { paper_text: "words", gist_status: "queued", gist_note: null });
  });
});

describe("Retry and Release on a paper (stage 14 (f))", () => {
  const paper = { ingest_status: "ready", kind: "paper" };

  it("Retry queues a failed gist for the next daily run", () => {
    assert.deepEqual(paperNext("retry", { ...paper, gist_status: "failed" }), { gist_status: "queued" });
    assert.equal(paperNext("retry", { ...paper, gist_status: "held" }), null);
    assert.equal(paperNext("retry", { ...paper, gist_status: "done" }), null);
  });

  it("Release sends a held paper to the writer without the tripwire", () => {
    assert.deepEqual(paperNext("release", { ...paper, gist_status: "held" }), { gist_status: "released" });
    assert.equal(paperNext("release", { ...paper, gist_status: "failed" }), null);
    assert.equal(paperNext("release", { ingest_status: "held", kind: "paper", gist_status: "held" }), null);
    assert.equal(paperNext("release", null), null);
  });

  it("shows a held paper's matched phrases next to Release", () => {
    assert.equal(
      paperReason({ gist_status: "held", gist_note: "held: looks like it instructs the AI (override instructions)" }),
      "Held: looks like it instructs the AI (override instructions). Release to write the gist anyway.",
    );
  });
});

describe("Release all (stage 14 warranty)", () => {
  it("releases what one Release would, for every held paper", () => {
    assert.deepEqual(paperNext("release", HELD_PAPER), { gist_status: "released" });
  });

  it("names the held papers on Unfetched, so only those shown are released", () => {
    const items = [
      { id: 1, ingest_status: "ready", kind: "paper", gist_status: "held" },
      { id: 2, ingest_status: "ready", kind: "paper", gist_status: "held" },
      { id: 3, ingest_status: "ready", kind: "paper", gist_status: "failed" },
      { id: 4, ingest_status: "held", kind: null, gist_status: null }, // a held page, not a paper
    ];
    assert.deepEqual(heldPaperIds(items), [1, 2]);
    assert.deepEqual(heldPaperIds([]), []);
  });

  it("names only the matching papers while a search is on (owner, 2026-12-11)", () => {
    assert.deepEqual(releaseAllWords(18, false), {
      button: "Release all 18 held",
      ask: "Write the gist of all 18 held papers anyway? They looked like they instruct the AI.",
    });
    assert.deepEqual(releaseAllWords(3, true), {
      button: "Release 3 held that match",
      ask: "Write the gist of the 3 held papers that match your search? They looked like they instruct the AI.",
    });
  });
});

describe("Not a paper (stage 14 UX review)", () => {
  it("turns a waiting paper back into an essay and clears its gist state", () => {
    for (const status of ["waiting_pdf", "failed", "held", "queued", "released"]) {
      assert.deepEqual(notPaperFields({ ingest_status: "ready", kind: "paper", gist_status: status }), {
        kind: "essay",
        gist_status: null,
        gist_note: null,
        paper_text: null,
      });
    }
  });

  it("leaves a paper with a gist, an essay or a stub alone", () => {
    assert.equal(notPaperFields({ ingest_status: "ready", kind: "paper", gist_status: "done" }), null);
    assert.equal(notPaperFields({ ingest_status: "ready", kind: "essay", gist_status: null }), null);
    assert.equal(notPaperFields({ ingest_status: "held", kind: "paper", gist_status: null }), null);
    assert.equal(notPaperFields(null), null);
  });
});
