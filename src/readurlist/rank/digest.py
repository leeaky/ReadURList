from __future__ import annotations

from datetime import date

MESSAGE_LIMIT = 4096  # Telegram rejects a longer message
_NUMBER_ROOM = len("999/999\n")


def should_send_digest(*, existing_run_on: date | None, today: date) -> bool:
    """True when no digest has been recorded for `today`."""
    return existing_run_on != today


def split_message(blocks: list[str], limit: int = MESSAGE_LIMIT) -> list[str]:
    """Pack blocks, joined by newlines, into messages of at most `limit` characters.

    A digest that fits is one message, as it is. A longer one goes out in parts, each
    starting "1/2", "2/2", so that a missing part shows (owner, 2026-12-14).
    """
    whole = "\n".join(blocks)
    if len(whole) <= limit:
        return [whole]
    parts = _pack(blocks, limit - _NUMBER_ROOM)
    return [f"{n}/{len(parts)}\n{part}" for n, part in enumerate(parts, 1)]


def _pack(blocks: list[str], limit: int) -> list[str]:
    """A split falls between blocks. Only a block too long on its own is cut, at line
    ends, and a line too long on its own, mid-line.
    """
    pieces: list[str] = []
    for block in blocks:
        for piece in [block] if len(block) <= limit else block.split("\n"):
            pieces += [piece[i : i + limit] for i in range(0, len(piece), limit)] or [""]
    parts = pieces[:1]
    for piece in pieces[1:]:
        if len(parts[-1]) + 1 + len(piece) <= limit:
            parts[-1] += "\n" + piece
        else:
            parts.append(piece)
    return [p for p in parts if p.strip()]  # Telegram rejects a blank message
