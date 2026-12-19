"""The base for every Parsec entity: one device per printer."""

from __future__ import annotations

from collections.abc import Callable
from typing import Any

from homeassistant.config_entries import ConfigEntry
from homeassistant.core import callback
from homeassistant.helpers.device_registry import DeviceInfo
from homeassistant.helpers.entity import Entity
from homeassistant.helpers.update_coordinator import CoordinatorEntity

from .const import DOMAIN
from .coordinator import ParsecCoordinator, Printer

_MODELS = {"x1c": "X1 Carbon", "x1e": "X1E", "p1s": "P1S", "p1p": "P1P", "a1": "A1", "a1m": "A1 mini",
           "h2s": "H2S", "h2d": "H2D", "h2c": "H2C", "x2d": "X2D", "p2s": "P2S"}


class ParsecEntity(CoordinatorEntity[ParsecCoordinator]):
    _attr_has_entity_name = True

    def __init__(self, coordinator: ParsecCoordinator, printer_id: int, key: str) -> None:
        super().__init__(coordinator)
        self.printer_id = printer_id
        base = coordinator.config_entry.unique_id or coordinator.config_entry.entry_id
        self._attr_unique_id = f"{base}-{printer_id}-{key}"
        p = self.printer
        model = str(p.get("model") or "")
        firmware = (p.get("telemetry") or {}).get("firmware")
        self._attr_device_info = DeviceInfo(
            identifiers={(DOMAIN, f"{base}-{printer_id}")},
            name=p.get("name") or p.get("code") or f"Printer {printer_id}",
            manufacturer="Bambu Lab",
            model=_MODELS.get(model.lower(), model.upper() or None),
            sw_version=firmware,
            configuration_url=f"{coordinator.api.url}/printers/{p.get('code') or printer_id}",
        )

    @property
    def printer(self) -> Printer:
        return (self.coordinator.data or {}).get(self.printer_id, {})

    @property
    def available(self) -> bool:
        return super().available and self.printer_id in (self.coordinator.data or {})


def add_for_new_printers(
    entry: ConfigEntry,
    coordinator: ParsecCoordinator,
    add: Callable[[list[Entity]], Any],
    make: Callable[[ParsecCoordinator, int], list[Entity]],
) -> None:
    """Add entities for every printer now, and for printers that turn up later (a new one, or one shared with you)."""
    known: set[int] = set()

    @callback
    def check() -> None:
        new = [pid for pid in (coordinator.data or {}) if pid not in known]
        if not new:
            return
        known.update(new)
        add([e for pid in new for e in make(coordinator, pid)])

    check()
    entry.async_on_unload(coordinator.async_add_listener(check))
