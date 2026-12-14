"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import {
  itemEditGuard,
  keepFields,
  parseItemEdit,
  parseTopicList,
  sendToUnfetchedFields,
  sendToUnfetchedGuard,
  skipStateFields,
} from "@/lib/item-edit";
import {
  releaseHeldGuard,
  UNFETCHED_STATUSES,
  unfetchedDeleteGuard,
} from "@/lib/unfetched";
import {
  bulkAddTopics,
  bulkRemoveTopics,
  bulkSetSubject,
  changedRows,
  parseItemIds,
  parseTargetLabel,
  remapGuard,
  remapSubjects,
  remapTopics,
  withUniqueTopics,
  type OrganizeItem,
} from "@/lib/organize";
import {
  GIST_WAITING,
  HELD_PAPER,
  kindFields,
  notPaperFields,
  paperNext,
  paperUploadFields,
  paperUploadGuard,
} from "@/lib/gist";
import { parseTakeaway, takeawayRow } from "@/lib/after-read";
import { parseBudget } from "@/lib/budget";
import { KINDS, type Kind } from "@/lib/effort";
import { supabaseAdmin, type ItemRow } from "@/lib/supabase";

function revalidateCorpus() {
  revalidatePath("/");
  revalidatePath("/unread");
  revalidatePath("/topics");
  revalidatePath("/all");
  revalidatePath("/organize");
}

function asOrganize(
  rows: Array<Pick<ItemRow, "id" | "subject" | "topics" | "ingest_status">>,
): OrganizeItem[] {
  return rows.map((row) => ({
    id: row.id,
    subject: row.subject,
    topics: row.topics ?? [],
    ingest_status: row.ingest_status ?? "",
  }));
}

async function persistOrganizeRows(
  db: ReturnType<typeof supabaseAdmin>,
  rows: OrganizeItem[],
): Promise<string | null> {
  for (const row of rows) {
    const { error } = await db
      .from("items")
      .update({ subject: row.subject, topics: row.topics })
      .eq("id", row.id)
      .eq("ingest_status", "ready");
    if (error) {
      return "Could not save edits.";
    }
  }
  return null;
}

export async function setReadState(itemId: number, read: boolean) {
  const db = supabaseAdmin();
  const { error } = await db
    .from("items")
    .update({ read_at: read ? new Date().toISOString() : null })
    .eq("id", itemId);
  if (error) {
    throw new Error(error.message);
  }
  revalidateCorpus();
}

export async function setSkipState(itemId: number, skipped: boolean) {
  const db = supabaseAdmin();
  const { error } = await db
    .from("items")
    .update(skipStateFields(skipped, new Date()))
    .eq("id", itemId)
    .eq("ingest_status", "ready");
  if (error) {
    throw new Error(error.message);
  }
  revalidateCorpus();
}

export type AfterReadState = { ok: true; done: boolean } | { ok: false; error: string };

function revalidateItem(itemId: number) {
  revalidateCorpus();
  revalidatePath(`/gist/${itemId}`);
}

/** Save or edit an item's takeaway, in the plain shape (stage 15 (b)). */
async function upsertTakeaway(itemId: number, raw: string, empty?: string): Promise<string | null> {
  const parsed = parseTakeaway(raw, empty);
  if (!parsed.ok) {
    return parsed.error;
  }
  const db = supabaseAdmin();
  const { data: row, error: readError } = await db
    .from("items")
    .select("id, topics, kind")
    .eq("id", itemId)
    .eq("ingest_status", "ready")
    .maybeSingle();
  if (readError) {
    return "Could not save the takeaway.";
  }
  if (!row) {
    return "This item isn't in your library.";
  }
  const { error } = await db
    .from("takeaways")
    .upsert(takeawayRow(row, parsed.takeaway, new Date()), { onConflict: "item_id" });
  return error ? "Could not save the takeaway." : null;
}

/** Done (stage 15 (a)): with a takeaway, or "Done without a takeaway". A Done item counts as read. */
export async function finishItem(
  itemId: number,
  withTakeaway: boolean,
  _previousState: AfterReadState,
  formData: FormData,
): Promise<AfterReadState> {
  if (!Number.isInteger(itemId) || itemId <= 0) {
    return { ok: false, error: "Invalid article." };
  }
  if (withTakeaway) {
    const failed = await upsertTakeaway(itemId, String(formData.get("takeaway") || ""));
    if (failed) {
      return { ok: false, error: failed };
    }
  }
  const { data, error } = await supabaseAdmin()
    .from("items")
    .update({ read_at: new Date().toISOString() })
    .eq("id", itemId)
    .eq("ingest_status", "ready")
    .is("read_at", null)
    .select("id");
  if (error) {
    return { ok: false, error: "Could not mark this done." };
  }
  if (!data?.length && !withTakeaway) {
    return { ok: false, error: "This item isn't in your library, or is already done." };
  }
  revalidateItem(itemId);
  return { ok: true, done: true };
}

/** Edit a takeaway later, on the item's card or its gist page (stage 15 (b)). */
export async function editTakeaway(
  itemId: number,
  _previousState: AfterReadState,
  formData: FormData,
): Promise<AfterReadState> {
  if (!Number.isInteger(itemId) || itemId <= 0) {
    return { ok: false, error: "Invalid article." };
  }
  const failed = await upsertTakeaway(itemId, String(formData.get("takeaway") || ""), "Write a takeaway.");
  if (failed) {
    return { ok: false, error: failed };
  }
  revalidateItem(itemId);
  return { ok: true, done: true };
}

/** The daily budget switch on Today (stage 17 (a)): stays until changed; the next daily list follows it. */
export async function setBudget(value: string) {
  const budget = parseBudget(value);
  if (!budget) {
    return;
  }
  const { error } = await supabaseAdmin()
    .from("budget_setting")
    .upsert({ id: 1, budget, updated_at: new Date().toISOString() });
  if (error) {
    throw new Error(error.message);
  }
  revalidatePath("/");
}

/** Later (stage 15 (a)): the item stays in the pile; the date restarts stage 18's clock. */
export async function laterItem(itemId: number) {
  if (!Number.isInteger(itemId) || itemId <= 0) {
    return;
  }
  const { error } = await supabaseAdmin()
    .from("items")
    .update({ later_at: new Date().toISOString() })
    .eq("id", itemId)
    .eq("ingest_status", "ready")
    .is("read_at", null);
  if (error) {
    throw new Error(error.message);
  }
  revalidateItem(itemId);
}

/** Keep on a let-go suggestion (stage 18 (a)): restarts the item's 3-month clock. */
export async function keepItem(itemId: number) {
  if (!Number.isInteger(itemId) || itemId <= 0) {
    return;
  }
  const { error } = await supabaseAdmin()
    .from("items")
    .update(keepFields(new Date()))
    .eq("id", itemId)
    .eq("ingest_status", "ready")
    .is("read_at", null)
    .is("skipped_at", null);
  if (error) {
    throw new Error(error.message);
  }
  revalidateItem(itemId);
}

/** Go deeper is recorded for stage 19 (stage 15 (c)); the item stays open until Done. */
export async function recordGoDeeper(itemId: number) {
  if (!Number.isInteger(itemId) || itemId <= 0) {
    return;
  }
  const { error } = await supabaseAdmin()
    .from("items")
    .update({ deeper_at: new Date().toISOString() })
    .eq("id", itemId)
    .eq("ingest_status", "ready");
  if (error) {
    throw new Error(error.message);
  }
  revalidateItem(itemId);
}

/** Essay · Paper · Explore on a card (stage 20 (c)). Returns true for a paper now waiting on Unfetched. */
export async function setItemKind(itemId: number, kind: Kind): Promise<boolean | void> {
  if (!Number.isInteger(itemId) || itemId <= 0 || !KINDS.includes(kind)) {
    return;
  }
  const db = supabaseAdmin();
  const { data: row, error: readError } = await db
    .from("items")
    .select("id, ingest_status, kind, pdf_url, gist, gist_status")
    .eq("id", itemId)
    .maybeSingle();
  if (readError) {
    throw new Error(readError.message);
  }
  const fields = kindFields(row, kind);
  if (!fields) {
    return;
  }
  const { error } = await db.from("items").update(fields).eq("id", itemId).eq("ingest_status", "ready");
  if (error) {
    throw new Error(error.message);
  }
  revalidateItem(itemId);
  revalidatePath("/unfetched");
  // The card goes there itself: a redirect from here would lose the #item part of the address.
  return "gist_status" in fields && (fields.gist_status === "queued" || fields.gist_status === "waiting_pdf");
}

export type UpdateItemMetadataState =
  | { ok: true; saved: boolean }
  | { ok: false; error: string };

export async function updateItemMetadata(
  itemId: number,
  _previousState: UpdateItemMetadataState,
  formData: FormData,
): Promise<UpdateItemMetadataState> {
  if (!Number.isInteger(itemId) || itemId <= 0) {
    return { ok: false, error: "Invalid article." };
  }

  const parsed = parseItemEdit({
    title: String(formData.get("title") || ""),
    snapshot: String(formData.get("snapshot") || ""),
    subject: String(formData.get("subject") || ""),
    topics: String(formData.get("topics") || ""),
  });
  if (!parsed.ok) {
    return parsed;
  }

  const db = supabaseAdmin();
  const { data: row, error: readError } = await db
    .from("items")
    .select("id, ingest_status")
    .eq("id", itemId)
    .maybeSingle();
  if (readError) {
    return { ok: false, error: "Could not save edits." };
  }
  const blocked = itemEditGuard(
    row ? { ingest_status: String(row.ingest_status) } : null,
  );
  if (blocked) {
    return { ok: false, error: blocked };
  }

  const { error } = await db
    .from("items")
    .update({
      title: parsed.fields.title,
      snapshot: parsed.fields.snapshot,
      subject: parsed.fields.subject,
      topics: parsed.fields.topics,
    })
    .eq("id", itemId)
    .eq("ingest_status", "ready");
  if (error) {
    return { ok: false, error: "Could not save edits." };
  }
  revalidateCorpus();
  return { ok: true, saved: true };
}

export type SendToUnfetchedState =
  | { ok: true; sent: boolean }
  | { ok: false; error: string };

export async function sendItemToUnfetched(
  itemId: number,
  _previousState: SendToUnfetchedState,
  _formData: FormData,
): Promise<SendToUnfetchedState> {
  if (!Number.isInteger(itemId) || itemId <= 0) {
    return { ok: false, error: "Invalid article." };
  }

  const db = supabaseAdmin();
  const { data: row, error: readError } = await db
    .from("items")
    .select("id, ingest_status")
    .eq("id", itemId)
    .maybeSingle();
  if (readError) {
    return { ok: false, error: "Could not send to Unfetched." };
  }
  const blocked = sendToUnfetchedGuard(
    row ? { ingest_status: String(row.ingest_status) } : null,
  );
  if (blocked) {
    return { ok: false, error: blocked };
  }

  const { error } = await db
    .from("items")
    .update(sendToUnfetchedFields())
    .eq("id", itemId)
    .eq("ingest_status", "ready");
  if (error) {
    return { ok: false, error: "Could not send to Unfetched." };
  }

  await db.from("daily_picks").delete().eq("item_id", itemId);

  revalidateCorpus();
  revalidatePath("/unfetched");
  redirect("/unfetched");
}

const MAX_PDF_BYTES = 3.5 * 1024 * 1024;

async function readPdf(
  pdf: File,
): Promise<{ ok: true; text: string } | { ok: false; error: string }> {
  if (pdf.type !== "application/pdf") {
    return { ok: false, error: "Upload a PDF file." };
  }
  if (pdf.size > MAX_PDF_BYTES) {
    return { ok: false, error: "PDF must be under 3.5 MB." };
  }
  try {
    const { extractPdfText } = await import("@/lib/pdf");
    return { ok: true, text: (await extractPdfText(pdf)).trim() };
  } catch (error) {
    const detail = error instanceof Error ? error.message : "unknown error";
    return { ok: false, error: `Could not extract PDF text: ${detail}` };
  }
}

export type PaperState = { ok: true; done: boolean } | { ok: false; error: string };

/** A paper's PDF uploaded on Unfetched (stage 14 (e)): the worker writes its gist at the next daily run. */
export async function uploadPaperPdf(
  itemId: number,
  _previousState: PaperState,
  formData: FormData,
): Promise<PaperState> {
  if (!Number.isInteger(itemId) || itemId <= 0) {
    return { ok: false, error: "Invalid article." };
  }
  const pdf = formData.get("pdf");
  if (!(pdf instanceof File) || pdf.size === 0) {
    return { ok: false, error: "Choose the paper's PDF." };
  }
  const read = await readPdf(pdf);
  if (!read.ok) {
    return read;
  }
  if (!read.text) {
    return { ok: false, error: "The PDF has no text to read." };
  }
  const db = supabaseAdmin();
  const { data: row, error: readError } = await db
    .from("items")
    .select("id, ingest_status, kind, gist_status")
    .eq("id", itemId)
    .maybeSingle();
  if (readError) {
    return { ok: false, error: "Could not save the PDF." };
  }
  const blocked = paperUploadGuard(row);
  if (blocked) {
    return { ok: false, error: blocked };
  }
  const { error } = await db
    .from("items")
    .update(paperUploadFields(read.text))
    .eq("id", itemId)
    .eq("kind", "paper")
    .in("gist_status", ["waiting_pdf", "failed"]);
  if (error) {
    return { ok: false, error: "Could not save the PDF." };
  }
  revalidatePath("/unfetched");
  return { ok: true, done: true };
}

/** Retry a failed gist or Release a held paper (stage 14 (f)). */
export async function nextForPaper(
  itemId: number,
  action: "retry" | "release",
  _previousState: PaperState,
  _formData: FormData,
): Promise<PaperState> {
  if (!Number.isInteger(itemId) || itemId <= 0) {
    return { ok: false, error: "Invalid article." };
  }
  const db = supabaseAdmin();
  const { data: row, error: readError } = await db
    .from("items")
    .select("id, ingest_status, kind, gist_status")
    .eq("id", itemId)
    .maybeSingle();
  const failed = action === "retry" ? "Could not retry this gist." : "Could not release this paper.";
  if (readError) {
    return { ok: false, error: failed };
  }
  const fields = paperNext(action, row);
  if (!fields) {
    return { ok: false, error: action === "retry" ? "This gist hasn't failed." : "This paper isn't held." };
  }
  const { error } = await db
    .from("items")
    .update(fields)
    .eq("id", itemId)
    .eq("gist_status", action === "retry" ? "failed" : "held");
  if (error) {
    return { ok: false, error: failed };
  }
  revalidatePath("/unfetched");
  return { ok: true, done: true };
}

export type ReleaseAllState = { ok: true; released: number | null } | { ok: false; error: string };

/** "Release all" on Unfetched (stage 14 warranty): what Release does, for each held paper the page showed. */
export async function releaseAllHeldPapers(
  itemIds: number[],
  _previousState: ReleaseAllState,
  _formData: FormData,
): Promise<ReleaseAllState> {
  if (itemIds.length === 0 || !itemIds.every((id) => Number.isInteger(id) && id > 0)) {
    return { ok: false, error: "No held papers to release." };
  }
  const fields = paperNext("release", HELD_PAPER);
  const { data, error } = await supabaseAdmin()
    .from("items")
    .update(fields!)
    .in("id", itemIds)
    .match(HELD_PAPER)
    .select("id");
  if (error) {
    return { ok: false, error: "Could not release the held papers." };
  }
  revalidatePath("/unfetched");
  return { ok: true, released: data?.length ?? 0 };
}

/** "Not a paper" on Unfetched: the item goes back to the essays and the day's list. */
export async function markItemNotPaper(
  itemId: number,
  _previousState: PaperState,
  _formData: FormData,
): Promise<PaperState> {
  if (!Number.isInteger(itemId) || itemId <= 0) {
    return { ok: false, error: "Invalid article." };
  }
  const db = supabaseAdmin();
  const { data: row, error: readError } = await db
    .from("items")
    .select("id, ingest_status, kind, gist_status")
    .eq("id", itemId)
    .maybeSingle();
  if (readError) {
    return { ok: false, error: "Could not change this paper." };
  }
  const fields = notPaperFields(row);
  if (!fields) {
    return { ok: false, error: "This isn't a paper waiting for its gist." };
  }
  const { error } = await db
    .from("items")
    .update(fields)
    .eq("id", itemId)
    .eq("kind", "paper")
    .in("gist_status", GIST_WAITING);
  if (error) {
    return { ok: false, error: "Could not change this paper." };
  }
  revalidateCorpus();
  revalidatePath("/unfetched");
  return { ok: true, done: true };
}

export type SubmitArticleBodyState =
  | { ok: true; saved: boolean }
  | { ok: false; error: string };

export async function submitArticleBody(
  itemId: number,
  _previousState: SubmitArticleBodyState,
  formData: FormData,
): Promise<SubmitArticleBodyState> {
  if (!Number.isInteger(itemId) || itemId <= 0) {
    return { ok: false, error: "Invalid article." };
  }

  const db = supabaseAdmin();
  let body = String(formData.get("body") || "").trim();
  const pdf = formData.get("pdf");
  if (!body && pdf instanceof File && pdf.size > 0) {
    const read = await readPdf(pdf);
    if (!read.ok) {
      return read;
    }
    body = read.text;
  }
  if (!body) {
    return {
      ok: false,
      error: "Paste article text or upload a PDF with extractable text.",
    };
  }

  const { data: row, error: readError } = await db
    .from("items")
    .select("id, ingest_status")
    .eq("id", itemId)
    .maybeSingle();
  if (readError) {
    throw new Error(readError.message);
  }
  if (!row || row.ingest_status !== "pending_body") {
    return { ok: false, error: "Item is not awaiting a body." };
  }

  const { error } = await db
    .from("items")
    .update({ extracted_text: body })
    .eq("id", itemId)
    .eq("ingest_status", "pending_body");
  if (error) {
    throw new Error(error.message);
  }
  revalidatePath("/unfetched");
  return { ok: true, saved: true };
}

export type DeleteUnfetchedState =
  | { ok: true }
  | { ok: false; error: string };

export async function deleteUnfetchedItem(
  itemId: number,
  _previousState: DeleteUnfetchedState,
  _formData: FormData,
): Promise<DeleteUnfetchedState> {
  if (!Number.isInteger(itemId) || itemId <= 0) {
    return { ok: false, error: "Invalid article." };
  }

  const db = supabaseAdmin();
  const { data: row, error: readError } = await db
    .from("items")
    .select("id, ingest_status")
    .eq("id", itemId)
    .maybeSingle();
  if (readError) {
    return { ok: false, error: "Could not delete this stub." };
  }
  const blocked = unfetchedDeleteGuard(
    row ? { ingest_status: String(row.ingest_status) } : null,
  );
  if (blocked) {
    return { ok: false, error: blocked };
  }

  const { error } = await db
    .from("items")
    .delete()
    .eq("id", itemId)
    .in("ingest_status", UNFETCHED_STATUSES);
  if (error) {
    return { ok: false, error: "Could not delete this stub." };
  }
  revalidatePath("/unfetched");
  return { ok: true };
}

export type ReleaseHeldState =
  | { ok: true; released: boolean }
  | { ok: false; error: string };

export async function releaseHeldItem(
  itemId: number,
  _previousState: ReleaseHeldState,
  _formData: FormData,
): Promise<ReleaseHeldState> {
  if (!Number.isInteger(itemId) || itemId <= 0) {
    return { ok: false, error: "Invalid article." };
  }

  const db = supabaseAdmin();
  const { data: row, error: readError } = await db
    .from("items")
    .select("id, ingest_status")
    .eq("id", itemId)
    .maybeSingle();
  if (readError) {
    return { ok: false, error: "Could not release this item." };
  }
  const blocked = releaseHeldGuard(
    row ? { ingest_status: String(row.ingest_status) } : null,
  );
  if (blocked) {
    return { ok: false, error: blocked };
  }

  const { error } = await db
    .from("items")
    .update({ ingest_status: "released" })
    .eq("id", itemId)
    .eq("ingest_status", "held");
  if (error) {
    return { ok: false, error: "Could not release this item." };
  }
  revalidatePath("/unfetched");
  return { ok: true, released: true };
}

export type OrganizeState =
  | { ok: true; saved: boolean; updated: number }
  | { ok: false; error: string };

async function loadReadyItems(): Promise<
  { ok: true; items: OrganizeItem[] } | { ok: false; error: string }
> {
  const db = supabaseAdmin();
  const { data, error } = await db
    .from("items")
    .select("id, subject, topics, ingest_status")
    .eq("ingest_status", "ready");
  if (error) {
    return { ok: false, error: "Could not save edits." };
  }
  return { ok: true, items: asOrganize((data || []) as ItemRow[]) };
}

export async function remapVocabulary(
  _previousState: OrganizeState,
  formData: FormData,
): Promise<OrganizeState> {
  const kind = String(formData.get("kind") || "");
  const from = String(formData.get("from") || "");
  if (kind !== "subject" && kind !== "topic") {
    return { ok: false, error: "Invalid label type." };
  }
  const parsed = parseTargetLabel(String(formData.get("to") || ""));
  if (!parsed.ok) {
    return parsed;
  }
  const blocked = remapGuard(from, parsed.label);
  if (blocked) {
    return { ok: false, error: blocked };
  }

  const loaded = await loadReadyItems();
  if (!loaded.ok) {
    return loaded;
  }
  const cleaned = withUniqueTopics(loaded.items);
  const next =
    kind === "subject"
      ? remapSubjects(cleaned, from, parsed.label)
      : remapTopics(cleaned, from, parsed.label);
  const changed = changedRows(loaded.items, next);
  const persistError = await persistOrganizeRows(supabaseAdmin(), changed);
  if (persistError) {
    return { ok: false, error: persistError };
  }
  revalidateCorpus();
  return { ok: true, saved: true, updated: changed.length };
}

export async function bulkOrganize(
  _previousState: OrganizeState,
  formData: FormData,
): Promise<OrganizeState> {
  const op = String(formData.get("op") || "");
  const ids = parseItemIds(formData.get("ids"));
  if (!ids.ok) {
    return ids;
  }

  const loaded = await loadReadyItems();
  if (!loaded.ok) {
    return loaded;
  }
  const cleaned = withUniqueTopics(loaded.items);
  const byId = new Map(cleaned.map((item) => [item.id, item]));
  for (const id of ids.ids) {
    const blocked = itemEditGuard(byId.get(id) ?? null);
    if (blocked) {
      return { ok: false, error: blocked };
    }
  }

  let next = cleaned;
  if (op === "set-subject") {
    const parsed = parseTargetLabel(String(formData.get("subject") || ""));
    if (!parsed.ok) {
      return parsed;
    }
    next = bulkSetSubject(cleaned, ids.ids, parsed.label);
  } else if (op === "add-topics" || op === "remove-topics") {
    const tags = parseTopicList(String(formData.get("topics") || ""));
    if (tags.length === 0) {
      return { ok: false, error: "Name is required." };
    }
    next =
      op === "add-topics"
        ? bulkAddTopics(cleaned, ids.ids, tags)
        : bulkRemoveTopics(cleaned, ids.ids, tags);
  } else {
    return { ok: false, error: "Choose an action." };
  }

  const changed = changedRows(loaded.items, next);
  const persistError = await persistOrganizeRows(supabaseAdmin(), changed);
  if (persistError) {
    return { ok: false, error: persistError };
  }
  revalidateCorpus();
  return { ok: true, saved: true, updated: changed.length };
}

