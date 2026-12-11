"""Stage 14 (h): papers already saved get their gist once."""
from test_gist import GOOD, PAPER_TEXT, GistLLM
from test_gist_pass import _get

from readurlist.config import Settings
from readurlist.db import Item, get_session, init_db
from readurlist.ingest import backlog, extract, gist_pass

# Built at import, before conftest blanks the key: blank it here too, so nothing can reach OpenAI.
SETTINGS = Settings(telegram_bot_token="x", telegram_user_id=1, groq_api_key="x", model_gist="m", openai_api_key="")

PAGES = {
    "https://journal.org/paper": '<meta name="citation_pdf_url" content="https://journal.org/paper.pdf">',
    "https://journal.org/paywalled": '<meta name="citation_pdf_url" content="https://journal.org/blocked.pdf">',
    "https://blog.example/post": "<p>An essay.</p>",
}


def _add(url, **extra) -> int:
    session = get_session()
    item = Item(url=url, title="T", snapshot="s", subject="AI", topics=[], keywords=[],
                extracted_text="x", priority=3, ingest_status=extra.pop("ingest_status", "ready"),
                word_count=1000, **extra)
    session.add(item)
    session.commit()
    item_id = item.id
    session.close()
    return item_id


def _setup(tmp_path, monkeypatch):
    init_db(f"sqlite:///{tmp_path / 't.db'}")
    fetched: list[str] = []
    downloaded: list[str] = []

    def fake_html(url, timeout=30.0):
        fetched.append(url)
        if url not in PAGES:
            raise extract.FetchError("gone", status_code=404)
        return PAGES[url]

    def fake_text(pdf_url, *, page_url):
        downloaded.append(pdf_url)
        return None if "blocked" in pdf_url else PAPER_TEXT

    monkeypatch.setattr(extract, "_fetch_html", fake_html)
    monkeypatch.setattr(gist_pass, "paper_text", fake_text)
    return fetched, downloaded


def test_backlog_finds_the_papers_writes_each_gist_once_and_reports(tmp_path, monkeypatch):
    fetched, downloaded = _setup(tmp_path, monkeypatch)
    ids = {
        "arxiv": _add("https://arxiv.org/abs/1706.03762"),
        "tagged": _add("https://journal.org/paper"),
        "blocked": _add("https://journal.org/paywalled"),
        "essay": _add("https://blog.example/post"),
        "gone": _add("https://gone.example/x"),
        "has_gist": _add("https://arxiv.org/abs/1512.03385", kind="paper", gist_status="done", gist=GOOD),
        "marked_essay": _add("https://new.example/essay", kind="essay"),
        "stub": _add("https://stub.example/x", ingest_status="pending_body"),
    }
    writer = GistLLM()
    writer.last_usage = {"prompt_tokens": 1000, "completion_tokens": 200}
    run = backlog.run_backlog(SETTINGS, writer, sleep=lambda s: None)

    assert _get(ids["arxiv"]).pdf_url == "https://arxiv.org/pdf/1706.03762"
    for name in ("arxiv", "tagged"):
        item = _get(ids[name])
        assert (item.kind, item.gist_status) == ("paper", "done")
    blocked = _get(ids["blocked"])
    assert (blocked.kind, blocked.gist_status) == ("paper", "waiting_pdf")  # goes to Papers waiting
    assert _get(ids["essay"]).kind == "essay"
    assert _get(ids["gone"]).kind is None  # page not fetched: left as it was
    # Only unmarked non-arXiv pages are fetched; marked items and stubs aren't touched.
    assert sorted(fetched) == sorted(["https://journal.org/paper", "https://journal.org/paywalled",
                                      "https://blog.example/post", "https://gone.example/x"])
    assert "https://arxiv.org/pdf/1512.03385" not in downloaded  # already has a gist
    assert (run.written, run.waiting) == (2, 1)
    assert (run.prompt_tokens, run.completion_tokens) == (2000, 400)
    assert backlog.report(run) == (
        "Gists written: 2. Papers waiting on Unfetched: 1. Tokens used: 2400 (on average 1000 in and 200 out a paper)."
    )

    again = backlog.run_backlog(SETTINGS, writer, sleep=lambda s: None)
    assert again.written == 0 and len(writer.calls) == 2  # each missing gist is written once


def test_backlog_report_names_held_failed_and_the_credits(tmp_path, monkeypatch):
    run = gist_pass.GistRun(written=0, waiting=0, failed=1, held=2, out_of_credits=True)
    text = backlog.report(run)
    assert "Held: 2." in text and "Failed: 1" in text
    assert "OpenAI credits are used up" in text


def test_backlog_needs_the_writer(capsys, monkeypatch):
    monkeypatch.setattr(backlog, "get_settings", lambda: SETTINGS)
    monkeypatch.setattr(backlog, "gist_writer", lambda settings: None)
    monkeypatch.setattr(backlog, "init_db", lambda url: None)
    assert backlog.main() == 1
    assert "OPENAI_API_KEY" in capsys.readouterr().out
