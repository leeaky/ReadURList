"use client";

import { useActionState, useEffect, useState, useTransition } from "react";
import {
  editTakeaway,
  finishItem,
  laterItem,
  recordGoDeeper,
  type AfterReadState,
} from "@/app/actions";
import { claudeUrl, deeperPrompt, takeawayOf } from "@/lib/after-read";
import type { ItemRow } from "@/lib/supabase";

const INITIAL: AfterReadState = { ok: true, done: false };

type AfterReadItem = Pick<ItemRow, "id" | "title" | "url" | "kind" | "read_at" | "skipped_at" | "takeaways">;

/** After a read (build map stage 15): Done with a takeaway, Go deeper with Claude, or Later.
 * On the cards in Today and All, and on a paper's gist page. */
export function AfterRead({ item }: { item: AfterReadItem }) {
  const read = Boolean(item.read_at);
  const inQueue = !read && !item.skipped_at;
  const takeaway = takeawayOf(item);
  const [mode, setMode] = useState<"idle" | "done" | "edit">("idle");
  const [note, setNote] = useState("");
  const [, startTransition] = useTransition();
  const [withState, withAction, withPending] = useActionState(finishItem.bind(null, item.id, true), INITIAL);
  const [withoutState, withoutAction, withoutPending] = useActionState(
    finishItem.bind(null, item.id, false),
    INITIAL,
  );
  const [editState, editAction, editPending] = useActionState(editTakeaway.bind(null, item.id), INITIAL);
  async function later() {
    await laterItem(item.id);
    setNote("Later: it stays in your pile and can come back on another day.");
  }
  const prompt = deeperPrompt(item);
  const pending = withPending || withoutPending || editPending;

  useEffect(() => {
    if ([withState, withoutState, editState].some((state) => state.ok && state.done)) {
      setMode("idle");
    }
  }, [withState, withoutState, editState]);

  function goDeeper() {
    navigator.clipboard?.writeText(prompt).catch(() => {});
    setNote(
      "Claude opened in a new tab (the prompt is copied too, in case the box is empty). Come back and press Done to keep the takeaway.",
    );
    startTransition(() => recordGoDeeper(item.id));
  }

  if (mode !== "idle") {
    const editing = mode === "edit";
    const errors = (editing ? [editState] : [withState, withoutState]).filter((state) => !state.ok);
    return (
      <form action={editing ? editAction : withAction} className="paste-form takeaway-form">
        <div className="field">
          <label htmlFor={`takeaway-${item.id}`}>{editing ? "Your takeaway" : "Your takeaway (optional)"}</label>
          <p className="text-muted field-hint">
            One to three lines: what changed in your view, or the idea and where it fits.
          </p>
          <textarea
            id={`takeaway-${item.id}`}
            className="input"
            name="takeaway"
            rows={3}
            defaultValue={editing ? takeaway ?? "" : ""}
            autoFocus
          />
        </div>
        <div className="article-actions">
          <button type="submit" className="btn btn-primary" disabled={pending}>
            {editing ? (editPending ? "Saving…" : "Save") : withPending ? "Saving…" : "Save and mark done"}
          </button>
          {editing ? null : (
            <button type="submit" formAction={withoutAction} className="btn btn-ghost btn-small" disabled={pending}>
              {withoutPending ? "Marking…" : "Done without a takeaway"}
            </button>
          )}
          <button type="button" className="btn btn-secondary" onClick={() => setMode("idle")} disabled={pending}>
            Cancel
          </button>
          {errors.map((state, n) =>
            state.ok ? null : (
              <p key={n} className="error" role="alert" aria-live="polite">
                {state.error}
              </p>
            ),
          )}
        </div>
      </form>
    );
  }

  if (read) {
    return (
      <div className="takeaway">
        {takeaway ? (
          <p className="takeaway-text">
            <span className="text-muted">Takeaway: </span>
            {takeaway}
          </p>
        ) : null}
        <div className="article-actions">
          <button type="button" className="btn btn-secondary" onClick={() => setMode("edit")}>
            {takeaway ? "Edit takeaway" : "Add a takeaway"}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="article-actions">
      <button type="button" className="btn btn-primary" onClick={() => setMode("done")}>
        Done
      </button>
      <a
        className="btn btn-secondary"
        href={claudeUrl(prompt)}
        target="_blank"
        rel="noopener noreferrer"
        onClick={goDeeper}
      >
        Go deeper
      </a>
      {inQueue ? (
        <form action={later}>
          <button type="submit" className="btn btn-secondary">
            Later
          </button>
        </form>
      ) : null}
      <p className="text-muted" role="status">
        {note}
      </p>
    </div>
  );
}
