// Takeaways by topic (build map stage 16). A takeaway is listed under each of its topics.

export type TopicTakeaway = {
  item_id: number;
  takeaway: string;
  topics: string[] | null;
  created_at: string;
  items: { title: string; url: string } | null;
};

/** A takeaway's topics without blanks or repeats (compared ignoring case; first spelling wins). */
function topicsOf(row: TopicTakeaway): string[] {
  const seen = new Map<string, string>();
  for (const topic of row.topics ?? []) {
    const name = topic.trim();
    if (name && !seen.has(name.toLowerCase())) seen.set(name.toLowerCase(), name);
  }
  return [...seen.values()];
}

export function topicsWithTakeaways(rows: TopicTakeaway[]): { name: string; count: number }[] {
  const counts = new Map<string, { name: string; count: number }>();
  for (const row of rows) {
    for (const name of topicsOf(row)) {
      const entry = counts.get(name.toLowerCase());
      if (entry) entry.count += 1;
      else counts.set(name.toLowerCase(), { name: name.toLowerCase(), count: 1 });
    }
  }
  return [...counts.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

export function takeawaysForTopic(rows: TopicTakeaway[], topic: string): TopicTakeaway[] {
  const key = topic.trim().toLowerCase();
  return rows
    .filter((row) => topicsOf(row).some((name) => name.toLowerCase() === key))
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
}

export function topicPath(name: string): string {
  return `/topics/${encodeURIComponent(name)}`;
}
