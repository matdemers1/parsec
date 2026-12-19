"""Parsec for Home Assistant (PARSEC-T-32.1).

Parsec already holds the one connection to each printer, so Home Assistant follows Parsec instead of the printers:
a device per printer, kept current from Parsec's live stream (/api/printers/live/stream) with a personal API token.
"""

from __future__ import annotations

from homeassistant.config_entries import ConfigEntry
from homeassistant.const import Platform
from homeassistant.core import HomeAssistant
from homeassistant.helpers.aiohttp_client import async_get_clientsession

from .api import ParsecApi
from .const import CONF_TOKEN, CONF_URL
from .coordinator import ParsecCoordinator

PLATFORMS = [Platform.BINARY_SENSOR, Platform.LIGHT, Platform.SENSOR]

type ParsecConfigEntry = ConfigEntry[ParsecCoordinator]


async def async_setup_entry(hass: HomeAssistant, entry: ParsecConfigEntry) -> bool:
    api = ParsecApi(async_get_clientsession(hass), entry.data[CONF_URL], entry.data[CONF_TOKEN])
    coordinator = ParsecCoordinator(hass, entry, api)
    await coordinator.async_config_entry_first_refresh()
    entry.runtime_data = coordinator
    await hass.config_entries.async_forward_entry_setups(entry, PLATFORMS)
    coordinator.start_stream()
    return True


async def async_unload_entry(hass: HomeAssistant, entry: ParsecConfigEntry) -> bool:
    await entry.runtime_data.stop_stream()
    return await hass.config_entries.async_unload_platforms(entry, PLATFORMS)
