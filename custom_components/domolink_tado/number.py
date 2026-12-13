"""Number platform for DomoLink-Tado."""
from __future__ import annotations

from typing import Any

from homeassistant.components.number import NumberDeviceClass, NumberEntity, NumberMode
from homeassistant.config_entries import ConfigEntry
from homeassistant.const import UnitOfTemperature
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

from .const import DOMAIN
from .coordinator import DomolinkTadoCoordinator


async def async_setup_entry(
    hass: HomeAssistant,
    entry: ConfigEntry,
    async_add_entities: AddEntitiesCallback,
) -> None:
    """Set up DomoLink-Tado number entities from config entry."""
    coordinator: DomolinkTadoCoordinator = hass.data[DOMAIN][entry.entry_id]["coordinator"]

    added_zone_numbers: set[int] = set()

    def _check_and_add_numbers() -> None:
        new_entities: list[NumberEntity] = []
        zones = (coordinator.data or {}).get("zones", {})
        for zone_id, zone_data in zones.items():
            if zone_id not in added_zone_numbers:
                if zone_data.get("type") not in ("HOT_WATER", "DOMESTIC_HOT_WATER"):
                    new_entities.append(DomolinkTadoZoneAwayTempNumber(coordinator, zone_id))
                added_zone_numbers.add(zone_id)

        if new_entities:
            async_add_entities(new_entities)

    _check_and_add_numbers()
    entry.async_on_unload(coordinator.async_add_listener(_check_and_add_numbers))


class DomolinkTadoZoneAwayTempNumber(CoordinatorEntity[DomolinkTadoCoordinator], NumberEntity):
    """Number entity for a zone's Away target temperature (5-25°C, step 0.5)."""

    _attr_device_class = NumberDeviceClass.TEMPERATURE
    _attr_entity_category = EntityCategory.CONFIG
    _attr_icon = "mdi:home-export-outline"
    _attr_mode = NumberMode.BOX
    _attr_native_min_value = 5.0
    _attr_native_max_value = 25.0
    _attr_native_step = 0.5
    _attr_native_unit_of_measurement = UnitOfTemperature.CELSIUS

    def __init__(self, coordinator: DomolinkTadoCoordinator, zone_id: int) -> None:
        super().__init__(coordinator)
        self.zone_id = zone_id
        self._attr_unique_id = f"domolink_tado_{coordinator.home_id}_{zone_id}_away_temp"
        self._attr_name = f"{self._zone_data.get('name', 'Zone')} Température Absent"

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

    @property
    def native_value(self) -> float | None:
        cfg = self._zone_config
        if isinstance(cfg.get("away_temp"), (int, float)):
            return float(cfg["away_temp"])
        away_cfg = cfg.get("awayConfiguration") or {}
        if isinstance(away_cfg, dict):
            min_temp = away_cfg.get("minimumAwayTemperature") or {}
            if isinstance(min_temp, dict) and isinstance(min_temp.get("celsius"), (int, float)):
                return float(min_temp["celsius"])
            setting_temp = (away_cfg.get("setting") or {}).get("temperature") or {}
            if isinstance(setting_temp, dict) and isinstance(setting_temp.get("celsius"), (int, float)):
                return float(setting_temp["celsius"])
        val = self._zone_data.get("away_temp")
        return float(val) if isinstance(val, (int, float)) else None

    async def async_set_native_value(self, value: float) -> None:
        """Update zone away temperature."""
        rounded = round(max(5.0, min(25.0, float(value))) * 2.0) / 2.0
        if hasattr(self.coordinator, "async_set_zone_config"):
            await self.coordinator.async_set_zone_config(self.zone_id, away_temp=rounded)
            return
        if hasattr(self.coordinator.client, "set_away_configuration"):
            await self.coordinator.client.set_away_configuration(
                self.coordinator.home_id, self.zone_id, rounded
            )
        elif hasattr(self.coordinator.client, "set_zone_config"):
            await self.coordinator.client.set_zone_config(
                self.coordinator.home_id, self.zone_id, away_temp=rounded
            )
        if self.coordinator.data:
            cfgs = self.coordinator.data.setdefault("zone_configs", {})
            zcfg = cfgs.setdefault(self.zone_id, {})
            if isinstance(zcfg, dict):
                zcfg["away_temp"] = rounded
            self.coordinator.async_set_updated_data(self.coordinator.data)
