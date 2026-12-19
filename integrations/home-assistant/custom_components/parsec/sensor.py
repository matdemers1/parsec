"""Sensors for each printer: status, progress, time left, job, temperatures, filament, errors."""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Any

from homeassistant.components.sensor import (
    SensorDeviceClass,
    SensorEntity,
    SensorEntityDescription,
    SensorStateClass,
)
from homeassistant.const import (
    PERCENTAGE,
    SIGNAL_STRENGTH_DECIBELS_MILLIWATT,
    EntityCategory,
    UnitOfTemperature,
    UnitOfTime,
)
from homeassistant.core import HomeAssistant
from homeassistant.helpers.entity_platform import AddEntitiesCallback
from homeassistant.util import dt as dt_util

from . import ParsecConfigEntry
from .const import STATUS_PAUSED, STATUS_PREPARING, STATUS_PRINTING, STATUSES
from .coordinator import ParsecCoordinator, Printer, issues, status, telemetry
from .entity import ParsecEntity, add_for_new_printers


def _job(p: Printer) -> dict[str, Any]:
    return telemetry(p).get("job") or {}


def _temp(which: str) -> Callable[[Printer], float | None]:
    def value(p: Printer) -> float | None:
        t = (telemetry(p).get("temps") or {}).get(which)
        return t.get("current") if t else None

    return value


def _temp_target(which: str) -> Callable[[Printer], dict[str, Any]]:
    def attrs(p: Printer) -> dict[str, Any]:
        t = (telemetry(p).get("temps") or {}).get(which)
        return {"target": t.get("target")} if t else {}

    return attrs


def _working(p: Printer) -> bool:
    return status(p) in (STATUS_PRINTING, STATUS_PAUSED, STATUS_PREPARING)


def _finish(p: Printer) -> datetime | None:
    left = _job(p).get("remainingMin")
    if left is None or not _working(p):
        return None
    at = dt_util.parse_datetime(p["updatedAt"]) if p.get("updatedAt") else None
    return (at or dt_util.utcnow()) + timedelta(minutes=left)


def _active_tray(p: Printer) -> dict[str, Any] | None:
    ams = telemetry(p).get("ams") or {}
    active = ams.get("active")
    if active == "external":
        return ams.get("external")
    if isinstance(active, dict):
        for unit in ams.get("units") or []:
            if unit.get("id") == active.get("unit"):
                for tray in unit.get("trays") or []:
                    if tray.get("slot") == active.get("slot"):
                        return tray
    return None


def _filament(p: Printer) -> str | None:
    tray = _active_tray(p)
    if not tray or tray.get("empty"):
        return None
    return tray.get("brand") or tray.get("type")


def _filament_attrs(p: Printer) -> dict[str, Any]:
    tray = _active_tray(p)
    if not tray:
        return {}
    colour = tray.get("colour")
    rgb = [int(colour[i : i + 2], 16) for i in (1, 3, 5)] if colour and len(colour) >= 7 else None
    return {"type": tray.get("type"), "colour": colour, "rgb_color": rgb, "remain": tray.get("remain")}


def _error(p: Printer) -> str | None:
    found = issues(p)
    if not found:
        return None
    first = found[0]
    return (first.get("text") or first.get("code") or "Error")[:255]


def _error_attrs(p: Printer) -> dict[str, Any]:
    return {"count": len(issues(p)), "issues": issues(p)}


@dataclass(frozen=True, kw_only=True)
class ParsecSensorDescription(SensorEntityDescription):
    value_fn: Callable[[Printer], Any]
    attrs_fn: Callable[[Printer], dict[str, Any]] | None = None


SENSORS: tuple[ParsecSensorDescription, ...] = (
    ParsecSensorDescription(
        key="status",
        translation_key="status",
        device_class=SensorDeviceClass.ENUM,
        options=STATUSES,
        value_fn=status,
        attrs_fn=lambda p: {"state": telemetry(p).get("state"), "connection": p.get("connection"),
                            "why_offline": p.get("error"), "access": p.get("access")},
    ),
    ParsecSensorDescription(
        key="stage",
        translation_key="stage",
        value_fn=lambda p: (telemetry(p).get("stage") or {}).get("label"),
    ),
    ParsecSensorDescription(
        key="progress",
        translation_key="progress",
        native_unit_of_measurement=PERCENTAGE,
        state_class=SensorStateClass.MEASUREMENT,
        value_fn=lambda p: _job(p).get("percent"),
    ),
    ParsecSensorDescription(
        key="remaining",
        translation_key="remaining",
        device_class=SensorDeviceClass.DURATION,
        native_unit_of_measurement=UnitOfTime.MINUTES,
        value_fn=lambda p: _job(p).get("remainingMin") if _working(p) else None,
    ),
    ParsecSensorDescription(
        key="finish",
        translation_key="finish",
        device_class=SensorDeviceClass.TIMESTAMP,
        value_fn=_finish,
    ),
    ParsecSensorDescription(
        key="job",
        translation_key="job",
        value_fn=lambda p: (_job(p).get("name") or None),
        attrs_fn=lambda p: {"started_at": _job(p).get("startedAt")},
    ),
    ParsecSensorDescription(
        key="layer",
        translation_key="layer",
        state_class=SensorStateClass.MEASUREMENT,
        value_fn=lambda p: _job(p).get("layer"),
        attrs_fn=lambda p: {"layers": _job(p).get("layers")},
    ),
    ParsecSensorDescription(
        key="nozzle_temp",
        translation_key="nozzle_temp",
        device_class=SensorDeviceClass.TEMPERATURE,
        native_unit_of_measurement=UnitOfTemperature.CELSIUS,
        state_class=SensorStateClass.MEASUREMENT,
        value_fn=_temp("nozzle"),
        attrs_fn=_temp_target("nozzle"),
    ),
    ParsecSensorDescription(
        key="bed_temp",
        translation_key="bed_temp",
        device_class=SensorDeviceClass.TEMPERATURE,
        native_unit_of_measurement=UnitOfTemperature.CELSIUS,
        state_class=SensorStateClass.MEASUREMENT,
        value_fn=_temp("bed"),
        attrs_fn=_temp_target("bed"),
    ),
    ParsecSensorDescription(
        key="chamber_temp",
        translation_key="chamber_temp",
        device_class=SensorDeviceClass.TEMPERATURE,
        native_unit_of_measurement=UnitOfTemperature.CELSIUS,
        state_class=SensorStateClass.MEASUREMENT,
        value_fn=_temp("chamber"),
        attrs_fn=_temp_target("chamber"),
    ),
    ParsecSensorDescription(
        key="filament",
        translation_key="filament",
        value_fn=_filament,
        attrs_fn=_filament_attrs,
    ),
    ParsecSensorDescription(
        key="speed",
        translation_key="speed",
        value_fn=lambda p: (telemetry(p).get("speed") or {}).get("name"),
    ),
    ParsecSensorDescription(
        key="error",
        translation_key="error",
        value_fn=_error,
        attrs_fn=_error_attrs,
    ),
    ParsecSensorDescription(
        key="wifi",
        translation_key="wifi",
        device_class=SensorDeviceClass.SIGNAL_STRENGTH,
        native_unit_of_measurement=SIGNAL_STRENGTH_DECIBELS_MILLIWATT,
        state_class=SensorStateClass.MEASUREMENT,
        entity_category=EntityCategory.DIAGNOSTIC,
        entity_registry_enabled_default=False,
        value_fn=lambda p: telemetry(p).get("wifiDbm"),
    ),
)


async def async_setup_entry(hass: HomeAssistant, entry: ParsecConfigEntry, add: AddEntitiesCallback) -> None:
    def make(coordinator: ParsecCoordinator, pid: int) -> list[ParsecSensor]:
        return [ParsecSensor(coordinator, pid, d) for d in SENSORS]

    add_for_new_printers(entry, entry.runtime_data, add, make)


class ParsecSensor(ParsecEntity, SensorEntity):
    entity_description: ParsecSensorDescription

    def __init__(self, coordinator: ParsecCoordinator, printer_id: int, description: ParsecSensorDescription) -> None:
        super().__init__(coordinator, printer_id, description.key)
        self.entity_description = description

    @property
    def native_value(self) -> Any:
        return self.entity_description.value_fn(self.printer)

    @property
    def extra_state_attributes(self) -> dict[str, Any] | None:
        fn = self.entity_description.attrs_fn
        return fn(self.printer) if fn else None
