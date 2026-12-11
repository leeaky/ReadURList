"""The daily job's gist pass (build map stage 14 (e), (f)): papers waiting for a gist get one.

It takes papers saved while the writer was off, uploads, Retries, Releases and failed
gists. A paper waiting for its PDF is left alone until you upload it.
"""
from __future__ import annotations

import logging
from dataclasses import dataclass

from readurlist.config import Settings
from readurlist.db import Item, get_session
from readurlist.effort import word_count
from readurlist.ingest import (
    GIST_DONE,
    GIST_FAILED,
    GIST_HELD,
    GIST_QUEUED,
    GIST_RELEASED,
    GIST_WAITING_PDF,
    INGEST_READY,
    gist_columns,
)
from readurlist.ingest.gist import OutOfCredits
from readurlist.ingest.arxiv import paper_text
from readurlist.llm.base import LLMProvider

logger = logging.getLogger(__name__)

DUE = (GIST_QUEUED, GIST_RELEASED, GIST_FAILED)


@dataclass
class GistRun:
    written: int = 0
    waiting: int = 0
    failed: int = 0
    held: int = 0
    prompt_tokens: int = 0
    completion_tokens: int = 0
    out_of_credits: bool = False


def write_due_gists(settings: Settings, writer: LLMProvider, *, sleep=None) -> GistRun:
    """sleep: a pause between PDF downloads, for a long run (the backlog command)."""
    run = GistRun()
    session = get_session()
    try:
        rows = (
            session.query(Item)
            .filter(Item.ingest_status == INGEST_READY, Item.kind == "paper")
            .filter((Item.gist_status.is_(None)) | (Item.gist_status.in_(DUE)))
            .order_by(Item.id)
            .all()
        )
        for n, row in enumerate(rows):
            if sleep and n and not row.paper_text:
                sleep(3.0)  # arXiv asks automated readers to pause between requests
            _write_one(session, row, settings, writer, run)
            if run.out_of_credits:  # paused: the rest wait for the next run
                break
        return run
    except Exception:
        session.rollback()
        raise
    finally:
        session.close()


def _write_one(session, row: Item, settings: Settings, writer: LLMProvider, run: GistRun) -> None:
    uploaded = row.paper_text
    text = uploaded or (paper_text(row.pdf_url, page_url=row.url) if row.pdf_url else None)
    columns = gist_columns(
        writer, settings, url=row.url, title=row.title or row.url, text=text,
        released=row.gist_status == GIST_RELEASED,
    )
    for name, value in columns.items():
        setattr(row, name, value)
    status = columns["gist_status"]
    if status == GIST_DONE:
        run.written += 1
        usage = getattr(writer, "last_usage", None) or {}
        run.prompt_tokens += usage.get("prompt_tokens", 0)
        run.completion_tokens += usage.get("completion_tokens", 0)
        if uploaded:
            row.word_count = word_count(uploaded)  # its words give the reading time
        row.paper_text = None  # the paper's text is never kept
    elif status == GIST_WAITING_PDF:
        run.waiting += 1
    elif status == GIST_HELD:
        run.held += 1
    elif status == GIST_FAILED:
        run.failed += 1
        run.out_of_credits = row.gist_note == f"gist failed: {OutOfCredits()}"
        logger.warning("Gist for item %s failed: %s", row.id, row.gist_note)
    session.commit()
