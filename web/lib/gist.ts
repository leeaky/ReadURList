// A paper's gist (build map stage 14): four parts, written by the worker.
import { kindOf, type Kind } from "./effort.ts";

const PARTS: Array<[key: string, heading: string]> = [
  ["problem", "The problem"],
  ["idea", "The idea"],
  ["builds_on", "What it builds on or challenges"],
  ["why_it_matters", "Why it matters"],
];

export function gistSections(gist: unknown): Array<{ heading: string; text: string }> {
  if (!gist || typeof gist !== "object") return [];
  const record = gist as Record<string, unknown>;
  const sections = PARTS.map(([key, heading]) => ({ heading, text: record[key] }));
  if (sections.some((s) => typeof s.text !== "string" || !s.text.trim())) return [];
  return sections.map((s) => ({ heading: s.heading, text: String(s.text) }));
}

/** A paper stays out of the day's list until its gist is written. */
export function onTodayList(item: { kind?: string | null; gist_status?: string | null }): boolean {
  return item.kind !== "paper" || item.gist_status === "done";
}

/** One tap on a card's Essay · Paper · Explore (stage 20); the worker's copy is set_kind. */
export function kindFields(
  row: {
    ingest_status?: string;
    kind?: string | null;
    pdf_url?: string | null;
    gist?: unknown;
    gist_status?: string | null;
  } | null,
  kind: Kind,
) {
  if (!row || row.ingest_status !== "ready" || kindOf(row) === kind) return null;
  if (kind === "paper") {
    // A kept gist is there at once; otherwise the worker writes one, or it waits for a PDF.
    const gist_status = row.gist ? "done" : row.pdf_url ? "queued" : "waiting_pdf";
    return { kind, gist_status, gist_note: null };
  }
  if (row.gist_status === "done" || !row.gist_status) return { kind };
  return { kind, gist_status: null, gist_note: null, paper_text: null };
}

/** Gist states that keep a paper on Unfetched (stage 14 (e), (f)). */
export const GIST_WAITING = ["waiting_pdf", "failed", "held", "queued", "released"];

export function isPaperWaiting(item: { kind?: string | null; gist_status?: string | null }): boolean {
  return item.kind === "paper" && GIST_WAITING.includes(item.gist_status ?? "");
}

export function paperReason(item: {
  gist_status?: string | null;
  gist_note?: string | null;
  pdf_url?: string | null;
}): string {
  switch (item.gist_status) {
    case "waiting_pdf":
      return item.pdf_url ? "PDF blocked: upload it" : "No PDF found: upload it";
    case "queued":
    case "released":
      return "Gist is written at the next daily run";
    case "failed": {
      const reason = (item.gist_note || "").replace(/^gist failed:\s*/, "");
      return reason ? `Gist failed: ${reason}. Retried at the next daily run.` : "Gist failed. Retried at the next daily run.";
    }
    case "held": {
      const signals = (item.gist_note || "").replace(/^held:\s*/, "");
      return `Held: ${signals || "looks like it instructs the AI"}. Release to write the gist anyway.`;
    }
    default:
      return item.gist_note || "";
  }
}

const NOT_WAITING_FOR_PDF = "This paper isn't waiting for its PDF.";

export function paperUploadGuard(
  row: { ingest_status?: string; kind?: string | null; gist_status?: string | null } | null,
): string | null {
  if (!row || row.ingest_status !== "ready" || row.kind !== "paper") return NOT_WAITING_FOR_PDF;
  return row.gist_status === "waiting_pdf" || row.gist_status === "failed" ? null : NOT_WAITING_FOR_PDF;
}

/** The upload's text waits for the worker, which writes the gist and then clears it. */
export function paperUploadFields(text: string) {
  return { paper_text: text, gist_status: "queued", gist_note: null };
}

/** Retry (a failed gist) and Release (a held paper): written at the next daily run. */
export function paperNext(
  action: "retry" | "release",
  row: { ingest_status?: string; kind?: string | null; gist_status?: string | null } | null,
): { gist_status: "queued" | "released" } | null {
  if (!row || row.ingest_status !== "ready" || row.kind !== "paper") return null;
  if (action === "retry" && row.gist_status === "failed") return { gist_status: "queued" };
  if (action === "release" && row.gist_status === "held") return { gist_status: "released" };
  return null;
}

/** A paper held by the tripwire: what "Release all" matches (stage 14 warranty). */
export const HELD_PAPER = { ingest_status: "ready", kind: "paper", gist_status: "held" } as const;

/** The held papers on Unfetched: "Release all" releases these and no others. */
export function heldPaperIds(
  items: Array<{ id: number; ingest_status?: string; kind?: string | null; gist_status?: string | null }>,
): number[] {
  return items
    .filter(
      (i) =>
        i.ingest_status === HELD_PAPER.ingest_status && i.kind === HELD_PAPER.kind && i.gist_status === HELD_PAPER.gist_status,
    )
    .map((i) => i.id);
}

/** Release all's words: with a search on, it releases only the held papers that match. */
export function releaseAllWords(count: number, searched: boolean): { button: string; ask: string } {
  const why = "They looked like they instruct the AI.";
  return searched
    ? { button: `Release ${count} held that match`, ask: `Write the gist of the ${count} held papers that match your search? ${why}` }
    : { button: `Release all ${count} held`, ask: `Write the gist of all ${count} held papers anyway? ${why}` };
}

/** "Not a paper" on Unfetched: back to an essay, into the day's list again. */
export function notPaperFields(
  row: { ingest_status?: string; kind?: string | null; gist_status?: string | null } | null,
) {
  if (!row || row.ingest_status !== "ready" || row.kind !== "paper") return null;
  if (!GIST_WAITING.includes(row.gist_status ?? "")) return null;
  return { kind: "essay", gist_status: null, gist_note: null, paper_text: null };
}
