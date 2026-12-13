import Link from "next/link";
import { notFound } from "next/navigation";
import { AfterRead } from "@/components/AfterRead";
import { AppFrame } from "@/components/AppFrame";
import { laterLabel } from "@/lib/after-read";
import { kindLabel } from "@/lib/effort";
import { gistSections, paperReason } from "@/lib/gist";
import { supabaseAdmin } from "@/lib/supabase";

export const dynamic = "force-dynamic";

// A paper's gist (build map stage 14): the problem, the idea, what it builds on or
// challenges, why it matters, and the paper's own link.
export default async function GistPage({ params }: { params: Promise<{ id: string }> }) {
  const id = Number((await params).id);
  if (!Number.isInteger(id) || id <= 0) {
    notFound();
  }
  const { data: item, error } = await supabaseAdmin()
    .from("items")
    .select(
      "id, url, title, kind, pdf_url, gist, gist_status, gist_note, ingest_status, read_at, skipped_at, later_at, takeaways(takeaway)",
    )
    .eq("id", id)
    .maybeSingle();
  if (error) {
    throw new Error(error.message);
  }
  if (!item || item.kind !== "paper") {
    notFound();
  }
  const sections = item.gist_status === "done" ? gistSections(item.gist) : [];
  const later = laterLabel(item);

  return (
    <AppFrame current="/gist" showSidebar={false} facetItems={[]}>
      <h1 className="page-title">{item.title || item.url}</h1>
      <p className="page-blurb text-muted">
        {kindLabel(item)} ·{later ? ` ${later} ·` : ""}{" "}
        <a href={item.url} target="_blank" rel="noopener noreferrer">
          Open the paper
        </a>
      </p>
      {sections.length === 0 ? (
        <p className="empty">
          No gist yet. {paperReason(item) || "It is written at the next daily run."}{" "}
          <Link href="/unfetched">Open Unfetched</Link>
        </p>
      ) : (
        <div className="gist">
          {sections.map((section) => (
            <section key={section.heading} className="gist-part">
              <h2 className="today-heading">{section.heading}</h2>
              {section.text.split(/\n\s*\n/).map((para, n) => (
                <p key={n}>{para}</p>
              ))}
            </section>
          ))}
        </div>
      )}
      {item.ingest_status === "ready" ? (
        <section className="today-section" aria-label="After the gist">
          <h2 className="today-heading">{item.read_at ? "Done" : "What next?"}</h2>
          <AfterRead item={item} />
        </section>
      ) : null}
    </AppFrame>
  );
}
