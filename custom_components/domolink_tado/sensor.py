"""Sensors platform for DomoLink-Tado."""
from __future__ import annotations

from datetime import datetime
from typing import Any

from homeassistant.components.sensor import (
    SensorDeviceClass,
    SensorEntity,
    SensorStateClass,
)
from homeassistant.config_entries import ConfigEntry
from homeassistant.const import PERCENTAGE, UnitOfTemperature, UnitOfTime
from homeassistant.core import HomeAssistant
from homeassistant.helpers.entity import DeviceInfo
from homeassistant.helpers.entity_platform import AddEntitiesCallback
from homeassistant.helpers.update_coordinator import CoordinatorEntity

from .const import (
    CONF_SHOW_QUOTA_SENSORS,
    DEFAULT_SHOW_QUOTA_SENSORS,
    DOMAIN,
)
from .coordinator import DomolinkTadoCoordinator


async def async_setup_entry(
    hass: HomeAssistant,
    entry: ConfigEntry,
    async_add_entities: AddEntitiesCallback,
) -> None:
    """Set up DomoLink-Tado sensors from config entry."""
    coordinator: DomolinkTadoCoordinator = hass.data[DOMAIN][entry.entry_id]["coordinator"]

    # 1. Global Home Sensors
    global_entities: list[SensorEntity] = [
        DomolinkTadoOutdoorTempSensor(coordinator),
        DomolinkTadoOutdoorHumiditySensor(coordinator),
        DomolinkTadoActiveHeatingZonesSensor(coordinator),
        DomolinkTadoTotalHeatingPowerSensor(coordinator),
        DomolinkTadoBurnerRunningTimeSensor(coordinator),
        DomolinkTadoEnergySavingsSensor(coordinator),
        DomolinkTadoHeatPumpCopSensor(coordinator),
        DomolinkTadoMobileDevicesHomeSensor(coordinator),
    ]

    # Capteurs de Quota API Tado (RFC RateLimit)
    if entry.options.get(CONF_SHOW_QUOTA_SENSORS, DEFAULT_SHOW_QUOTA_SENSORS):
        global_entities.append(DomolinkTadoQuotaRemainingSensor(coordinator))
        global_entities.append(DomolinkTadoQuotaLimitSensor(coordinator))
        global_entities.append(DomolinkTadoQuotaUsedSensor(coordinator))
        global_entities.append(DomolinkTadoQuotaTierSensor(coordinator))
        global_entities.append(DomolinkTadoQuotaResetSensor(coordinator))

    async_add_entities(global_entities)

    # 2. Zone & Device Sensors (Découverte dynamique)
    added_zone_sensors: set[int] = set()
    added_zone_air_comfort: set[int] = set()
    added_device_sensors: set[str] = set()
    added_home_optional: set[str] = set()

    def _check_and_add_dynamic_sensors() -> None:
        new_sensors: list[SensorEntity] = []
        data = coordinator.data or {}
        zones = data.get("zones", {})
        for zone_id, zone_data in zones.items():
            if zone_id not in added_zone_sensors:
                new_sensors.append(DomolinkTadoZoneTempSensor(coordinator, zone_id))
                new_sensors.append(DomolinkTadoZoneTargetTempSensor(coordinator, zone_id))
                new_sensors.append(DomolinkTadoZoneHumiditySensor(coordinator, zone_id))
                new_sensors.append(DomolinkTadoZoneHeatingPowerSensor(coordinator, zone_id))
                new_sensors.append(DomolinkTadoZoneDewPointSensor(coordinator, zone_id))
                new_sensors.append(DomolinkTadoZoneAbsoluteHumiditySensor(coordinator, zone_id))
                new_sensors.append(DomolinkTadoZoneMoldRiskSensor(coordinator, zone_id))
                new_sensors.append(DomolinkTadoZonePreheatAdvisorSensor(coordinator, zone_id))
                new_sensors.append(DomolinkTadoZoneHeatingRateSensor(coordinator, zone_id))
                added_zone_sensors.add(zone_id)

            if zone_id not in added_zone_air_comfort and _extract_zone_air_comfort(data, zone_id) is not None:
                new_sensors.append(DomolinkTadoZoneAirComfortSensor(coordinator, zone_id))
                added_zone_air_comfort.add(zone_id)

        if "flow_temp_opt" not in added_home_optional and data.get("flow_temp_opt"):
            new_sensors.append(DomolinkTadoFlowTempOptSensor(coordinator))
            added_home_optional.add("flow_temp_opt")

        if "thread_border_routers" not in added_home_optional and data.get("thread_border_routers") is not None:
            tbr = data.get("thread_border_routers")
            if isinstance(tbr, list) and len(tbr) > 0 or isinstance(tbr, (int, float)):
                new_sensors.append(DomolinkTadoThreadBorderRoutersSensor(coordinator))
                added_home_optional.add("thread_border_routers")

        devices = data.get("devices", {})
        for serial, dev in devices.items():
            if serial not in added_device_sensors and "batteryState" in dev:
                new_sensors.append(DomolinkTadoDeviceBatterySensor(coordinator, serial))
                added_device_sensors.add(serial)

        if new_sensors:
            async_add_entities(new_sensors)

    _check_and_add_dynamic_sensors()
    entry.async_on_unload(coordinator.async_add_listener(_check_and_add_dynamic_sensors))


def _extract_zone_air_comfort(data: dict[str, Any], zone_id: int) -> dict[str, Any] | None:
    """Extract normalized air_comfort dict for a given zone_id if available."""
    zones = data.get("zones") or {}
    zone_data = zones.get(zone_id) or zones.get(str(zone_id)) or {}
    if isinstance(zone_data.get("air_comfort"), dict):
        return zone_data["air_comfort"]

    ac = data.get("air_comfort")
    if not isinstance(ac, dict) or not ac:
        return None

    if zone_id in ac and isinstance(ac[zone_id], dict):
        return ac[zone_id]
    if str(zone_id) in ac and isinstance(ac[str(zone_id)], dict):
        return ac[str(zone_id)]

    comfort_list = ac.get("comfort")
    if isinstance(comfort_list, list):
        for item in comfort_list:
            if isinstance(item, dict) and str(item.get("roomId")) == str(zone_id):
                merged = dict(item)
                if "freshness" in ac and "freshness" not in merged:
                    merged["freshness"] = ac["freshness"]
                return merged
    return None


# ── Global Sensors ──────────────────────────────────────────

class DomolinkTadoOutdoorTempSensor(CoordinatorEntity[DomolinkTadoCoordinator], SensorEntity):
    """Sensor for outdoor temperature."""

    _attr_device_class = SensorDeviceClass.TEMPERATURE
    _attr_state_class = SensorStateClass.MEASUREMENT
    _attr_native_unit_of_measurement = UnitOfTemperature.CELSIUS

    def __init__(self, coordinator: DomolinkTadoCoordinator) -> None:
        super().__init__(coordinator)
        self._attr_unique_id = f"domolink_tado_{coordinator.home_id}_outdoor_temp"
        self._attr_name = "Tado Température Extérieure"

    @property
    def device_info(self) -> DeviceInfo:
        return DeviceInfo(
            identifiers={(DOMAIN, f"{self.coordinator.home_id}_home")},
            name=self.coordinator.formatted_home_name,
            manufacturer="Tado (DomoLink)",
            model="Home Hub",
        )

    @property
    def native_value(self) -> float | None:
        return ((self.coordinator.data or {}).get("weather") or {}).get("outdoor_temperature")


class DomolinkTadoOutdoorHumiditySensor(CoordinatorEntity[DomolinkTadoCoordinator], SensorEntity):
    """Sensor for outdoor humidity."""

    _attr_device_class = SensorDeviceClass.HUMIDITY
    _attr_state_class = SensorStateClass.MEASUREMENT
    _attr_native_unit_of_measurement = PERCENTAGE

    def __init__(self, coordinator: DomolinkTadoCoordinator) -> None:
        super().__init__(coordinator)
        self._attr_unique_id = f"domolink_tado_{coordinator.home_id}_outdoor_humidity"
        self._attr_name = "Tado Humidité Extérieure"

    @property
    def device_info(self) -> DeviceInfo:
        return DeviceInfo(
            identifiers={(DOMAIN, f"{self.coordinator.home_id}_home")},
            name=self.coordinator.formatted_home_name,
            manufacturer="Tado (DomoLink)",
            model="Home Hub",
        )

    @property
    def native_value(self) -> float | None:
        return ((self.coordinator.data or {}).get("weather") or {}).get("outdoor_humidity")


class DomolinkTadoActiveHeatingZonesSensor(CoordinatorEntity[DomolinkTadoCoordinator], SensorEntity):
    """Sensor for number of zones currently actively heating."""

    _attr_icon = "mdi:radiator"
    _attr_state_class = SensorStateClass.MEASUREMENT

    def __init__(self, coordinator: DomolinkTadoCoordinator) -> None:
        super().__init__(coordinator)
        self._attr_unique_id = f"domolink_tado_{coordinator.home_id}_active_zones"
        self._attr_name = "Tado Pièces en Chauffe Active"

    @property
    def device_info(self) -> DeviceInfo:
        return DeviceInfo(
            identifiers={(DOMAIN, f"{self.coordinator.home_id}_home")},
            name=self.coordinator.formatted_home_name,
            manufacturer="Tado (DomoLink)",
            model="Home Hub",
        )

    @property
    def native_value(self) -> int:
        return self.coordinator.data.get("active_heating_zones", 0)


class DomolinkTadoTotalHeatingPowerSensor(CoordinatorEntity[DomolinkTadoCoordinator], SensorEntity):
    """Sensor for overall heating power / load."""

    _attr_icon = "mdi:fire"
    _attr_native_unit_of_measurement = PERCENTAGE
    _attr_state_class = SensorStateClass.MEASUREMENT

    def __init__(self, coordinator: DomolinkTadoCoordinator) -> None:
        super().__init__(coordinator)
        self._attr_unique_id = f"domolink_tado_{coordinator.home_id}_total_power"
        self._attr_name = "Tado Puissance de Chauffe Totale"

    @property
    def device_info(self) -> DeviceInfo:
        return DeviceInfo(
            identifiers={(DOMAIN, f"{self.coordinator.home_id}_home")},
            name=self.coordinator.formatted_home_name,
            manufacturer="Tado (DomoLink)",
            model="Home Hub",
        )

    @property
    def native_value(self) -> float:
        zones = (self.coordinator.data or {}).get("zones", {})
        if not zones:
            return 0.0
        total = sum(float(z.get("heating_power") or 0.0) for z in zones.values())
        return round(total / len(zones), 1)


class DomolinkTadoQuotaRemainingSensor(CoordinatorEntity[DomolinkTadoCoordinator], SensorEntity):
    """Sensor tracking remaining Tado API request quota (RFC RateLimit)."""

    _attr_state_class = SensorStateClass.MEASUREMENT
    _attr_native_unit_of_measurement = "req"
    _attr_icon = "mdi:speedometer"

    def __init__(self, coordinator: DomolinkTadoCoordinator) -> None:
        super().__init__(coordinator)
        self._attr_unique_id = f"domolink_tado_{coordinator.home_id}_quota_remaining"
        self._attr_name = "Tado Quota API Restant"

    @property
    def device_info(self) -> DeviceInfo:
        return DeviceInfo(
            identifiers={(DOMAIN, f"{self.coordinator.home_id}_home")},
            name=self.coordinator.formatted_home_name,
            manufacturer="Tado (DomoLink)",
            model="Home Hub",
        )

    @property
    def native_value(self) -> int | None:
        return ((self.coordinator.data or {}).get("rate_limit") or {}).get("remaining")

    @property
    def extra_state_attributes(self) -> dict[str, Any]:
        rl = (self.coordinator.data or {}).get("rate_limit") or {}
        return {
            "quota_limit": rl.get("limit"),
            "requests_used": rl.get("used"),
            "requests_count": rl.get("requests_count"),
            "reset_seconds": rl.get("reset_seconds"),
            "last_update": rl.get("last_update"),
        }


class DomolinkTadoQuotaLimitSensor(CoordinatorEntity[DomolinkTadoCoordinator], SensorEntity):
    """Sensor tracking maximum daily Tado API request limit (RFC RateLimit-Policy)."""

    _attr_state_class = SensorStateClass.MEASUREMENT
    _attr_native_unit_of_measurement = "req"
    _attr_icon = "mdi:shield-check"

    def __init__(self, coordinator: DomolinkTadoCoordinator) -> None:
        super().__init__(coordinator)
        self._attr_unique_id = f"domolink_tado_{coordinator.home_id}_quota_limit"
        self._attr_name = "Tado Quota API Plafond"

    @property
    def device_info(self) -> DeviceInfo:
        return DeviceInfo(
            identifiers={(DOMAIN, f"{self.coordinator.home_id}_home")},
            name=self.coordinator.formatted_home_name,
            manufacturer="Tado (DomoLink)",
            model="Home Hub",
        )

    @property
    def native_value(self) -> int | None:
        return ((self.coordinator.data or {}).get("rate_limit") or {}).get("limit")


class DomolinkTadoQuotaUsedSensor(CoordinatorEntity[DomolinkTadoCoordinator], SensorEntity):
    """Sensor tracking used Tado API requests for today (limit - remaining)."""

    _attr_state_class = SensorStateClass.MEASUREMENT
    _attr_native_unit_of_measurement = "req"
    _attr_icon = "mdi:counter"

    def __init__(self, coordinator: DomolinkTadoCoordinator) -> None:
        super().__init__(coordinator)
        self._attr_unique_id = f"domolink_tado_{coordinator.home_id}_quota_used"
        self._attr_name = "Tado Requêtes API Utilisées"

    @property
    def device_info(self) -> DeviceInfo:
        return DeviceInfo(
            identifiers={(DOMAIN, f"{self.coordinator.home_id}_home")},
            name=self.coordinator.formatted_home_name,
            manufacturer="Tado (DomoLink)",
            model="Home Hub",
        )

    @property
    def native_value(self) -> int | None:
        return ((self.coordinator.data or {}).get("rate_limit") or {}).get("used")


class DomolinkTadoQuotaTierSensor(CoordinatorEntity[DomolinkTadoCoordinator], SensorEntity):
    """Sensor tracking detected Tado API account tier (FREE, ASSIST, UNKNOWN)."""

    _attr_device_class = SensorDeviceClass.ENUM
    _attr_icon = "mdi:shield-account"

    def __init__(self, coordinator: DomolinkTadoCoordinator) -> None:
        super().__init__(coordinator)
        self._attr_unique_id = f"domolink_tado_{coordinator.home_id}_quota_tier"
        self._attr_name = "Tado Palier Quota API"
        self._attr_options = ["FREE", "STANDARD", "ASSIST", "UNKNOWN"]

    @property
    def device_info(self) -> DeviceInfo:
        return DeviceInfo(
            identifiers={(DOMAIN, f"{self.coordinator.home_id}_home")},
            name=self.coordinator.formatted_home_name,
            manufacturer="Tado (DomoLink)",
            model="Home Hub",
        )

    @property
    def native_value(self) -> str:
        tier = ((self.coordinator.data or {}).get("rate_limit") or {}).get("tier")
        return str(tier) if tier in self._attr_options else "UNKNOWN"


class DomolinkTadoQuotaResetSensor(CoordinatorEntity[DomolinkTadoCoordinator], SensorEntity):
    """Sensor tracking seconds until next daily Tado quota reset."""

    _attr_state_class = SensorStateClass.MEASUREMENT
    _attr_native_unit_of_measurement = "s"
    _attr_icon = "mdi:timer-sand"

    def __init__(self, coordinator: DomolinkTadoCoordinator) -> None:
        super().__init__(coordinator)
        self._attr_unique_id = f"domolink_tado_{coordinator.home_id}_quota_reset_in"
        self._attr_name = "Tado Réinitialisation Quota Dans"

    @property
    def device_info(self) -> DeviceInfo:
        return DeviceInfo(
            identifiers={(DOMAIN, f"{self.coordinator.home_id}_home")},
            name=self.coordinator.formatted_home_name,
            manufacturer="Tado (DomoLink)",
            model="Home Hub",
        )

    @property
    def native_value(self) -> int | None:
        secs = ((self.coordinator.data or {}).get("rate_limit") or {}).get("seconds_to_reset")
        return int(secs) if isinstance(secs, (int, float)) else None


# ── Zone Sensors ────────────────────────────────────────────

class DomolinkTadoZoneSensorBase(CoordinatorEntity[DomolinkTadoCoordinator], SensorEntity):
    """Base class for zone-specific sensors."""

    def __init__(self, coordinator: DomolinkTadoCoordinator, zone_id: int) -> None:
        super().__init__(coordinator)
        self.zone_id = zone_id

    @property
    def _zone_data(self) -> dict[str, Any]:
        return (self.coordinator.data or {}).get("zones", {}).get(self.zone_id, {})

    @property
    def device_info(self) -> DeviceInfo:
        return DeviceInfo(
            identifiers={(DOMAIN, f"{self.coordinator.home_id}_{self.zone_id}")},
            name=f"Tado {self._zone_data.get('name', 'Zone')}",
            manufacturer="Tado (DomoLink)",
            suggested_area=self._zone_data.get("name"),
        )


class DomolinkTadoZoneTempSensor(DomolinkTadoZoneSensorBase):
    """Sensor for zone ambient temperature."""

    _attr_device_class = SensorDeviceClass.TEMPERATURE
    _attr_state_class = SensorStateClass.MEASUREMENT
    _attr_native_unit_of_measurement = UnitOfTemperature.CELSIUS

    def __init__(self, coordinator: DomolinkTadoCoordinator, zone_id: int) -> None:
        super().__init__(coordinator, zone_id)
        self._attr_unique_id = f"domolink_tado_{coordinator.home_id}_{zone_id}_temp"
        self._attr_name = f"{self._zone_data.get('name', 'Zone')} Température"

    @property
    def native_value(self) -> float | None:
        return self._zone_data.get("inside_temperature")

    @property
    def extra_state_attributes(self) -> dict[str, Any]:
        attrs: dict[str, Any] = {}
        if self._zone_data.get("is_external_temp"):
            attrs["source"] = "external_sensor"
            attrs["raw_tado_temperature"] = self._zone_data.get("raw_inside_temperature")
        else:
            attrs["source"] = "tado_sensor"
        return attrs


class DomolinkTadoZoneTargetTempSensor(DomolinkTadoZoneSensorBase):
    """Sensor for zone target temperature."""

    _attr_device_class = SensorDeviceClass.TEMPERATURE
    _attr_state_class = SensorStateClass.MEASUREMENT
    _attr_native_unit_of_measurement = UnitOfTemperature.CELSIUS

    def __init__(self, coordinator: DomolinkTadoCoordinator, zone_id: int) -> None:
        super().__init__(coordinator, zone_id)
        self._attr_unique_id = f"domolink_tado_{coordinator.home_id}_{zone_id}_target_temp"
        self._attr_name = f"{self._zone_data.get('name', 'Zone')} Consigne"

    @property
    def native_value(self) -> float | None:
        return self._zone_data.get("target_temperature")


class DomolinkTadoZoneHumiditySensor(DomolinkTadoZoneSensorBase):
    """Sensor for zone relative humidity."""

    _attr_device_class = SensorDeviceClass.HUMIDITY
    _attr_state_class = SensorStateClass.MEASUREMENT
    _attr_native_unit_of_measurement = PERCENTAGE

    def __init__(self, coordinator: DomolinkTadoCoordinator, zone_id: int) -> None:
        super().__init__(coordinator, zone_id)
        self._attr_unique_id = f"domolink_tado_{coordinator.home_id}_{zone_id}_humidity"
        self._attr_name = f"{self._zone_data.get('name', 'Zone')} Humidité"

    @property
    def native_value(self) -> float | None:
        return self._zone_data.get("humidity")

    @property
    def extra_state_attributes(self) -> dict[str, Any]:
        attrs: dict[str, Any] = {}
        if self._zone_data.get("is_external_humidity"):
            attrs["source"] = "external_sensor"
            attrs["raw_tado_humidity"] = self._zone_data.get("raw_humidity")
        else:
            attrs["source"] = "tado_sensor"
        return attrs


class DomolinkTadoZoneHeatingPowerSensor(DomolinkTadoZoneSensorBase):
    """Sensor for zone valve heating power percentage."""

    _attr_icon = "mdi:fire"
    _attr_state_class = SensorStateClass.MEASUREMENT
    _attr_native_unit_of_measurement = PERCENTAGE

    def __init__(self, coordinator: DomolinkTadoCoordinator, zone_id: int) -> None:
        super().__init__(coordinator, zone_id)
        self._attr_unique_id = f"domolink_tado_{coordinator.home_id}_{zone_id}_heating_power"
        self._attr_name = f"{self._zone_data.get('name', 'Zone')} Puissance de Chauffe"

    @property
    def native_value(self) -> float:
        return round(float(self._zone_data.get("heating_power") or 0.0), 1)


class DomolinkTadoZoneDewPointSensor(DomolinkTadoZoneSensorBase):
    """Sensor for zone calculated dew point."""

    _attr_device_class = SensorDeviceClass.TEMPERATURE
    _attr_state_class = SensorStateClass.MEASUREMENT
    _attr_native_unit_of_measurement = UnitOfTemperature.CELSIUS
    _attr_icon = "mdi:water-thermometer"

    def __init__(self, coordinator: DomolinkTadoCoordinator, zone_id: int) -> None:
        super().__init__(coordinator, zone_id)
        self._attr_unique_id = f"domolink_tado_{coordinator.home_id}_{zone_id}_dew_point"
        self._attr_name = f"{self._zone_data.get('name', 'Zone')} Point de Rosée"

    @property
    def native_value(self) -> float | None:
        return self._zone_data.get("dew_point")


class DomolinkTadoZoneAbsoluteHumiditySensor(DomolinkTadoZoneSensorBase):
    """Sensor for zone calculated absolute humidity in g/m³."""

    _attr_state_class = SensorStateClass.MEASUREMENT
    _attr_native_unit_of_measurement = "g/m³"
    _attr_icon = "mdi:water-percent"

    def __init__(self, coordinator: DomolinkTadoCoordinator, zone_id: int) -> None:
        super().__init__(coordinator, zone_id)
        self._attr_unique_id = f"domolink_tado_{coordinator.home_id}_{zone_id}_absolute_humidity"
        self._attr_name = f"{self._zone_data.get('name', 'Zone')} Humidité Absolue"

    @property
    def native_value(self) -> float | None:
        return self._zone_data.get("absolute_humidity")


class DomolinkTadoZoneMoldRiskSensor(DomolinkTadoZoneSensorBase):
    """Sensor for zone mold risk assessment level."""

    _attr_device_class = SensorDeviceClass.ENUM
    _attr_options = ["normal", "low", "medium", "high"]
    _attr_icon = "mdi:alert-decagram-outline"

    def __init__(self, coordinator: DomolinkTadoCoordinator, zone_id: int) -> None:
        super().__init__(coordinator, zone_id)
        self._attr_unique_id = f"domolink_tado_{coordinator.home_id}_{zone_id}_mold_risk"
        self._attr_name = f"{self._zone_data.get('name', 'Zone')} Risque Moisissure"

    @property
    def native_value(self) -> str | None:
        return self._zone_data.get("mold_risk_level")


class DomolinkTadoZonePreheatAdvisorSensor(DomolinkTadoZoneSensorBase):
    """Sensor indicating the next preheat start timestamp and advisory metadata."""

    _attr_device_class = SensorDeviceClass.TIMESTAMP
    _attr_icon = "mdi:clock-fast"

    def __init__(self, coordinator: DomolinkTadoCoordinator, zone_id: int) -> None:
        super().__init__(coordinator, zone_id)
        self._attr_unique_id = f"domolink_tado_{coordinator.home_id}_{zone_id}_preheat_advisor"
        self._attr_name = f"{self._zone_data.get('name', 'Zone')} Conseiller Préchauffage"

    @property
    def native_value(self) -> datetime | None:
        iso_val = self._zone_data.get("preheat_advisor")
        if not iso_val:
            return None
        try:
            return datetime.fromisoformat(iso_val)
        except (ValueError, TypeError):
            return None

    @property
    def extra_state_attributes(self) -> dict[str, Any]:
        return {
            "preheat_duration_minutes": self._zone_data.get("preheat_duration", 0),
            "target_temperature": self._zone_data.get("preheat_target_temp"),
            "heating_rate": self._zone_data.get("heating_rate"),
        }


class DomolinkTadoZoneHeatingRateSensor(DomolinkTadoZoneSensorBase):
    """Sensor for zone learned heating rate in °C/h."""

    _attr_state_class = SensorStateClass.MEASUREMENT
    _attr_native_unit_of_measurement = "°C/h"
    _attr_icon = "mdi:speedometer"

    def __init__(self, coordinator: DomolinkTadoCoordinator, zone_id: int) -> None:
        super().__init__(coordinator, zone_id)
        self._attr_unique_id = f"domolink_tado_{coordinator.home_id}_{zone_id}_heating_rate"
        self._attr_name = f"{self._zone_data.get('name', 'Zone')} Vitesse de Chauffe"

    @property
    def native_value(self) -> float | None:
        val = self._zone_data.get("heating_rate")
        return round(float(val), 2) if val is not None else None


# ── Device Battery Sensor ───────────────────────────────────

class DomolinkTadoDeviceBatterySensor(CoordinatorEntity[DomolinkTadoCoordinator], SensorEntity):
    """Sensor for physical device battery state."""

    _attr_icon = "mdi:battery"

    def __init__(self, coordinator: DomolinkTadoCoordinator, serial_number: str) -> None:
        super().__init__(coordinator)
        self.serial_number = serial_number
        self._attr_unique_id = f"domolink_tado_{coordinator.home_id}_{serial_number}_battery"
        self._attr_name = f"Tado {serial_number} État Batterie"

    @property
    def _device_data(self) -> dict[str, Any]:
        return self.coordinator.data.get("devices", {}).get(self.serial_number, {})

    @property
    def device_info(self) -> DeviceInfo:
        d = self._device_data
        return DeviceInfo(
            identifiers={(DOMAIN, f"device_{self.serial_number}")},
            name=f"Tado {d.get('deviceType', 'Appareil')} ({self.serial_number})",
            manufacturer="Tado (DomoLink)",
            model=d.get("deviceType", "Smart Radiator Valve"),
            serial_number=self.serial_number,
        )

    @property
    def native_value(self) -> str:
        state = self._device_data.get("batteryState", "NORMAL")
        return "Normale" if state == "NORMAL" else "Faible"


class DomolinkTadoBurnerRunningTimeSensor(CoordinatorEntity[DomolinkTadoCoordinator], SensorEntity):
    """Sensor tracking daily active burner running time in hours via minder.tado.com."""

    _attr_device_class = SensorDeviceClass.DURATION
    _attr_state_class = SensorStateClass.TOTAL_INCREASING
    _attr_native_unit_of_measurement = UnitOfTime.HOURS
    _attr_icon = "mdi:fire"

    def __init__(self, coordinator: DomolinkTadoCoordinator) -> None:
        super().__init__(coordinator)
        self._attr_unique_id = f"domolink_tado_{coordinator.home_id}_burner_running_time"
        self._attr_name = "Tado Temps Brûleur Aujourd'hui"

    @property
    def device_info(self) -> DeviceInfo:
        return DeviceInfo(
            identifiers={(DOMAIN, f"{self.coordinator.home_id}_home")},
            name=self.coordinator.formatted_home_name,
            manufacturer="Tado (DomoLink)",
            model="Home Hub",
        )

    @property
    def native_value(self) -> float | None:
        care = (self.coordinator.data or {}).get("boiler_care", {})
        return care.get("daily_running_hours", 0.0)

    @property
    def extra_state_attributes(self) -> dict[str, Any]:
        care = (self.coordinator.data or {}).get("boiler_care", {})
        return {
            "daily_running_seconds": care.get("daily_running_seconds", 0),
            "boiler_model": care.get("boiler_model", ""),
            "boiler_present": care.get("boiler_present", False),
        }


class DomolinkTadoEnergySavingsSensor(CoordinatorEntity[DomolinkTadoCoordinator], SensorEntity):
    """Sensor displaying monthly energy savings percentage calculated by Tado Energy IQ."""

    _attr_native_unit_of_measurement = PERCENTAGE
    _attr_icon = "mdi:leaf-circle"

    def __init__(self, coordinator: DomolinkTadoCoordinator) -> None:
        super().__init__(coordinator)
        self._attr_unique_id = f"domolink_tado_{coordinator.home_id}_energy_savings"
        self._attr_name = "Tado Économies Énergie du Mois"

    @property
    def device_info(self) -> DeviceInfo:
        return DeviceInfo(
            identifiers={(DOMAIN, f"{self.coordinator.home_id}_home")},
            name=self.coordinator.formatted_home_name,
            manufacturer="Tado (DomoLink)",
            model="Home Hub",
        )

    @property
    def native_value(self) -> float | None:
        insights = (self.coordinator.data or {}).get("energy_insights", {})
        return insights.get("total_savings_percentage", 0.0)

    @property
    def extra_state_attributes(self) -> dict[str, Any]:
        insights = (self.coordinator.data or {}).get("energy_insights", {})
        return {
            "open_window_detections": insights.get("open_window_detections", 0),
            "sunshine_duration_hours": insights.get("sunshine_duration_hours", 0.0),
            "away_duration_hours": insights.get("away_duration_hours", 0.0),
            "manual_control_saving": insights.get("manual_control_saving", 0.0),
        }


class DomolinkTadoHeatPumpCopSensor(CoordinatorEntity[DomolinkTadoCoordinator], SensorEntity):
    """Sensor reporting Heat Pump live Coefficient of Performance (COP) via balance-hp / GraphQL."""

    _attr_icon = "mdi:heat-pump"

    def __init__(self, coordinator: DomolinkTadoCoordinator) -> None:
        super().__init__(coordinator)
        self._attr_unique_id = f"domolink_tado_{coordinator.home_id}_heat_pump_cop"
        self._attr_name = "Tado Pompe à Chaleur COP"

    @property
    def device_info(self) -> DeviceInfo:
        return DeviceInfo(
            identifiers={(DOMAIN, f"{self.coordinator.home_id}_home")},
            name=self.coordinator.formatted_home_name,
            manufacturer="Tado (DomoLink)",
            model="Home Hub",
        )

    @property
    def native_value(self) -> float | None:
        insights = (self.coordinator.data or {}).get("energy_insights", {})
        return insights.get("cop_heating")

    @property
    def extra_state_attributes(self) -> dict[str, Any]:
        insights = (self.coordinator.data or {}).get("energy_insights", {})
        return {
            "cop_heating": insights.get("cop_heating"),
            "cop_domestic_hot_water": insights.get("cop_dhw"),
        }


class DomolinkTadoZoneAirComfortSensor(DomolinkTadoZoneSensorBase):
    """Sensor for zone Air Comfort (freshness, temperature/humidity comfort, recommendations)."""

    _attr_icon = "mdi:air-filter"

    def __init__(self, coordinator: DomolinkTadoCoordinator, zone_id: int) -> None:
        super().__init__(coordinator, zone_id)
        self._attr_unique_id = f"domolink_tado_{coordinator.home_id}_{zone_id}_confort_air"
        self._attr_name = f"{self._zone_data.get('name', 'Zone')} Air Comfort"

    @property
    def _air_comfort(self) -> dict[str, Any]:
        return _extract_zone_air_comfort(self.coordinator.data or {}, self.zone_id) or {}

    @property
    def native_value(self) -> str | None:
        ac = self._air_comfort
        if not ac:
            return None
        freshness = ac.get("freshness")
        if isinstance(freshness, dict) and freshness.get("value"):
            return str(freshness["value"])
        if isinstance(freshness, str) and freshness:
            return freshness
        temp_lvl = ac.get("temperatureLevel")
        hum_lvl = ac.get("humidityLevel")
        if temp_lvl and hum_lvl:
            return f"{temp_lvl} / {hum_lvl}"
        return temp_lvl or hum_lvl

    @property
    def extra_state_attributes(self) -> dict[str, Any]:
        ac = self._air_comfort
        freshness = ac.get("freshness")
        freshness_val = freshness.get("value") if isinstance(freshness, dict) else freshness
        last_open_window = freshness.get("lastOpenWindow") if isinstance(freshness, dict) else ac.get("lastOpenWindow")

        recommendations = ac.get("recommendations")
        if recommendations is None:
            recs: list[str] = []
            t_lvl = ac.get("temperatureLevel")
            h_lvl = ac.get("humidityLevel")
            if t_lvl == "COLD":
                recs.append("Température trop basse : augmenter légèrement la consigne.")
            elif t_lvl == "WARM":
                recs.append("Température élevée : réduire le chauffage.")
            if h_lvl == "HUMID":
                recs.append("Air humide : aérer la pièce pour renouveler l'air.")
            elif h_lvl == "DRY":
                recs.append("Air sec : humidifier ou réduire la température.")
            if freshness_val == "STALE":
                recs.append("Air vicié : ouvrir la fenêtre quelques minutes.")
            recommendations = recs

        return {
            "temperature_level": ac.get("temperatureLevel"),
            "humidity_level": ac.get("humidityLevel"),
            "freshness": freshness_val,
            "last_open_window": last_open_window,
            "coordinate": ac.get("coordinate"),
            "recommendations": recommendations,
        }


class DomolinkTadoMobileDevicesHomeSensor(CoordinatorEntity[DomolinkTadoCoordinator], SensorEntity):
    """Home sensor counting mobile devices currently at home."""

    _attr_state_class = SensorStateClass.MEASUREMENT
    _attr_icon = "mdi:cellphone-check"

    def __init__(self, coordinator: DomolinkTadoCoordinator) -> None:
        super().__init__(coordinator)
        self._attr_unique_id = f"domolink_tado_{coordinator.home_id}_mobile_devices_home"
        self._attr_name = "Tado Mobiles à la maison"

    @property
    def device_info(self) -> DeviceInfo:
        return DeviceInfo(
            identifiers={(DOMAIN, f"{self.coordinator.home_id}_home")},
            name=self.coordinator.formatted_home_name,
            manufacturer="Tado (DomoLink)",
            model="Home Hub",
        )

    @property
    def native_value(self) -> int:
        devices = (self.coordinator.data or {}).get("mobile_devices") or []
        return sum(
            1
            for d in devices
            if isinstance(d, dict) and bool((d.get("location") or {}).get("atHome"))
        )

    @property
    def extra_state_attributes(self) -> dict[str, Any]:
        devices = (self.coordinator.data or {}).get("mobile_devices") or []
        return {
            "total_devices": len(devices),
            "devices": [
                {
                    "id": d.get("id"),
                    "name": d.get("name"),
                    "at_home": bool((d.get("location") or {}).get("atHome")),
                    "geo_tracking_enabled": bool((d.get("settings") or {}).get("geoTrackingEnabled")),
                }
                for d in devices
                if isinstance(d, dict)
            ],
        }


class DomolinkTadoFlowTempOptSensor(CoordinatorEntity[DomolinkTadoCoordinator], SensorEntity):
    """Home sensor for boiler/heat-pump flow temperature optimization."""

    _attr_device_class = SensorDeviceClass.TEMPERATURE
    _attr_state_class = SensorStateClass.MEASUREMENT
    _attr_native_unit_of_measurement = UnitOfTemperature.CELSIUS
    _attr_icon = "mdi:thermometer-water"

    def __init__(self, coordinator: DomolinkTadoCoordinator) -> None:
        super().__init__(coordinator)
        self._attr_unique_id = f"domolink_tado_{coordinator.home_id}_flow_temp_opt"
        self._attr_name = "Tado Température départ chaudière"

    @property
    def device_info(self) -> DeviceInfo:
        return DeviceInfo(
            identifiers={(DOMAIN, f"{self.coordinator.home_id}_home")},
            name=self.coordinator.formatted_home_name,
            manufacturer="Tado (DomoLink)",
            model="Home Hub",
        )

    @property
    def native_value(self) -> float | None:
        flow = (self.coordinator.data or {}).get("flow_temp_opt")
        if isinstance(flow, (int, float)):
            return float(flow)
        if isinstance(flow, dict):
            for key in (
                "maxFlowTemperature",
                "flowTemperature",
                "targetFlowTemperature",
                "celsius",
                "value",
            ):
                val = flow.get(key)
                if isinstance(val, (int, float)):
                    return float(val)
                if isinstance(val, dict) and isinstance(val.get("celsius"), (int, float)):
                    return float(val["celsius"])
        return None

    @property
    def extra_state_attributes(self) -> dict[str, Any]:
        flow = (self.coordinator.data or {}).get("flow_temp_opt")
        return dict(flow) if isinstance(flow, dict) else {}


class DomolinkTadoThreadBorderRoutersSensor(CoordinatorEntity[DomolinkTadoCoordinator], SensorEntity):
    """Home sensor counting active Tado X Thread Border Routers."""

    _attr_state_class = SensorStateClass.MEASUREMENT
    _attr_icon = "mdi:router-wireless"

    def __init__(self, coordinator: DomolinkTadoCoordinator) -> None:
        super().__init__(coordinator)
        self._attr_unique_id = f"domolink_tado_{coordinator.home_id}_thread_border_routers"
        self._attr_name = "Tado Routeurs Thread Tado X"

    @property
    def device_info(self) -> DeviceInfo:
        return DeviceInfo(
            identifiers={(DOMAIN, f"{self.coordinator.home_id}_home")},
            name=self.coordinator.formatted_home_name,
            manufacturer="Tado (DomoLink)",
            model="Home Hub",
        )

    @property
    def native_value(self) -> int:
        tbr = (self.coordinator.data or {}).get("thread_border_routers")
        if isinstance(tbr, list):
            return len(tbr)
        if isinstance(tbr, (int, float)):
            return int(tbr)
        return 0

    @property
    def extra_state_attributes(self) -> dict[str, Any]:
        tbr = (self.coordinator.data or {}).get("thread_border_routers")
        return {"routers": tbr} if isinstance(tbr, list) else {}

