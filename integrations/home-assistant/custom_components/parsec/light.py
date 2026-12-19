"""The printer's chamber light, switched through Parsec (needs a Read and change token and control of the printer)."""

from __future__ import annotations

from typing import Any

from homeassistant.components.light import ColorMode, LightEntity
from homeassistant.core import HomeAssistant
from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers.entity_platform import AddEntitiesCallback

from . import ParsecConfigEntry
from .api import ParsecError
from .coordinator import ParsecCoordinator, telemetry
from .entity import ParsecEntity, add_for_new_printers

# Parsec only takes commands for a printer you own or were given Control of (PARSEC-P-19), over the LAN.
_CONTROL = {"owner", "control"}


async def async_setup_entry(hass: HomeAssistant, entry: ParsecConfigEntry, add: AddEntitiesCallback) -> None:
    def make(coordinator: ParsecCoordinator, pid: int) -> list[ChamberLight]:
        printer = coordinator.data.get(pid, {})
        return [ChamberLight(coordinator, pid)] if printer.get("access") in _CONTROL else []

    add_for_new_printers(entry, entry.runtime_data, add, make)


class ChamberLight(ParsecEntity, LightEntity):
    _attr_translation_key = "chamber_light"
    _attr_color_mode = ColorMode.ONOFF
    _attr_supported_color_modes = {ColorMode.ONOFF}

    def __init__(self, coordinator: ParsecCoordinator, printer_id: int) -> None:
        super().__init__(coordinator, printer_id, "chamber_light")

    @property
    def available(self) -> bool:
        p = self.printer
        return super().available and p.get("connection") == "lan" and bool(p.get("connected"))

    @property
    def is_on(self) -> bool | None:
        return (telemetry(self.printer).get("lights") or {}).get("chamber")

    async def _switch(self, on: bool) -> None:
        try:
            await self.coordinator.api.command(self.printer_id, {"kind": "light", "on": on})
        except ParsecError as err:
            raise HomeAssistantError(f"Parsec couldn't switch the light: {err}") from err

    async def async_turn_on(self, **kwargs: Any) -> None:
        await self._switch(True)

    async def async_turn_off(self, **kwargs: Any) -> None:
        await self._switch(False)
