"""The worker runs hidden, so it keeps its log in a file, with no secrets (warranty, 2026-12-14)."""

import logging
from logging.handlers import RotatingFileHandler
from urllib.parse import quote

import pytest

import readurlist.main as main_module
from readurlist.config import Settings
from readurlist.logs import setup_logging

TOKEN = "123456:AAsecret-token"
GROQ = "gsk_secretgroq"
OPENAI = "sk-secretopenai"
DB_URL = "postgresql+psycopg://postgres.ref:p%40ss-word@db.example.com:5432/postgres"


def _settings():
    return Settings(telegram_bot_token=TOKEN, telegram_user_id=1, groq_api_key=GROQ,
                    openai_api_key=OPENAI, database_url=DB_URL)


@pytest.fixture(autouse=True)
def _restore_logging():
    root = logging.getLogger()
    before, level = list(root.handlers), root.level
    levels = {n: logging.getLogger(n).level for n in ("httpx", "httpcore")}
    yield
    for handler in root.handlers:
        if handler not in before:
            handler.close()
    root.handlers, root.level = before, level
    for name, value in levels.items():
        logging.getLogger(name).setLevel(value)


def test_logs_go_to_a_rotating_file_and_to_stdout(tmp_path, capsys):
    path = tmp_path / "logs" / "worker.log"
    setup_logging(_settings(), path)
    logging.getLogger("readurlist.test").info("digest was ranked")

    assert "INFO [readurlist.test] digest was ranked" in path.read_text(encoding="utf-8")
    assert "digest was ranked" in capsys.readouterr().out
    files = [h for h in logging.getLogger().handlers if isinstance(h, RotatingFileHandler)]
    assert [(h.maxBytes, h.backupCount) for h in files] == [(1_000_000, 3)]


def test_no_secret_reaches_the_log_even_in_a_traceback(tmp_path, capsys):
    path = tmp_path / "worker.log"
    setup_logging(_settings(), path)
    log = logging.getLogger("readurlist.test")
    log.warning("url=%s", f"https://api.telegram.org/bot{TOKEN}/sendMessage")
    try:
        raise ValueError(f"The token `{TOKEN}` was rejected; {GROQ} {OPENAI} {DB_URL} p@ss-word")
    except ValueError:
        log.exception("boom")

    for text in (path.read_text(encoding="utf-8"), capsys.readouterr().out):
        assert "Traceback" in text
        for secret in (TOKEN, GROQ, OPENAI, DB_URL, "p%40ss-word", "p@ss-word"):
            assert secret not in text


def test_http_request_lines_are_not_logged(tmp_path):
    # httpx logs every request URL at INFO, and Telegram's carry the bot token.
    path = tmp_path / "worker.log"
    setup_logging(_settings(), path)
    for name in ("httpx", "httpcore"):
        logging.getLogger(name).info("HTTP Request: POST https://api.telegram.org/bot…")
    assert path.read_text(encoding="utf-8") == ""


def test_the_worker_logs_a_crash_to_the_file_in_the_repo_data_folder(tmp_path, monkeypatch):
    assert main_module.LOG_PATH.parts[-3:] == ("data", "logs", "worker.log")
    assert (main_module.LOG_PATH.parents[2] / "pyproject.toml").is_file()
    path = tmp_path / "worker.log"
    monkeypatch.setattr(main_module, "LOG_PATH", path)
    monkeypatch.setattr(main_module, "get_settings", _settings)

    def fail(url):
        raise RuntimeError("database is unreachable")

    monkeypatch.setattr(main_module, "init_db", fail)
    with pytest.raises(RuntimeError):
        main_module.main()
    text = path.read_text(encoding="utf-8")
    assert "Worker stopped" in text and "database is unreachable" in text


# SQLAlchemy reads these passwords; urllib's urlsplit does not.
@pytest.mark.parametrize("password", ["pa#ss-word", "pa?ss-word", "pa/ss-word", "pa[ss-word", "pa]ss word"])
def test_an_awkward_database_password_is_blanked_and_the_worker_starts(tmp_path, password):
    url = f"postgresql+psycopg://postgres.ref:{password}@db.example.com:5432/postgres"
    settings = Settings(telegram_bot_token=TOKEN, telegram_user_id=1, groq_api_key=GROQ,
                        database_url=url)
    path = tmp_path / "worker.log"
    setup_logging(settings, path)
    encoded = quote(password, safe="")
    logging.getLogger("readurlist.test").warning("%s | %s | %s", url, password, encoded)

    text = path.read_text(encoding="utf-8")
    assert "*** | *** | ***" in text
    assert password not in text and encoded not in text


def test_a_database_url_that_cannot_be_read_is_blanked_whole(tmp_path):
    url = "postgresql://user:secret@db.example.com:not-a-port/postgres"
    path = tmp_path / "worker.log"
    setup_logging(Settings(telegram_bot_token=TOKEN, telegram_user_id=1, groq_api_key=GROQ,
                           database_url=url), path)
    logging.getLogger("readurlist.test").warning("bad url %s", url)
    assert "bad url ***" in path.read_text(encoding="utf-8")
