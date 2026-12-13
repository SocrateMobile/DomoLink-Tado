"""Switch platform for DomoLink-Tado."""
from __future__ import annotations

from typing import Any

from homeassistant.components.switch import SwitchEntity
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

from . import async_sync_sidebar_panel
from .const import CONF_ECO_TEMP, CONF_SHOW_SIDEBAR_PANEL, DEFAULT_ECO_TEMP, DOMAIN
from .coordinator import DomolinkTadoCoordinator


async def async_setup_entry(
    hass: HomeAssistant,
    entry: ConfigEntry,
    async_add_entities: AddEntitiesCallback,
) -> None:
    """Set up DomoLink-Tado switches from config entry."""
    coordinator: DomolinkTadoCoordinator = hass.data[DOMAIN][entry.entry_id]["coordinator"]

    # 1. Global Home Presence, Eco, and Sidebar Panel switches
    async_add_entities([
        DomolinkTadoPresenceSwitch(coordinator),
        DomolinkTadoGlobalEcoSwitch(coordinator),
        DomolinkTadoSidebarPanelSwitch(coordinator, entry),
    ])

    # 2. Dynamic Zone, Device & Mobile Switches
    added_child_locks: set[str] = set()
    added_zone_overlays: set[int] = set()
    added_zone_early_start: set[int] = set()
    added_zone_open_window: set[int] = set()
    added_dazzle_switches: set[str] = set()
    added_mobile_geotracking: set[str] = set()

    def _check_and_add_dynamic_switches() -> None:
        new_switches: list[SwitchEntity] = []
        data = coordinator.data or {}

        # 1. Child Lock & Dazzle switches for each physical radiator valve
        devices = data.get("devices", {})
        for serial, dev in devices.items():
            if serial not in added_child_locks and "childLockEnabled" in dev:
                new_switches.append(DomolinkTadoChildLockSwitch(coordinator, serial))
                added_child_locks.add(serial)

            if serial not in added_dazzle_switches and ("dazzleEnabled" in dev or dev.get("graphql_id")):
                new_switches.append(DomolinkTadoDeviceDazzleSwitch(coordinator, serial))
                added_dazzle_switches.add(serial)

        # 2. Zone Overlay, Early Start, and Open Window Detection switches
        zones = data.get("zones", {})
        for zone_id in zones:
            if zone_id not in added_zone_overlays:
                new_switches.append(DomolinkTadoZoneOverlaySwitch(coordinator, zone_id))
                added_zone_overlays.add(zone_id)
            if zone_id not in added_zone_early_start:
                new_switches.append(DomolinkTadoZoneEarlyStartSwitch(coordinator, zone_id))
                added_zone_early_start.add(zone_id)
            if zone_id not in added_zone_open_window:
                new_switches.append(DomolinkTadoZoneOpenWindowDetectionSwitch(coordinator, zone_id))
                added_zone_open_window.add(zone_id)

        # 3. Mobile device Geo-tracking switches
        mobile_devices = data.get("mobile_devices") or []
        for mob in mobile_devices:
            if not isinstance(mob, dict):
                continue
            dev_id = mob.get("id")
            if dev_id is None:
                continue
            key = str(dev_id)
            if key not in added_mobile_geotracking:
                new_switches.append(DomolinkTadoMobileGeoTrackingSwitch(coordinator, dev_id))
                added_mobile_geotracking.add(key)

        if new_switches:
            async_add_entities(new_switches)

    _check_and_add_dynamic_switches()
    entry.async_on_unload(coordinator.async_add_listener(_check_and_add_dynamic_switches))



class DomolinkTadoChildLockSwitch(CoordinatorEntity[DomolinkTadoCoordinator], SwitchEntity):
    """Switch to toggle physical child lock on a Tado radiator valve."""

    _attr_icon = "mdi:lock"

    def __init__(self, coordinator: DomolinkTadoCoordinator, serial_number: str) -> None:
        super().__init__(coordinator)
        self.serial_number = serial_number
        self._attr_unique_id = f"domolink_tado_{coordinator.home_id}_{serial_number}_child_lock"
        self._attr_name = f"Tado {serial_number} Sécurité Enfant"

    @property
    def _device_data(self) -> dict[str, Any]:
        return (self.coordinator.data or {}).get("devices", {}).get(self.serial_number, {})

    @property
    def device_info(self) -> DeviceInfo:
        d = self._device_data
        return DeviceInfo(
            identifiers={(DOMAIN, f"device_{self.serial_number}")},
            name=f"Tado {d.get('deviceType', 'Appareil')} ({self.serial_number})",
            manufacturer="Tado (DomoLink)",
            serial_number=self.serial_number,
        )

    @property
    def is_on(self) -> bool:
        return bool(self._device_data.get("childLockEnabled", False))

    async def async_turn_on(self, **kwargs: Any) -> None:
        """Enable child lock."""
        await self.coordinator.async_set_child_lock(self.serial_number, True)

    async def async_turn_off(self, **kwargs: Any) -> None:
        """Disable child lock."""
        await self.coordinator.async_set_child_lock(self.serial_number, False)


class DomolinkTadoZoneOverlaySwitch(CoordinatorEntity[DomolinkTadoCoordinator], SwitchEntity):
    """Switch to activate manual override or resume automatic schedule."""

    _attr_icon = "mdi:calendar-clock"

    def __init__(self, coordinator: DomolinkTadoCoordinator, zone_id: int) -> None:
        super().__init__(coordinator)
        self.zone_id = zone_id
        self._attr_unique_id = f"domolink_tado_{coordinator.home_id}_{zone_id}_overlay_switch"
        self._attr_name = f"{self._zone_data.get('name', 'Zone')} Forçage Manuel"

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

    @property
    def is_on(self) -> bool:
        return bool(self._zone_data.get("is_overlay_active", False))

    async def async_turn_on(self, **kwargs: Any) -> None:
        """Turn on manual overlay (defaults to 20°C or current target)."""
        temp = self._zone_data.get("target_temperature") or 20.0
        await self.coordinator.async_set_temperature(self.zone_id, temp)

    async def async_turn_off(self, **kwargs: Any) -> None:
        """Turn off manual overlay (resume automatic schedule)."""
        await self.coordinator.async_resume_schedule(self.zone_id)


class DomolinkTadoPresenceSwitch(CoordinatorEntity[DomolinkTadoCoordinator], SwitchEntity):
    """Switch to toggle Home / Away presence."""

    _attr_icon = "mdi:home-account"

    def __init__(self, coordinator: DomolinkTadoCoordinator) -> None:
        super().__init__(coordinator)
        self._attr_unique_id = f"domolink_tado_{coordinator.home_id}_presence_switch"
        self._attr_name = "Tado Mode Domicile"

    @property
    def device_info(self) -> DeviceInfo:
        return DeviceInfo(
            identifiers={(DOMAIN, f"{self.coordinator.home_id}_home")},
            name=self.coordinator.formatted_home_name,
            manufacturer="Tado (DomoLink)",
            model="Home Hub",
        )

    @property
    def is_on(self) -> bool:
        return self.coordinator.data.get("presence") == "HOME"

    async def async_turn_on(self, **kwargs: Any) -> None:
        """Set presence to HOME."""
        await self.coordinator.async_set_presence(True)

    async def async_turn_off(self, **kwargs: Any) -> None:
        """Set presence to AWAY."""
        await self.coordinator.async_set_presence(False)


class DomolinkTadoGlobalEcoSwitch(CoordinatorEntity[DomolinkTadoCoordinator], SwitchEntity):
    """Switch pour activer/désactiver le Mode Éco sur l'ensemble des pièces."""

    _attr_icon = "mdi:leaf"

    def __init__(self, coordinator: DomolinkTadoCoordinator) -> None:
        super().__init__(coordinator)
        self._attr_unique_id = f"domolink_tado_{coordinator.home_id}_global_eco_switch"
        self._attr_name = "Tado Mode Éco Global"

    @property
    def device_info(self) -> DeviceInfo:
        return DeviceInfo(
            identifiers={(DOMAIN, f"{self.coordinator.home_id}_home")},
            name=self.coordinator.formatted_home_name,
            manufacturer="Tado (DomoLink)",
            model="Home Hub",
        )

    @property
    def is_on(self) -> bool:
        """Retourne True si toutes les pièces de chauffage sont en overlay à température éco."""
        zones = self.coordinator.data.get("zones", {})
        heating_zones = [
            z for z in zones.values()
            if z.get("type") not in ("HOT_WATER", "DOMESTIC_HOT_WATER")
        ]
        if not heating_zones:
            return False
        eco_temp = self.coordinator.entry.options.get(CONF_ECO_TEMP, DEFAULT_ECO_TEMP)
        return all(
            z.get("is_overlay_active") and abs((z.get("target_temperature") or 0.0) - eco_temp) < 0.2
            for z in heating_zones
        )

    async def async_turn_on(self, **kwargs: Any) -> None:
        """Activer le mode éco sur toutes les pièces."""
        await self.coordinator.async_set_eco_all()

    async def async_turn_off(self, **kwargs: Any) -> None:
        """Désactiver le mode éco (reprendre le planning automatique)."""
        await self.coordinator.async_resume_all_schedules()


class DomolinkTadoDeviceDazzleSwitch(CoordinatorEntity[DomolinkTadoCoordinator], SwitchEntity):
    """Switch pour activer/désactiver le mode d'affichage lumineux (Dazzle) d'une tête thermostatique."""

    _attr_icon = "mdi:brightness-6"

    def __init__(self, coordinator: DomolinkTadoCoordinator, serial_number: str) -> None:
        super().__init__(coordinator)
        self.serial_number = serial_number
        self._attr_unique_id = f"domolink_tado_{coordinator.home_id}_{serial_number}_dazzle"
        self._attr_name = f"Tado {serial_number} Affichage Lumineux (Dazzle)"

    @property
    def _device_data(self) -> dict[str, Any]:
        return (self.coordinator.data or {}).get("devices", {}).get(self.serial_number, {})

    @property
    def device_info(self) -> DeviceInfo:
        d = self._device_data
        return DeviceInfo(
            identifiers={(DOMAIN, f"device_{self.serial_number}")},
            name=f"Tado {d.get('deviceType', 'Appareil')} ({self.serial_number})",
            manufacturer="Tado (DomoLink)",
            serial_number=self.serial_number,
        )

    @property
    def is_on(self) -> bool:
        return bool(self._device_data.get("dazzleEnabled", False))

    async def async_turn_on(self, **kwargs: Any) -> None:
        """Activer l'affichage Dazzle."""
        await self.coordinator.async_set_device_dazzle(self.serial_number, True)

    async def async_turn_off(self, **kwargs: Any) -> None:
        """Désactiver l'affichage Dazzle."""
        await self.coordinator.async_set_device_dazzle(self.serial_number, False)


class DomolinkTadoSidebarPanelSwitch(SwitchEntity):
    """Switch to toggle the DomoLink-Tado sidebar panel."""

    _attr_has_entity_name = True
    _attr_entity_category = EntityCategory.CONFIG
    _attr_icon = "mdi:dock-left"
    _attr_name = "Panneau Barre Latérale"

    def __init__(
        self,
        coordinator: DomolinkTadoCoordinator,
        entry: ConfigEntry,
    ) -> None:
        self._coordinator = coordinator
        self._entry = entry
        self._attr_unique_id = f"domolink_tado_{coordinator.home_id}_show_sidebar_panel"
        self._attr_device_info = DeviceInfo(
            identifiers={(DOMAIN, f"{coordinator.home_id}_home")},
            name=coordinator.formatted_home_name,
            manufacturer="Tado (DomoLink)",
            model="Home Hub",
        )

    @property
    def is_on(self) -> bool:
        """Return True if the sidebar panel is enabled."""
        return bool(self._entry.options.get(CONF_SHOW_SIDEBAR_PANEL, True))

    async def async_turn_on(self, **kwargs: Any) -> None:
        """Enable the sidebar panel."""
        await self._async_set_enabled(True)

    async def async_turn_off(self, **kwargs: Any) -> None:
        """Disable the sidebar panel."""
        await self._async_set_enabled(False)

    async def _async_set_enabled(self, enabled: bool) -> None:
        new_options = {**self._entry.options, CONF_SHOW_SIDEBAR_PANEL: enabled}
        self.hass.config_entries.async_update_entry(self._entry, options=new_options)
        await async_sync_sidebar_panel(self.hass, self._entry)
        self.async_write_ha_state()


class DomolinkTadoZoneEarlyStartSwitch(CoordinatorEntity[DomolinkTadoCoordinator], SwitchEntity):
    """Switch to toggle Tado Early Start (préchauffage anticipé) per zone."""

    _attr_icon = "mdi:clock-fast"
    _attr_entity_category = EntityCategory.CONFIG

    def __init__(self, coordinator: DomolinkTadoCoordinator, zone_id: int) -> None:
        super().__init__(coordinator)
        self.zone_id = zone_id
        self._attr_unique_id = f"domolink_tado_{coordinator.home_id}_{zone_id}_early_start"

    @property
    def _zone(self) -> dict[str, Any]:
        return (self.coordinator.data or {}).get("zones", {}).get(self.zone_id, {})

    @property
    def name(self) -> str:
        zname = self._zone.get("name", f"Zone {self.zone_id}")
        return f"Tado {zname} Préchauffage anticipé"

    @property
    def device_info(self) -> DeviceInfo:
        zname = self._zone.get("name", f"Zone {self.zone_id}")
        return DeviceInfo(
            identifiers={(DOMAIN, f"zone_{self.coordinator.home_id}_{self.zone_id}")},
            name=f"Tado {zname}",
            manufacturer="Tado (DomoLink)",
        )

    @property
    def is_on(self) -> bool:
        cfg = (self.coordinator.data or {}).get("zone_configs", {}).get(self.zone_id, {})
        es = cfg.get("early_start", {})
        if isinstance(es, dict) and "enabled" in es:
            return bool(es["enabled"])
        return bool(self._zone.get("early_start_enabled", False))

    async def async_turn_on(self, **kwargs: Any) -> None:
        await self.coordinator.async_set_zone_config(self.zone_id, early_start=True)

    async def async_turn_off(self, **kwargs: Any) -> None:
        await self.coordinator.async_set_zone_config(self.zone_id, early_start=False)


class DomolinkTadoZoneOpenWindowDetectionSwitch(CoordinatorEntity[DomolinkTadoCoordinator], SwitchEntity):
    """Switch to toggle native Tado Open Window Detection per zone."""

    _attr_icon = "mdi:window-open-variant"
    _attr_entity_category = EntityCategory.CONFIG

    def __init__(self, coordinator: DomolinkTadoCoordinator, zone_id: int) -> None:
        super().__init__(coordinator)
        self.zone_id = zone_id
        self._attr_unique_id = f"domolink_tado_{coordinator.home_id}_{zone_id}_open_window_detection"

    @property
    def _zone(self) -> dict[str, Any]:
        return (self.coordinator.data or {}).get("zones", {}).get(self.zone_id, {})

    @property
    def name(self) -> str:
        zname = self._zone.get("name", f"Zone {self.zone_id}")
        return f"Tado {zname} Détection fenêtre ouverte"

    @property
    def device_info(self) -> DeviceInfo:
        zname = self._zone.get("name", f"Zone {self.zone_id}")
        return DeviceInfo(
            identifiers={(DOMAIN, f"zone_{self.coordinator.home_id}_{self.zone_id}")},
            name=f"Tado {zname}",
            manufacturer="Tado (DomoLink)",
        )

    @property
    def is_on(self) -> bool:
        cfg = (self.coordinator.data or {}).get("zone_configs", {}).get(self.zone_id, {})
        ow = cfg.get("open_window_detection", {})
        if isinstance(ow, dict) and "enabled" in ow:
            return bool(ow["enabled"])
        return bool(self._zone.get("open_window_detection_enabled", True))

    async def async_turn_on(self, **kwargs: Any) -> None:
        await self.coordinator.async_set_zone_config(self.zone_id, open_window_enabled=True)

    async def async_turn_off(self, **kwargs: Any) -> None:
        await self.coordinator.async_set_zone_config(self.zone_id, open_window_enabled=False)


class DomolinkTadoMobileGeoTrackingSwitch(CoordinatorEntity[DomolinkTadoCoordinator], SwitchEntity):
    """Switch to toggle GeoTracking for a registered mobile device."""

    _attr_icon = "mdi:cellphone-marker"
    _attr_entity_category = EntityCategory.CONFIG

    def __init__(self, coordinator: DomolinkTadoCoordinator, device_id: int | str) -> None:
        super().__init__(coordinator)
        self.mobile_device_id = device_id
        self._attr_unique_id = f"domolink_tado_{coordinator.home_id}_mobile_{device_id}_geotracking"

    @property
    def _mobile(self) -> dict[str, Any]:
        for mob in (self.coordinator.data or {}).get("mobile_devices", []) or []:
            if isinstance(mob, dict) and str(mob.get("id")) == str(self.mobile_device_id):
                return mob
        return {}

    @property
    def name(self) -> str:
        mname = self._mobile.get("name", f"Mobile {self.mobile_device_id}")
        return f"Tado Géolocalisation {mname}"

    @property
    def device_info(self) -> DeviceInfo:
        return DeviceInfo(
            identifiers={(DOMAIN, f"{self.coordinator.home_id}_home")},
            name=self.coordinator.formatted_home_name,
            manufacturer="Tado (DomoLink)",
            model="Home Hub",
        )

    @property
    def is_on(self) -> bool:
        settings = self._mobile.get("settings", {})
        if isinstance(settings, dict) and "geoTrackingEnabled" in settings:
            return bool(settings["geoTrackingEnabled"])
        return False

    async def async_turn_on(self, **kwargs: Any) -> None:
        await self.coordinator.async_set_mobile_geotracking(self.mobile_device_id, True)

    async def async_turn_off(self, **kwargs: Any) -> None:
        await self.coordinator.async_set_mobile_geotracking(self.mobile_device_id, False)

