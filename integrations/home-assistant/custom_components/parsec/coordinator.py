"""Keeps every printer's latest state from Parsec: a full read now and then, and the live stream in between."""

from __future__ import annotations

import asyncio
import logging
from datetime import timedelta
from typing import Any

from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant
from homeassistant.exceptions import ConfigEntryAuthFailed
from homeassistant.helpers.update_coordinator import DataUpdateCoordinator, UpdateFailed

from .api import ParsecApi, ParsecAuthError, ParsecError
from .const import (
    DOMAIN,
    RECONNECT_SECONDS,
    REFRESH_SECONDS,
    STATUS_ERROR,
    STATUS_FAILED,
    STATUS_FINISHED,
    STATUS_IDLE,
    STATUS_OFFLINE,
    STATUS_PAUSED,
    STATUS_PREPARING,
    STATUS_PRINTING,
)

_LOGGER = logging.getLogger(__name__)

Printer = dict[str, Any]

# HMS severities that mean the printer needs someone.
_SERIOUS = {"fatal", "serious"}


def telemetry(printer: Printer) -> dict[str, Any]:
    return printer.get("telemetry") or {}


def issues(printer: Printer) -> list[dict[str, Any]]:
    """The print's own error first, then the printer's HMS errors."""
    t = telemetry(printer)
    found = [t["printError"]] if t.get("printError") else []
    return found + list(t.get("hms") or [])


def status(printer: Printer) -> str:
    """One word for what a printer is doing, for lights and automations."""
    if not printer.get("watched") or not printer.get("connected"):
        return STATUS_OFFLINE
    t = telemetry(printer)
    state = (t.get("state") or "").upper()
    if state == "FAILED":
        return STATUS_FAILED
    if state == "PAUSE":
        # Paused by a serious problem is an error; paused by hand (or for a filament change) is just paused.
        # Bambu printers keep warnings like a loose belt or a dirty lidar while printing on, so a warning alone
        # never outranks printing, finished or idle: it shows in Needs attention and Error instead.
        if t.get("printError") or any(i.get("severity") in _SERIOUS for i in issues(printer)):
            return STATUS_ERROR
        return STATUS_PAUSED
    if state == "RUNNING":
        return STATUS_PRINTING
    if state in ("PREPARE", "SLICING", "INIT"):
        return STATUS_PREPARING
    if state == "FINISH":
        return STATUS_FINISHED
    return STATUS_IDLE


def needs_attention(printer: Printer) -> bool:
    """Something for a person to look at: an error, a stopped print, or a stage that wants a hand."""
    if status(printer) in (STATUS_ERROR, STATUS_FAILED):
        return True
    t = telemetry(printer)
    stage = t.get("stage") or {}
    if stage.get("attention"):
        return True
    return any(i.get("severity") != "info" for i in issues(printer))


class ParsecCoordinator(DataUpdateCoordinator[dict[int, Printer]]):
    """Printers by Parsec id."""

    config_entry: ConfigEntry

    def __init__(self, hass: HomeAssistant, entry: ConfigEntry, api: ParsecApi) -> None:
        super().__init__(
            hass,
            _LOGGER,
            config_entry=entry,
            name=DOMAIN,
            update_interval=timedelta(seconds=REFRESH_SECONDS),
        )
        self.api = api
        self._stream_task: asyncio.Task[None] | None = None

    async def _async_update_data(self) -> dict[int, Printer]:
        try:
            printers = await self.api.printers_live()
        except ParsecAuthError as err:
            raise ConfigEntryAuthFailed(str(err)) from err
        except ParsecError as err:
            raise UpdateFailed(str(err)) from err
        return {p["id"]: p for p in printers}

    def start_stream(self) -> None:
        self._stream_task = self.config_entry.async_create_background_task(
            self.hass, self._follow(), f"{DOMAIN} live stream"
        )

    async def stop_stream(self) -> None:
        if self._stream_task:
            self._stream_task.cancel()
            try:
                await self._stream_task
            except asyncio.CancelledError:
                pass
            self._stream_task = None

    async def _follow(self) -> None:
        """Follow the live stream for as long as the entry is loaded, reconnecting when it drops."""
        attempt = 0
        while True:
            try:
                async for printer in self.api.stream():
                    attempt = 0
                    data = dict(self.data or {})
                    data[printer["id"]] = printer
                    self.async_set_updated_data(data)
                _LOGGER.debug("Parsec's live stream ended; reconnecting")
            except ParsecAuthError:
                _LOGGER.warning("Parsec refused the token; reauthenticate the Parsec integration")
                self.config_entry.async_start_reauth(self.hass)
                return
            except ParsecError as err:
                _LOGGER.debug("Parsec's live stream dropped: %s", err)
            wait = RECONNECT_SECONDS[min(attempt, len(RECONNECT_SECONDS) - 1)]
            attempt += 1
            # After a few failed tries, a full read tells Home Assistant whether Parsec is there at all, so the
            # entities go unavailable while it isn't.
            if attempt >= 3:
                await self.async_request_refresh()
            await asyncio.sleep(wait)
