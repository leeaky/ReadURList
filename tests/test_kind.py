"""Stage 20: every link is an essay until you say otherwise; Paper and Explore with one tap."""
import asyncio
from datetime import datetime
from types import SimpleNamespace

import pytest
from telegram.error import BadRequest
from test_arxiv import ABSTRACT, OneAnswerLLM, _settings

from readurlist.bot.handlers import handle_kind_callback, handle_message
from readurlist.config import Settings
from readurlist.db import Item, get_session, init_db
from readurlist.effort import kind_label
from readurlist.ingest import ingest_url, set_kind
from readurlist.rank.score import EXPLORE_MINUTES, RankItem, build_day_list, item_minutes

SITE = "https://readurlist.example"
SETTINGS = Settings(telegram_bot_token="x", telegram_user_id=1, groq_api_key="x", site_url=SITE)


def _db(tmp_path):
    init_db(f"sqlite:///{tmp_path / 't.db'}")


def _add(n=1, **fields) -> int:
    values = dict(url=f"https://example.com/{n}", title=f"T{n}", snapshot="Snap", subject="a",
                  topics=[], keywords=[], extracted_text="x", priority=3, ingest_status="ready",
                  kind="essay", word_count=230)
    values.update(fields)
    session = get_session()
    item = Item(**values)
    session.add(item)
    session.commit()
    item_id = item.id
    session.close()
    return item_id


def _get(item_id) -> Item:
    session = get_session()
    item = session.get(Item, item_id)
    session.close()
    return item


# --- (a) new links are essays -------------------------------------------------


def test_an_arxiv_link_is_an_essay_with_its_pdfs_length_and_no_gist(tmp_path, monkeypatch):
    db = f"sqlite:///{tmp_path / 't.db'}"
    init_db(db)
    monkeypatch.setattr("readurlist.ingest.extract_article", lambda u, timeout=30.0: ("T", ABSTRACT, None))
    monkeypatch.setattr("readurlist.ingest.paper_word_count", lambda paper_id: 11500)
    monkeypatch.setattr("readurlist.ingest.gist_writer", lambda s: pytest.fail("no gist for an essay"))

    item, _ = ingest_url("https://arxiv.org/abs/1706.03762", OneAnswerLLM(), _settings(db))

    assert (item.kind, item.word_count, item.gist_status) == ("essay", 11500, None)
    assert item.pdf_url == "https://arxiv.org/pdf/1706.03762"  # kept, for a later Paper tap
    assert item_minutes(RankItem(id=1, subject="a", topics=[], keywords=[], created_at=datetime.now(),
                                 read_at=None, priority=3, word_count=11500, kind=item.kind)) == 50


# --- (b) switching kind -------------------------------------------------------


@pytest.mark.parametrize(("pdf_url", "status"), [("https://j.org/a.pdf", "queued"), (None, "waiting_pdf")])
def test_paper_queues_a_gist_or_waits_for_a_pdf(tmp_path, pdf_url, status):
    _db(tmp_path)
    item_id = _add(pdf_url=pdf_url)
    set_kind(item_id, "paper")
    item = _get(item_id)
    assert (item.kind, item.gist_status) == ("paper", status)


def test_back_to_essay_keeps_the_gist_and_paper_again_has_it_at_once(tmp_path):
    _db(tmp_path)
    gist = {"problem": "p", "idea": "i", "builds_on": "b", "why_it_matters": "w"}
    item_id = _add(kind="paper", gist=gist, gist_status="done", pdf_url="https://j.org/a.pdf")
    set_kind(item_id, "essay")
    assert (_get(item_id).kind, _get(item_id).gist, _get(item_id).gist_status) == ("essay", gist, "done")
    set_kind(item_id, "paper")
    assert (_get(item_id).kind, _get(item_id).gist_status) == ("paper", "done")


@pytest.mark.parametrize("status", ["waiting_pdf", "queued", "failed", "held", "released"])
def test_leaving_paper_before_its_gist_clears_the_wait(tmp_path, status):
    _db(tmp_path)
    item_id = _add(kind="paper", gist_status=status, gist_note="n", paper_text="t")
    set_kind(item_id, "explore")
    item = _get(item_id)
    assert (item.kind, item.gist_status, item.gist_note, item.paper_text) == ("explore", None, None, None)


def test_tapping_the_current_kind_changes_nothing(tmp_path):
    _db(tmp_path)
    item_id = _add(kind="paper", gist_status="failed", gist_note="gist failed: x")
    set_kind(item_id, "paper")
    assert (_get(item_id).gist_status, _get(item_id).gist_note) == ("failed", "gist failed: x")


def test_paper_on_a_page_still_without_text_waits_for_the_text(tmp_path):
    _db(tmp_path)
    item_id = _add(ingest_status="pending_body", pdf_url=None)
    set_kind(item_id, "paper")
    assert (_get(item_id).kind, _get(item_id).gist_status) == ("paper", None)


def test_an_explore_stub_stays_explore_once_pasted(tmp_path):
    from readurlist.ingest.complete import complete_pending_bodies_sync

    db = f"sqlite:///{tmp_path / 't.db'}"
    init_db(db)
    item_id = _add(ingest_status="pending_body", extracted_text=ABSTRACT, kind="explore")
    complete_pending_bodies_sync(OneAnswerLLM(), _settings(db))
    assert (_get(item_id).ingest_status, _get(item_id).kind) == ("ready", "explore")


# --- (b) Telegram -------------------------------------------------------------


class _Message:
    def __init__(self, text):
        self.text = text
        self.replies = []

    async def reply_text(self, text, **kwargs):
        self.replies.append((text, kwargs))


def _context():
    return SimpleNamespace(application=SimpleNamespace(bot_data={"settings": SETTINGS, "llm": None}))


def _buttons(markup):
    return [(b.text, b.callback_data) for row in markup.inline_keyboard for b in row]


def _save(monkeypatch, item_id, *, created=True, text="https://example.com/1"):
    monkeypatch.setattr("readurlist.bot.handlers.ingest_url", lambda url, llm, s, **kw: (_get(item_id), created))
    message = _Message(text)
    asyncio.run(handle_message(SimpleNamespace(effective_user=SimpleNamespace(id=1), message=message), _context()))
    return message.replies[-1]


@pytest.mark.parametrize("status", ["ready", "pending_body", "held"])
def test_every_saved_reply_has_the_three_buttons_essay_ticked(tmp_path, monkeypatch, status):
    _db(tmp_path)
    item_id = _add(ingest_status=status)
    _, kwargs = _save(monkeypatch, item_id)
    assert _buttons(kwargs["reply_markup"]) == [
        ("Essay ✓", f"kind:{item_id}:essay"),
        ("Paper", f"kind:{item_id}:paper"),
        ("Explore", f"kind:{item_id}:explore"),
    ]


class _Query:
    def __init__(self, data, message_text, error=None):
        self.data = data
        self.message = SimpleNamespace(text=message_text)
        self.error = error
        self.answers = []
        self.edits = []

    async def answer(self, text=None, **kwargs):
        self.answers.append(text)

    async def edit_message_text(self, text, **kwargs):
        if self.error:
            raise self.error
        self.edits.append((text, kwargs))


def _tap(data, message_text="T1\nSnap", user=1, error=None):
    query = _Query(data, message_text, error)
    asyncio.run(handle_kind_callback(
        SimpleNamespace(callback_query=query, effective_user=SimpleNamespace(id=user)), _context()))
    return query


def test_a_tap_on_paper_changes_the_kind_and_the_reply(tmp_path):
    _db(tmp_path)
    item_id = _add(pdf_url="https://j.org/a.pdf")
    query = _tap(f"kind:{item_id}:paper", "2/3 Already saved.\nT1\nSnap")
    assert _get(item_id).kind == "paper"
    ((text, kwargs),) = query.edits
    assert text == "2/3 Already saved.\n*T1*\nSnap\n\nGist: written at the next daily run."
    assert kwargs["parse_mode"] == "Markdown"
    assert [t for t, _ in _buttons(kwargs["reply_markup"])] == ["Essay", "Paper ✓", "Explore"]
    assert query.answers == ["Paper"]


def test_a_tap_on_explore_says_what_it_costs(tmp_path):
    _db(tmp_path)
    item_id = _add()
    ((text, kwargs),) = _tap(f"kind:{item_id}:explore").edits
    assert text == "*T1*\nSnap\n\nExplore: counts 60 minutes in your daily budget."
    assert [t for t, _ in _buttons(kwargs["reply_markup"])] == ["Essay", "Paper", "Explore ✓"]


def test_a_tap_on_a_stubs_reply_keeps_the_stub_words(tmp_path):
    _db(tmp_path)
    item_id = _add(ingest_status="pending_body", pdf_url=None)
    ((text, kwargs),) = _tap(f"kind:{item_id}:paper", "1/2 Saved, but …").edits
    assert text.startswith("1/2 Saved, but the article could not be retrieved.")
    assert text.endswith("Paper: its gist is written once the page's text is in.")
    assert kwargs.get("parse_mode") is None


def test_a_tap_from_someone_else_does_nothing(tmp_path):
    _db(tmp_path)
    item_id = _add()
    query = _tap(f"kind:{item_id}:explore", user=2)
    assert _get(item_id).kind == "essay" and query.edits == []


@pytest.mark.parametrize("data", ["kind:999:paper", "kind:x:paper", "kind:1:novel", "kind:1"])
def test_a_bad_tap_is_answered_and_edits_nothing(tmp_path, data):
    _db(tmp_path)
    _add()
    query = _tap(data)
    assert query.edits == [] and len(query.answers) == 1


def test_tapping_the_ticked_button_is_quiet(tmp_path):
    _db(tmp_path)
    item_id = _add()
    query = _tap(f"kind:{item_id}:essay", error=BadRequest("Message is not modified"))
    assert query.answers == ["Essay"]


def test_the_app_routes_kind_taps():
    from readurlist.bot import build_app

    app = build_app(Settings(telegram_bot_token="1:x", telegram_user_id=1, groq_api_key="x"), None)
    patterns = [getattr(h, "pattern", None) for h in app.handlers[0]]
    assert any(p is not None and p.match("kind:1:paper") for p in patterns)


# --- (d) Explore --------------------------------------------------------------


def _rank(id, kind, words=230, subject="a"):
    return RankItem(id=id, subject=subject, topics=[], keywords=[], created_at=datetime.now(),
                    read_at=None, priority=3, word_count=words, kind=kind)


@pytest.mark.parametrize("words", [None, 1, 30000])
def test_an_explore_item_costs_60_minutes_whatever_its_words(words):
    assert item_minutes(_rank(1, "explore", words)) == EXPLORE_MINUTES == 60


def test_explore_fills_an_hour_alone_and_is_too_long_for_30_minutes():
    items = [_rank(1, "explore"), _rank(2, "essay", subject="b")]
    hour = build_day_list(items, now=datetime.now(), budget_minutes=60)
    assert [p.item_id for p in hour.picks] == [1]
    half = build_day_list(items, now=datetime.now(), budget_minutes=30)
    assert [p.item_id for p in half.picks] == [2] and half.too_long == {1}


def test_the_telegram_list_labels_explore():
    assert kind_label("explore", 230) == "Explore · 60 min"


@pytest.mark.parametrize(("sent", "lead"), [("24/7 uptime\nSnap", ""), ("2/3 24/7 uptime\nSnap", "2/3 ")])
def test_a_title_like_a_batch_counter_is_not_doubled(tmp_path, sent, lead):
    _db(tmp_path)
    item_id = _add(title="24/7 uptime")
    ((text, _),) = _tap(f"kind:{item_id}:essay", sent).edits
    assert text == f"{lead}*24/7 uptime*\nSnap"
