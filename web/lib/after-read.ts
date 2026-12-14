import { kindOf } from "./effort.ts";
// After a read (build map stage 15): Done with a takeaway, Go deeper with Claude, or Later.

export const TAKEAWAY_MAX = 1000;

export function parseTakeaway(
  raw: string,
  empty = "Write a takeaway, or press Done without a takeaway.",
): { ok: true; takeaway: string } | { ok: false; error: string } {
  const takeaway = raw.replace(/\r\n?/g, "\n").trim();
  if (!takeaway) {
    return { ok: false, error: empty };
  }
  if (takeaway.length > TAKEAWAY_MAX) {
    return { ok: false, error: `Keep the takeaway under ${TAKEAWAY_MAX} characters: one to three lines.` };
  }
  return { ok: true, takeaway };
}

/** The plain shape (item, topics, takeaway, date, kind), so takeaways can move to a shared store later. */
export function takeawayRow(
  item: { id: number; topics: string[] | null; kind: string | null },
  takeaway: string,
  now: Date,
) {
  return {
    item_id: item.id,
    takeaway,
    topics: item.topics ?? [],
    kind: kindOf(item),
    updated_at: now.toISOString(),
  };
}

type Embedded = { takeaway: string } | Array<{ takeaway: string }> | null | undefined;

export function takeawayOf(item: { takeaways?: Embedded }): string | null {
  const value = item.takeaways;
  const row = Array.isArray(value) ? value[0] : value;
  return row?.takeaway ?? null;
}

export function deeperPrompt(item: { title: string; url: string; kind?: string | null }): string {
  const what = item.kind === "paper" ? "paper" : "piece";
  // The title is page text: one line, and short enough for the link to open.
  const clean = item.title.replace(/\s+/g, " ").trim();
  const title = clean.length > 200 ? `${clean.slice(0, 200)}…` : clean;
  const named = title ? `"${title}" (${item.url})` : item.url;
  return [
    `I'd like to go deeper into this ${what}: ${named}`,
    "",
    "Read it, then walk me through the main idea and where it fits, and let me test my understanding by talking it through.",
    "When we're done, draft a takeaway for me: one to three lines on what changed in my view, or the idea and where it fits.",
  ].join("\n");
}

export function claudeUrl(prompt: string): string {
  return `https://claude.ai/new?q=${encodeURIComponent(prompt)}`;
}

export function laterLabel(item: { later_at?: string | null; read_at?: string | null }): string | null {
  if (!item.later_at || item.read_at) return null;
  return `Later ${item.later_at.slice(0, 10)}`;
}
