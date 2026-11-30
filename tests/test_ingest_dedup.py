from __future__ import annotations

from readurlist.config import Settings
from readurlist.db import Item, get_session, init_db
from readurlist.ingest import ingest_url
from readurlist.llm.base import LLMProvider


class FakeLLM:
    def complete(self, prompt, *, model, system=None, schema=None, temperature=0.3) -> str:
        return (
            '{"title": "Example", "snapshot": "A short snapshot of the piece.",'
            ' "subject": "testing", "topics": ["tests"], "keywords": ["pytest"],'
            ' "priority": 3}'
        )


def test_same_url_does_not_insert_second_item(tmp_path, monkeypatch):
    db = tmp_path / "t.db"
    init_db(f"sqlite:///{db}")

    def fake_extract(url: str, timeout: float = 30.0):
        return "Example", "x" * 200, None

    monkeypatch.setattr("readurlist.ingest.extract_article", fake_extract)
    monkeypatch.setattr("readurlist.ingest.summarize_article", lambda *a, **k: __import__(
        "readurlist.ingest.summarize", fromlist=["IngestResult"]
    ).IngestResult(
        title="Example",
        snapshot="A short snapshot of the piece.",
        subject="testing",
        topics=["tests"],
        keywords=["pytest"],
        priority=3,
    ))

    settings = Settings(
        telegram_bot_token="x",
        telegram_user_id=1,
        groq_api_key="x",
        database_url=f"sqlite:///{db}",
    )
    llm: LLMProvider = FakeLLM()  # type: ignore[assignment]
    url = "https://example.com/article"

    first, created1 = ingest_url(url, llm, settings)
    second, created2 = ingest_url(url, llm, settings)

    assert created1 is True
    assert created2 is False
    assert first.id == second.id

    session = get_session()
    try:
        assert session.query(Item).filter_by(url=url).count() == 1
    finally:
        session.close()


def test_same_page_under_another_form_of_link_is_not_saved_again(tmp_path, monkeypatch):
    db = tmp_path / "t.db"
    init_db(f"sqlite:///{db}")
    monkeypatch.setattr("readurlist.ingest.extract_article", lambda url, timeout=30.0: ("Example", "x" * 200, None))
    monkeypatch.setattr("readurlist.ingest.summarize_article", lambda *a, **k: __import__(
        "readurlist.ingest.summarize", fromlist=["IngestResult"]
    ).IngestResult(
        title="Example",
        snapshot="A short snapshot of the piece.",
        subject="testing",
        topics=["tests"],
        keywords=["pytest"],
        priority=3,
    ))
    settings = Settings(
        telegram_bot_token="x", telegram_user_id=1, groq_api_key="x", database_url=f"sqlite:///{db}"
    )

    first, _ = ingest_url("http://www.example.com/article", FakeLLM(), settings)  # type: ignore[arg-type]
    for again in ("https://www.example.com/article", "https://example.com/article/", "http://example.com/article"):
        item, created = ingest_url(again, FakeLLM(), settings)  # type: ignore[arg-type]
        assert created is False, again
        assert item.id == first.id
    _, created = ingest_url("https://example.com/other", FakeLLM(), settings)  # type: ignore[arg-type]
    assert created is True

    session = get_session()
    try:
        assert session.query(Item).count() == 2
    finally:
        session.close()


def test_page_that_could_not_be_fetched_is_not_saved_again_under_another_form(tmp_path, monkeypatch):
    from readurlist.ingest.extract import FetchError

    db = tmp_path / "t.db"
    init_db(f"sqlite:///{db}")

    def refuse(url, timeout=30.0):
        raise FetchError("could not fetch (HTTP 403)", status_code=403)

    monkeypatch.setattr("readurlist.ingest.extract_article", refuse)
    settings = Settings(
        telegram_bot_token="x", telegram_user_id=1, groq_api_key="x", database_url=f"sqlite:///{db}"
    )

    first, created1 = ingest_url("http://www.example.com/paper", FakeLLM(), settings)  # type: ignore[arg-type]
    second, created2 = ingest_url("https://example.com/paper/", FakeLLM(), settings)  # type: ignore[arg-type]
    assert (created1, created2) == (True, False)
    assert second.id == first.id
