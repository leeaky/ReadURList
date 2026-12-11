import pytest

from readurlist.db import reset_engine


@pytest.fixture(autouse=True)
def _reset_db():
    yield
    reset_engine()


@pytest.fixture(autouse=True)
def _no_real_gist_writer(monkeypatch):
    """Tests never reach OpenAI with a key from the dev .env (env vars beat .env)."""
    monkeypatch.setenv("OPENAI_API_KEY", "")
    monkeypatch.setenv("MODEL_GIST", "")
