// Effort label (build map stage 4), same rule as the worker's
// src/readurlist/effort.py: about 230 words a minute; short is under 15 minutes.
import type { FilterStatus } from "./filters.ts";

export const WORDS_PER_MINUTE = 230;
const SHORT_UNDER_MINUTES = 15;

type Length = "short" | "long";

export function readingMinutes(words: number): number {
  return Math.max(1, Math.round(words / WORDS_PER_MINUTE));
}

export function effortOf(words: number | null | undefined): Length | null {
  if (words == null) return null;
  return words / WORDS_PER_MINUTE < SHORT_UNDER_MINUTES ? "short" : "long";
}

export function effortLabel(words: number | null | undefined): string | null {
  const effort = effortOf(words);
  if (effort == null || words == null) return null;
  return `${effort === "short" ? "Short" : "Long"} · ${readingMinutes(words)} min`;
}

// Stage 14: every item is a paper or an essay. A paper is read through its gist,
// which the day's budget counts as 15 minutes; an essay by its reading time, at least 15.
export type Kind = "paper" | "essay";
export const GIST_MINUTES = 15;

export function kindLabel(item: {
  kind?: string | null;
  gist_status?: string | null;
  word_count?: number | null;
}): string {
  if (item.kind === "paper") {
    return item.gist_status === "done" ? `Paper · gist ${GIST_MINUTES} min` : "Paper · gist waiting";
  }
  return item.word_count == null ? "Essay" : `Essay · ${readingMinutes(item.word_count)} min`;
}

/** What an item costs the daily budget: its reading time, at least 15 minutes; a gist is 15. */
export function pickMinutes(item: { kind?: string | null; word_count?: number | null }): number {
  if (item.kind === "paper" || item.word_count == null) return GIST_MINUTES;
  return Math.max(GIST_MINUTES, readingMinutes(item.word_count));
}

/** '38 of 60 minutes', or null when there's no list or no budget (paused). */
export function plannedLine(
  items: Array<Parameters<typeof pickMinutes>[0]>,
  budgetMinutes: number | null,
): string | null {
  if (budgetMinutes == null || items.length === 0) return null;
  return `${items.reduce((sum, item) => sum + pickMinutes(item), 0)} of ${budgetMinutes} minutes`;
}

// An item saved before stage 14 and not yet marked counts as an essay.
export function matchesKind(item: { kind?: string | null }, kind: Kind | null): boolean {
  if (kind == null) return true;
  return (item.kind === "paper" ? "paper" : "essay") === kind;
}

export function kindFromParam(value: string | undefined): Kind | null {
  return value === "paper" || value === "essay" ? value : null;
}

export function kindCount(n: number, kind: Kind | null): string {
  const [one, many] = kind === "paper" ? ["paper", "papers"] : kind === "essay" ? ["essay", "essays"] : ["article", "articles"];
  return `${n} ${n === 1 ? one : many}`;
}

export function allHref(status: FilterStatus, kind: Kind | null): string {
  const params = new URLSearchParams();
  if (status) params.set("status", status);
  if (kind) params.set("kind", kind);
  const query = params.toString();
  return query ? `/all?${query}` : "/all";
}
