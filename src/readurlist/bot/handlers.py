from __future__ import annotations

import asyncio
import logging
import re

from readurlist.db import mark_item_read, mark_item_skipped
from readurlist.ingest import INGEST_HELD, INGEST_PENDING_BODY, ingest_url
from readurlist.ingest.extract import find_urls
from readurlist.rank.run import PartlySent, run_digest_job

logger = logging.getLogger(__name__)
PAPER_WORD = re.compile(r"\bpaper\b", re.IGNORECASE)


def format_stub_ack(site_url: str, *, prefix: str = "") -> str:
    base = (site_url or "").rstrip("/")
    if base:
        link = f"{base}/unfetched"
        body = (
            "Saved, but the article could not be retrieved. "
            f"Paste the text or a PDF on the Unfetched page: {link}"
        )
    else:
        body = (
            "Saved, but the article could not be retrieved. "
            "Paste the text or a PDF on the website Unfetched page."
        )
    return f"{prefix}{body}"


def format_held_ack(site_url: str, *, prefix: str = "") -> str:
    base = (site_url or "").rstrip("/")
    where = f"{base}/unfetched" if base else "the website Unfetched page"
    return (
        f"{prefix}Saved, but held: the page looks like it tries to instruct the AI, "
        f"so it wasn't read. Release or delete it on {where}"
    )


async def handle_message(update, context) -> None:
    settings = context.application.bot_data["settings"]
    llm = context.application.bot_data["llm"]

    if not update.effective_user or not update.message or not update.message.text:
        return

    if update.effective_user.id != settings.telegram_user_id:
        logger.warning("Ignored message from non-allowlisted user %s", update.effective_user.id)
        return

    text = update.message.text.strip()
    urls = find_urls(text)
    # Stage 14: the word "paper" outside the links marks every link in the message as a paper.
    rest = text
    for url in urls:
        rest = rest.replace(url, " ")
    marks = {"paper": True} if PAPER_WORD.search(rest) else {}

    if urls:
        total = len(urls)
        for index, url in enumerate(urls, 1):
            prefix = f"{index}/{total} " if total > 1 else ""
            await update.message.reply_text(f"{prefix}Saving…")
            try:
                item, created = await asyncio.to_thread(ingest_url, url, llm, settings, **marks)
            except Exception as exc:
                logger.exception("Ingest failed for %s", url)
                await update.message.reply_text(f"{prefix}Couldn't save that URL: {exc}")
                continue

            if item.ingest_status == INGEST_PENDING_BODY:
                await update.message.reply_text(
                    format_stub_ack(settings.site_url, prefix=prefix)
                )
                continue
            if item.ingest_status == INGEST_HELD:
                await update.message.reply_text(
                    format_held_ack(settings.site_url, prefix=prefix)
                )
                continue

            title = _escape_md(item.title or url)
            snapshot = _escape_md(item.snapshot or "")
            status = "" if created else "Already saved.\n"
            ack = f"{prefix}{status}*{title}*\n{snapshot}".strip()
            paper = _paper_line(item, settings.site_url)
            if paper:
                ack += f"\n\n{paper}"
            await update.message.reply_text(ack, parse_mode="Markdown")
        return

    await update.message.reply_text(
        "Paste one or more http(s) URLs to save them.\n"
        "Browse and mark read on the website. Send /digest to run today's ranking now."
    )


async def handle_start(update, context) -> None:
    settings = context.application.bot_data["settings"]
    if not update.effective_user or update.effective_user.id != settings.telegram_user_id:
        return
    await update.message.reply_text(
        "ReadURList is listening.\n"
        "• Paste a URL (or several) to save a snapshot.\n"
        "• Daily digest: ranked unread reads, with Mark read and Skip buttons.\n"
        "• Browse the corpus on the website (see README)."
    )


async def handle_digest(update, context) -> None:
    settings = context.application.bot_data["settings"]
    llm = context.application.bot_data["llm"]
    if not update.effective_user or update.effective_user.id != settings.telegram_user_id:
        return
    await update.message.reply_text("Running ranking…")
    try:
        sent = await run_digest_job(context.bot, settings, llm, force=True)
    except PartlySent as exc:
        logger.exception("Manual digest failed")
        await update.message.reply_text(f"{exc}. Send /digest to resend the whole list.")
        return
    except Exception as exc:
        logger.exception("Manual digest failed")
        await update.message.reply_text(f"Digest failed: {exc}")
        return
    if sent:
        return
    await update.message.reply_text("Ranking updated. Digest already sent today — not sending again.")


async def handle_read_callback(update, context) -> None:
    settings = context.application.bot_data["settings"]
    query = update.callback_query
    if not query or not query.data:
        return
    if not update.effective_user or update.effective_user.id != settings.telegram_user_id:
        await query.answer("Not allowed.")
        return
    if not query.data.startswith("read:"):
        await query.answer()
        return
    try:
        item_id = int(query.data.split(":", 1)[1])
    except ValueError:
        await query.answer("Bad id")
        return
    item = mark_item_read(item_id, read=True)
    if item is None:
        await query.answer("Not found")
        return
    await query.answer("Marked read")
    try:
        await query.edit_message_reply_markup(reply_markup=None)
    except Exception:
        logger.debug("Could not clear markup after mark-read")


async def handle_skip_callback(update, context) -> None:
    settings = context.application.bot_data["settings"]
    query = update.callback_query
    if not query or not query.data:
        return
    if not update.effective_user or update.effective_user.id != settings.telegram_user_id:
        await query.answer("Not allowed.")
        return
    if not query.data.startswith("skip:"):
        await query.answer()
        return
    try:
        item_id = int(query.data.split(":", 1)[1])
    except ValueError:
        await query.answer("Bad id")
        return
    item = mark_item_skipped(item_id, skipped=True)
    if item is None:
        await query.answer("Not found")
        return
    await query.answer("Skipped")


def _paper_line(item, site_url: str) -> str:
    """Stage 14: where a saved paper's gist is, or why it has none yet."""
    if getattr(item, "kind", None) != "paper":
        return ""
    base = (site_url or "").rstrip("/")
    where = f": {base}/unfetched" if base else " on the website"
    if item.gist_status == "done":
        return f"Gist: {base}/gist/{item.id}" if base else "Gist ready on the website."
    if item.gist_status == "waiting_pdf":
        why = (
            "The paper's PDF couldn't be downloaded (paywalled or blocked)."
            if getattr(item, "pdf_url", None)
            else "No PDF found for this paper."
        )
        return f"Saved. {why} Upload it on Unfetched to get its gist{where}"
    if item.gist_status == "failed":
        reason = _escape_md((item.gist_note or "").removeprefix("gist failed: "))
        return f"Gist failed: {reason}. Retried at the next daily run."
    if item.gist_status == "held":
        signals = _escape_md((item.gist_note or "").removeprefix("held: "))
        return f"Gist held: {signals}. Release it{where}"
    return ""


def _escape_md(text: str) -> str:
    """Minimal Markdown escaping for Telegram legacy Markdown."""
    for ch in ("_", "*", "`", "["):
        text = text.replace(ch, f"\\{ch}")
    return text
