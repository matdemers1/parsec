"""Yes/no sensors for each printer: connected, needs attention, door open."""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass

from homeassistant.components.binary_sensor import (
    BinarySensorDeviceClass,
    BinarySensorEntity,
    BinarySensorEntityDescription,
)
from homeassistant.const import EntityCategory
from homeassistant.core import HomeAssistant
from homeassistant.helpers.entity_platform import AddEntitiesCallback

from . import ParsecConfigEntry
from .coordinator import ParsecCoordinator, Printer, needs_attention, telemetry
from .entity import ParsecEntity, add_for_new_printers


@dataclass(frozen=True, kw_only=True)
class ParsecBinaryDescription(BinarySensorEntityDescription):
    value_fn: Callable[[Printer], bool | None]


BINARY_SENSORS: tuple[ParsecBinaryDescription, ...] = (
    ParsecBinaryDescription(
        key="connected",
        translation_key="connected",
        device_class=BinarySensorDeviceClass.CONNECTIVITY,
        entity_category=EntityCategory.DIAGNOSTIC,
        value_fn=lambda p: bool(p.get("watched") and p.get("connected")),
    ),
    ParsecBinaryDescription(
        key="attention",
        translation_key="attention",
        device_class=BinarySensorDeviceClass.PROBLEM,
        value_fn=needs_attention,
    ),
    ParsecBinaryDescription(
        key="door",
        translation_key="door",
        device_class=BinarySensorDeviceClass.DOOR,
        value_fn=lambda p: telemetry(p).get("doorOpen"),
    ),
)


async def async_setup_entry(hass: HomeAssistant, entry: ParsecConfigEntry, add: AddEntitiesCallback) -> None:
    def make(coordinator: ParsecCoordinator, pid: int) -> list[ParsecBinarySensor]:
        return [ParsecBinarySensor(coordinator, pid, d) for d in BINARY_SENSORS]

    add_for_new_printers(entry, entry.runtime_data, add, make)


class ParsecBinarySensor(ParsecEntity, BinarySensorEntity):
    entity_description: ParsecBinaryDescription

    def __init__(self, coordinator: ParsecCoordinator, printer_id: int, description: ParsecBinaryDescription) -> None:
        super().__init__(coordinator, printer_id, description.key)
        self.entity_description = description

    @property
    def is_on(self) -> bool | None:
        return self.entity_description.value_fn(self.printer)
