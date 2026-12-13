import Link from "next/link";
import { AppFrame } from "@/components/AppFrame";
import { fetchTakeaways } from "@/lib/fetch-takeaways";
import { takeawaysForTopic } from "@/lib/topics";

export const dynamic = "force-dynamic";

export default async function TopicPage({ params }: { params: Promise<{ name: string }> }) {
  const raw = (await params).name;
  let name = raw;
  try {
    name = decodeURIComponent(raw);
  } catch {
    // A malformed link: show it as typed.
  }
  const rows = takeawaysForTopic(await fetchTakeaways(), name);
  return (
    <AppFrame current="/topics" showSidebar={false} facetItems={[]} showSearch={false}>
      <p className="page-blurb">
        <Link href="/topics">All topics</Link>
      </p>
      <h1 className="page-title topic-page-title">{name}</h1>
      {rows.length === 0 ? (
        <p className="empty">
          No takeaways under this topic yet. <Link href="/topics">All topics</Link>
        </p>
      ) : (
        <ul className="topic-takes">
          {rows.map((row) => (
            <li key={row.item_id} className="topic-take">
              <p className="topic-take-text">{row.takeaway}</p>
              <p className="topic-take-meta">
                {row.items ? (
                  <a href={row.items.url} target="_blank" rel="noopener noreferrer">
                    {row.items.title || row.items.url}
                  </a>
                ) : (
                  "Item removed"
                )}{" "}
                <span className="text-muted">· {row.created_at.slice(0, 10)}</span>
              </p>
            </li>
          ))}
        </ul>
      )}
    </AppFrame>
  );
}
