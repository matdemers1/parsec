"""A small client for Parsec's printer API (docs/API.md): the live list, its event stream, and printer commands."""

from __future__ import annotations

import json
from collections.abc import AsyncIterator
from typing import Any

import aiohttp


class ParsecError(Exception):
    """Parsec couldn't be reached, or answered with an error."""


class ParsecAuthError(ParsecError):
    """The token was refused (bad, expired or revoked)."""


class ParsecApi:
    """Talks to one Parsec server with one personal API token."""

    def __init__(self, session: aiohttp.ClientSession, url: str, token: str) -> None:
        self._session = session
        self.url = url.rstrip("/")
        self._token = token

    @property
    def _headers(self) -> dict[str, str]:
        return {"Authorization": f"Bearer {self._token}"}

    async def _check(self, resp: aiohttp.ClientResponse) -> None:
        if resp.status == 401:
            raise ParsecAuthError("Parsec refused the token")
        if resp.status >= 400:
            try:
                body = await resp.json(content_type=None)
                message = body.get("error") if isinstance(body, dict) else None
            except (aiohttp.ContentTypeError, json.JSONDecodeError, ValueError):
                message = None
            raise ParsecError(message or f"Parsec answered {resp.status}")

    async def printers_live(self) -> list[dict[str, Any]]:
        """Every printer you can see, as it last reported."""
        try:
            async with self._session.get(
                f"{self.url}/api/printers/live",
                headers=self._headers,
                timeout=aiohttp.ClientTimeout(total=20),
            ) as resp:
                await self._check(resp)
                data = await resp.json(content_type=None)
        except aiohttp.ClientError as err:
            raise ParsecError(f"Can't reach Parsec: {err}") from err
        if not isinstance(data, list):
            raise ParsecError("Parsec's answer wasn't a list of printers")
        return data

    async def stream(self) -> AsyncIterator[dict[str, Any]]:
        """Each printer as it changes, from /api/printers/live/stream (server-sent events).

        Parsec sends every printer once on connect, then one `printer` event per change, and a `ping` every 25 s.
        Ends (or raises) when the connection drops; the caller reconnects.
        """
        timeout = aiohttp.ClientTimeout(total=None, connect=20, sock_read=90)
        try:
            async with self._session.get(
                f"{self.url}/api/printers/live/stream",
                headers={**self._headers, "Accept": "text/event-stream"},
                timeout=timeout,
            ) as resp:
                await self._check(resp)
                event = "message"
                data: list[str] = []
                async for raw in resp.content:
                    line = raw.decode("utf-8").rstrip("\r\n")
                    if line == "":
                        if event == "printer" and data:
                            try:
                                yield json.loads("\n".join(data))
                            except json.JSONDecodeError:
                                pass
                        event, data = "message", []
                    elif line.startswith(":"):
                        continue
                    else:
                        field, _, value = line.partition(":")
                        value = value[1:] if value.startswith(" ") else value
                        if field == "event":
                            event = value
                        elif field == "data":
                            data.append(value)
        except aiohttp.ClientError as err:
            raise ParsecError(f"Lost Parsec's live stream: {err}") from err

    async def command(self, printer_id: int, body: dict[str, Any]) -> None:
        """Send a printer command (needs a Read and change token, and control of the printer)."""
        try:
            async with self._session.post(
                f"{self.url}/api/printers/{printer_id}/command",
                headers=self._headers,
                json=body,
                timeout=aiohttp.ClientTimeout(total=20),
            ) as resp:
                await self._check(resp)
        except aiohttp.ClientError as err:
            raise ParsecError(f"Can't reach Parsec: {err}") from err
