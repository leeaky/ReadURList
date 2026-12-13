export type FilterableItem = {
  title: string;
  snapshot: string;
  subject: string;
  topics: string[] | null;
  keywords?: string[] | null;
  takeaways?: { takeaway: string } | Array<{ takeaway: string }> | null;
  gist?: unknown;
  url?: string;
  read_at?: string | null;
  skipped_at?: string | null;
  created_at?: string | null;
  later_at?: string | null;
  restored_at?: string | null;
};

export type FilterStatus = "unread" | "read" | "skipped" | "letgo" | null;

// A let-go suggestion: unread this many calendar months after saving, or after the last Later or Keep.
export const LET_GO_MONTHS = 3;

export type FilterState = {
  search: string;
  selectedSubjects: string[];
  selectedTags: string[];
  status?: FilterStatus;
  matchUrl?: boolean;
  now?: Date;
};

export function isQueueItem(item: {
  read_at?: string | null;
  skipped_at?: string | null;
}): boolean {
  return !item.read_at && !item.skipped_at;
}

function addMonthsUtc(date: Date, months: number): Date {
  const out = new Date(date.getTime());
  const day = out.getUTCDate();
  out.setUTCDate(1);
  out.setUTCMonth(out.getUTCMonth() + months);
  const last = new Date(Date.UTC(out.getUTCFullYear(), out.getUTCMonth() + 1, 0)).getUTCDate();
  out.setUTCDate(Math.min(day, last)); // 30 Nov + 3 months is 28 Feb
  return out;
}

export function isLetGoSuggestion(
  item: {
    created_at?: string | null;
    later_at?: string | null;
    restored_at?: string | null;
    read_at?: string | null;
    skipped_at?: string | null;
  },
  now: Date = new Date(),
  months: number = LET_GO_MONTHS,
): boolean {
  if (!isQueueItem(item) || !item.created_at) {
    return false;
  }
  let start = new Date(item.created_at);
  if (Number.isNaN(start.getTime())) {
    return false;
  }
  // The clock restarts at the latest of Later, Keep and Restore from Skipped.
  for (const stamp of [item.later_at, item.restored_at]) {
    const date = stamp ? new Date(stamp) : null;
    if (date && date.getTime() > start.getTime()) {
      start = date;
    }
  }
  return now.getTime() >= addMonthsUtc(start, months).getTime();
}

// Plain-text search of the stored words (not the fetched article text, R-0003). Local, not
// imported from after-read/gist: tests run these files with a ".ts" import path that tsc refuses.
function searchWords(item: FilterableItem): string[] {
  const row = Array.isArray(item.takeaways) ? item.takeaways[0] : item.takeaways;
  const gist = item.gist && typeof item.gist === "object" ? (item.gist as Record<string, unknown>) : {};
  const parts = ["problem", "idea", "builds_on", "why_it_matters"].map((key) => gist[key]);
  return [row?.takeaway ?? "", ...parts.filter((text): text is string => typeof text === "string")];
}

export function itemMatchesFilter(item: FilterableItem, state: FilterState): boolean {
  const q = state.search.trim().toLowerCase();
  if (q) {
    const hay = [
      item.title,
      item.snapshot,
      item.subject,
      ...(item.topics ?? []),
      ...(item.keywords ?? []),
      ...searchWords(item),
      ...(state.matchUrl ? [item.url ?? ""] : []),
    ]
      .join("\n")
      .toLowerCase();
    if (!hay.includes(q)) {
      return false;
    }
  }

  if (state.selectedSubjects.length > 0 && !state.selectedSubjects.includes(item.subject)) {
    return false;
  }

  if (state.selectedTags.length > 0) {
    const topics = item.topics ?? [];
    if (!state.selectedTags.some((tag) => topics.includes(tag))) {
      return false;
    }
  }

  if (state.status === "unread" && !isQueueItem(item)) {
    return false;
  }
  if (state.status === "read" && !item.read_at) {
    return false;
  }
  if (state.status === "skipped" && (!item.skipped_at || item.read_at)) {
    return false;
  }
  if (state.status === "letgo" && !isLetGoSuggestion(item, state.now ?? new Date())) {
    return false;
  }

  return true;
}

export function filterItems<T extends FilterableItem>(items: T[], state: FilterState): T[] {
  return items.filter((item) => itemMatchesFilter(item, state));
}

export function subjectsFromItems(
  items: Array<{ subject: string }>,
): { name: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const item of items) {
    const name = item.subject.trim();
    if (!name) continue;
    counts.set(name, (counts.get(name) || 0) + 1);
  }
  return [...counts.entries()]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

export function uniqueTopics(topics: string[] | null): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const tag of topics ?? []) {
    const name = tag.trim();
    if (!name) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(name);
  }
  return out;
}

export function tagsFromItems(
  items: Array<{ topics: string[] | null }>,
  limit?: number,
): { tag: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const item of items) {
    for (const tag of uniqueTopics(item.topics)) {
      counts.set(tag, (counts.get(tag) || 0) + 1);
    }
  }
  const sorted = [...counts.entries()]
    .map(([tag, count]) => ({ tag, count }))
    .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag));
  return limit == null ? sorted : sorted.slice(0, limit);
}

export function facetItemsFromPicks<T extends { subject: string; topics: string[] | null }>(
  picks: Array<{ item: T }>,
): T[] {
  return picks.map((pick) => pick.item);
}

export function itemsMatchingSubjects<T extends { subject: string }>(
  items: T[],
  selectedSubjects: string[],
): T[] {
  if (selectedSubjects.length === 0) {
    return items;
  }
  return items.filter((item) => selectedSubjects.includes(item.subject));
}

export function tagsInSelectedSubjects(
  items: Array<{ subject: string; topics: string[] | null }>,
  selectedSubjects: string[],
): { tag: string; count: number }[] {
  return tagsFromItems(itemsMatchingSubjects(items, selectedSubjects));
}
