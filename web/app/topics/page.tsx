import Link from "next/link";
import { AppFrame } from "@/components/AppFrame";
import { fetchTakeaways } from "@/lib/fetch-takeaways";
import { topicPath, topicsWithTakeaways } from "@/lib/topics";

export const dynamic = "force-dynamic";

export default async function TopicsPage() {
  const topics = topicsWithTakeaways(await fetchTakeaways());
  return (
    <AppFrame current="/topics" showSidebar={false} facetItems={[]} showSearch={false}>
      <h1 className="page-title">Topics</h1>
      <p className="page-blurb text-muted">What you took from past reads, by topic.</p>
      {topics.length === 0 ? (
        <p className="empty">
          No takeaways yet. Press Done on something you read and write what you took from it.{" "}
          <Link href="/">Open Today</Link>
        </p>
      ) : (
        <ul className="topic-index">
          {topics.map((topic) => (
            <li key={topic.name}>
              <Link href={topicPath(topic.name)} className="topic-link">
                <span>{topic.name}</span>
                <span className="topic-link-count">{topic.count}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </AppFrame>
  );
}
