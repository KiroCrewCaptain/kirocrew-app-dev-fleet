"""Reading a small JSON request body within a byte budget.

A copy of Kiro Crew's ``kiro_crew.dashboard.handlers._shared.read_bounded_json``, which
the built-in imported from the gateway, reduced to the defaults this app calls it with.
``tests/test_vendored_host_values.py`` sends both the same requests and holds them to
the same answers. A failure there means Kiro Crew changed it: update the copy, never the
comparison.
"""

from __future__ import annotations

import json
from typing import Any

from aiohttp import web

__all__ = ["read_bounded_json"]

#: Kiro Crew's default body cap for the small JSON-object routes.
_MAX_BODY_BYTES = 64 * 1024


def _declares_json(content_type: str) -> bool:
    """``application/json`` or a ``+json`` structured suffix, and nothing else.

    ``text/plain`` and an absent header (which aiohttp reports as
    ``application/octet-stream``) are CORS simple types a cross-origin page can send
    with no preflight, so they are refused.
    """
    ct = content_type.strip().lower()
    return ct == "application/json" or (ct.startswith("application/") and ct.endswith("+json"))


def _error(message: str, code: str, status: int) -> web.Response:
    return web.json_response({"error": message, "code": code}, status=status)


async def read_bounded_json(
    request: web.Request,
) -> tuple[dict[str, Any] | None, web.Response | None]:
    """Read and parse a JSON *object* request body of at most 64 KiB.

    Returns ``(body, None)``, or ``(None, error_response)`` for the caller to return:
    413 for a body over the cap (declared, or counted while it streams in), 415 for a
    body without a JSON content type, 400 for one that is not JSON or not an object.
    The answers are Kiro Crew's ``read_bounded_json`` with its defaults, the only way
    this app calls it. A disconnect mid-body propagates, as there.
    """
    if request.content_length and request.content_length > _MAX_BODY_BYTES:
        return None, _error("payload too large", "payload_too_large", 413)
    if request.can_read_body and not _declares_json(request.content_type or ""):
        return None, _error(
            "JSON body requires Content-Type: application/json", "unsupported_media_type", 415
        )
    chunks: list[bytes] = []
    received = 0
    async for chunk in request.content.iter_chunked(8192):
        received += len(chunk)
        if received > _MAX_BODY_BYTES:
            return None, _error("payload too large", "payload_too_large", 413)
        chunks.append(chunk)
    try:
        body = json.loads(b"".join(chunks).decode(request.charset or "utf-8"))
    except (LookupError, RecursionError, ValueError):
        return None, _error("invalid JSON", "invalid_json", 400)
    if not isinstance(body, dict):
        return None, _error("body must be a JSON object", "body_not_object", 400)
    return body, None
