"""The worker's log: stdout and a rotating file, with secrets blanked."""

from __future__ import annotations

import logging
import sys
from logging.handlers import RotatingFileHandler
from pathlib import Path
from urllib.parse import quote

from sqlalchemy.engine import make_url

from readurlist.config import Settings


class _Redacting(logging.Formatter):
    def __init__(self, settings: Settings):
        super().__init__("%(asctime)s %(levelname)s [%(name)s] %(message)s")
        secrets = [settings.telegram_bot_token, settings.groq_api_key, settings.openai_api_key]
        url = settings.database_url
        try:  # read it as the database library does: urlsplit trips on #, ?, / and []
            password = make_url(url).password
        except Exception:
            secrets.append(url)  # unreadable, so blank all of it; init_db reports the error
        else:
            if password:
                secrets += [url, password, quote(password, safe="")]
        # Longest first, so the whole URL is blanked before the password inside it.
        self._secrets = sorted({s for s in secrets if len(s) > 3}, key=len, reverse=True)

    def format(self, record: logging.LogRecord) -> str:
        text = super().format(record)  # includes any traceback
        for secret in self._secrets:
            text = text.replace(secret, "***")
        return text


def setup_logging(settings: Settings, path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    formatter = _Redacting(settings)
    root = logging.getLogger()
    root.setLevel(logging.INFO)
    for handler in (
        logging.StreamHandler(sys.stdout),
        RotatingFileHandler(path, maxBytes=1_000_000, backupCount=3, encoding="utf-8"),
    ):
        handler.setFormatter(formatter)
        root.addHandler(handler)
    # httpx logs each request URL at INFO, and Telegram's carry the bot token.
    for name in ("httpx", "httpcore"):
        logging.getLogger(name).setLevel(logging.WARNING)
