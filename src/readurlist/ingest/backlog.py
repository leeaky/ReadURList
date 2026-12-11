"""One-off (build map stage 14 (h)): papers already saved get their gist once.

`readurlist-gist-backlog`, run in the live folder after the deploy, before 8 Jan 2027.
It looks for papers among all saved items not yet marked (an arXiv link, or a page
with a citation_pdf_url tag), then writes every missing gist. A paper whose PDF
fails goes to "Papers waiting" on Unfetched. Run it twice: each gist is written once.
It also scans again the papers held for invisible characters in their PDF (warranty).
"""
from __future__ import annotations

import logging
import time

from readurlist.config import Settings, get_settings
from readurlist.db import Item, get_session, init_db
from readurlist.ingest import GIST_HELD, GIST_QUEUED, INGEST_READY, extract
from readurlist.ingest.arxiv import arxiv_id
from readurlist.ingest.gist import OutOfCredits, gist_writer
from readurlist.ingest.gist_pass import GistRun, write_due_gists
from readurlist.llm.base import LLMProvider

logger = logging.getLogger(__name__)


def mark_saved_papers(*, sleep=time.sleep) -> int:
    """Mark each unmarked saved item as a paper or an essay. Returns how many are papers."""
    session = get_session()
    try:
        rows = (
            session.query(Item)
            .filter(Item.ingest_status == INGEST_READY, Item.kind.is_(None))
            .order_by(Item.id)
            .all()
        )
        papers = fetched = 0
        for row in rows:
            paper_id = arxiv_id(row.url)
            if paper_id:
                row.kind, row.pdf_url = "paper", f"https://arxiv.org/pdf/{paper_id}"
            else:
                if fetched:
                    sleep(2.0)  # a polite pause between pages
                fetched += 1
                try:
                    html = extract._fetch_html(row.url, timeout=30.0)
                except extract.FetchError as exc:
                    logger.warning("%s: page could not be fetched (%s); left unmarked", row.url, exc)
                    continue
                pdf_url = extract.pdf_link(html, row.url)
                row.kind, row.pdf_url = ("paper", pdf_url) if pdf_url else ("essay", None)
            papers += row.kind == "paper"
            session.commit()
        return papers
    except Exception:
        session.rollback()
        raise
    finally:
        session.close()


def requeue_invisible_holds() -> int:
    """Warranty: papers held while invisible characters in a PDF counted are scanned again.

    Their PDF is read and scanned at the next pass, without that signal; a paper that still
    trips gets a new note without it, so it isn't tried again. Returns how many."""
    session = get_session()
    try:
        rows = (
            session.query(Item)
            .filter(Item.ingest_status == INGEST_READY, Item.kind == "paper", Item.gist_status == GIST_HELD)
            .filter(Item.gist_note.like("% invisible characters%"))
            .all()
        )
        for row in rows:
            row.gist_status = GIST_QUEUED
        session.commit()
        return len(rows)
    except Exception:
        session.rollback()
        raise
    finally:
        session.close()


def run_backlog(settings: Settings, writer: LLMProvider, *, sleep=time.sleep) -> GistRun:
    mark_saved_papers(sleep=sleep)
    requeue_invisible_holds()
    return write_due_gists(settings, writer, sleep=sleep)


def report(run: GistRun) -> str:
    tokens = run.prompt_tokens + run.completion_tokens
    text = f"Gists written: {run.written}. Papers waiting on Unfetched: {run.waiting}."
    if run.written:
        text += (
            f" Tokens used: {tokens} (on average {run.prompt_tokens // run.written} in and "
            f"{run.completion_tokens // run.written} out a paper)."
        )
    if run.held:
        text += f" Held: {run.held}."
    if run.failed:
        text += f" Failed: {run.failed} (retried by the daily job)."
    if run.out_of_credits:
        text += f" {OutOfCredits()}: the rest wait; add credits, then run this again."
    return text


def main() -> int:
    """CLI: `readurlist-gist-backlog`."""
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
    settings = get_settings()
    writer = gist_writer(settings)
    if writer is None:
        print("The gist writer is off: set OPENAI_API_KEY (and MODEL_GIST) in .env first.")
        return 1
    init_db(settings.database_url)
    print(report(run_backlog(settings, writer)))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
