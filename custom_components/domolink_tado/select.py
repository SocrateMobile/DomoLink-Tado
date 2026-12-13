"""Select platform for DomoLink-Tado."""
from __future__ import annotations

from typing import Any

from homeassistant.components.select import SelectEntity
from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant
from homeassistant.helpers.entity import DeviceInfo
try:
    from homeassistant.const import EntityCategory
except ImportError:
    try:
        from homeassistant.helpers.entity import EntityCategory  # type: ignore[no-redef]
    except ImportError:
        class EntityCategory:  # type: ignore[no-redef]
            CONFIG = "config"
from homeassistant.helpers.entity_platform import AddEntitiesCallback
from homeassistant.helpers.update_coordinator import CoordinatorEntity

from .const import DOMAIN, OVERLAY_MANUAL, OVERLAY_NEXT_TIME_BLOCK, OVERLAY_TIMER
from .coordinator import DomolinkTadoCoordinator

TIMETABLE_OPTIONS_BY_ID: dict[int, str] = {
    0: "0: Tous les jours",
    1: "1: Semaine / Week-end",
    3: "3: 7 jours",
}
TIMETABLE_ID_BY_OPTION: dict[str, int] = {v: k for k, v in TIMETABLE_OPTIONS_BY_ID.items()}

DEFAULT_OVERLAY_OPTIONS: list[str] = [
    OVERLAY_MANUAL,
    OVERLAY_NEXT_TIME_BLOCK,
    OVERLAY_TIMER,
]


async def async_setup_entry(
    hass: HomeAssistant,
    entry: ConfigEntry,
    async_add_entities: AddEntitiesCallback,
) -> None:
    """Set up DomoLink-Tado select entities from config entry."""
    coordinator: DomolinkTadoCoordinator = hass.data[DOMAIN][entry.entry_id]["coordinator"]

    added_zone_selects: set[int] = set()

    def _check_and_add_selects() -> None:
        new_entities: list[SelectEntity] = []
        zones = (coordinator.data or {}).get("zones", {})
        for zone_id in zones:
            if zone_id not in added_zone_selects:
                new_entities.append(DomolinkTadoZoneTimetableTypeSelect(coordinator, zone_id))
                new_entities.append(DomolinkTadoZoneDefaultOverlaySelect(coordinator, zone_id))
                added_zone_selects.add(zone_id)

        if new_entities:
            async_add_entities(new_entities)

    _check_and_add_selects()
    entry.async_on_unload(coordinator.async_add_listener(_check_and_add_selects))


class DomolinkTadoZoneSelectBase(CoordinatorEntity[DomolinkTadoCoordinator], SelectEntity):
    """Base class for zone configuration select entities."""

    _attr_entity_category = EntityCategory.CONFIG

    def __init__(self, coordinator: DomolinkTadoCoordinator, zone_id: int) -> None:
        super().__init__(coordinator)
        self.zone_id = zone_id

    @property
    def _zone_data(self) -> dict[str, Any]:
        return (self.coordinator.data or {}).get("zones", {}).get(self.zone_id, {})

    @property
    def _zone_config(self) -> dict[str, Any]:
        cfgs = (self.coordinator.data or {}).get("zone_configs", {})
        return cfgs.get(self.zone_id) or cfgs.get(str(self.zone_id)) or {}

    @property
    def device_info(self) -> DeviceInfo:
        return DeviceInfo(
            identifiers={(DOMAIN, f"{self.coordinator.home_id}_{self.zone_id}")},
            name=f"Tado {self._zone_data.get('name', 'Zone')}",
            manufacturer="Tado (DomoLink)",
            suggested_area=self._zone_data.get("name"),
        )


class DomolinkTadoZoneTimetableTypeSelect(DomolinkTadoZoneSelectBase):
    """Select entity for zone timetable schedule type (0, 1, 3)."""

    _attr_icon = "mdi:calendar-range"
    _attr_options = list(TIMETABLE_OPTIONS_BY_ID.values())

    def __init__(self, coordinator: DomolinkTadoCoordinator, zone_id: int) -> None:
        super().__init__(coordinator, zone_id)
        self._attr_unique_id = f"domolink_tado_{coordinator.home_id}_{zone_id}_timetable_type"
        self._attr_name = f"{self._zone_data.get('name', 'Zone')} Type de planning"

    @property
    def current_option(self) -> str | None:
        cfg = self._zone_config
        tt_id = cfg.get("timetable_id")
        if tt_id is None:
            active_tt = cfg.get("activeTimetable") or cfg.get("timetable")
            if isinstance(active_tt, dict):
                tt_id = active_tt.get("id")
        if tt_id is None:
            tt_id = self._zone_data.get("timetable_id")
        if tt_id is not None:
            try:
                return TIMETABLE_OPTIONS_BY_ID.get(int(tt_id))
            except (ValueError, TypeError):
                return None
        return None

    async def async_select_option(self, option: str) -> None:
        """Select active timetable type for the zone."""
        tt_id = TIMETABLE_ID_BY_OPTION.get(option)
        if tt_id is None:
            return
        if hasattr(self.coordinator, "async_set_zone_timetable"):
            await self.coordinator.async_set_zone_timetable(self.zone_id, tt_id)
            return
        if hasattr(self.coordinator.client, "set_active_timetable"):
            await self.coordinator.client.set_active_timetable(
                self.coordinator.home_id, self.zone_id, tt_id
            )
        if self.coordinator.data:
            cfgs = self.coordinator.data.setdefault("zone_configs", {})
            zcfg = cfgs.setdefault(self.zone_id, {})
            if isinstance(zcfg, dict):
                zcfg["timetable_id"] = tt_id
            self.coordinator.async_set_updated_data(self.coordinator.data)


class DomolinkTadoZoneDefaultOverlaySelect(DomolinkTadoZoneSelectBase):
    """Select entity for zone default manual overlay termination mode."""

    _attr_icon = "mdi:hand-back-right-outline"
    _attr_options = DEFAULT_OVERLAY_OPTIONS

    def __init__(self, coordinator: DomolinkTadoCoordinator, zone_id: int) -> None:
        super().__init__(coordinator, zone_id)
        self._attr_unique_id = f"domolink_tado_{coordinator.home_id}_{zone_id}_default_overlay_type"
        self._attr_name = f"{self._zone_data.get('name', 'Zone')} Mode manuel par défaut"

    @property
    def current_option(self) -> str | None:
        cfg = self._zone_config
        val = cfg.get("default_overlay_type")
        if not val:
            def_ov = cfg.get("defaultOverlay") or (self._zone_data.get("info") or {}).get("defaultOverlay") or {}
            if isinstance(def_ov, dict):
                val = (def_ov.get("terminationCondition") or {}).get("type")
        return val if val in self._attr_options else None

    async def async_select_option(self, option: str) -> None:
        """Update default manual overlay termination mode."""
        if option not in self._attr_options:
            return
        if hasattr(self.coordinator, "async_set_zone_config"):
            await self.coordinator.async_set_zone_config(self.zone_id, default_overlay_type=option)
            return
        if hasattr(self.coordinator.client, "set_default_overlay"):
            await self.coordinator.client.set_default_overlay(
                self.coordinator.home_id, self.zone_id, option
            )
        elif hasattr(self.coordinator.client, "set_zone_config"):
            await self.coordinator.client.set_zone_config(
                self.coordinator.home_id, self.zone_id, default_overlay_type=option
            )
        if self.coordinator.data:
            cfgs = self.coordinator.data.setdefault("zone_configs", {})
            zcfg = cfgs.setdefault(self.zone_id, {})
            if isinstance(zcfg, dict):
                zcfg["default_overlay_type"] = option
            self.coordinator.async_set_updated_data(self.coordinator.data)
