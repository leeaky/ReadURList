import { supabaseAdmin } from "@/lib/supabase";
import type { TopicTakeaway } from "@/lib/topics";

export async function fetchTakeaways(): Promise<TopicTakeaway[]> {
  const { data, error } = await supabaseAdmin()
    .from("takeaways")
    .select("item_id, takeaway, topics, created_at, items(title, url)")
    .order("created_at", { ascending: false })
    .limit(5000);
  if (error) {
    throw new Error(error.message);
  }
  return ((data || []) as unknown as Array<Omit<TopicTakeaway, "items"> & { items: unknown }>).map((row) => ({
    ...row,
    items: (Array.isArray(row.items) ? row.items[0] : row.items) as TopicTakeaway["items"],
  }));
}
