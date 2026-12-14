"use client";

import { useActionState, useRef, useState } from "react";
import {
  nextForPaper,
  releaseAllHeldPapers,
  uploadPaperPdf,
  type PaperState,
  type ReleaseAllState,
} from "@/app/actions";
import { paperReason, releaseAllWords } from "@/lib/gist";
import { sendWithPdfText } from "@/lib/pdf-upload";
import type { ItemRow } from "@/lib/supabase";
import { KindSwitch } from "./KindSwitch";

const INITIAL: PaperState = { ok: true, done: false };

function Errors({ states }: { states: PaperState[] }) {
  return (
    <>
      {states.map((state, n) =>
        state.ok ? null : (
          <p key={n} className="error" role="alert" aria-live="polite">
            {state.error}
          </p>
        ),
      )}
    </>
  );
}

/** A paper waiting for its gist (stage 14 (e), (f)): why, and what you can do. */
export function PaperCard({ item }: { item: ItemRow }) {
  const status = item.gist_status ?? "";
  const canUpload = status === "waiting_pdf" || status === "failed";
  const fileRef = useRef<HTMLInputElement>(null);
  const [pdfName, setPdfName] = useState("");
  const [uploadState, uploadAction, uploadPending] = useActionState(
    async (previous: PaperState, formData: FormData) => {
      const result = await sendWithPdfText(formData, (data) => uploadPaperPdf(item.id, previous, data));
      // The form is reset after each send, so the file has to be chosen again.
      if (!result.ok) setPdfName("");
      return result;
    },
    INITIAL,
  );
  const [retryState, retryAction, retryPending] = useActionState(
    nextForPaper.bind(null, item.id, "retry"),
    INITIAL,
  );
  const [releaseState, releaseAction, releasePending] = useActionState(
    nextForPaper.bind(null, item.id, "release"),
    INITIAL,
  );

  return (
    <article id={`item-${item.id}`} className="article-card is-needs">
      <div className="article-header-main">
        <div className="article-meta-row">
          <span className="tag tag-outline">Paper</span>
        </div>
        <div className="article-title">{item.title.trim() || item.url}</div>
        <a className="article-url" href={item.url} target="_blank" rel="noopener noreferrer">
          {item.url}
        </a>
        <p className="article-note text-muted">{paperReason(item)}</p>
        <div className="article-date text-muted">Added {(item.created_at || "").slice(0, 10)}</div>
      </div>
      <KindSwitch item={item} />
      <div className="article-actions">
        {status === "failed" ? (
          <form action={retryAction}>
            <button type="submit" className="btn btn-primary" disabled={retryPending}>
              {retryPending ? "Retrying…" : "Retry"}
            </button>
          </form>
        ) : null}
        {status === "held" ? (
          <form action={releaseAction}>
            <button type="submit" className="btn btn-primary" disabled={releasePending}>
              {releasePending ? "Releasing…" : "Release"}
            </button>
          </form>
        ) : null}
        {canUpload ? (
          <form action={uploadAction} className="article-actions">
            {status === "failed" ? <span className="text-muted">or upload the PDF:</span> : null}
            <input
              ref={fileRef}
              className="visually-hidden"
              type="file"
              name="pdf"
              accept="application/pdf"
              aria-label="Paper PDF"
              tabIndex={-1}
              onChange={(event) => setPdfName(event.target.files?.[0]?.name ?? "")}
            />
            <button type="button" className="btn btn-secondary" onClick={() => fileRef.current?.click()}>
              {pdfName || "Choose PDF"}
            </button>
            {pdfName ? (
              <button type="submit" className="btn btn-primary" disabled={uploadPending}>
                {uploadPending ? "Reading and saving…" : "Upload PDF"}
              </button>
            ) : null}
          </form>
        ) : null}
        <Errors states={[uploadPending ? INITIAL : uploadState, retryState, releaseState]} />
      </div>
    </article>
  );
}

const RELEASE_ALL_INITIAL: ReleaseAllState = { ok: true, released: null };

/** "Release all" (stage 14 warranty): the held papers shown, with a second click to confirm.
 * With a search on, only the ones that match (owner, 2026-12-11). */
export function ReleaseAllHeld({ ids, searched }: { ids: number[]; searched: boolean }) {
  const count = ids.length;
  const words = releaseAllWords(count, searched);
  const [asking, setAsking] = useState(false);
  const openRef = useRef<HTMLButtonElement>(null);
  const [state, action, pending] = useActionState(releaseAllHeldPapers.bind(null, ids), RELEASE_ALL_INITIAL);
  const released = state.ok && state.released !== null ? state.released : null;
  if (count < 2 && released === null) {
    return null; // one held paper has its own Release
  }
  return (
    <div className="article-actions">
      {count >= 2 ? (
        asking ? (
          <form action={action} style={{ display: "contents" }}>
            <span>{words.ask}</span>
            <button type="submit" className="btn btn-primary" disabled={pending} autoFocus>
              {pending ? "Releasing…" : `Release ${count}`}
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              disabled={pending}
              onClick={() => {
                setAsking(false);
                requestAnimationFrame(() => openRef.current?.focus());
              }}
            >
              Cancel
            </button>
          </form>
        ) : (
          <button ref={openRef} type="button" className="btn btn-secondary" onClick={() => setAsking(true)}>
            {words.button}
          </button>
        )
      ) : null}
      <p className="text-muted" role="status">
        {released !== null
          ? `${released} ${released === 1 ? "paper" : "papers"} released. Their gists are written at the next daily run.`
          : ""}
      </p>
      {state.ok ? null : (
        <p className="error" role="alert">
          {state.error}
        </p>
      )}
    </div>
  );
}
