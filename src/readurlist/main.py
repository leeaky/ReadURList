from __future__ import annotations

import logging
from pathlib import Path

from readurlist.bot import build_app
from readurlist.config import get_settings
from readurlist.db import init_db
from readurlist.llm import GroqProvider
from readurlist.logs import setup_logging

# The worker runs hidden (docs/run-worker-hidden.vbs), so its output is also kept here.
LOG_PATH = Path(__file__).resolve().parents[2] / "data" / "logs" / "worker.log"


def main() -> None:
    settings = get_settings()
    setup_logging(settings, LOG_PATH)
    try:
        _run(settings)
    except Exception:
        logging.getLogger(__name__).exception("Worker stopped")
        raise


def _run(settings) -> None:
    settings.ensure_data_dir()
    init_db(settings.database_url)

    llm = GroqProvider(api_key=settings.groq_api_key)
    app = build_app(settings, llm)

    logging.getLogger(__name__).info(
        "ReadURList starting (allowlisted user=%s, llm=groq, digest=%02d:00)",
        settings.telegram_user_id,
        settings.digest_hour,
    )
    app.run_polling(allowed_updates=["message", "callback_query"])


if __name__ == "__main__":
    main()
