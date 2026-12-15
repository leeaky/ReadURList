import asyncio
from types import SimpleNamespace

from readurlist.bot.handlers import handle_start
from readurlist.config import Settings


def test_start_describes_the_digest_as_it_is_now():
    """The digest has had no Mark read or Skip buttons since stage 8 (I13)."""
    settings = Settings(telegram_bot_token="x", telegram_user_id=1, groq_api_key="x")
    replies: list[str] = []

    async def reply_text(text, **kwargs):
        replies.append(text)

    update = SimpleNamespace(
        effective_user=SimpleNamespace(id=1), message=SimpleNamespace(reply_text=reply_text)
    )
    context = SimpleNamespace(application=SimpleNamespace(bot_data={"settings": settings}))
    asyncio.run(handle_start(update, context))

    [digest_line] = [line for line in replies[0].splitlines() if "Daily digest" in line]
    assert digest_line == "• Daily digest: the day's reads within your budget. Mark them read on the website."
