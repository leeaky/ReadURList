"use client";

import Link from "next/link";
import { ItemCard } from "./ItemCard";
import { useFilters } from "./AppFrame";
import { allHref, kindLabel, matchesKind, type Kind } from "@/lib/effort";
import { filterItems, type FilterStatus } from "@/lib/filters";
import type { ItemRow } from "@/lib/supabase";

const STATUS_LINKS: { status: FilterStatus; label: string }[] = [
  { status: null, label: "All" },
  { status: "unread", label: "Unread" },
  { status: "stale", label: "Stale 14+" },
  { status: "read", label: "Read" },
  { status: "skipped", label: "Skipped" },
];

const KIND_LINKS: { kind: Kind | null; label: string }[] = [
  { kind: null, label: "Papers and essays" },
  { kind: "paper", label: "Paper" },
  { kind: "essay", label: "Essay" },
];

function statusLabel(status: FilterStatus): string {
  if (status === "unread") return "Unread";
  if (status === "read") return "Read";
  if (status === "skipped") return "Skipped";
  if (status === "stale") return "Stale 14+";
  return "";
}

export function AllList({
  items,
  subjects,
  kind,
}: {
  items: ItemRow[];
  subjects: string[];
  kind: Kind | null;
}) {
  const filters = useFilters();
  const visible = filterItems(items, filters).filter((item) => matchesKind(item, kind));

  return (
    <>
      <div className="page-heading">
        <h1 className="page-title">All</h1>
        <div className="page-heading-meta">
          <span className="article-count text-muted">
            {visible.length} articles
            {filters.status ? ` · ${statusLabel(filters.status)}` : ""}
            {kind ? ` · ${kind === "paper" ? "Paper" : "Essay"}` : ""}
          </span>
          <Link href="/organize" className="btn btn-secondary">
            Organize
          </Link>
        </div>
      </div>
      <div className="status-chips" aria-label="Library filters">
        {STATUS_LINKS.map((link) => (
          <Link
            key={link.label}
            href={allHref(link.status, kind)}
            className={filters.status === link.status ? "tag tag-accent" : "tag tag-outline"}
            aria-current={filters.status === link.status ? "page" : undefined}
          >
            {link.label}
          </Link>
        ))}
      </div>
      <div className="status-chips" aria-label="Paper or essay">
        {KIND_LINKS.map((link) => (
          <Link
            key={link.label}
            href={allHref(filters.status ?? null, link.kind)}
            className={kind === link.kind ? "tag tag-accent" : "tag tag-outline"}
            aria-current={kind === link.kind ? "true" : undefined}
          >
            {link.label}
          </Link>
        ))}
      </div>
      {visible.length === 0 ? (
        <p className="empty">No articles match your filters.</p>
      ) : (
        <div className="article-list article-list--all">
          {visible.map((item) => (
            <ItemCard
              key={item.id}
              item={item}
              readTime={kindLabel(item)}
              subjects={subjects}
            />
          ))}
        </div>
      )}
    </>
  );
}
