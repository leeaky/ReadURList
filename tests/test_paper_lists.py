"""Stage 14 (d)-(g): papers and essays in the Telegram list and replies, Unfetched's papers."""
import asyncio
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace

from readurlist.config import Settings
from readurlist.db import BudgetSetting, Item, get_session, init_db
from readurlist.effort import kind_label
from readurlist.rank.run import format_digest, persist_ranking

DAY1 = datetime(2026, 12, 14, 7, 0, tzinfo=timezone.utc)
SITE = "https://readurlist.example"
GIST = {"problem": "p", "idea": "i", "builds_on": "b", "why_it_matters": "w"}


def _add(url: str, subject: str = "a", *, words: int | None = 1000, status: str = "ready",
         kind: str | None = None, gist_status: str | None = None, saved: datetime = DAY1, **extra) -> int:
    session = get_session()
    item = Item(url=url, title=f"Title {url.rsplit('/', 1)[-1]}", snapshot="s", subject=subject, topics=[],
                keywords=[], extracted_text="x", priority=3, ingest_status=status, created_at=saved,
                word_count=words, kind=kind, gist_status=gist_status,
                gist=GIST if gist_status == "done" else None, **extra)
    session.add(item)
    session.commit()
    item_id = item.id
    session.close()
    return item_id


# --- (d) paper or essay ------------------------------------------------------


def test_kind_label_reads_paper_by_gist_and_essay_by_time():
    assert kind_label("paper", 9000) == "Paper · gist 15 min"
    assert kind_label("essay", 2760) == "Essay · 12 min"
    assert kind_label(None, 230) == "Essay · 1 min"
    assert kind_label("essay", None) == "Essay"


def test_daily_list_labels_papers_with_their_gist_page_and_essays_with_time(tmp_path):
    init_db(f"sqlite:///{tmp_path / 't.db'}")
    paper = _add("https://arxiv.org/abs/1", "a", words=9000, kind="paper", gist_status="done")
    _add("https://example.com/e", "b", words=1000, kind="essay")
    persist_ranking(now=DAY1)
    text = format_digest(DAY1.date(), SITE)
    assert f"Paper · gist 15 min: {SITE}/gist/{paper}" in text
    assert "Essay · 4 min" in text


def _reply(monkeypatch, item, site=SITE):
    from readurlist.bot.handlers import handle_message

    settings = Settings(telegram_bot_token="x", telegram_user_id=1, groq_api_key="x", site_url=site)
    monkeypatch.setattr("readurlist.bot.handlers.ingest_url", lambda url, llm, s, **kw: (item, True))

    class FakeMessage:
        text = "https://example.com/a"

        def __init__(self):
            self.replies: list[str] = []

        async def reply_text(self, text, **kwargs):
            self.replies.append(text)

    message = FakeMessage()
    update = SimpleNamespace(effective_user=SimpleNamespace(id=1), message=message)
    context = SimpleNamespace(application=SimpleNamespace(bot_data={"settings": settings, "llm": None}))
    asyncio.run(handle_message(update, context))
    return message.replies[-1]


def _paper(gist_status, note=None):
    return SimpleNamespace(id=7, ingest_status="ready", title="Attention", snapshot="s", kind="paper",
                           gist_status=gist_status, gist_note=note, pdf_url="https://journal.org/a.pdf")


def test_save_reply_links_a_paper_to_its_gist(monkeypatch):
    reply = _reply(monkeypatch, _paper("done"))
    assert "Attention" in reply and f"Gist: {SITE}/gist/7" in reply


# --- (e) a paper whose PDF can't be read waits on Unfetched -------------------


def test_save_reply_for_a_paper_with_no_pdf_found_says_so(monkeypatch):
    item = _paper("waiting_pdf")
    item.pdf_url = None
    reply = _reply(monkeypatch, item)
    assert f"Saved. No PDF found for this paper. Upload it on Unfetched to get its gist: {SITE}/unfetched" in reply


def test_save_reply_for_a_blocked_pdf_points_to_unfetched(monkeypatch):
    reply = _reply(monkeypatch, _paper("waiting_pdf"))
    assert (
        "Saved. The paper's PDF couldn't be downloaded (paywalled or blocked). "
        f"Upload it on Unfetched to get its gist: {SITE}/unfetched"
    ) in reply


def test_a_paper_without_its_gist_stays_out_of_the_days_list(tmp_path):
    init_db(f"sqlite:///{tmp_path / 't.db'}")
    session = get_session()
    session.merge(BudgetSetting(id=1, budget="60"))  # room for all three that may be listed
    session.commit()
    session.close()
    done = _add("https://arxiv.org/abs/1", "a", kind="paper", gist_status="done")
    waiting = [
        _add(f"https://journal.org/{status}", "b", kind="paper", gist_status=status)
        for status in ("waiting_pdf", "failed", "held", "queued", None)
    ]
    essay = _add("https://example.com/e", "c", kind="essay")
    old = _add("https://example.com/o", "d")  # saved before stage 14: no kind yet
    picked = {p.item_id for p in persist_ranking(now=DAY1)}
    assert {done, essay, old} <= picked
    assert not picked & set(waiting)


# --- (f) failed and held gists -------------------------------------------------


def test_save_reply_for_a_failed_gist_gives_the_reason(monkeypatch):
    reply = _reply(monkeypatch, _paper("failed", "gist failed: OpenAI was unavailable (503)"))
    assert "Gist failed: OpenAI was unavailable (503). Retried at the next daily run." in reply


def test_save_reply_for_a_held_gist_names_the_phrases(monkeypatch):
    note = "held: looks like it instructs the AI (override instructions)"
    reply = _reply(monkeypatch, _paper("held", note))
    assert "override instructions" in reply and "Release" in reply and f"{SITE}/unfetched" in reply


def test_save_reply_escapes_the_reason_for_telegram_markdown(monkeypatch):
    reply = _reply(monkeypatch, _paper("failed", "gist failed: Something went wrong (bad_thing)"))
    assert "bad\\_thing" in reply


# --- (g) the list ends with what waits on Unfetched ----------------------------


def test_daily_list_ends_counting_what_waits_on_unfetched(tmp_path):
    init_db(f"sqlite:///{tmp_path / 't.db'}")
    _add("https://example.com/e", "a", kind="essay")
    _add("https://journal.org/1", "b", kind="paper", gist_status="waiting_pdf")
    _add("https://journal.org/2", "b", kind="paper", gist_status="failed")
    _add("https://example.com/h", "c", status="held")
    persist_ranking(now=DAY1)
    text = format_digest(DAY1.date(), SITE)
    assert text.endswith(f"Unfetched: 3 waiting (2 papers, 1 held): {SITE}/unfetched")


def test_unfetched_line_counts_each_kind_of_wait(tmp_path):
    init_db(f"sqlite:///{tmp_path / 't.db'}")
    _add("https://example.com/e", "a", kind="essay")
    for n, status in enumerate(("waiting_pdf", "queued", "released")):
        _add(f"https://journal.org/{n}", "b", kind="paper", gist_status=status)
    _add("https://journal.org/held", "b", kind="paper", gist_status="held")
    _add("https://example.com/h", "c", status="held")
    _add("https://example.com/p1", "", words=None, status="pending_body")
    _add("https://example.com/p2", "", words=None, status="pending_body")
    _add("https://journal.org/done", "d", kind="paper", gist_status="done")
    persist_ranking(now=DAY1)
    text = format_digest(DAY1.date(), SITE)
    assert text.endswith(f"Unfetched: 7 waiting (3 papers, 2 held, 2 pages to paste): {SITE}/unfetched")


def test_no_unfetched_line_when_nothing_waits(tmp_path):
    init_db(f"sqlite:///{tmp_path / 't.db'}")
    _add("https://example.com/e", "a", kind="essay")
    persist_ranking(now=DAY1)
    assert "Unfetched" not in format_digest(DAY1.date(), SITE)


def test_the_list_has_no_section_headings(tmp_path):
    init_db(f"sqlite:///{tmp_path / 't.db'}")
    _add("https://example.com/e", "a", kind="essay")
    persist_ranking(now=DAY1)
    text = format_digest(DAY1.date(), SITE)
    assert "Short reads" not in text and "Long read" not in text
