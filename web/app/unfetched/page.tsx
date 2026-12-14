import { AppFrame } from "@/components/AppFrame";
import { UnfetchedList } from "@/components/UnfetchedList";
import { supabaseAdmin, type ItemRow } from "@/lib/supabase";
import { GIST_WAITING } from "@/lib/gist";
import { UNFETCHED_STATUSES } from "@/lib/unfetched";

export const dynamic = "force-dynamic";

export default async function UnfetchedPage() {
  const db = supabaseAdmin();
  const [stubs, papers] = await Promise.all([
    db
      .from("items")
      .select(
        "id, url, title, snapshot, subject, topics, keywords, created_at, read_at, ingest_status, kind, extracted_text, note",
      )
      .in("ingest_status", UNFETCHED_STATUSES)
      .order("created_at", { ascending: false }),
    // Stage 14: saved papers waiting for their gist.
    db
      .from("items")
      .select(
        "id, url, title, snapshot, subject, topics, keywords, created_at, read_at, ingest_status, kind, pdf_url, gist_status, gist_note",
      )
      .eq("ingest_status", "ready")
      .eq("kind", "paper")
      .in("gist_status", GIST_WAITING)
      .order("created_at", { ascending: false }),
  ]);
  if (stubs.error || papers.error) {
    throw new Error((stubs.error || papers.error)!.message);
  }
  const items = [...(papers.data || []), ...(stubs.data || [])] as ItemRow[];

  return (
    <AppFrame current="/unfetched" showSidebar={false} facetItems={[]}>
      <h1 className="page-title">Unfetched</h1>
      <p className="page-blurb text-muted">
        Papers wait here for their PDF or their gist. Links saved from Telegram: paste the article text or attach a PDF so it can be summarized. Held pages looked like they try to instruct the AI: release one to have it read at the next daily run, or delete it.
      </p>
      <UnfetchedList items={items} />
    </AppFrame>
  );
}
