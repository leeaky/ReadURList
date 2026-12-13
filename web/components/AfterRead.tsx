"use client";

import { useActionState, useEffect, useRef, useState, useTransition } from "react";
import {
  editTakeaway,
  finishItem,
  laterItem,
  recordGoDeeper,
  type AfterReadState,
} from "@/app/actions";
import { claudeUrl, deeperPrompt, takeawayOf, TAKEAWAY_MAX } from "@/lib/after-read";
import type { ItemRow } from "@/lib/supabase";

const INITIAL: AfterReadState = { ok: true, done: false };

type AfterReadItem = Pick<ItemRow, "id" | "title" | "url" | "kind" | "read_at" | "skipped_at" | "takeaways">;

/** After a read (build map stage 15): Done with a takeaway, Go deeper with Claude, or Later.
 * On the cards in Today and All, and on a paper's gist page. `onOpenChange` tells a card
 * when the takeaway box is open, so it can hide its other buttons meanwhile. */
export function AfterRead({
  item,
  onOpenChange,
}: {
  item: AfterReadItem;
  onOpenChange?: (open: boolean) => void;
}) {
  const read = Boolean(item.read_at);
  const inQueue = !read && !item.skipped_at;
  const takeaway = takeawayOf(item);
  const [mode, setMode] = useState<"idle" | "done" | "edit">("idle");
  const [text, setText] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const [note, setNote] = useState("");
  const rootRef = useRef<HTMLDivElement>(null);
  const [, startTransition] = useTransition();
  const [withState, withAction, withPending] = useActionState(finishItem.bind(null, item.id, true), INITIAL);
  const [withoutState, withoutAction, withoutPending] = useActionState(
    finishItem.bind(null, item.id, false),
    INITIAL,
  );
  const [editState, editAction, editPending] = useActionState(editTakeaway.bind(null, item.id), INITIAL);
  const prompt = deeperPrompt(item);
  const pending = withPending || withoutPending || editPending;

  function open(next: "done" | "edit") {
    // An item marked unread again still has its takeaway: start from it.
    setText(takeaway ?? "");
    setSubmitted(false);
    setMode(next);
    onOpenChange?.(true);
  }

  function close() {
    setMode("idle");
    onOpenChange?.(false);
  }

  useEffect(() => {
    if ([withState, withoutState, editState].some((state) => state.ok && state.done)) {
      close();
      // Keep keyboard focus on the card instead of dropping it to the page.
      requestAnimationFrame(() => rootRef.current?.querySelector<HTMLElement>("button, a")?.focus());
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [withState, withoutState, editState]);

  async function later() {
    await laterItem(item.id);
    setNote("Later: it stays in your pile and can come back on another day.");
  }

  function goDeeper() {
    const opening = "Claude is opening in a new tab.";
    const copied = navigator.clipboard?.writeText(prompt) ?? Promise.reject(new Error("no clipboard"));
    copied.then(
      () =>
        setNote(`${opening} If the question isn't filled in, paste it: the prompt is copied. Come back and press Done to keep the takeaway.`),
      () =>
        setNote(`${opening} The prompt couldn't be copied; if the question isn't filled in, ask about this item's title and link. Come back and press Done to keep the takeaway.`),
    );
    startTransition(() => recordGoDeeper(item.id));
  }

  if (mode !== "idle") {
    const editing = mode === "edit";
    const errors = submitted ? (editing ? [editState] : [withState, withoutState]).filter((state) => !state.ok) : [];
    return (
      <div ref={rootRef}>
        <form
          action={editing ? editAction : withAction}
          onSubmit={() => setSubmitted(true)}
          className="paste-form takeaway-form"
        >
          <div className="field">
            <label htmlFor={`takeaway-${item.id}`}>Your takeaway</label>
            <p className="text-muted field-hint">
              One to three lines: what changed in your view, or the idea and where it fits.
            </p>
            <textarea
              id={`takeaway-${item.id}`}
              className="input"
              name="takeaway"
              rows={3}
              maxLength={TAKEAWAY_MAX}
              value={text}
              onChange={(event) => setText(event.target.value)}
              autoFocus
            />
          </div>
          <div className="article-actions">
            <button type="submit" className="btn btn-primary" disabled={pending}>
              {editing ? (editPending ? "Saving…" : "Save") : withPending ? "Saving…" : "Save and mark done"}
            </button>
            {editing ? null : (
              <button
                type="submit"
                formAction={withoutAction}
                className="btn btn-ghost btn-small"
                disabled={pending}
              >
                {withoutPending ? "Marking…" : "Done without a takeaway"}
              </button>
            )}
            <button type="button" className="btn btn-secondary" onClick={close} disabled={pending}>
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
      </div>
    );
  }

  if (read) {
    return (
      <div className="takeaway" ref={rootRef}>
        {takeaway ? (
          <p className="takeaway-text">
            <span className="text-muted">Takeaway: </span>
            {takeaway}
          </p>
        ) : null}
        <div className="article-actions">
          <button type="button" className="btn btn-secondary" onClick={() => open("edit")}>
            {takeaway ? "Edit takeaway" : "Add a takeaway"}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div ref={rootRef}>
      <div className="article-actions">
        <button type="button" className="btn btn-primary" onClick={() => open("done")}>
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
          <button type="button" className="btn btn-secondary" onClick={later}>
            Later
          </button>
        ) : null}
      </div>
      <p className="text-muted article-note" role="status">
        {note}
      </p>
    </div>
  );
}
