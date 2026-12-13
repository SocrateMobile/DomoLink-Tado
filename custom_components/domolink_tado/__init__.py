"""DomoLink-Tado — Intégration avancée et pérenne pour vos équipements Tado."""
from __future__ import annotations

import logging
import os
from typing import Any

from homeassistant.components import frontend
from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant, ServiceCall
from homeassistant.exceptions import ConfigEntryNotReady
from homeassistant.helpers.aiohttp_client import async_get_clientsession
from homeassistant.helpers.service import async_register_admin_service
from homeassistant.helpers.storage import Store

try:
    from homeassistant.components.http import StaticPathConfig
except ImportError:
    StaticPathConfig = None  # type: ignore[misc,assignment]

from .const import (
    CONF_ACCESS_TOKEN,
    CONF_EXPIRES_AT,
    CONF_HOME_ID,
    CONF_HOME_NAME,
    CONF_REFRESH_TOKEN,
    CONF_SHOW_SIDEBAR_PANEL,
    DOMAIN,
    FRONTEND_FILE_NAME,
    FRONTEND_URL_PATH,
    NAME,
    PANEL_ICON,
    PANEL_NAME,
    PANEL_URL_PATH,
    CALIBRATION_MODE_MANUAL,
    PLATFORMS,
    VERSION,
)
from .coordinator import DomolinkTadoCoordinator
from .tado_api import TadoClient
from .window_guard import WindowGuard

_LOGGER = logging.getLogger(__name__)


def _is_sidebar_enabled(hass: HomeAssistant, entry: ConfigEntry | None = None) -> bool:
    """Return True if at least one config entry has the sidebar panel enabled."""
    config_entries_mgr = getattr(hass, "config_entries", None)
    entries = config_entries_mgr.async_entries(DOMAIN) if config_entries_mgr else []
    if entries:
        return any(bool(e.options.get(CONF_SHOW_SIDEBAR_PANEL, True)) for e in entries)
    if entry is not None:
        return bool(entry.options.get(CONF_SHOW_SIDEBAR_PANEL, True))
    return True


async def async_sync_sidebar_panel(
    hass: HomeAssistant, entry: ConfigEntry | None = None
) -> None:
    """Idempotently register or remove the DomoLink-Tado sidebar panel."""
    domain_data = hass.data.setdefault(DOMAIN, {})
    frontend_dir = os.path.join(os.path.dirname(__file__), "frontend")
    if not domain_data.get("_static_registered"):
        if hasattr(hass.http, "async_register_static_paths") and StaticPathConfig is not None:
            try:
                await hass.http.async_register_static_paths(
                    [StaticPathConfig(FRONTEND_URL_PATH, frontend_dir, cache_headers=False)]
                )
            except Exception as err:
                _LOGGER.debug("Erreur async_register_static_paths: %s", err)
        elif hasattr(hass.http, "register_static_path"):
            try:
                hass.http.register_static_path(FRONTEND_URL_PATH, frontend_dir, cache_headers=False)
            except Exception as err:
                _LOGGER.debug("Erreur register_static_path: %s", err)
        domain_data["_static_registered"] = True

    panel_url = f"{FRONTEND_URL_PATH}/{FRONTEND_FILE_NAME}?v={VERSION}"
    try:
        if _is_sidebar_enabled(hass, entry):
            if not domain_data.get("_panel_registered"):
                frontend.async_register_built_in_panel(
                    hass,
                    component_name="custom",
                    sidebar_title=NAME,
                    sidebar_icon=PANEL_ICON,
                    frontend_url_path=PANEL_URL_PATH,
                    config={
                        "_panel_custom": {
                            "name": PANEL_NAME,
                            "module_url": panel_url,
                        }
                    },
                    require_admin=True,
                    update=True,
                )
                domain_data["_panel_registered"] = True
                _LOGGER.info("DomoLink-Tado: Panneau latéral enregistré avec succès.")
        else:
            if domain_data.get("_panel_registered"):
                frontend.async_remove_panel(hass, PANEL_URL_PATH)
                domain_data.pop("_panel_registered", None)
                _LOGGER.info("DomoLink-Tado: Panneau latéral retiré.")
    except Exception as err:
        _LOGGER.debug("Panneau latéral DomoLink-Tado déjà enregistré ou erreur: %s", err)


async def async_setup_entry(hass: HomeAssistant, entry: ConfigEntry) -> bool:
    """Set up DomoLink-Tado from a config entry."""
    hass.data.setdefault(DOMAIN, {})

    session = async_get_clientsession(hass)
    access_token = entry.data.get(CONF_ACCESS_TOKEN)
    refresh_token = entry.data.get(CONF_REFRESH_TOKEN)
    expires_at = entry.data.get(CONF_EXPIRES_AT, 0.0)
    home_id = entry.data.get(CONF_HOME_ID)
    home_name = entry.data.get(CONF_HOME_NAME, "Tado Home")

    # Callback pour persister immédiatement tout jeton rafraîchi dans core.config_entries
    async def async_token_updated(tokens: dict[str, Any]) -> None:
        _LOGGER.info("DomoLink-Tado: Écriture persistante des jetons rafraîchis dans le stockage HA.")
        hass.config_entries.async_update_entry(
            entry,
            data={
                **entry.data,
                CONF_ACCESS_TOKEN: tokens["access_token"],
                CONF_REFRESH_TOKEN: tokens["refresh_token"],
                CONF_EXPIRES_AT: tokens["expires_at"],
            },
        )

    client = TadoClient(
        session=session,
        access_token=access_token,
        refresh_token=refresh_token,
        expires_at=expires_at,
        token_update_callback=async_token_updated,
    )

    coordinator = DomolinkTadoCoordinator(
        hass=hass,
        entry=entry,
        client=client,
        home_id=home_id,
        home_name=home_name,
    )

    # 1. Charger immédiatement le cache persistant disque (topologie et disjoncteur)
    await coordinator.async_load_cache()

    import time
    from datetime import timedelta
    now = time.time()
    circuit_active = client.rate_limited_until > now

    if circuit_active and coordinator.data and coordinator.data.get("zones"):
        remaining_pause = int(client.rate_limited_until - now)
        _LOGGER.warning(
            "DomoLink-Tado: Démarrage hors-ligne réussi avec données en cache. Disjoncteur Tado actif pour %ds (0 appel Cloud jusqu'à la réinitialisation).",
            remaining_pause,
        )
        coordinator.update_interval = timedelta(seconds=min(max(remaining_pause + 5, 60), 3600))
    else:
        # Premier rafraîchissement avec tolérance au démarrage (ConfigEntryNotReady)
        try:
            await coordinator.async_config_entry_first_refresh()
        except Exception as err:
            if coordinator.data and coordinator.data.get("zones"):
                _LOGGER.warning(
                    "DomoLink-Tado: Connexion Cloud initiale impossible (%s), mais démarrage poursuivi grâce au cache local.",
                    err,
                )
            else:
                _LOGGER.warning(
                    "DomoLink-Tado: Échec de connexion initiale aux serveurs Tado (%s). Nouvelle tentative automatique en arrière-plan...",
                    err,
                )
                raise ConfigEntryNotReady(f"Serveurs Tado temporairement indisponibles: {err}") from err

    # Initialisation du WindowGuard (gestionnaire événementiel d'aération)
    window_guard_store = Store(hass, 1, f"{DOMAIN}_window_guard_{entry.entry_id}")
    window_guard = WindowGuard(hass, coordinator, window_guard_store)
    await window_guard.async_setup()
    coordinator.window_guard = window_guard

    hass.data[DOMAIN][entry.entry_id] = {
        "coordinator": coordinator,
        "client": client,
        "window_guard": window_guard,
    }

    # Charger toutes les plateformes d'entités
    await hass.config_entries.async_forward_entry_setups(entry, PLATFORMS)

    # 1 & 2. Enregistrer les assets statiques et synchroniser le panneau latéral
    await async_sync_sidebar_panel(hass, entry)

    # 3. Enregistrer les services DomoLink-Tado
    async def handle_resume_all(call: ServiceCall) -> None:
        """Reprendre le planning sur toutes les pièces."""
        await coordinator.async_resume_all_schedules()

    async def handle_all_off(call: ServiceCall) -> None:
        """Mettre tout le chauffage hors-gel / éteint."""
        await coordinator.async_set_all_off()

    async def handle_boost(call: ServiceCall) -> None:
        """Activer le mode Boost sur toutes les pièces."""
        temp = call.data.get("temperature", 25.0)
        duration = call.data.get("duration", 1800)
        await coordinator.async_set_boost(temp=temp, duration_seconds=duration)

    async def handle_smart_boost(call: ServiceCall) -> None:
        """Activer le Smart Boost avec paramètres personnalisés ou par défaut."""
        temp = call.data.get("temperature")
        duration = call.data.get("duration")
        zone_ids = call.data.get("zone_ids")
        await coordinator.async_smart_boost(
            target_temp=temp,
            duration_seconds=duration,
            target_zone_ids=zone_ids,
        )

    async def handle_child_lock(call: ServiceCall) -> None:
        """Activer ou désactiver la sécurité enfant sur une tête."""
        serial = call.data.get("device_serial")
        locked = call.data.get("locked", True)
        if serial:
            await coordinator.async_set_child_lock(serial, locked)

    async def handle_presence(call: ServiceCall) -> None:
        """Définir la présence globale (Home/Away)."""
        home = call.data.get("home", True)
        await coordinator.async_set_presence(home)

    async def handle_eco_all(call: ServiceCall) -> None:
        """Appliquer le mode Éco sur toutes les pièces."""
        temp = call.data.get("temperature")
        await coordinator.async_set_eco_all(temp)

    async def handle_temp_offset(call: ServiceCall) -> None:
        """Ajuster l'offset de calibration de température d'un appareil."""
        serial = call.data.get("device_serial")
        offset = call.data.get("offset", 0.0)
        if serial:
            await coordinator.async_set_temperature_offset(serial, float(offset))

    async def handle_save_labels(call: ServiceCall) -> None:
        """Sauvegarder les étiquettes des pièces."""
        labels = call.data.get("labels", {})
        await coordinator.async_save_room_labels(labels)

    async def handle_save_room_sensors(call: ServiceCall) -> None:
        """Sauvegarder les capteurs de température externes par pièce."""
        sensors = call.data.get("sensors", {})
        await coordinator.async_save_room_sensors(sensors)

    async def handle_save_window_contacts(call: ServiceCall) -> None:
        """Sauvegarder les capteurs d'ouverture de fenêtre par pièce."""
        contacts = call.data.get("contacts", {})
        await coordinator.async_save_window_contacts(contacts)

    async def handle_set_valve_calibration_mode(call: ServiceCall) -> None:
        """Définir le mode de calibration (AUTO ou MANUAL) pour une tête Tado."""
        serial = call.data.get("device_serial")
        mode = call.data.get("mode", CALIBRATION_MODE_MANUAL)
        if serial:
            await coordinator.async_set_valve_calibration_mode(serial, mode)

    async def handle_identify_device(call: ServiceCall) -> None:
        """Faire clignoter l'écran LED d'une vanne ou thermostat."""
        serial = call.data.get("device_serial")
        if serial:
            await coordinator.async_identify_device(serial)

    async def handle_reboot_device(call: ServiceCall) -> None:
        """Redémarrer un appareil physique à distance."""
        serial = call.data.get("device_serial")
        if serial:
            await coordinator.async_reboot_device(serial)

    async def handle_set_device_dazzle(call: ServiceCall) -> None:
        """Activer ou désactiver l'affichage inversé (Dazzle) d'une tête."""
        serial = call.data.get("device_serial")
        enabled = call.data.get("enabled", True)
        if serial:
            await coordinator.async_set_device_dazzle(serial, enabled)

    async def handle_pair_local_bridge(call: ServiceCall) -> None:
        """Associer le pont Tado en local via HomeKit Controller sans passer par le cloud."""
        pin = call.data.get("pin")
        if pin:
            await coordinator.async_pair_local_bridge(str(pin))

    async def handle_set_relay_mode(call: ServiceCall) -> None:
        """Configurer le mode relais d'une interface chaudière Tado."""
        serial = call.data.get("device_serial")
        relay_mode = call.data.get("relay_mode")
        if serial and relay_mode:
            await coordinator.async_set_relay_mode(serial, relay_mode)

    async def handle_reauthenticate(call: ServiceCall) -> None:
        """Déclencher la ré-authentification Device Flow."""
        _LOGGER.info("DomoLink-Tado: Lancement du flux de ré-authentification...")
        hass.async_create_task(
            hass.config_entries.flow.async_init(
                DOMAIN,
                context={"source": "reauth", "entry_id": entry.entry_id},
                data=entry.data,
            )
        )

    if not hass.services.has_service(DOMAIN, "resume_all_schedules"):
        hass.services.async_register(DOMAIN, "resume_all_schedules", handle_resume_all)
    if not hass.services.has_service(DOMAIN, "set_all_off"):
        hass.services.async_register(DOMAIN, "set_all_off", handle_all_off)
    if not hass.services.has_service(DOMAIN, "set_boost"):
        hass.services.async_register(DOMAIN, "set_boost", handle_boost)
    if not hass.services.has_service(DOMAIN, "smart_boost"):
        hass.services.async_register(DOMAIN, "smart_boost", handle_smart_boost)
    if not hass.services.has_service(DOMAIN, "set_child_lock"):
        hass.services.async_register(DOMAIN, "set_child_lock", handle_child_lock)
    if not hass.services.has_service(DOMAIN, "set_presence"):
        hass.services.async_register(DOMAIN, "set_presence", handle_presence)
    if not hass.services.has_service(DOMAIN, "set_eco_all"):
        hass.services.async_register(DOMAIN, "set_eco_all", handle_eco_all)
    if not hass.services.has_service(DOMAIN, "set_temperature_offset"):
        hass.services.async_register(DOMAIN, "set_temperature_offset", handle_temp_offset)
    if not hass.services.has_service(DOMAIN, "save_room_labels"):
        async_register_admin_service(hass, DOMAIN, "save_room_labels", handle_save_labels)
    if not hass.services.has_service(DOMAIN, "save_room_sensors"):
        async_register_admin_service(hass, DOMAIN, "save_room_sensors", handle_save_room_sensors)
    if not hass.services.has_service(DOMAIN, "save_window_contacts"):
        async_register_admin_service(hass, DOMAIN, "save_window_contacts", handle_save_window_contacts)
    if not hass.services.has_service(DOMAIN, "set_valve_calibration_mode"):
        async_register_admin_service(hass, DOMAIN, "set_valve_calibration_mode", handle_set_valve_calibration_mode)
    if not hass.services.has_service(DOMAIN, "identify_device"):
        hass.services.async_register(DOMAIN, "identify_device", handle_identify_device)
    if not hass.services.has_service(DOMAIN, "reboot_device"):
        hass.services.async_register(DOMAIN, "reboot_device", handle_reboot_device)
    if not hass.services.has_service(DOMAIN, "set_device_dazzle"):
        hass.services.async_register(DOMAIN, "set_device_dazzle", handle_set_device_dazzle)
    if not hass.services.has_service(DOMAIN, "pair_local_bridge"):
        async_register_admin_service(hass, DOMAIN, "pair_local_bridge", handle_pair_local_bridge)
    if not hass.services.has_service(DOMAIN, "set_relay_mode"):
        async_register_admin_service(hass, DOMAIN, "set_relay_mode", handle_set_relay_mode)
    if not hass.services.has_service(DOMAIN, "reauthenticate"):
        async_register_admin_service(hass, DOMAIN, "reauthenticate", handle_reauthenticate)

    # 4. Commandes WebSocket pour le Cockpit DEV (0 coût API Cloud)
    try:
        import voluptuous as vol
        from homeassistant.components import websocket_api

        def _build_snapshot(coord: DomolinkTadoCoordinator) -> dict[str, Any]:
            snap = coord.get_dev_snapshot() if hasattr(coord, "get_dev_snapshot") else {}
            data = coord.data or {}
            for key, default in (
                ("air_comfort", {}),
                ("mobile_devices", []),
                ("zone_configs", {}),
                ("heat_pump_state", {}),
                ("flow_temp_opt", {}),
                ("thread_border_routers", []),
            ):
                if key not in snap:
                    snap[key] = data.get(key, default)
            return snap

        def _get_first_coordinator() -> DomolinkTadoCoordinator | None:
            for edata in (hass.data.get(DOMAIN) or {}).values():
                if isinstance(edata, dict) and "coordinator" in edata:
                    return edata["coordinator"]
            return None

        @websocket_api.websocket_command({
            vol.Required("type"): f"{DOMAIN}/get_dev_snapshot",
        })
        @websocket_api.async_response
        async def ws_get_dev_snapshot(
            hass_ws: HomeAssistant,
            connection: Any,
            msg: dict[str, Any],
        ) -> None:
            """Return complete zero-cloud telemetry snapshot from memory."""
            snapshots = []
            for edata in (hass_ws.data.get(DOMAIN) or {}).values():
                if isinstance(edata, dict) and "coordinator" in edata:
                    snapshots.append(_build_snapshot(edata["coordinator"]))
            connection.send_result(msg["id"], snapshots[0] if snapshots else {})

        @websocket_api.websocket_command({
            vol.Required("type"): f"{DOMAIN}/get_snapshot",
        })
        @websocket_api.async_response
        async def ws_get_snapshot(
            hass_ws: HomeAssistant,
            connection: Any,
            msg: dict[str, Any],
        ) -> None:
            """Return complete dashboard snapshot from memory."""
            snapshots = []
            for edata in (hass_ws.data.get(DOMAIN) or {}).values():
                if isinstance(edata, dict) and "coordinator" in edata:
                    snapshots.append(_build_snapshot(edata["coordinator"]))
            connection.send_result(msg["id"], snapshots[0] if snapshots else {})

        @websocket_api.websocket_command({
            vol.Required("type"): f"{DOMAIN}/get_matter_provisioning",
            vol.Required("device_serial"): str,
        })
        @websocket_api.require_admin
        @websocket_api.async_response
        async def ws_get_matter_provisioning(
            hass_ws: HomeAssistant,
            connection: Any,
            msg: dict[str, Any],
        ) -> None:
            """Fetch Matter passcode & discriminator on user demand."""
            for edata in (hass_ws.data.get(DOMAIN) or {}).values():
                if isinstance(edata, dict) and "coordinator" in edata:
                    res = await edata["coordinator"].async_get_matter_provisioning(msg["device_serial"])
                    connection.send_result(msg["id"], res)
                    return
            connection.send_result(msg["id"], {})

        @websocket_api.websocket_command({
            vol.Required("type"): f"{DOMAIN}/pair_local_bridge",
            vol.Required("pin"): str,
        })
        @websocket_api.require_admin
        @websocket_api.async_response
        async def ws_pair_local_bridge(
            hass_ws: HomeAssistant,
            connection: Any,
            msg: dict[str, Any],
        ) -> None:
            """Trigger HomeKit LAN pairing for Tado bridge."""
            for edata in (hass_ws.data.get(DOMAIN) or {}).values():
                if isinstance(edata, dict) and "coordinator" in edata:
                    coord = edata["coordinator"]
                    res = await coord.async_pair_local_bridge(msg["pin"])
                    if coord.data:
                        coord.data["local_bridge_active"] = coord.local_bridge.has_local_entities
                        coord.data["local_bridge_zones"] = dict(coord.local_bridge._zone_to_local_entity)
                        coord.async_set_updated_data(coord.data)
                    connection.send_result(msg["id"], res)
                    return
            connection.send_result(msg["id"], {"success": False, "message": "Coordinateur introuvable."})

        @websocket_api.websocket_command({
            vol.Required("type"): f"{DOMAIN}/pair_matter",
            vol.Required("code"): str,
        })
        @websocket_api.require_admin
        @websocket_api.async_response
        async def ws_pair_matter(
            hass_ws: HomeAssistant,
            connection: Any,
            msg: dict[str, Any],
        ) -> None:
            """Trigger Matter commissioning for Tado X device."""
            for edata in (hass_ws.data.get(DOMAIN) or {}).values():
                if isinstance(edata, dict) and "coordinator" in edata:
                    coord = edata["coordinator"]
                    res = await coord.local_bridge.async_pair_matter_device(msg["code"])
                    connection.send_result(msg["id"], res)
                    return
            connection.send_result(msg["id"], {"success": False, "message": "Coordinateur introuvable."})

        @websocket_api.websocket_command({
            vol.Required("type"): f"{DOMAIN}/scan_local_bridge",
        })
        @websocket_api.require_admin
        @websocket_api.async_response
        async def ws_scan_local_bridge(
            hass_ws: HomeAssistant,
            connection: Any,
            msg: dict[str, Any],
        ) -> None:
            """Rescan LAN entities for HomeKit / Matter without Cloud calls."""
            for edata in (hass_ws.data.get(DOMAIN) or {}).values():
                if isinstance(edata, dict) and "coordinator" in edata:
                    coord = edata["coordinator"]
                    coord.local_bridge.discover_local_entities()
                    if coord.data:
                        coord.data["local_bridge_active"] = coord.local_bridge.has_local_entities
                        coord.data["local_bridge_zones"] = dict(coord.local_bridge._zone_to_local_entity)
                        coord.async_set_updated_data(coord.data)
                    connection.send_result(msg["id"], coord.local_bridge.get_discovery_status())
                    return
            connection.send_result(msg["id"], {})

        @websocket_api.websocket_command({
            vol.Required("type"): f"{DOMAIN}/get_zone_schedule",
            vol.Required("zone_id"): vol.Coerce(int),
        })
        @websocket_api.async_response
        async def ws_get_zone_schedule(
            hass_ws: HomeAssistant,
            connection: Any,
            msg: dict[str, Any],
        ) -> None:
            """Fetch active timetable and schedule blocks for a zone."""
            coord = _get_first_coordinator()
            if not coord:
                connection.send_error(msg["id"], "not_found", "Coordinateur introuvable.")
                return
            zone_id = int(msg["zone_id"])
            try:
                if hasattr(coord, "async_get_zone_schedule"):
                    res = await coord.async_get_zone_schedule(zone_id)
                else:
                    active_tt = await coord.client.get_active_timetable(coord.home_id, zone_id)
                    tt_id = active_tt.get("id") if isinstance(active_tt, dict) else None
                    blocks = (
                        await coord.client.get_timetable_blocks(coord.home_id, zone_id, tt_id)
                        if tt_id is not None
                        else []
                    )
                    timetables = (
                        await coord.client.get_timetables(coord.home_id, zone_id)
                        if hasattr(coord.client, "get_timetables")
                        else []
                    )
                    res = {
                        "zone_id": zone_id,
                        "timetable_id": tt_id,
                        "active_timetable": active_tt,
                        "timetables": timetables,
                        "blocks": blocks or [],
                    }
                connection.send_result(msg["id"], res)
            except Exception as err:
                connection.send_error(msg["id"], "tado_error", str(err))

        @websocket_api.websocket_command({
            vol.Required("type"): f"{DOMAIN}/save_zone_schedule",
            vol.Required("zone_id"): vol.Coerce(int),
            vol.Required("timetable_id"): vol.Coerce(int),
            vol.Required("blocks"): list,
        })
        @websocket_api.async_response
        async def ws_save_zone_schedule(
            hass_ws: HomeAssistant,
            connection: Any,
            msg: dict[str, Any],
        ) -> None:
            """Save zone timetable type and schedule blocks."""
            coord = _get_first_coordinator()
            if not coord:
                connection.send_error(msg["id"], "not_found", "Coordinateur introuvable.")
                return
            zone_id = int(msg["zone_id"])
            timetable_id = int(msg["timetable_id"])
            blocks = msg["blocks"]
            try:
                if hasattr(coord, "async_save_zone_schedule"):
                    res = await coord.async_save_zone_schedule(zone_id, timetable_id, blocks)
                else:
                    if hasattr(coord.client, "set_active_timetable"):
                        await coord.client.set_active_timetable(coord.home_id, zone_id, timetable_id)
                    if hasattr(coord.client, "set_timetable_blocks"):
                        await coord.client.set_timetable_blocks(coord.home_id, zone_id, timetable_id, blocks)
                    if hasattr(coord, "_zone_schedules_raw"):
                        coord._zone_schedules_raw[zone_id] = blocks
                    await coord._safe_request_refresh()
                    res = {"success": True, "zone_id": zone_id, "timetable_id": timetable_id}
                connection.send_result(msg["id"], res if res is not None else {"success": True})
            except Exception as err:
                connection.send_error(msg["id"], "tado_error", str(err))

        @websocket_api.websocket_command({
            vol.Required("type"): f"{DOMAIN}/set_zone_config",
            vol.Required("zone_id"): vol.Coerce(int),
            vol.Optional("early_start"): bool,
            vol.Optional("away_temp"): vol.Coerce(float),
            vol.Optional("open_window_enabled"): bool,
            vol.Optional("open_window_timeout"): vol.Coerce(int),
            vol.Optional("default_overlay_type"): str,
            vol.Optional("default_overlay_seconds"): vol.Coerce(int),
            vol.Optional("measuring_device"): str,
            vol.Optional("open_window_action"): str,
        })
        @websocket_api.async_response
        async def ws_set_zone_config(
            hass_ws: HomeAssistant,
            connection: Any,
            msg: dict[str, Any],
        ) -> None:
            """Update zone configuration settings."""
            coord = _get_first_coordinator()
            if not coord:
                connection.send_error(msg["id"], "not_found", "Coordinateur introuvable.")
                return
            zone_id = int(msg["zone_id"])
            config_keys = (
                "early_start",
                "away_temp",
                "open_window_enabled",
                "open_window_timeout",
                "default_overlay_type",
                "default_overlay_seconds",
                "measuring_device",
                "open_window_action",
            )
            kwargs = {k: msg[k] for k in config_keys if k in msg}
            try:
                if hasattr(coord, "async_set_zone_config"):
                    res = await coord.async_set_zone_config(zone_id, **kwargs)
                else:
                    if hasattr(coord.client, "set_zone_config"):
                        res = await coord.client.set_zone_config(coord.home_id, zone_id, **kwargs)
                    else:
                        if "early_start" in kwargs and hasattr(coord.client, "set_early_start"):
                            await coord.client.set_early_start(coord.home_id, zone_id, kwargs["early_start"])
                        if "away_temp" in kwargs and hasattr(coord.client, "set_away_configuration"):
                            await coord.client.set_away_configuration(coord.home_id, zone_id, kwargs["away_temp"])
                        if ("open_window_enabled" in kwargs or "open_window_timeout" in kwargs) and hasattr(coord.client, "set_open_window_detection"):
                            await coord.client.set_open_window_detection(
                                coord.home_id,
                                zone_id,
                                kwargs.get("open_window_enabled"),
                                kwargs.get("open_window_timeout"),
                            )
                        if ("default_overlay_type" in kwargs or "default_overlay_seconds" in kwargs) and hasattr(coord.client, "set_default_overlay"):
                            await coord.client.set_default_overlay(
                                coord.home_id,
                                zone_id,
                                kwargs.get("default_overlay_type"),
                                kwargs.get("default_overlay_seconds"),
                            )
                        if "measuring_device" in kwargs and hasattr(coord.client, "set_measuring_device"):
                            await coord.client.set_measuring_device(coord.home_id, zone_id, kwargs["measuring_device"])
                        res = {"success": True, "zone_id": zone_id, **kwargs}
                    await coord._safe_request_refresh()
                connection.send_result(msg["id"], res if res is not None else {"success": True})
            except Exception as err:
                connection.send_error(msg["id"], "tado_error", str(err))

        @websocket_api.websocket_command({
            vol.Required("type"): f"{DOMAIN}/get_day_report",
            vol.Required("zone_id"): vol.Coerce(int),
            vol.Required("date"): str,
        })
        @websocket_api.async_response
        async def ws_get_day_report(
            hass_ws: HomeAssistant,
            connection: Any,
            msg: dict[str, Any],
        ) -> None:
            """Fetch historical day report for a zone and date (YYYY-MM-DD)."""
            coord = _get_first_coordinator()
            if not coord:
                connection.send_error(msg["id"], "not_found", "Coordinateur introuvable.")
                return
            zone_id = int(msg["zone_id"])
            date_str = msg["date"]
            try:
                if hasattr(coord, "async_get_day_report"):
                    res = await coord.async_get_day_report(zone_id, date_str)
                elif hasattr(coord.client, "get_day_report"):
                    res = await coord.client.get_day_report(coord.home_id, zone_id, date_str)
                else:
                    res = {}
                connection.send_result(msg["id"], res if res is not None else {})
            except Exception as err:
                connection.send_error(msg["id"], "tado_error", str(err))

        @websocket_api.websocket_command({
            vol.Required("type"): f"{DOMAIN}/set_mobile_geotracking",
            vol.Required("device_id"): vol.Any(int, str),
            vol.Required("enabled"): bool,
        })
        @websocket_api.async_response
        async def ws_set_mobile_geotracking(
            hass_ws: HomeAssistant,
            connection: Any,
            msg: dict[str, Any],
        ) -> None:
            """Enable or disable geo-tracking for a mobile device."""
            coord = _get_first_coordinator()
            if not coord:
                connection.send_error(msg["id"], "not_found", "Coordinateur introuvable.")
                return
            device_id = msg["device_id"]
            enabled = bool(msg["enabled"])
            try:
                if hasattr(coord, "async_set_mobile_geotracking"):
                    res = await coord.async_set_mobile_geotracking(device_id, enabled)
                elif hasattr(coord.client, "set_mobile_device_geotracking"):
                    res = await coord.client.set_mobile_device_geotracking(coord.home_id, device_id, enabled)
                elif hasattr(coord.client, "set_mobile_geotracking"):
                    res = await coord.client.set_mobile_geotracking(coord.home_id, device_id, enabled)
                else:
                    res = {"success": False, "error": "Méthode non disponible."}
                connection.send_result(msg["id"], res if res is not None else {"success": True})
            except Exception as err:
                connection.send_error(msg["id"], "tado_error", str(err))

        @websocket_api.websocket_command({
            vol.Required("type"): f"{DOMAIN}/set_heat_pump_config",
            vol.Optional("max_flow_temp"): vol.Coerce(float),
            vol.Optional("load_shifting"): bool,
            vol.Optional("dhw_boost"): bool,
        })
        @websocket_api.async_response
        async def ws_set_heat_pump_config(
            hass_ws: HomeAssistant,
            connection: Any,
            msg: dict[str, Any],
        ) -> None:
            """Configure Tado Heat Pump Optimizer / flow temperature settings."""
            coord = _get_first_coordinator()
            if not coord:
                connection.send_error(msg["id"], "not_found", "Coordinateur introuvable.")
                return
            kwargs = {
                k: msg[k]
                for k in ("max_flow_temp", "load_shifting", "dhw_boost")
                if k in msg
            }
            try:
                if hasattr(coord, "async_set_heat_pump_config"):
                    res = await coord.async_set_heat_pump_config(**kwargs)
                elif hasattr(coord.client, "set_heat_pump_config"):
                    res = await coord.client.set_heat_pump_config(coord.home_id, **kwargs)
                else:
                    res = {"success": False, "error": "Méthode non disponible."}
                connection.send_result(msg["id"], res if res is not None else {"success": True})
            except Exception as err:
                connection.send_error(msg["id"], "tado_error", str(err))

        @websocket_api.websocket_command({
            vol.Required("type"): f"{DOMAIN}/beep_device",
            vol.Required("device_id"): str,
        })
        @websocket_api.async_response
        async def ws_beep_device(
            hass_ws: HomeAssistant,
            connection: Any,
            msg: dict[str, Any],
        ) -> None:
            """Trigger audible beep on a Tado X / compatible device."""
            coord = _get_first_coordinator()
            if not coord:
                connection.send_error(msg["id"], "not_found", "Coordinateur introuvable.")
                return
            device_id = msg["device_id"]
            try:
                if hasattr(coord, "async_beep_device"):
                    res = await coord.async_beep_device(device_id)
                elif hasattr(coord.client, "beep_device"):
                    dev_id = coord._resolve_graphql_device_id(device_id) if hasattr(coord, "_resolve_graphql_device_id") else device_id
                    res = await coord.client.beep_device(dev_id)
                else:
                    res = await coord.async_identify_device(device_id)
                connection.send_result(msg["id"], res if res is not None else {"success": True})
            except Exception as err:
                connection.send_error(msg["id"], "tado_error", str(err))

        @websocket_api.websocket_command(
            {vol.Required("type"): f"{DOMAIN}/backup_schedules"}
        )
        @websocket_api.async_response
        async def ws_backup_schedules(
            hass: HomeAssistant,
            connection: websocket_api.ActiveConnection,
            msg: dict[str, Any],
        ) -> None:
            coord = _get_first_coordinator()
            if coord is None:
                connection.send_error(msg["id"], "not_ready", "DomoLink-Tado non prêt")
                return
            try:
                res = await coord.async_backup_all_schedules()
                connection.send_result(msg["id"], res)
            except Exception as err:
                connection.send_error(msg["id"], "tado_error", str(err))

        @websocket_api.websocket_command(
            {vol.Required("type"): f"{DOMAIN}/restore_schedules"}
        )
        @websocket_api.async_response
        async def ws_restore_schedules(
            hass: HomeAssistant,
            connection: websocket_api.ActiveConnection,
            msg: dict[str, Any],
        ) -> None:
            coord = _get_first_coordinator()
            if coord is None:
                connection.send_error(msg["id"], "not_ready", "DomoLink-Tado non prêt")
                return
            try:
                res = await coord.async_restore_all_schedules()
                connection.send_result(msg["id"], res)
            except Exception as err:
                connection.send_error(msg["id"], "tado_error", str(err))

        if not hass.data[DOMAIN].get("_ws_registered"):
            websocket_api.async_register_command(hass, ws_get_dev_snapshot)
            websocket_api.async_register_command(hass, ws_get_snapshot)
            websocket_api.async_register_command(hass, ws_get_matter_provisioning)
            websocket_api.async_register_command(hass, ws_pair_local_bridge)
            websocket_api.async_register_command(hass, ws_pair_matter)
            websocket_api.async_register_command(hass, ws_scan_local_bridge)
            websocket_api.async_register_command(hass, ws_get_zone_schedule)
            websocket_api.async_register_command(hass, ws_save_zone_schedule)
            websocket_api.async_register_command(hass, ws_set_zone_config)
            websocket_api.async_register_command(hass, ws_get_day_report)
            websocket_api.async_register_command(hass, ws_set_mobile_geotracking)
            websocket_api.async_register_command(hass, ws_set_heat_pump_config)
            websocket_api.async_register_command(hass, ws_beep_device)
            websocket_api.async_register_command(hass, ws_backup_schedules)
            websocket_api.async_register_command(hass, ws_restore_schedules)
            hass.data[DOMAIN]["_ws_registered"] = True
    except Exception as ws_err:
        _LOGGER.debug("DomoLink-Tado: Commandes WebSocket DEV ignorées: %s", ws_err)

    entry.async_on_unload(entry.add_update_listener(async_reload_entry))
    return True


async def async_unload_entry(hass: HomeAssistant, entry: ConfigEntry) -> bool:
    """Unload DomoLink-Tado config entry."""
    entry_data = hass.data[DOMAIN].get(entry.entry_id, {})
    window_guard = entry_data.get("window_guard")
    if window_guard:
        window_guard.async_unload()

    unload_ok = await hass.config_entries.async_unload_platforms(entry, PLATFORMS)
    if unload_ok:
        hass.data[DOMAIN].pop(entry.entry_id)
        has_coords = any(
            isinstance(v, dict) and "coordinator" in v
            for v in hass.data.get(DOMAIN, {}).values()
        )
        if not has_coords and hass.data[DOMAIN].get("_panel_registered"):
            try:
                frontend.async_remove_panel(hass, PANEL_URL_PATH)
            except Exception:
                pass
            hass.data[DOMAIN].pop("_panel_registered", None)
    return unload_ok


async def async_reload_entry(hass: HomeAssistant, entry: ConfigEntry) -> None:
    """Reload DomoLink-Tado config entry."""
    await async_sync_sidebar_panel(hass, entry)
    await hass.config_entries.async_reload(entry.entry_id)
