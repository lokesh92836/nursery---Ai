import base64
import binascii
from collections.abc import Callable
import json
from typing import Any

from fastapi import Response

from app.core.errors import AppError

DEFAULT_PAGE_LIMIT = 50
MAX_PAGE_LIMIT = 500


def encode_cursor(sort_value: str, item_id: str) -> str:
    payload = json.dumps({"s": sort_value, "i": item_id}, separators=(",", ":"), ensure_ascii=False)
    return base64.urlsafe_b64encode(payload.encode("utf-8")).decode("ascii").rstrip("=")


def decode_cursor(cursor: str) -> tuple[str, str]:
    try:
        padded = cursor + "=" * (-len(cursor) % 4)
        decoded = base64.urlsafe_b64decode(padded.encode("ascii")).decode("utf-8")
        data = json.loads(decoded)
        if not isinstance(data, dict) or not isinstance(data.get("s"), str) or not isinstance(data.get("i"), str):
            raise ValueError("malformed cursor")
        return data["s"], data["i"]
    except (ValueError, UnicodeDecodeError, binascii.Error) as exc:
        raise AppError(422, "invalid_cursor", "The pagination cursor is invalid.") from exc


def paginate_records(
    records: list[dict[str, Any]],
    *,
    limit: int | None = None,
    cursor: str | None = None,
    sort_field: str = "created_at",
    reverse: bool = True,
    response: Response | None = None,
    sort_key: Callable[[dict[str, Any]], str] | None = None,
) -> list[dict[str, Any]] | dict[str, Any]:
    """Return all records when unpaginated (legacy) or a cursor-paginated envelope."""
    if limit is None and cursor is None:
        return records

    extract = sort_key or (lambda item: str(item.get(sort_field) or ""))
    ordered = sorted(
        records,
        key=lambda item: (extract(item), str(item.get("id") or "")),
        reverse=reverse,
    )
    if cursor is not None:
        cursor_sort, cursor_id = decode_cursor(cursor)
        cursor_pair = (cursor_sort, cursor_id)
        ordered = [
            item
            for item in ordered
            if (
                (extract(item), str(item.get("id") or "")) < cursor_pair
                if reverse
                else (extract(item), str(item.get("id") or "")) > cursor_pair
            )
        ]

    page_size = limit or DEFAULT_PAGE_LIMIT
    page_items = ordered[:page_size]
    has_more = len(ordered) > page_size
    next_cursor = (
        encode_cursor(extract(page_items[-1]), str(page_items[-1].get("id") or ""))
        if has_more and page_items
        else None
    )
    if response is not None:
        response.headers["X-Has-More"] = "true" if has_more else "false"
        if next_cursor is not None:
            response.headers["X-Next-Cursor"] = next_cursor
    return {
        "items": page_items,
        "next_cursor": next_cursor,
        "has_more": has_more,
    }
