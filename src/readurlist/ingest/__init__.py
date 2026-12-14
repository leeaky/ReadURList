from __future__ import annotations

from readurlist.config import Settings
from readurlist.db import Item, get_session
from readurlist.effort import word_count
from readurlist.ingest.arxiv import (
    PAPER_STAND_IN_WORDS,
    abs_url,
    arxiv_id,
    paper_text,
    paper_word_count,
    pdf_word_count,
)
from readurlist.ingest.extract import ExtractError, FetchError, extract_article, same_page_urls
from readurlist.ingest.gist import GistHeld, OutOfCredits, failure_reason, gist_writer, write_gist
from readurlist.ingest.summarize import summarize_article
from readurlist.ingest.untrusted import assess
from readurlist.llm.base import LLMProvider
from readurlist.tags.vocab import load_vocabulary

INGEST_READY = "ready"
INGEST_PENDING_BODY = "pending_body"
# Tripwire (R-0003 layer 4): text that looks like it instructs the AI waits on
# Unfetched until the owner releases (read without the scan) or deletes it.
INGEST_HELD = "held"
INGEST_RELEASED = "released"
NOT_AVAILABLE = "not available"

# Stage 14: a paper's gist.
GIST_DONE = "done"
GIST_WAITING_PDF = "waiting_pdf"  # PDF blocked or none found: waits on Unfetched for an upload
GIST_FAILED = "failed"  # the writer failed; shows its reason and a Retry
GIST_HELD = "held"  # the paper trips the tripwire; waits for Release
GIST_QUEUED = "queued"  # an upload, a Retry or a Paper tap: written at the next daily run
GIST_RELEASED = "released"  # a held paper you released: written without the tripwire
# A paper waits on Unfetched, out of the day's list, until its gist is done.
GIST_WAITING = (GIST_WAITING_PDF, GIST_FAILED, GIST_HELD, GIST_QUEUED, GIST_RELEASED)


def held_note(signals: list[str]) -> str:
    return f"held: looks like it instructs the AI ({', '.join(signals)})"


def _saved(session, url: str) -> Item | None:
    """The item already saved for this page, under any form of its link."""
    return session.query(Item).filter(Item.url.in_(same_page_urls(url))).order_by(Item.id).first()


def _save_stub(
    *,
    url: str,
    title: str,
    note: str,
    note_clean: str | None,
    status: str = INGEST_PENDING_BODY,
    text: str = "",
    pdf_url: str | None = None,
    paper: bool = False,
) -> tuple[Item, bool]:
    session = get_session()
    try:
        existing = _saved(session, url)
        if existing:
            session.expunge(existing)
            return existing, False
        item = Item(
            url=url,
            title=title or url,
            snapshot=NOT_AVAILABLE,
            subject=NOT_AVAILABLE,
            topics=[],
            keywords=[],
            extracted_text=text,
            priority=3,
            note=note if status == INGEST_HELD else (note_clean or note),
            ingest_status=status,
            # Stage 20: every link is an essay until you say otherwise.
            kind="paper" if paper else "essay",
            pdf_url=pdf_url,
        )
        session.add(item)
        session.commit()
        session.refresh(item)
        session.expunge(item)
        return item, True
    except Exception:
        session.rollback()
        raise
    finally:
        session.close()


def _paper_words(url: str, paper_id: str | None, pdf_url: str | None) -> int | None:
    """Words in the full paper (stages 11 and 12), or None to keep the page's count."""
    if paper_id:
        return paper_word_count(paper_id)
    if pdf_url:
        return pdf_word_count(pdf_url, page_url=url) or PAPER_STAND_IN_WORDS
    return None


KINDS = ("essay", "paper", "explore")  # stage 20


def set_kind(item_id: int, kind: str) -> Item | None:
    """One tap's change of kind (stage 20). The website's copy is kindFields in web/lib/gist.ts."""
    session = get_session()
    try:
        item = session.get(Item, item_id)
        if item is None:
            return None
        if item.kind != kind:
            item.kind = kind
            if kind == "paper":
                # A kept gist is there at once; a page still without text gets one once it has it.
                if item.ingest_status != INGEST_READY:
                    item.gist_status = None
                elif item.gist:
                    item.gist_status = GIST_DONE
                else:
                    item.gist_status = GIST_QUEUED if item.pdf_url else GIST_WAITING_PDF
                item.gist_note = None
            elif item.gist_status != GIST_DONE:  # no longer waiting for one
                item.gist_status = item.gist_note = item.paper_text = None
            session.commit()
        session.refresh(item)
        session.expunge(item)
        return item
    except Exception:
        session.rollback()
        raise
    finally:
        session.close()


def gist_columns(
    writer: LLMProvider, settings: Settings, *, url: str, title: str, text: str | None, released: bool = False
) -> dict:
    """The gist columns for a paper, from its own text (None: no PDF to read)."""
    if not text:  # no gist from the page alone (owner, 2026-12-11)
        return {"gist_status": GIST_WAITING_PDF, "gist_note": None}
    try:
        gist = write_gist(writer, model=settings.model_gist, url=url, title=title, text=text, tripwire=not released)
    except GistHeld as exc:
        return {"gist_status": GIST_HELD, "gist_note": held_note(exc.signals)}
    except Exception as exc:
        return {"gist_status": GIST_FAILED, "gist_note": f"gist failed: {failure_reason(exc)}"}
    return {"gist_status": GIST_DONE, "gist": gist, "gist_note": None}


def _gist(settings: Settings, *, url: str, title: str, pdf_url: str | None) -> dict:
    """The gist columns for a newly saved paper. No gist is tried while the writer is off."""
    writer = gist_writer(settings)
    if writer is None:
        return {}
    text = paper_text(pdf_url, page_url=url) if pdf_url else None
    return gist_columns(writer, settings, url=url, title=title, text=text)


def ingest_url(
    url: str,
    llm: LLMProvider,
    settings: Settings,
    note: str | None = None,
    *,
    paper: bool = False,
) -> tuple[Item, bool]:
    """Fetch, snapshot, persist. Returns (item, created). Dedup skips re-fetch."""
    note_clean = note.strip() if note and note.strip() else None

    session = get_session()
    try:
        existing = _saved(session, url)
        if existing:
            if note_clean is not None:
                existing.note = note_clean
                session.commit()
                session.refresh(existing)
            session.expunge(existing)
            return existing, False
    except Exception:
        session.rollback()
        raise
    finally:
        session.close()

    paper_id = arxiv_id(url)
    arxiv_pdf = f"https://arxiv.org/pdf/{paper_id}" if paper_id else None
    try:
        # An arXiv link of any form is read from its abstract page.
        title_hint, text, pdf_url = extract_article(abs_url(paper_id) if paper_id else url)
    except FetchError as exc:
        return _save_stub(url=url, title=url, note=str(exc), note_clean=note_clean, pdf_url=arxiv_pdf, paper=paper)
    except ExtractError as exc:
        return _save_stub(
            url=url, title=exc.title, note=str(exc), note_clean=note_clean, pdf_url=arxiv_pdf, paper=paper
        )

    scan = assess(f"{title_hint}\n{text}")
    if scan.suspicious:
        return _save_stub(
            url=url,
            title=title_hint or url,
            note=held_note(scan.signals),
            note_clean=note_clean,
            status=INGEST_HELD,
            text=text,
            pdf_url=arxiv_pdf or pdf_url,
            paper=paper,
        )

    if arxiv_pdf:
        pdf_url = arxiv_pdf

    vocab = load_vocabulary()
    result = summarize_article(
        llm,
        model=settings.model_ingest,
        url=url,
        title_hint=title_hint,
        text=text,
        existing_subjects=vocab.subjects,
        existing_topics=vocab.topics,
    )

    session = get_session()
    try:
        existing = _saved(session, url)
        if existing:
            if note_clean is not None:
                existing.note = note_clean
                session.commit()
                session.refresh(existing)
            session.expunge(existing)
            return existing, False
    finally:
        session.close()

    gist = _gist(settings, url=url, title=result.title, pdf_url=pdf_url) if paper else {}

    session = get_session()
    try:
        existing = _saved(session, url)
        if existing:
            session.expunge(existing)
            return existing, False

        item = Item(
            url=url,
            title=result.title,
            snapshot=result.snapshot,
            subject=result.subject,
            topics=list(result.topics),
            keywords=list(result.keywords),
            extracted_text=text,
            word_count=_paper_words(url, paper_id, None if paper_id else pdf_url) or word_count(text),
            priority=result.priority,
            note=note_clean,
            ingest_status=INGEST_READY,
            kind="paper" if paper else "essay",
            pdf_url=pdf_url,
            **gist,
        )
        session.add(item)
        session.commit()
        session.refresh(item)
        session.expunge(item)
        return item, True
    except Exception:
        session.rollback()
        raise
    finally:
        session.close()
