"""Constants for the Parsec integration (PARSEC-T-32.1)."""

from __future__ import annotations

DOMAIN = "parsec"

CONF_URL = "url"
CONF_TOKEN = "token"

# A full read of /api/printers/live this often, besides the live stream, in case an event was missed.
REFRESH_SECONDS = 300
# Waits between stream reconnects, growing to the last one.
RECONNECT_SECONDS = (2, 5, 10, 30, 60)

# What a printer is doing, in one word: what lights and automations key off.
STATUS_OFFLINE = "offline"
STATUS_IDLE = "idle"
STATUS_PREPARING = "preparing"
STATUS_PRINTING = "printing"
STATUS_PAUSED = "paused"
STATUS_FINISHED = "finished"
STATUS_FAILED = "failed"
STATUS_ERROR = "error"

STATUSES = [
    STATUS_OFFLINE,
    STATUS_IDLE,
    STATUS_PREPARING,
    STATUS_PRINTING,
    STATUS_PAUSED,
    STATUS_FINISHED,
    STATUS_FAILED,
    STATUS_ERROR,
]
