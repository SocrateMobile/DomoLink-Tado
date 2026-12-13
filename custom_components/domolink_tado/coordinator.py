"""DataUpdateCoordinator for DomoLink-Tado."""
from __future__ import annotations

import asyncio
from datetime import datetime, timedelta
import logging
import time
from typing import Any, Callable, Coroutine

import aiohttp

from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant
from homeassistant.exceptions import ConfigEntryAuthFailed, HomeAssistantError
from homeassistant.helpers.storage import Store
from homeassistant.helpers.update_coordinator import DataUpdateCoordinator, UpdateFailed

from .const import (
    CONF_ADAPTIVE_POLLING,
    CONF_AUTO_GEOFENCING_ENABLED,
    CONF_AUTO_OFFSET_CALIBRATION,
    CONF_AUTO_WINDOW_DURATION,
    CONF_AUTO_WINDOW_ENABLED,
    CONF_DYNAMIC_WINDOW_DROP,
    CONF_ECO_TEMP,
    CONF_GEOFENCING_PERSONS,
    CONF_HOME_ID,
    CONF_HOME_NAME,
    CONF_OUTDOOR_WEATHER_ENTITY,
    CONF_OVERLAY_DURATION,
    CONF_OVERLAY_MODE,
    CONF_PREHEAT_ENABLED,
    CONF_PREHEAT_MAX_DURATION,
    CONF_PREHEAT_MODE,
    CONF_ROOM_LABELS,
    CONF_SMART_BOOST_DURATION,
    CONF_SMART_BOOST_TEMP,
    CONF_VALVE_CALIBRATION_MODES,
    CONF_ZONE_HUMIDITY_ENTITIES,
    CONF_ZONE_TEMP_ENTITIES,
    CONF_ZONE_CONTACT_ENTITIES,
    CONF_ENABLE_LOCAL_PRIORITY,
    CONF_LOCAL_HOMEKIT_PIN,
    CALIBRATION_MODE_AUTO,
    CALIBRATION_MODE_MANUAL,
    DEFAULT_AUTO_GEOFENCING_ENABLED,
    DEFAULT_AUTO_OFFSET_CALIBRATION,
    DEFAULT_AUTO_WINDOW_DURATION,
    DEFAULT_AUTO_WINDOW_ENABLED,
    DEFAULT_DYNAMIC_WINDOW_DROP,
    DEFAULT_ECO_TEMP,
    DEFAULT_ENABLE_LOCAL_PRIORITY,
    DEFAULT_GEOFENCING_PERSONS,
    DEFAULT_HEATING_RATE,
    DEFAULT_OVERLAY_MODE,
    DEFAULT_PREHEAT_ENABLED,
    DEFAULT_PREHEAT_MAX_DURATION,
    DEFAULT_PREHEAT_MODE,
    DEFAULT_SMART_BOOST_DURATION,
    DEFAULT_SMART_BOOST_TEMP,
    DOMAIN,
    EXTENDED_DATA_TTL_SECONDS,
    OFFSET_MIN_STEP,
    OFFSET_UPDATE_COOLDOWN,
    OVERLAY_MANUAL,
    OVERLAY_NEXT_TIME_BLOCK,
    OVERLAY_TIMER,
    PREHEAT_MODE_AUTONOMOUS,
    UPDATE_INTERVAL_SECONDS,
)
from .adaptive_preheat import (
    detect_rapid_temperature_drop,
    estimate_preheat_duration,
    find_next_scheduled_change,
    update_heating_rate,
)
from .physics import (
    calculate_absolute_humidity,
    calculate_dew_point,
    calculate_mold_risk_level,
    calculate_mold_risk_problem,
    calculate_ventilation_recommended,
)
from .tado_api import TadoAuthError, TadoClient, TadoError, TadoRateLimitError
from .local_bridge import LocalBridgeManager

_LOGGER = logging.getLogger(__name__)


class DomolinkTadoCoordinator(DataUpdateCoordinator[dict[str, Any]]):
    """Central data coordinator that fetches all Tado data and controls zones."""

    def __init__(
        self,
        hass: HomeAssistant,
        entry: ConfigEntry,
        client: TadoClient,
        home_id: int,
        home_name: str,
    ) -> None:
        super().__init__(
            hass,
            _LOGGER,
            name=f"{DOMAIN}_{home_id}",
            update_interval=timedelta(seconds=UPDATE_INTERVAL_SECONDS),
        )
        self.entry = entry
        self.client = client
        self.home_id = home_id
        self.home_name = home_name
        self.local_bridge = LocalBridgeManager(hass, self)
        self._zones_raw: list[dict[str, Any]] = []
        self._devices_raw: list[dict[str, Any]] = []
        self._last_discovery_time: float = 0.0
        self._weather_raw: dict[str, Any] = {}
        self._last_weather_time: float = 0.0
        self._home_state_raw: dict[str, Any] = {}
        self._last_home_state_time: float = 0.0
        self._graphql_devices_cache: dict[str, Any] = {}
        self._graphql_devices_last_update: float = 0.0
        self._minder_cache: dict[str, Any] = {}
        self._minder_last_update: float = 0.0
        self._energy_insights_cache: dict[str, Any] = {}
        self._energy_insights_last_update: float = 0.0
        self._air_comfort_cache: dict[str, Any] = {}
        self._mobile_devices_cache: list[dict[str, Any]] = []
        self._zone_configs_cache: dict[int, dict[str, Any]] = {}
        self._heat_pump_state_cache: dict[str, Any] = {}
        self._flow_temp_opt_cache: dict[str, Any] = {}
        self._thread_border_routers_cache: list[dict[str, Any]] = []
        self._day_reports_cache: dict[str, dict[str, Any]] = {}
        self._extended_data_last_update: float = 0.0
        self._boiler_system_details: dict[str, Any] = {}
        self._open_window_handled: dict[int, bool] = {}
        self._open_window_pending: set[int] = set()
        self._zone_temp_history: dict[int, list[tuple[float, float]]] = {}
        self._zone_heating_rates: dict[int, float] = {}
        self._zone_heating_sessions: dict[int, dict[str, Any]] = {}
        self._zone_schedules_raw: dict[int, list[dict[str, Any]]] = {}
        self._last_schedule_fetch_time: dict[int, float] = {}
        self._preheat_triggered: dict[int, bool] = {}
        self._last_offset_update_time: dict[str, float] = {}
        self._consecutive_failures: int = 0
        self._delayed_verification_task: asyncio.Task[Any] | None = None
        self.window_guard: Any = None
        self._cache_store: Store[dict[str, Any]] = Store(
            hass, 1, f"{DOMAIN}_cache_{getattr(entry, 'entry_id', home_id)}"
        )

    async def async_load_cache(self) -> None:
        """Load persistent state cache from disk to allow instant offline startup."""
        try:
            cached = await self._cache_store.async_load()
            if isinstance(cached, dict):
                _LOGGER.debug("DomoLink-Tado: Chargement du cache d'état persistant depuis le disque")
                self._zones_raw = cached.get("zones_raw", [])
                self._devices_raw = cached.get("devices_raw", [])
                self._weather_raw = cached.get("weather_raw", {})
                self._home_state_raw = cached.get("home_state_raw", {})
                self._graphql_devices_cache = cached.get("graphql_devices_cache", {})
                self._minder_cache = cached.get("minder_cache", {})
                self._energy_insights_cache = cached.get("energy_insights_cache", {})
                self._boiler_system_details = cached.get("boiler_system_details", {})
                self._last_discovery_time = cached.get("last_discovery_time", 0.0)

                # Restauration de l'état du disjoncteur
                circuit = cached.get("circuit_breaker", {})
                if isinstance(circuit, dict):
                    until = circuit.get("rate_limited_until", 0.0)
                    now_ts = time.time()
                    if isinstance(until, (int, float)) and until > now_ts:
                        self.client.rate_limited_until = float(until)
                        self.client.rate_limit_remaining = circuit.get("remaining", 0)
                        self.client.rate_limit_limit = circuit.get("limit")
                        self.client.rate_limit_reset_seconds = int(circuit.get("reset_seconds", max(1, until - now_ts)))
                        from .quota_budget import QuotaSnapshot
                        self.client.budget.update(
                            QuotaSnapshot(
                                limit=self.client.rate_limit_limit,
                                remaining=self.client.rate_limit_remaining,
                                reset_in=float(self.client.rate_limit_reset_seconds),
                                observed_at=circuit.get("observed_at", now_ts),
                            )
                        )
                        _LOGGER.warning(
                            "DomoLink-Tado: Disjoncteur restauré depuis le disque. Pause active pour %.0fs.",
                            until - now_ts,
                        )

                # Restauration des données du coordinateur (normalisation des clés JSON str -> int)
                last_data = cached.get("last_data")
                if isinstance(last_data, dict) and last_data.get("zones"):
                    last_data["zones"] = {
                        int(k) if str(k).isdigit() else k: v
                        for k, v in last_data["zones"].items()
                    }
                    self.data = last_data
                else:
                    if not self._zones_raw:
                        self._reconstruct_from_ha_registry()
                    if self._zones_raw:
                        synthesized = self._synthesize_data_from_cache()
                        if synthesized:
                            self.data = synthesized
            else:
                if not self._zones_raw and self._reconstruct_from_ha_registry():
                    synthesized = self._synthesize_data_from_cache()
                    if synthesized:
                        self.data = synthesized
        except Exception as err:
            _LOGGER.warning("DomoLink-Tado: Erreur lors du chargement du cache disque: %s", err)

    def _reconstruct_from_ha_registry(self) -> bool:
        """Reconstruct raw zones and devices from Home Assistant device_registry when disk cache is empty."""
        try:
            from homeassistant.helpers import device_registry as dr
            dev_reg = dr.async_get(self.hass)
            if not dev_reg or not getattr(self.entry, "entry_id", None):
                return False
            entries = dr.async_entries_for_config_entry(dev_reg, self.entry.entry_id)
            if not isinstance(entries, (list, tuple)) or not entries:
                return False

            zones_raw: list[dict[str, Any]] = []
            devices_raw: list[dict[str, Any]] = []
            seen_zones: set[int] = set()
            seen_serials: set[str] = set()

            home_prefix = f"{self.home_id}_"

            for dev_entry in entries:
                for domain, ident in getattr(dev_entry, "identifiers", set()):
                    if domain != DOMAIN:
                        continue
                    if ident == f"{self.home_id}_home":
                        continue
                    if ident.startswith("device_"):
                        serial = ident[len("device_"):]
                        if serial and serial not in seen_serials:
                            seen_serials.add(serial)
                            model = getattr(dev_entry, "model", None) or "VA02"
                            devices_raw.append({
                                "serialNo": serial,
                                "shortSerialNo": serial,
                                "deviceType": model,
                                "connectionState": {"value": True},
                                "batteryState": "NORMAL",
                                "characteristics": {"capabilities": []},
                            })
                    elif ident.startswith(home_prefix):
                        zid_str = ident[len(home_prefix):]
                        if zid_str.isdigit():
                            zid = int(zid_str)
                            if zid not in seen_zones:
                                seen_zones.add(zid)
                                raw_name = getattr(dev_entry, "name", None) or f"Zone {zid}"
                                z_name = raw_name[5:] if raw_name.startswith("Tado ") else raw_name
                                model = getattr(dev_entry, "model", None) or "VA02"
                                z_type = "AIR_CONDITIONING" if "AC" in model.upper() else (
                                    "HOT_WATER" if "HOT_WATER" in z_name.upper() else "HEATING"
                                )
                                z_devs = []
                                serial_no = getattr(dev_entry, "serial_number", None)
                                if serial_no:
                                    z_devs.append({"serialNo": serial_no, "deviceType": model})
                                    if serial_no not in seen_serials:
                                        seen_serials.add(serial_no)
                                        devices_raw.append({
                                            "serialNo": serial_no,
                                            "shortSerialNo": serial_no,
                                            "deviceType": model,
                                            "connectionState": {"value": True},
                                            "batteryState": "NORMAL",
                                            "characteristics": {"capabilities": []},
                                        })
                                zones_raw.append({
                                    "id": zid,
                                    "name": z_name,
                                    "type": z_type,
                                    "devices": z_devs,
                                })

            if zones_raw:
                self._zones_raw = zones_raw
                self._devices_raw = devices_raw
                _LOGGER.info(
                    "DomoLink-Tado: Topologie reconstruite depuis le registre HA (%d zones, %d appareils) pour démarrage hors-ligne.",
                    len(zones_raw),
                    len(devices_raw),
                )
                return True
        except Exception as err:
            _LOGGER.debug("DomoLink-Tado: Impossible de reconstruire depuis le registre HA: %s", err)
        return False

    async def _async_save_cache(self) -> None:
        """Save persistent state cache to disk."""
        try:
            circuit_data = {
                "rate_limited_until": getattr(self.client, "rate_limited_until", 0.0),
                "remaining": getattr(self.client, "rate_limit_remaining", None),
                "limit": getattr(self.client, "rate_limit_limit", None),
                "reset_seconds": getattr(self.client, "rate_limit_reset_seconds", None),
                "observed_at": getattr(self.client, "rate_limit_last_update", time.time()),
            }
            cache_payload = {
                "zones_raw": self._zones_raw,
                "devices_raw": self._devices_raw,
                "weather_raw": self._weather_raw,
                "home_state_raw": self._home_state_raw,
                "graphql_devices_cache": self._graphql_devices_cache,
                "minder_cache": self._minder_cache,
                "energy_insights_cache": self._energy_insights_cache,
                "boiler_system_details": self._boiler_system_details,
                "last_discovery_time": self._last_discovery_time,
                "circuit_breaker": circuit_data,
                "last_data": self.data,
            }
            await self._cache_store.async_save(cache_payload)
        except Exception as err:
            _LOGGER.debug("DomoLink-Tado: Impossible de sauvegarder le cache disque: %s", err)

    def _synthesize_data_from_cache(self) -> dict[str, Any] | None:
        """Build minimal coordinator data dictionary from cached raw topology or HA device registry."""
        if not self._zones_raw:
            self._reconstruct_from_ha_registry()
        if not self._zones_raw:
            return None

        devices_by_serial: dict[str, dict[str, Any]] = {}
        for dev in self._devices_raw:
            serial = dev.get("serialNo")
            if not serial:
                continue
            d_copy = dict(dev)
            if serial in self._graphql_devices_cache:
                gql_info = self._graphql_devices_cache[serial]
                d_copy["graphql_id"] = gql_info.get("id")
                if "dazzleEnabled" in gql_info:
                    d_copy["dazzleEnabled"] = gql_info.get("dazzleEnabled")
                if "supportsIdentify" in gql_info:
                    d_copy["supportsIdentify"] = gql_info.get("supportsIdentify")
                if "hasBadSignal" in gql_info:
                    d_copy["hasBadSignal"] = gql_info.get("hasBadSignal")
            devices_by_serial[serial] = d_copy

        self.local_bridge.discover_local_entities()
        labels_map = self.entry.options.get(CONF_ROOM_LABELS, {}) if self.entry else {}
        temp_entities = self.entry.options.get(CONF_ZONE_TEMP_ENTITIES, {}) if self.entry else {}
        hum_entities = self.entry.options.get(CONF_ZONE_HUMIDITY_ENTITIES, {}) if self.entry else {}
        zones_data: dict[int, dict[str, Any]] = {}

        for z in self._zones_raw:
            zid = z.get("id")
            if zid is None:
                continue
            z_devices = [
                devices_by_serial.get(d.get("serialNo", ""), d)
                for d in z.get("devices", [])
                if d.get("serialNo") in devices_by_serial
            ]
            room_labels = labels_map.get(str(zid), [])
            if isinstance(room_labels, str):
                room_labels = [lbl.strip() for lbl in room_labels.split(",") if lbl.strip()]

            inside_temp: float | None = None
            humidity: float | None = None
            target_temp: float = 20.0
            power: str = "OFF"
            is_ext_temp = False
            is_ext_hum = False

            if getattr(self.hass, "states", None):
                # 1. Capteurs externes configurés
                ext_t = temp_entities.get(str(zid))
                t_list = ext_t if isinstance(ext_t, list) else ([x.strip() for x in ext_t.split(",") if x.strip()] if isinstance(ext_t, str) else [])
                valid_t: list[float] = []
                for eid in t_list:
                    st = self.hass.states.get(eid)
                    if st and st.state not in ("unavailable", "unknown"):
                        try:
                            valid_t.append(float(st.state))
                        except (ValueError, TypeError):
                            pass
                if valid_t:
                    inside_temp = round(sum(valid_t) / len(valid_t), 1)
                    is_ext_temp = True

                ext_h = hum_entities.get(str(zid))
                h_list = ext_h if isinstance(ext_h, list) else ([x.strip() for x in ext_h.split(",") if x.strip()] if isinstance(ext_h, str) else [])
                valid_h: list[float] = []
                for eid in h_list:
                    st = self.hass.states.get(eid)
                    if st and st.state not in ("unavailable", "unknown"):
                        try:
                            valid_h.append(float(st.state))
                        except (ValueError, TypeError):
                            pass
                if valid_h:
                    humidity = round(sum(valid_h) / len(valid_h), 1)
                    is_ext_hum = True

                # 2. Pont Local HomeKit / Matter
                local_ent = self.local_bridge.get_local_entity_for_zone(zid)
                if isinstance(local_ent, str):
                    lst = self.hass.states.get(local_ent)
                    if lst and lst.state not in ("unavailable", "unknown"):
                        attrs = getattr(lst, "attributes", {}) or {}
                        if inside_temp is None and attrs.get("current_temperature") is not None:
                            try:
                                inside_temp = float(attrs["current_temperature"])
                            except (ValueError, TypeError):
                                pass
                        if humidity is None and attrs.get("current_humidity") is not None:
                            try:
                                humidity = float(attrs["current_humidity"])
                            except (ValueError, TypeError):
                                pass
                        if attrs.get("temperature") is not None:
                            try:
                                target_temp = float(attrs["temperature"])
                            except (ValueError, TypeError):
                                pass
                        if lst.state in ("heat", "cool", "heat_cool", "auto"):
                            power = "ON"

            zones_data[zid] = {
                "info": z,
                "state": {},
                "name": z.get("name", f"Zone {zid}"),
                "zone_id": zid,
                "type": z.get("type", "HEATING"),
                "inside_temperature": inside_temp,
                "raw_inside_temperature": inside_temp,
                "humidity": humidity,
                "raw_humidity": humidity,
                "is_external_temp": is_ext_temp,
                "is_external_humidity": is_ext_hum,
                "target_temperature": target_temp,
                "power": power,
                "heating_power": 0.0,
                "ac_mode": None,
                "fan_speed": None,
                "swing": None,
                "overlay": None,
                "is_overlay_active": False,
                "open_window": None,
                "rapid_window_drop": False,
                "heating_rate": DEFAULT_HEATING_RATE,
                "preheat_advisor": None,
                "preheat_duration": 0,
                "preheat_target_temp": None,
                "preheat_now": False,
                "dew_point": calculate_dew_point(inside_temp, humidity),
                "absolute_humidity": calculate_absolute_humidity(inside_temp, humidity),
                "mold_risk_level": calculate_mold_risk_level(inside_temp, humidity),
                "mold_risk_problem": calculate_mold_risk_problem(inside_temp, humidity),
                "ventilation_recommended": False,
                "devices": z_devices,
                "labels": room_labels,
            }

        return {
            "home_id": self.home_id,
            "home_name": self.home_name,
            "zones": zones_data,
            "devices": devices_by_serial,
            "weather": {
                "outdoor_temperature": None,
                "outdoor_humidity": None,
                "outdoor_dew_point": None,
                "outdoor_absolute_humidity": None,
                "weather_state": "CLEAR",
                "solar_intensity": 0,
            },
            "home_state": self._home_state_raw or {"presence": "HOME"},
            "presence": (self._home_state_raw or {}).get("presence", "HOME"),
            "active_heating_zones": 0,
            "total_heating_power": 0.0,
            "rate_limit": self.client.rate_limit_info,
            "boiler_care": self._minder_cache or {},
            "energy_insights": self._energy_insights_cache or {},
            "local_bridge_active": self.local_bridge.has_local_entities,
            "local_bridge_zones": dict(self.local_bridge._zone_to_local_entity),
            "last_update": datetime.now().isoformat(),
        }

    def _schedule_coalesced_verification(self, delay: float = 45.0) -> None:
        """Schedule a coalesced delayed verification refresh to avoid duplicate API calls."""
        budget = getattr(self.client, "budget", None)
        if budget and not budget.can_spend("poll"):
            _LOGGER.debug("DomoLink-Tado: Vérification différée ignorée pour préserver le quota")
            return

        if self._delayed_verification_task and not self._delayed_verification_task.done():
            self._delayed_verification_task.cancel()

        async def _delayed_check() -> None:
            await asyncio.sleep(delay)
            try:
                _LOGGER.debug("DomoLink-Tado: Exécution de la vérification différée post-commande")
                await self.async_request_refresh()
            except Exception as err:
                _LOGGER.debug("DomoLink-Tado: Erreur lors de la vérification différée: %s", err)

        if hasattr(self.hass, "async_create_task"):
            coro = _delayed_check()
            task = self.hass.async_create_task(coro)
            if not isinstance(task, asyncio.Task) and hasattr(coro, "close"):
                coro.close()
            self._delayed_verification_task = task

    @property
    def formatted_home_name(self) -> str:
        """Return formatted home name avoiding duplicate prefixes."""
        name = (self.home_name or "Maison").strip()
        if name.lower().startswith("tado"):
            return name
        return f"Tado {name}"

    def _create_safe_task(self, coro: Coroutine[Any, Any, Any], task_name: str = "tado_task") -> asyncio.Task[Any]:
        """Create a background task with error logging to avoid unretrieved exceptions."""
        async def _wrapper() -> None:
            try:
                await coro
            except Exception as err:
                _LOGGER.warning("DomoLink-Tado: Erreur dans la tâche d'arrière-plan %s: %s", task_name, err)

        return self.hass.async_create_task(_wrapper())

    def get_zone_labels(self, zone_id: int | str) -> list[str]:
        """Return configured labels for a given zone ID."""
        labels_map = self.entry.options.get(CONF_ROOM_LABELS, {})
        res = labels_map.get(str(zone_id), [])
        if isinstance(res, str):
            return [s.strip() for s in res.split(",") if s.strip()]
        return res if isinstance(res, list) else []

    def _get_outdoor_conditions(self) -> tuple[float | None, float | None]:
        """Get outdoor temperature and humidity from configured HA entity or Tado weather."""
        outdoor_temp: float | None = None
        outdoor_humidity: float | None = None

        weather_entity = self.entry.options.get(CONF_OUTDOOR_WEATHER_ENTITY)
        if weather_entity and getattr(self.hass, "states", None):
            st = self.hass.states.get(weather_entity)
            if st and st.state not in ("unavailable", "unknown"):
                attrs = getattr(st, "attributes", {}) or {}
                if "temperature" in attrs:
                    try:
                        outdoor_temp = float(attrs["temperature"])
                    except (ValueError, TypeError):
                        pass
                if "humidity" in attrs:
                    try:
                        outdoor_humidity = float(attrs["humidity"])
                    except (ValueError, TypeError):
                        pass
                if outdoor_temp is None:
                    try:
                        outdoor_temp = float(st.state)
                    except (ValueError, TypeError):
                        pass

        if outdoor_temp is None and self._weather_raw:
            outdoor_temp = self._weather_raw.get("outsideTemperature", {}).get("celsius")
        if outdoor_humidity is None and self._weather_raw:
            h_val = self._weather_raw.get("humidity")
            if isinstance(h_val, dict):
                outdoor_humidity = h_val.get("percentage")
            elif h_val is not None:
                try:
                    outdoor_humidity = float(h_val)
                except (ValueError, TypeError):
                    pass

        return outdoor_temp, outdoor_humidity

    async def _async_update_data(self) -> dict[str, Any]:
        """Fetch all zone states with smart metadata, weather, and presence caching."""
        try:
            now = time.time()
            # 0. Circuit-breaker : si le quota Tado est épuisé, servir immédiatement le cache local sans appel réseau
            rate_limited_until = getattr(self.client, "rate_limited_until", 0.0)
            if isinstance(rate_limited_until, (int, float)) and rate_limited_until > now:
                remaining_cooldown = rate_limited_until - now
                _LOGGER.warning(
                    "DomoLink-Tado: Disjoncteur API actif (quota Tado épuisé). Données servies depuis le cache local (pause restante: %.0fs).",
                    remaining_cooldown,
                )
                self.update_interval = timedelta(seconds=min(max(int(remaining_cooldown) + 5, 60), 3600))
                if self.data and self.data.get("zones"):
                    return self.data
                synthesized = self._synthesize_data_from_cache()
                if synthesized:
                    self.data = synthesized
                    return synthesized
                raise UpdateFailed(
                    f"Quota Tado temporairement indisponible (disjoncteur actif pour encore {int(remaining_cooldown)}s). En attente de renouvellement du quota."
                )

            # Gestion éco-quota multi-niveaux basée sur le budget centralisé Tado (QuotaBudget)
            from .quota_budget import QuotaBudget, QuotaSnapshot
            raw_budget = getattr(self.client, "budget", None)
            budget = raw_budget if isinstance(raw_budget, QuotaBudget) else None
            rate_limit_rem = getattr(self.client, "rate_limit_remaining", None)
            is_valid_rem = isinstance(rate_limit_rem, (int, float))

            # Synchroniser le snapshot du budget avec les attributs du client si nécessaire
            if budget and is_valid_rem and (not budget.snapshot or budget.snapshot.remaining != rate_limit_rem):
                budget.update(
                    QuotaSnapshot(
                        limit=getattr(self.client, "rate_limit_limit", None),
                        remaining=int(rate_limit_rem),
                        reset_in=getattr(self.client, "rate_limit_reset_seconds", None),
                        observed_at=now,
                    )
                )

            has_ext_weather = bool(self.entry.options.get(CONF_OUTDOOR_WEATHER_ENTITY))
            has_ext_geofence = bool(
                self.entry.options.get(CONF_AUTO_GEOFENCING_ENABLED)
                and self.entry.options.get(CONF_GEOFENCING_PERSONS)
            )

            if budget and budget.tier != "UNKNOWN":
                discovery_cache_ttl = budget.ttl("discovery") or 14400
                weather_cache_ttl = budget.ttl("weather", has_ha_weather=has_ext_weather)
                home_state_cache_ttl = budget.ttl("home_state", has_ha_geofencing=has_ext_geofence)
                low_quota = not budget.can_spend("background")
            else:
                critical_quota = is_valid_rem and rate_limit_rem < 100
                moderate_quota = is_valid_rem and rate_limit_rem < 300
                low_quota = critical_quota
                discovery_cache_ttl = 86400 if critical_quota else (28800 if moderate_quota else 14400)
                weather_cache_ttl = 7200 if critical_quota else (3600 if moderate_quota else 1800)
                home_state_cache_ttl = 3600 if critical_quota else (1800 if moderate_quota else 900)

            # 1. Cache zones et matériel pour préserver le quota journalier Tado
            if not self._zones_raw or not self._devices_raw or (now - self._last_discovery_time > discovery_cache_ttl):
                try:
                    _LOGGER.debug("DomoLink-Tado: Découverte séquentielle des zones et équipements...")
                    if not self._zones_raw or (now - self._last_discovery_time > discovery_cache_ttl):
                        self._zones_raw = await self.client.get_zones(self.home_id) or []
                    if not self._devices_raw or (now - self._last_discovery_time > discovery_cache_ttl):
                        self._devices_raw = await self.client.get_devices(self.home_id) or []
                    self._last_discovery_time = now

                    # Résolution du nom réel du domicile s'il est générique
                    if self.home_name in ("Tado Home", "Maison Tado"):
                        try:
                            home_info = await self.client.get_home_info(self.home_id)
                            if home_info and isinstance(home_info, dict) and home_info.get("name"):
                                self.home_name = home_info["name"]
                        except Exception:
                            pass
                except Exception as err:
                    _LOGGER.warning("DomoLink-Tado: Échec rafraîchissement zones/matériels (%s), utilisation cache", err)
                    if not self._zones_raw or not self._devices_raw:
                        synthesized = self._synthesize_data_from_cache()
                        if synthesized:
                            self.data = synthesized
                            return synthesized
                        raise


            # 2. En routine : rafraîchir uniquement les états dynamiques de zones (1 seule requête API !)
            states_res = await self.client.get_zone_states(self.home_id)
            zone_states = (states_res or {}).get("zoneStates", {})

            # 3. Météo mise en cache selon budget (désactivée si entité météo HA présente en Free tier)
            if weather_cache_ttl is not None and (
                not self._weather_raw or (now - self._last_weather_time > weather_cache_ttl)
            ):
                try:
                    self._weather_raw = await self.client.get_weather(self.home_id) or {}
                    self._last_weather_time = now
                except Exception as err:
                    _LOGGER.debug("DomoLink-Tado: Échec rafraîchissement météo: %s", err)

            # 4. État du domicile (présence) mis en cache selon budget
            if home_state_cache_ttl is not None and (
                not self._home_state_raw or (now - self._last_home_state_time > home_state_cache_ttl)
            ):
                try:
                    self._home_state_raw = await self.client.get_home_state(self.home_id) or {}
                    self._last_home_state_time = now
                except Exception as err:
                    _LOGGER.debug("DomoLink-Tado: Échec rafraîchissement présence: %s", err)

            # 5. Microservice GraphQL Matériel (ext.api.tado.com/apps/graphql) mis en cache selon budget
            gql_dev_ttl = budget.ttl("graphql_devices") if budget else 21600
            if gql_dev_ttl is not None and (now - self._graphql_devices_last_update > gql_dev_ttl):
                if not budget or budget.can_spend("background"):
                    try:
                        gql_devs = await self.client.get_graphql_devices(self.home_id)
                        if gql_devs:
                            self._graphql_devices_cache = {
                                d.get("serialNumber"): d for d in gql_devs if d.get("serialNumber")
                            }
                            self._graphql_devices_last_update = now
                    except Exception as err:
                        _LOGGER.debug("DomoLink-Tado: Échec rafraîchissement GraphQL devices: %s", err)

            # 6. Microservice Boiler Care (minder.tado.com & ivar.tado.com) mis en cache selon budget
            minder_ttl = budget.ttl("minder") if budget else 21600
            if minder_ttl is not None and (now - self._minder_last_update > minder_ttl):
                if not budget or budget.can_spend("background"):
                    try:
                        today_str = datetime.now().strftime("%Y-%m-%d")
                        incidents_res = await self.client.get_boiler_incidents(self.home_id)
                        rtimes_res = await self.client.get_burner_running_times(self.home_id, today_str, today_str)
                        hsys_res = await self.client.get_heating_system(self.home_id)

                        incidents_list = incidents_res if isinstance(incidents_res, list) else []
                        rtimes_dict = rtimes_res if isinstance(rtimes_res, dict) else {}
                        hsys_dict = hsys_res if isinstance(hsys_res, dict) else {}

                        boiler_info = hsys_dict.get("boiler") or {}
                        boiler_present = bool(boiler_info.get("present") or boiler_info.get("found"))
                        boiler_id = boiler_info.get("id")
                        underfloor_heating = bool((hsys_dict.get("underfloorHeating") or {}).get("present"))

                        boiler_model = ""
                        if boiler_id and not self._boiler_system_details:
                            try:
                                ivar_sys = await self.client.get_ivar_boiler_details(boiler_id)
                                if ivar_sys:
                                    self._boiler_system_details = ivar_sys
                            except Exception:
                                pass

                        if self._boiler_system_details:
                            mfg_list = self._boiler_system_details.get("manufacturers") or []
                            mfg_name = mfg_list[0].get("name", "") if mfg_list else ""
                            model_name = self._boiler_system_details.get("modelName", "")
                            boiler_model = f"{mfg_name} {model_name}".strip()

                        daily_seconds = 0
                        summary = rtimes_dict.get("summary") or {}
                        running_list = rtimes_dict.get("runningTimes") if isinstance(rtimes_dict.get("runningTimes"), list) else []
                        if isinstance(summary, dict) and "duration" in summary:
                            daily_seconds = int(summary.get("duration") or 0)
                        elif running_list:
                            for rt in running_list:
                                dur = rt.get("duration")
                                if dur:
                                    daily_seconds += int(dur)

                        self._minder_cache = {
                            "boiler_present": boiler_present,
                            "boiler_id": boiler_id,
                            "boiler_model": boiler_model,
                            "underfloor_heating_present": underfloor_heating,
                            "incidents": incidents_list,
                            "has_active_incident": len(incidents_list) > 0,
                            "daily_running_seconds": daily_seconds,
                            "daily_running_hours": round(daily_seconds / 3600.0, 2),
                            "running_times_detail": running_list,
                        }
                        self._minder_last_update = now
                    except Exception as err:
                        _LOGGER.debug("DomoLink-Tado: Échec rafraîchissement Boiler Care: %s", err)

            # 7. Microservice Energy Insights & Hops (ext.api.tado.com & hops.tado.com)
            insights_ttl = budget.ttl("energy_insights") if budget else 43200
            if insights_ttl is not None and (now - self._energy_insights_last_update > insights_ttl):
                if not budget or budget.can_spend("background"):
                    try:
                        cur_month = datetime.now().strftime("%Y-%m")
                        insights_res = await self.client.get_energy_insights(self.home_id, cur_month)
                        hops_res = await self.client.get_hops_diagnostics(self.home_id)

                        insights = insights_res if isinstance(insights_res, dict) else {}
                        hops_list = hops_res if isinstance(hops_res, list) else []

                        es = insights.get("energySavings") or {}
                        total_savings = es.get("totalSavings", {}).get("percentage", 0.0) if isinstance(es, dict) else 0.0
                        window_times = es.get("openWindowDetectionTimes", 0) if isinstance(es, dict) else 0
                        sunshine_dur = (es.get("sunshineDuration") or {}).get("duration", 0.0) if isinstance(es, dict) else 0.0
                        away_dur = (es.get("awayDuration") or {}).get("duration", 0.0) if isinstance(es, dict) else 0.0
                        manual_saving = (es.get("manualControlSaving") or {}).get("percentage", 0.0) if isinstance(es, dict) else 0.0
                        has_auto_assist = bool(es.get("hasAutoAssist")) if isinstance(es, dict) else False

                        hp = insights.get("heatPump") or {}
                        cop_data = (hp.get("consumption") or {}).get("cop") or {}
                        cop_heating = cop_data.get("heating")
                        cop_dhw = cop_data.get("domesticHotWater")

                        notifications = insights.get("notifications") or []
                        mold_rooms: list[int] = []
                        open_window_advice: list[dict[str, Any]] = []
                        for n in notifications:
                            if not isinstance(n, dict):
                                continue
                            if n.get("type") == "MOLD_INDEX":
                                r_ids = n.get("roomIds") or []
                                mold_rooms.extend([int(r) for r in r_ids if str(r).isdigit()])
                            elif n.get("type") == "OPEN_WINDOW_DETECTION_SAVINGS_ADVICE":
                                open_window_advice.append(n)

                        self._energy_insights_cache = {
                            "total_savings_percentage": float(total_savings) if total_savings is not None else 0.0,
                            "open_window_detections": int(window_times) if window_times is not None else 0,
                            "sunshine_duration_hours": round(float(sunshine_dur) / 3600.0, 1) if float(sunshine_dur) > 100 else float(sunshine_dur),
                            "away_duration_hours": round(float(away_dur) / 3600.0, 1) if float(away_dur) > 100 else float(away_dur),
                            "manual_control_saving": float(manual_saving) if manual_saving is not None else 0.0,
                            "has_auto_assist": has_auto_assist,
                            "cop_heating": float(cop_heating) if cop_heating is not None else None,
                            "cop_dhw": float(cop_dhw) if cop_dhw is not None else None,
                            "mold_risk_room_ids": list(set(mold_rooms)),
                            "open_window_advice": open_window_advice,
                            "actionable_devices": hops_list,
                        }
                        self._energy_insights_last_update = now
                    except Exception as err:
                        _LOGGER.debug("DomoLink-Tado: Échec rafraîchissement Energy Insights: %s", err)

            # 8. Slow / Extended APK Data (Air Comfort, Mobile Devices, Zone Configs, Heat Pump, Flow Temp, Thread BR)
            extended_ttl = (
                max(EXTENDED_DATA_TTL_SECONDS, budget.ttl("graphql_devices") or EXTENDED_DATA_TTL_SECONDS)
                if budget
                else EXTENDED_DATA_TTL_SECONDS
            )
            if now - self._extended_data_last_update > extended_ttl:
                if not budget or budget.can_spend("background"):
                    await self._async_refresh_extended_data(now, budget)

            devices = self._devices_raw if isinstance(self._devices_raw, list) else []
            weather = self._weather_raw if isinstance(self._weather_raw, dict) else {}
            outdoor_temp, outdoor_humidity = self._get_outdoor_conditions()
            home_state = self._home_state_raw if isinstance(self._home_state_raw, dict) else {}

            # Map devices by zone and serial number and enrich with GraphQL attributes
            devices_by_serial: dict[str, dict[str, Any]] = {}
            for dev in devices:
                serial = dev.get("serialNo")
                if not serial:
                    continue
                d_copy = dict(dev)
                if serial in self._graphql_devices_cache:
                    gql_info = self._graphql_devices_cache[serial]
                    d_copy["graphql_id"] = gql_info.get("id")
                    if "dazzleEnabled" in gql_info:
                        d_copy["dazzleEnabled"] = gql_info.get("dazzleEnabled")
                    if "supportsIdentify" in gql_info:
                        d_copy["supportsIdentify"] = gql_info.get("supportsIdentify")
                    if "hasBadSignal" in gql_info:
                        d_copy["hasBadSignal"] = gql_info.get("hasBadSignal")
                    if "controlMode" in gql_info:
                        d_copy["controlMode"] = gql_info.get("controlMode")
                    if "relayMode" in gql_info:
                        d_copy["relayMode"] = gql_info.get("relayMode")
                    if "thermInterfaceType" in gql_info:
                        d_copy["thermInterfaceType"] = gql_info.get("thermInterfaceType")
                devices_by_serial[serial] = d_copy

            # Découverte des entités locales HomeKit / Matter (Local Bridge Bypass)
            self.local_bridge.discover_local_entities()

            # Structure data per zone
            zones_data: dict[int, dict[str, Any]] = {}
            active_heating_count = 0
            total_heating_power = 0.0

            labels_map = self.entry.options.get(CONF_ROOM_LABELS, {})
            auto_window = self.entry.options.get(CONF_AUTO_WINDOW_ENABLED, DEFAULT_AUTO_WINDOW_ENABLED)
            window_duration = self.entry.options.get(CONF_AUTO_WINDOW_DURATION, DEFAULT_AUTO_WINDOW_DURATION)
            dynamic_window = self.entry.options.get(CONF_DYNAMIC_WINDOW_DROP, DEFAULT_DYNAMIC_WINDOW_DROP)
            preheat_enabled = self.entry.options.get(CONF_PREHEAT_ENABLED, DEFAULT_PREHEAT_ENABLED)
            preheat_mode = self.entry.options.get(CONF_PREHEAT_MODE, DEFAULT_PREHEAT_MODE)
            max_preheat_dur = self.entry.options.get(CONF_PREHEAT_MAX_DURATION, DEFAULT_PREHEAT_MAX_DURATION)

            # M-6: Pré-chargement asynchrone et concurrent des plannings si préchauffe active (ignoré si low_quota)
            if preheat_enabled and not low_quota:
                zones_needing_sched = [
                    z.get("id") for z in self._zones_raw
                    if z.get("id") is not None
                    and (z.get("id") not in self._last_schedule_fetch_time or (now - self._last_schedule_fetch_time.get(z.get("id"), 0.0) > 21600))
                ]
                if zones_needing_sched:
                    async def _fetch_zone_sched(zone_id: int) -> None:
                        try:
                            active_tt = await self.client.get_active_timetable(self.home_id, zone_id)
                            if active_tt and "id" in active_tt:
                                blocks = await self.client.get_timetable_blocks(self.home_id, zone_id, active_tt["id"])
                                if blocks is not None:
                                    self._zone_schedules_raw[zone_id] = blocks
                            self._last_schedule_fetch_time[zone_id] = now
                        except Exception as err:
                            self._last_schedule_fetch_time[zone_id] = now
                            _LOGGER.debug("DomoLink-Tado: Impossible de charger le planning pour la zone %s: %s", zone_id, err)

                    await asyncio.gather(*[_fetch_zone_sched(zid) for zid in zones_needing_sched], return_exceptions=True)

            for z in self._zones_raw:
                zid = z.get("id")
                if zid is None:
                    continue

                z_state = zone_states.get(str(zid), {})
                z_devices = [
                    d for d in z.get("devices", [])
                    if d.get("serialNo") in devices_by_serial
                ]

                # Enhance zone devices with full device info (battery, childLock, connection)
                enhanced_devices = [
                    devices_by_serial.get(d.get("serialNo", ""), d) for d in z_devices
                ]

                # Extract heating metrics
                activity_data = z_state.get("activityDataPoints", {})
                heating_power = (
                    activity_data.get("heatingPower", {}).get("percentage", 0.0)
                    if activity_data
                    else 0.0
                )
                if heating_power > 0:
                    active_heating_count += 1
                total_heating_power += heating_power

                # Extract current measurement (temp & humidity)
                sensor_data = z_state.get("sensorDataPoints", {})
                inside_temp = (
                    sensor_data.get("insideTemperature", {}).get("celsius")
                    if sensor_data
                    else None
                )
                humidity = (
                    sensor_data.get("humidity", {}).get("percentage")
                    if sensor_data
                    else None
                )

                raw_inside_temp = inside_temp
                raw_humidity = humidity
                is_external_temp = False
                is_external_hum = False

                temp_entities = self.entry.options.get(CONF_ZONE_TEMP_ENTITIES, {})
                hum_entities = self.entry.options.get(CONF_ZONE_HUMIDITY_ENTITIES, {})
                auto_offset_calib = self.entry.options.get(
                    CONF_AUTO_OFFSET_CALIBRATION, DEFAULT_AUTO_OFFSET_CALIBRATION
                )
                valve_calib_modes = self.entry.options.get(CONF_VALVE_CALIBRATION_MODES, {})

                # Remplacement par capteur(s) de température externe(s) Home Assistant (Moyenne jusqu'à 4 sondes)
                ext_temp_raw = temp_entities.get(str(zid))
                ext_temp_list: list[str] = []
                if isinstance(ext_temp_raw, list):
                    ext_temp_list = [str(x).strip() for x in ext_temp_raw if x]
                elif isinstance(ext_temp_raw, str) and ext_temp_raw.strip():
                    ext_temp_list = [x.strip() for x in ext_temp_raw.split(",") if x.strip()]

                valid_temps: list[float] = []
                detected_hum_entities: list[str] = []
                if getattr(self.hass, "states", None):
                    for ent_id in ext_temp_list:
                        st = self.hass.states.get(ent_id)
                        if st and st.state not in ("unavailable", "unknown"):
                            try:
                                valid_temps.append(float(st.state))
                            except (ValueError, TypeError):
                                pass

                        # Détection automatique de la sonde d'humidité jumelle
                        paired_candidates = [
                            ent_id.replace("_temperature", "_humidity").replace("_temp", "_humidity"),
                            ent_id.replace("_temperature", "_humidite").replace("_temp", "_humidite"),
                            ent_id.replace("_temperature", "_hygrometry").replace("_temp", "_hygrometry"),
                        ]
                        for cand in paired_candidates:
                            if cand != ent_id and self.hass.states.get(cand):
                                detected_hum_entities.append(cand)
                                break

                if valid_temps:
                    inside_temp = round(sum(valid_temps) / len(valid_temps), 1)
                    is_external_temp = True

                # Remplacement par capteur(s) d'humidité externe(s) Home Assistant
                ext_hum_raw = hum_entities.get(str(zid))
                ext_hum_list: list[str] = []
                if isinstance(ext_hum_raw, list):
                    ext_hum_list = [str(x).strip() for x in ext_hum_raw if x]
                elif isinstance(ext_hum_raw, str) and ext_hum_raw.strip():
                    ext_hum_list = [x.strip() for x in ext_hum_raw.split(",") if x.strip()]

                all_hum_entities = list(dict.fromkeys(ext_hum_list + detected_hum_entities))
                valid_hums: list[float] = []
                if getattr(self.hass, "states", None):
                    for ent_id in all_hum_entities:
                        st = self.hass.states.get(ent_id)
                        if st and st.state not in ("unavailable", "unknown"):
                            try:
                                valid_hums.append(float(st.state))
                            except (ValueError, TypeError):
                                pass

                if valid_hums:
                    humidity = round(sum(valid_hums) / len(valid_hums), 1)
                    is_external_hum = True

                # Auto-calibrage physique des têtes thermostatiques par capteur externe (anti-battement 0.5°C & cooldown 30min)
                # Option C (Hybride) : vérifie le mode individuel de la vanne (AUTO vs MANUAL) ou le réglage global
                if (
                    is_external_temp
                    and raw_inside_temp is not None
                    and inside_temp is not None
                ):
                    temp_diff = float(inside_temp) - float(raw_inside_temp)
                    for d in enhanced_devices:
                        serial = d.get("serialNo")
                        if not serial:
                            continue

                        # Mode vanne : AUTO vs MANUAL
                        valve_mode = valve_calib_modes.get(serial)
                        is_auto = (valve_mode == CALIBRATION_MODE_AUTO) or (
                            valve_mode is None and auto_offset_calib
                        )
                        if not is_auto:
                            continue

                        curr_offset = 0.0
                        if "currentMountedOffset" in d and isinstance(d["currentMountedOffset"], dict):
                            curr_offset = float(d["currentMountedOffset"].get("celsius", 0.0))
                        elif "characteristics" in d and isinstance(d["characteristics"], dict):
                            curr_offset = float(d["characteristics"].get("temperatureOffset", {}).get("celsius", 0.0))

                        new_offset = round(max(-5.0, min(5.0, curr_offset + temp_diff)), 1)
                        if abs(new_offset - curr_offset) >= OFFSET_MIN_STEP:
                            last_calib = self._last_offset_update_time.get(serial, 0.0)
                            if now - last_calib >= OFFSET_UPDATE_COOLDOWN:
                                self._last_offset_update_time[serial] = now
                                _LOGGER.info(
                                    "DomoLink-Tado: Auto-calibrage offset physique %s (zone %s) [AUTO] : actuel=%.1f°C -> nouveau=%.1f°C (diff=%.1f°C, moy=%.1f°C)",
                                    serial,
                                    zid,
                                    curr_offset,
                                    new_offset,
                                    temp_diff,
                                    inside_temp,
                                )
                                self._create_safe_task(
                                    self.async_set_temperature_offset(serial, new_offset, refresh=False),
                                    task_name=f"offset_{serial}",
                                )

                # Extract target setting & overlay
                setting = z_state.get("setting", {})
                overlay = z_state.get("overlay")
                target_temp = (
                    setting.get("temperature", {}).get("celsius")
                    if setting and setting.get("temperature")
                    else None
                )
                power = setting.get("power", "OFF") if setting else "OFF"
                ac_mode = setting.get("mode") if setting else None
                fan_speed = setting.get("fanSpeed") if setting else None
                swing = setting.get("swing") if setting else None

                # Open window detection native Tado
                open_window = z_state.get("openWindow") is not None

                # Détection dynamique locale de chute brutale de température (fenêtre ouverte rapide)
                rapid_drop = False
                if inside_temp is not None:
                    history = self._zone_temp_history.setdefault(zid, [])
                    history.append((now, float(inside_temp)))
                    # Conservation de l'historique sur 10 minutes (600s)
                    self._zone_temp_history[zid] = [(t, v) for t, v in history if now - t <= 600]
                    if dynamic_window:
                        rapid_drop = detect_rapid_temperature_drop(
                            self._zone_temp_history[zid], threshold_drop=0.5, max_seconds=300.0
                        )

                # Coupure automatique de sécurité si fenêtre ouverte (WindowGuard ou repli direct)
                if self.window_guard:
                    self.window_guard.on_tado_native_detected(zid, open_window)
                else:
                    window_cutoff_condition = open_window or (dynamic_window and rapid_drop and heating_power > 0)
                    if (
                        auto_window
                        and window_cutoff_condition
                        and not self._open_window_handled.get(zid, False)
                        and zid not in self._open_window_pending
                    ):
                        self._open_window_pending.add(zid)
                        self.hass.async_create_task(
                            self._async_handle_open_window(
                                zid, z.get("name", f"Zone {zid}"), window_duration
                            )
                        )
                    elif not open_window and not (dynamic_window and rapid_drop):
                        self._open_window_handled[zid] = False

                # Apprentissage automatique de la vitesse de chauffe réelle (°C/h) par EMA
                current_rate = self._zone_heating_rates.get(zid, DEFAULT_HEATING_RATE)
                if inside_temp is not None:
                    if heating_power > 20:
                        if zid not in self._zone_heating_sessions:
                            self._zone_heating_sessions[zid] = {"time": now, "temp": float(inside_temp)}
                        else:
                            session = self._zone_heating_sessions[zid]
                            duration_h = (now - session["time"]) / 3600.0
                            if duration_h >= 2.0:
                                if float(inside_temp) > session["temp"]:
                                    current_rate = update_heating_rate(
                                        current_rate, session["temp"], float(inside_temp), duration_h
                                    )
                                    self._zone_heating_rates[zid] = current_rate
                                self._zone_heating_sessions[zid] = {"time": now, "temp": float(inside_temp)}
                    else:
                        if zid in self._zone_heating_sessions:
                            session = self._zone_heating_sessions.pop(zid)
                            duration_h = (now - session["time"]) / 3600.0
                            if duration_h >= 0.2 and float(inside_temp) > session["temp"]:
                                current_rate = update_heating_rate(
                                    current_rate, session["temp"], float(inside_temp), duration_h
                                )
                                self._zone_heating_rates[zid] = current_rate
                                _LOGGER.debug(
                                    "DomoLink-Tado: Vitesse de chauffe actualisée zone %s: %.2f °C/h",
                                    zid,
                                    current_rate,
                                )

                # Récupération du planning de la zone (mis en cache via le pré-chargement)
                timetable_blocks = self._zone_schedules_raw.get(zid, [])

                # Calcul de la préchauffe adaptative locale
                preheat_now = False
                preheat_advisor: str | None = None
                preheat_duration = 0
                preheat_target_temp: float | None = None

                if preheat_enabled and timetable_blocks:
                    current_dt = datetime.now()
                    next_change = find_next_scheduled_change(timetable_blocks, current_dt)
                    if next_change and next_change.get("power") == "ON" and next_change.get("target_temp") is not None:
                        sched_target = float(next_change["target_temp"])
                        if inside_temp is not None and sched_target > float(inside_temp):
                            preheat_duration = estimate_preheat_duration(
                                sched_target, float(inside_temp), current_rate, max_preheat_dur
                            )
                            if preheat_duration > 0:
                                start_preheat_dt = next_change["start_dt"] - timedelta(minutes=preheat_duration)
                                preheat_advisor = start_preheat_dt.isoformat()
                                preheat_target_temp = sched_target

                                if current_dt >= start_preheat_dt and current_dt < next_change["start_dt"]:
                                    preheat_now = True

                                # Mode autonome : application automatique de la consigne anticipée
                                if preheat_mode == PREHEAT_MODE_AUTONOMOUS and preheat_now:
                                    if not self._preheat_triggered.get(zid, False):
                                        self._preheat_triggered[zid] = True
                                        _LOGGER.info(
                                            "DomoLink-Tado: Démarrage préchauffe autonome zone %s -> %.1f°C (%s min d'avance)",
                                            zid,
                                            sched_target,
                                            preheat_duration,
                                        )
                                        self._create_safe_task(
                                            self.async_set_temperature(
                                                zid,
                                                target_temp=sched_target,
                                                termination_type=OVERLAY_NEXT_TIME_BLOCK,
                                            ),
                                            task_name=f"preheat_{zid}",
                                        )
                                elif not preheat_now:
                                    self._preheat_triggered[zid] = False

                # Étiquettes de la pièce
                room_labels = labels_map.get(str(zid), [])
                if isinstance(room_labels, str):
                    room_labels = [lbl.strip() for lbl in room_labels.split(",") if lbl.strip()]

                # Calculs physiques locaux (100% hors-ligne, zéro coût API)
                dew_point = calculate_dew_point(inside_temp, humidity)
                absolute_humidity = calculate_absolute_humidity(inside_temp, humidity)
                mold_risk_level = calculate_mold_risk_level(inside_temp, humidity)
                mold_risk_problem = calculate_mold_risk_problem(inside_temp, humidity)
                ventilation_recommended = calculate_ventilation_recommended(
                    inside_temp, humidity, outdoor_temp, outdoor_humidity
                )

                zones_data[zid] = {
                    "info": z,
                    "state": z_state,
                    "name": z.get("name", f"Zone {zid}"),
                    "zone_id": zid,
                    "type": z.get("type", "HEATING"),
                    "inside_temperature": inside_temp,
                    "raw_inside_temperature": raw_inside_temp,
                    "humidity": humidity,
                    "raw_humidity": raw_humidity,
                    "is_external_temp": is_external_temp,
                    "is_external_humidity": is_external_hum,
                    "target_temperature": target_temp,
                    "power": power,
                    "heating_power": heating_power,
                    "ac_mode": ac_mode,
                    "fan_speed": fan_speed,
                    "swing": swing,
                    "overlay": overlay,
                    "is_overlay_active": overlay is not None,
                    "open_window": open_window,
                    "rapid_window_drop": rapid_drop,
                    "heating_rate": current_rate,
                    "preheat_advisor": preheat_advisor,
                    "preheat_duration": preheat_duration,
                    "preheat_target_temp": preheat_target_temp,
                    "preheat_now": preheat_now,
                    "dew_point": dew_point,
                    "absolute_humidity": absolute_humidity,
                    "mold_risk_level": mold_risk_level,
                    "mold_risk_problem": mold_risk_problem,
                    "ventilation_recommended": ventilation_recommended,
                    "link_state": (z_state.get("link") or {}).get("state", "ONLINE"),
                    "next_schedule_change": z_state.get("nextScheduleChange"),
                    "next_time_block": z_state.get("nextTimeBlock"),
                    "preparation": z_state.get("preparation"),
                    "dazzle_supported": bool(z.get("supportsDazzle", False)),
                    "early_start_enabled": bool(z.get("earlyStart", False)),
                    "devices": enhanced_devices,
                    "labels": room_labels,
                }

            # Polling adaptatif intelligent calculé par QuotaBudget
            adaptive = self.entry.options.get(CONF_ADAPTIVE_POLLING, True)
            now_hour = datetime.now().hour
            is_quiet = now_hour >= 23 or now_hour < 6

            if budget and adaptive and budget.tier != "UNKNOWN":
                new_interval = budget.poll_interval(
                    now,
                    heating_active=(active_heating_count > 0),
                    quiet_hours=is_quiet,
                )
            elif is_valid_rem and rate_limit_rem < 50:
                new_interval = 900  # 15 minutes (urgence critique)
            elif is_valid_rem and rate_limit_rem < 150:
                new_interval = 600  # 10 minutes (alerte quota bas)
            elif is_valid_rem and rate_limit_rem < 300:
                new_interval = 300  # 5 minutes (préservation quota)
            elif adaptive:
                new_interval = 120 if active_heating_count > 0 else 300
            else:
                new_interval = 300

            if self.update_interval != timedelta(seconds=new_interval):
                _LOGGER.debug(
                    "DomoLink-Tado: Ajustement intervalle de polling à %ds (chauffe=%d, quota_restant=%s, tier=%s)",
                    new_interval,
                    active_heating_count,
                    rate_limit_rem,
                    getattr(budget, "tier", "UNKNOWN"),
                )
                self.update_interval = timedelta(seconds=new_interval)

            weather_state = (
                weather.get("weatherState", {}).get("value")
                if weather
                else "CLEAR"
            )

            presence_val = home_state.get("presence", "HOME")
            self._check_automated_geofencing(presence_val)

            # Succès : réinitialiser le compteur d'échecs consécutifs
            self._consecutive_failures = 0

            result_data = {
                "home_id": self.home_id,
                "home_name": self.home_name,
                "zones": zones_data,
                "devices": devices_by_serial,
                "weather": {
                    "outdoor_temperature": outdoor_temp,
                    "outdoor_humidity": outdoor_humidity,
                    "outdoor_dew_point": calculate_dew_point(outdoor_temp, outdoor_humidity),
                    "outdoor_absolute_humidity": calculate_absolute_humidity(outdoor_temp, outdoor_humidity),
                    "weather_state": weather_state,
                    "solar_intensity": weather.get("solarIntensity", {}).get("percentage", 0),
                },
                "home_state": home_state,
                "presence": presence_val,
                "active_heating_zones": active_heating_count,
                "total_heating_power": total_heating_power,
                "rate_limit": self.client.rate_limit_info,
                "boiler_care": self._minder_cache,
                "energy_insights": self._energy_insights_cache,
                "air_comfort": self._air_comfort_cache,
                "mobile_devices": self._mobile_devices_cache,
                "zone_configs": self._zone_configs_cache,
                "heat_pump_state": self._heat_pump_state_cache,
                "flow_temp_opt": self._flow_temp_opt_cache,
                "thread_border_routers": self._thread_border_routers_cache,
                "local_bridge_active": self.local_bridge.has_local_entities,
                "local_bridge_zones": dict(self.local_bridge._zone_to_local_entity),
                "last_update": datetime.now().isoformat(),
            }
            await self._async_save_cache()
            return result_data

        except TadoAuthError as err:
            _LOGGER.error("Erreur d'authentification auprès de Tado: %s", err)
            raise ConfigEntryAuthFailed(f"Session Tado expirée: {err}") from err
        except TadoRateLimitError as err:
            _LOGGER.warning(
                "DomoLink-Tado: Quota API Tado dépassé (%s). Données servies depuis le cache local.",
                err,
            )
            cooldown = err.reset_seconds if err.reset_seconds and err.reset_seconds > 0 else 300.0
            self.update_interval = timedelta(seconds=min(max(int(cooldown) + 5, 60), 3600))
            await self._async_save_cache()
            if self.data and self.data.get("zones"):
                return self.data
            synthesized = self._synthesize_data_from_cache()
            if synthesized:
                self.data = synthesized
                return synthesized
            raise UpdateFailed(
                f"Quota API Tado dépassé lors du premier chargement: {err}. Réessai automatique dans {int(cooldown)}s."
            ) from err
        except (TadoError, aiohttp.ClientError, TimeoutError, asyncio.TimeoutError) as err:
            self._consecutive_failures += 1
            if self.data and self._consecutive_failures <= 3:
                _LOGGER.warning(
                    "Erreur transitoire de communication avec Tado (%s). Conservation des dernières valeurs connues en cache (%d/3).",
                    err,
                    self._consecutive_failures,
                )
                return self.data
            raise UpdateFailed(f"Erreur de communication Tado ({self._consecutive_failures} échecs consécutifs): {err}") from err
        except (UpdateFailed, ConfigEntryAuthFailed):
            raise
        except Exception as err:
            _LOGGER.exception("Erreur inattendue lors de la mise à jour DomoLink-Tado: %s", err)
            raise UpdateFailed(f"Erreur inattendue: {err}") from err

    async def _async_handle_open_window(
        self, zone_id: int, zone_name: str, duration: int
    ) -> None:
        """Handle automatic heating cutoff for open window with error handling and retry."""
        try:
            _LOGGER.info(
                "DomoLink-Tado: Fenêtre ouverte détectée dans la pièce %s! Coupure automatique pendant %ss",
                zone_name,
                duration,
            )
            await self.client.set_zone_overlay(
                home_id=self.home_id,
                zone_id=zone_id,
                power="OFF",
                termination_type=OVERLAY_TIMER,
                duration_seconds=duration,
            )
            self._open_window_handled[zone_id] = True
        except Exception as err:
            _LOGGER.warning(
                "DomoLink-Tado: Échec de la coupure automatique pour fenêtre ouverte (zone %s: %s): %s. Nouvelle tentative au prochain cycle.",
                zone_id,
                zone_name,
                err,
            )
            self._open_window_handled[zone_id] = False
        finally:
            self._open_window_pending.discard(zone_id)

    # ── Actions ───────────────────────────────────────────────

    async def _async_optimistic_zone_update(
        self,
        zone_id: int,
        optimistic_patch: dict[str, Any],
        coro: Coroutine[Any, Any, Any],
    ) -> None:
        """Apply optimistic update to a zone with automatic rollback if the API call fails."""
        original_data = self.data
        has_zone = bool(self.data and "zones" in self.data and zone_id in self.data["zones"])
        backup_state: dict[str, Any] | None = None

        if has_zone:
            backup_state = dict(self.data["zones"][zone_id])
            self.data["zones"][zone_id].update(optimistic_patch)
            self.async_set_updated_data(self.data)

        try:
            await coro
            self._schedule_coalesced_verification()
        except Exception as err:
            # M-4: Ne restaurer le backup QUE si self.data n'a pas été remplacé par un rafraîchissement d'arrière-plan
            if has_zone and backup_state is not None:
                _LOGGER.warning(
                    "DomoLink-Tado: Échec de la commande sur la zone %s (%s). Annulation de la mise à jour optimiste.",
                    zone_id,
                    err,
                )
                if self.data is original_data and "zones" in self.data and zone_id in self.data["zones"]:
                    self.data["zones"][zone_id].update(backup_state)
                    self.async_set_updated_data(self.data)
            raise

    async def _async_execute_all_zones(
        self,
        action_name: str,
        optimistic_patch: dict[str, Any],
        call_fn: Callable[[int], Coroutine[Any, Any, Any]],
        concurrency: int = 2,
        target_zone_ids: list[int] | None = None,
    ) -> None:
        """Execute a batch command across all zones (or target subset) with optimistic update and controlled concurrency."""
        if target_zone_ids is not None:
            zone_ids = [zid for zid in target_zone_ids if (self.data and "zones" in self.data and zid in self.data["zones"])]
        else:
            zone_ids = list((self.data.get("zones", {})).keys()) if (self.data and "zones" in self.data) else []

        if not zone_ids:
            return

        # 1. Sauvegarde et mise à jour optimiste immédiate en mémoire
        original_data = self.data
        backup: dict[int, dict[str, Any]] = {
            zid: dict(self.data["zones"][zid]) for zid in zone_ids if zid in self.data["zones"]
        }
        for zid in zone_ids:
            if zid in self.data["zones"]:
                self.data["zones"][zid].update(optimistic_patch)
        self.async_set_updated_data(self.data)

        sem = asyncio.Semaphore(concurrency)
        failed_zones: list[int] = []

        async def _worker(zid: int) -> None:
            async with sem:
                try:
                    await call_fn(zid)
                    await asyncio.sleep(0.05)
                except Exception as err:
                    _LOGGER.warning("DomoLink-Tado: Erreur lors de %s pour la zone %s: %s", action_name, zid, err)
                    failed_zones.append(zid)
                    # M-4: Ne restaurer QUE si self.data n'a pas été remplacé par un rafraîchissement global
                    if self.data is original_data and zid in backup and zid in self.data.get("zones", {}):
                        self.data["zones"][zid].update(backup[zid])

        await asyncio.gather(*[_worker(zid) for zid in zone_ids])

        # Rafraîchir les données en cas de rollback partiel
        if failed_zones and self.data is original_data:
            self.async_set_updated_data(self.data)
        elif not failed_zones:
            self._schedule_coalesced_verification()

    async def async_set_temperature(
        self,
        zone_id: int,
        target_temp: float,
        termination_type: str = OVERLAY_NEXT_TIME_BLOCK,
        duration_seconds: int | None = None,
    ) -> None:
        current_zone = (self.data.get("zones", {})).get(zone_id) if self.data else None
        zone_type = current_zone.get("type") if current_zone else None
        is_ac = zone_type == "AIR_CONDITIONING"
        is_hot_water = zone_type == "HOT_WATER"
        max_limit = 65.0 if is_hot_water else (30.0 if is_ac else 25.0)
        min_limit = 30.0 if is_hot_water else 5.0
        rounded_temp = round(max(min_limit, min(max_limit, float(target_temp))), 1)

        # Filtre anti-redondance local (supprime les requêtes API inutiles)
        if current_zone:
            current_pwr = current_zone.get("power")
            current_overlay = current_zone.get("is_overlay_active")
            current_target = current_zone.get("target_temperature")
            if (
                current_pwr == "ON"
                and current_overlay
                and current_target is not None
                and abs(float(current_target) - rounded_temp) < 0.1
            ):
                _LOGGER.debug(
                    "DomoLink-Tado: Consigne identique déjà active sur la zone %s (%.1f°C). Appel API ignoré.",
                    zone_id,
                    rounded_temp,
                )
                return

        # Priorité au Pont Local LAN (HomeKit/Matter) si disponible (0 requête Cloud)
        enable_local = bool(getattr(self, "entry", None) and getattr(self.entry, "options", {}).get(CONF_ENABLE_LOCAL_PRIORITY, DEFAULT_ENABLE_LOCAL_PRIORITY))
        if enable_local and hasattr(self, "local_bridge") and hasattr(self.local_bridge, "get_local_entity_for_zone"):
            local_ent = self.local_bridge.get_local_entity_for_zone(zone_id)
            if local_ent and isinstance(local_ent, str):
                local_ok = await self.local_bridge.async_set_temperature_local(zone_id, rounded_temp)
                if local_ok:
                    patch = {
                        "target_temperature": rounded_temp,
                        "power": "ON",
                        "is_overlay_active": True,
                    }
                    if self.data and zone_id in self.data.get("zones", {}):
                        self.data["zones"][zone_id].update(patch)
                        self.async_set_updated_data(self.data)
                    return

        patch = {
            "target_temperature": rounded_temp,
            "power": "ON",
            "is_overlay_active": True,
        }
        await self._async_optimistic_zone_update(
            zone_id,
            patch,
            self.client.set_zone_overlay(
                home_id=self.home_id,
                zone_id=zone_id,
                target_temp=rounded_temp,
                power="ON",
                termination_type=termination_type,
                duration_seconds=duration_seconds,
            ),
        )

    async def async_set_ac_mode(
        self,
        zone_id: int,
        mode: str | None = None,
        target_temp: float | None = None,
        fan_speed: str | None = None,
        swing: str | None = None,
        power: str = "ON",
        termination_type: str = OVERLAY_NEXT_TIME_BLOCK,
        duration_seconds: int | None = None,
    ) -> None:
        """Set AC mode, fan speed, swing, and temperature with optimistic update."""
        rounded_temp = round(float(target_temp), 1) if target_temp is not None else None
        patch: dict[str, Any] = {
            "power": power,
            "is_overlay_active": True,
        }
        if mode is not None:
            patch["ac_mode"] = mode.upper()
        if rounded_temp is not None:
            patch["target_temperature"] = rounded_temp
        if fan_speed is not None:
            patch["fan_speed"] = fan_speed.upper()
        if swing is not None:
            patch["swing"] = swing.upper()

        await self._async_optimistic_zone_update(
            zone_id,
            patch,
            self.client.set_zone_overlay(
                home_id=self.home_id,
                zone_id=zone_id,
                target_temp=rounded_temp,
                power=power,
                termination_type=termination_type,
                duration_seconds=duration_seconds,
                zone_type="AIR_CONDITIONING",
                mode=mode.upper() if mode else "COOL",
                fan_speed=fan_speed.upper() if fan_speed else "AUTO",
                swing=swing.upper() if swing else "OFF",
            ),
        )

    async def async_set_zone_off(self, zone_id: int) -> None:
        """Turn heating off for a zone with immediate optimistic update and rollback."""
        # Filtre anti-redondance local
        current_zone = (self.data.get("zones", {})).get(zone_id) if self.data else None
        if current_zone and current_zone.get("power") == "OFF" and current_zone.get("is_overlay_active"):
            _LOGGER.debug(
                "DomoLink-Tado: Zone %s déjà éteinte (OFF). Appel API ignoré.",
                zone_id,
            )
            return

        # Priorité au Pont Local LAN (HomeKit/Matter) si disponible (0 requête Cloud)
        enable_local = bool(getattr(self, "entry", None) and getattr(self.entry, "options", {}).get(CONF_ENABLE_LOCAL_PRIORITY, DEFAULT_ENABLE_LOCAL_PRIORITY))
        if enable_local and hasattr(self, "local_bridge") and hasattr(self.local_bridge, "get_local_entity_for_zone"):
            local_ent = self.local_bridge.get_local_entity_for_zone(zone_id)
            if local_ent and isinstance(local_ent, str):
                local_ok = await self.local_bridge.async_turn_off_local(zone_id)
                if local_ok:
                    patch = {
                        "power": "OFF",
                        "is_overlay_active": True,
                    }
                    if self.data and zone_id in self.data.get("zones", {}):
                        self.data["zones"][zone_id].update(patch)
                        self.async_set_updated_data(self.data)
                    return

        patch = {
            "power": "OFF",
            "is_overlay_active": True,
        }
        await self._async_optimistic_zone_update(
            zone_id,
            patch,
            self.client.set_zone_overlay(
                home_id=self.home_id,
                zone_id=zone_id,
                power="OFF",
                termination_type=OVERLAY_MANUAL,
            ),
        )

    async def async_resume_schedule(self, zone_id: int) -> None:
        """Resume automatic schedule for a single zone with immediate optimistic update and rollback."""
        # Filtre anti-redondance local
        current_zone = (self.data.get("zones", {})).get(zone_id) if self.data else None
        if current_zone and not current_zone.get("is_overlay_active"):
            _LOGGER.debug(
                "DomoLink-Tado: Zone %s déjà sous planning automatique. Appel API ignoré.",
                zone_id,
            )
            return

        enable_local = bool(getattr(self, "entry", None) and getattr(self.entry, "options", {}).get(CONF_ENABLE_LOCAL_PRIORITY, DEFAULT_ENABLE_LOCAL_PRIORITY))
        if enable_local and hasattr(self, "local_bridge") and hasattr(self.local_bridge, "async_resume_schedule_local"):
            local_ok = await self.local_bridge.async_resume_schedule_local(zone_id)
            if local_ok:
                patch = {"is_overlay_active": False}
                if self.data and zone_id in self.data.get("zones", {}):
                    self.data["zones"][zone_id].update(patch)
                    self.async_set_updated_data(self.data)
                return

        patch = {
            "is_overlay_active": False,
        }
        await self._async_optimistic_zone_update(
            zone_id,
            patch,
            self.client.resume_schedule(self.home_id, zone_id),
        )

    async def async_resume_all_schedules(self) -> None:
        """Resume automatic schedule across all zones with controlled concurrency."""
        zones = self.data.get("zones", {}) if self.data else {}
        zones_in_overlay = [zid for zid, zd in zones.items() if zd.get("is_overlay_active")]
        if not zones_in_overlay:
            _LOGGER.debug("DomoLink-Tado: Aucune zone en dérogation manuelle. Reprise globale ignorée.")
            return

        await self._async_execute_all_zones(
            action_name="reprise planning",
            optimistic_patch={"is_overlay_active": False},
            call_fn=lambda zid: self.client.resume_schedule(self.home_id, zid),
            target_zone_ids=zones_in_overlay,
        )

    async def async_set_all_off(self) -> None:
        """Turn off all heating zones with controlled concurrency."""
        zones = self.data.get("zones", {}) if self.data else {}
        zones_to_off = [
            zid for zid, zd in zones.items()
            if not (zd.get("power") == "OFF" and zd.get("is_overlay_active"))
        ]
        if not zones_to_off:
            _LOGGER.debug("DomoLink-Tado: Toutes les zones sont déjà éteintes. Extinction globale ignorée.")
            return

        await self._async_execute_all_zones(
            action_name="extinction",
            optimistic_patch={"power": "OFF", "is_overlay_active": True},
            call_fn=lambda zid: self.client.set_zone_overlay(
                home_id=self.home_id,
                zone_id=zid,
                power="OFF",
                termination_type=OVERLAY_MANUAL,
            ),
            target_zone_ids=zones_to_off,
        )

    async def async_set_boost(self, temp: float = 25.0, duration_seconds: int = 1800) -> None:
        """Boost all zones with controlled concurrency."""
        await self._async_execute_all_zones(
            action_name="boost",
            optimistic_patch={"target_temperature": temp, "power": "ON", "is_overlay_active": True},
            call_fn=lambda zid: self.client.set_zone_overlay(
                home_id=self.home_id,
                zone_id=zid,
                target_temp=temp,
                power="ON",
                termination_type=OVERLAY_TIMER,
                duration_seconds=duration_seconds,
            ),
        )

    async def async_set_eco_all(self, eco_temp: float | None = None) -> None:
        """Apply eco temperature across all zones with controlled concurrency."""
        temp = eco_temp or self.entry.options.get(CONF_ECO_TEMP, DEFAULT_ECO_TEMP)
        await self._async_execute_all_zones(
            action_name="mode éco",
            optimistic_patch={"target_temperature": temp, "power": "ON", "is_overlay_active": True},
            call_fn=lambda zid: self.client.set_zone_overlay(
                home_id=self.home_id,
                zone_id=zid,
                target_temp=temp,
                power="ON",
                termination_type=OVERLAY_NEXT_TIME_BLOCK,
            ),
        )

    async def async_set_child_lock(self, device_serial: str, child_lock: bool) -> None:
        """Toggle physical child lock on a valve."""
        try:
            await self.client.set_child_lock(device_serial, child_lock)
        except TadoAuthError as auth_err:
            raise HomeAssistantError(
                "Session Tado expirée : veuillez reconnecter votre compte dans Paramètres > Appareils et services > DomoLink-Tado."
            ) from auth_err
        except Exception as err:
            raise HomeAssistantError(f"Erreur Tado (verrouillage enfant): {err}") from err

    async def async_set_presence(self, home: bool) -> None:
        """Set home presence lock (Home/Away) with local redundancy check."""
        target_state = "HOME" if home else "AWAY"
        current_state = self.data.get("presence") if self.data else None
        if current_state == target_state:
            _LOGGER.debug(
                "DomoLink-Tado: Présence déjà sur %s. Appel API ignoré (filtre anti-redondance).",
                target_state,
            )
            return

        _LOGGER.info("DomoLink-Tado: Bascule de présence du domicile -> %s", target_state)
        if self.data:
            self.data["presence"] = target_state
            self.async_set_updated_data(self.data)

        try:
            await self.client.set_presence(self.home_id, home)
        except TadoAuthError as auth_err:
            raise HomeAssistantError(
                "Session Tado expirée : veuillez reconnecter votre compte dans Paramètres > Appareils et services > DomoLink-Tado."
            ) from auth_err
        except Exception as err:
            raise HomeAssistantError(f"Erreur Tado (présence): {err}") from err
        self._last_home_state_time = 0.0

    def _check_automated_geofencing(self, current_presence: str | None = None) -> None:
        """Check Home Assistant person or zone states and automatically sync Tado presence if enabled."""
        if not self.entry.options.get(CONF_AUTO_GEOFENCING_ENABLED, DEFAULT_AUTO_GEOFENCING_ENABLED):
            return

        if not hasattr(self.hass, "states") or self.hass.states is None:
            return

        persons_str = str(
            self.entry.options.get(CONF_GEOFENCING_PERSONS, DEFAULT_GEOFENCING_PERSONS)
        ).strip()
        tracked_entities = [p.strip() for p in persons_str.split(",") if p.strip()]

        target_home: bool | None = None

        if tracked_entities:
            states = [self.hass.states.get(ent) for ent in tracked_entities]
            valid_states = [s for s in states if s is not None and s.state not in ("unknown", "unavailable")]
            if valid_states:
                # If ANY tracked entity is "home" or "on", someone is home
                if any(s.state.lower() in ("home", "on") for s in valid_states):
                    target_home = True
                else:
                    target_home = False
        else:
            # Fallback: inspect zone.home count
            zone_home = self.hass.states.get("zone.home")
            if zone_home and zone_home.state not in ("unknown", "unavailable"):
                try:
                    count = int(float(zone_home.state))
                    target_home = count > 0
                except (ValueError, TypeError):
                    pass

        if target_home is not None:
            target_state = "HOME" if target_home else "AWAY"
            eff_current = current_presence or (self.data.get("presence") if self.data else None)
            if eff_current and eff_current != target_state:
                _LOGGER.info(
                    "DomoLink-Tado: Geofencing automatique HA -> bascule de présence vers %s",
                    target_state,
                )
                self._create_safe_task(
                    self.async_set_presence(target_home),
                    task_name="geofencing_set_presence",
                )

    async def async_smart_boost(
        self,
        target_temp: float | None = None,
        duration_seconds: int | None = None,
        target_zone_ids: list[int] | None = None,
    ) -> None:
        """Boost heating across all zones (or target subset) for a temporary duration."""
        boost_temp = (
            float(target_temp)
            if target_temp is not None
            else float(self.entry.options.get(CONF_SMART_BOOST_TEMP, DEFAULT_SMART_BOOST_TEMP))
        )
        boost_dur = (
            int(duration_seconds)
            if duration_seconds is not None
            else int(self.entry.options.get(CONF_SMART_BOOST_DURATION, DEFAULT_SMART_BOOST_DURATION))
        )
        _LOGGER.info(
            "DomoLink-Tado: Lancement Smart Boost -> %.1f°C pendant %ds",
            boost_temp,
            boost_dur,
        )
        patch = {
            "target_temperature": boost_temp,
            "power": "ON",
            "is_overlay_active": True,
        }
        await self._async_execute_all_zones(
            f"Smart Boost {boost_temp}°C ({boost_dur}s)",
            patch,
            lambda zid: self.client.set_zone_overlay(
                home_id=self.home_id,
                zone_id=zid,
                target_temp=boost_temp,
                power="ON",
                termination_type=OVERLAY_TIMER,
                duration_seconds=boost_dur,
            ),
            target_zone_ids=target_zone_ids,
        )

    async def async_set_zone_boost(
        self,
        zone_id: int,
        target_temp: float | None = None,
        duration_seconds: int | None = None,
    ) -> None:
        """Boost a single zone for a temporary duration."""
        boost_temp = (
            float(target_temp)
            if target_temp is not None
            else float(self.entry.options.get(CONF_SMART_BOOST_TEMP, DEFAULT_SMART_BOOST_TEMP))
        )
        boost_dur = (
            int(duration_seconds)
            if duration_seconds is not None
            else int(self.entry.options.get(CONF_SMART_BOOST_DURATION, DEFAULT_SMART_BOOST_DURATION))
        )
        await self.async_set_temperature(
            zone_id,
            target_temp=boost_temp,
            termination_type=OVERLAY_TIMER,
            duration_seconds=boost_dur,
        )

    async def async_set_water_heater_temperature(
        self, zone_id: int, target_temp: float
    ) -> None:
        """Set target water temperature for a hot water zone."""
        await self.async_set_temperature(
            zone_id,
            target_temp=target_temp,
            termination_type=OVERLAY_NEXT_TIME_BLOCK,
        )

    async def async_set_water_heater_mode(
        self, zone_id: int, mode: str
    ) -> None:
        """Set operation mode for a hot water zone (auto, off, heat)."""
        if mode == "off":
            await self.async_set_zone_off(zone_id)
        elif mode == "auto":
            await self.async_resume_schedule(zone_id)
        elif mode == "heat":
            current_target = (
                self.data.get("zones", {}).get(zone_id, {}).get("target_temperature")
                if self.data
                else None
            )
            temp = float(current_target) if current_target is not None else 55.0
            await self.async_set_temperature(
                zone_id, target_temp=temp, termination_type=OVERLAY_NEXT_TIME_BLOCK
            )

    async def _safe_request_refresh(self) -> None:
        """Request a data refresh, swallowing any exception.

        Service handlers (save_room_labels, save_room_sensors, set_valve_calibration_mode, etc.)
        perform purely local operations first (persisting to config entry options), then call this
        to update the coordinator data. If the Tado token is expired, _async_update_data raises
        ConfigEntryAuthFailed which would propagate as an unhandled exception in the service call,
        producing a cryptic ULID error code in the UI. This wrapper absorbs the error so local
        operations always succeed; the coordinator will independently handle re-authentication.
        """
        try:
            await self.async_request_refresh()
        except Exception as err:  # noqa: BLE001
            _LOGGER.debug(
                "DomoLink-Tado: Rafraîchissement des données ignoré après opération locale (%s)",
                err,
            )

    async def async_set_temperature_offset(
        self, device_serial: str, offset: float, refresh: bool = True
    ) -> None:
        """Set calibration offset on a device."""
        try:
            await self.client.set_temperature_offset(device_serial, offset)
            self._last_offset_update_time[device_serial] = time.time()
        except TadoAuthError as auth_err:
            _LOGGER.error("DomoLink-Tado: Session expirée lors de l'application de l'offset: %s", auth_err)
            raise HomeAssistantError(
                f"Session Tado expirée : veuillez reconnecter votre compte dans Paramètres > Appareils et services > DomoLink-Tado."
            ) from auth_err
        except Exception as err:
            _LOGGER.error("DomoLink-Tado: Erreur lors de l'application de l'offset sur %s: %s", device_serial, err)
            raise HomeAssistantError(f"Erreur Tado: {err}") from err
        if refresh:
            await self._safe_request_refresh()

    async def async_save_room_labels(self, labels_dict: dict[str, Any]) -> None:
        """Save room labels to config entry options."""
        current_options = dict(self.entry.options)
        current_options[CONF_ROOM_LABELS] = labels_dict
        self.hass.config_entries.async_update_entry(self.entry, options=current_options)
        await self._safe_request_refresh()

    async def async_save_room_sensors(self, sensors_dict: dict[str, Any]) -> None:
        """Save room external temperature sensors to config entry options."""
        current_options = dict(self.entry.options)
        current_options[CONF_ZONE_TEMP_ENTITIES] = sensors_dict
        self.hass.config_entries.async_update_entry(self.entry, options=current_options)
        await self._safe_request_refresh()

    async def async_save_window_contacts(self, contacts_dict: dict[str, Any]) -> None:
        """Save room window contact sensors to config entry options."""
        current_options = dict(self.entry.options)
        current_options[CONF_ZONE_CONTACT_ENTITIES] = contacts_dict
        self.hass.config_entries.async_update_entry(self.entry, options=current_options)
        if self.window_guard:
            self.window_guard._setup_sensor_subscriptions()
        await self._safe_request_refresh()

    async def async_set_valve_calibration_mode(self, device_serial: str, mode: str) -> None:
        """Set calibration mode (AUTO or MANUAL) for a specific valve."""
        current_options = dict(self.entry.options)
        modes = dict(current_options.get(CONF_VALVE_CALIBRATION_MODES, {}))
        modes[device_serial] = mode
        current_options[CONF_VALVE_CALIBRATION_MODES] = modes
        self.hass.config_entries.async_update_entry(self.entry, options=current_options)

        # If switched to AUTO, immediately compute and apply the target offset (non-blocking if API fails)
        if mode == CALIBRATION_MODE_AUTO and self.data and "zones" in self.data:
            for zid, z_data in self.data["zones"].items():
                devices = z_data.get("devices", [])
                for d in devices:
                    if d.get("serialNo") == device_serial:
                        raw_temp = z_data.get("raw_inside_temperature")
                        curr_temp = z_data.get("inside_temperature")
                        if raw_temp is not None and curr_temp is not None:
                            diff = float(curr_temp) - float(raw_temp)
                            curr_offset = 0.0
                            if "currentMountedOffset" in d and isinstance(d["currentMountedOffset"], dict):
                                curr_offset = float(d["currentMountedOffset"].get("celsius", 0.0))
                            elif "characteristics" in d and isinstance(d["characteristics"], dict):
                                curr_offset = float(d["characteristics"].get("temperatureOffset", {}).get("celsius", 0.0))
                            new_offset = round(max(-5.0, min(5.0, curr_offset + diff)), 1)
                            _LOGGER.info(
                                "DomoLink-Tado: Calibration immédiate [AUTO] sur %s : actuel=%.1f°C -> nouveau=%.1f°C",
                                device_serial,
                                curr_offset,
                                new_offset,
                            )
                            try:
                                await self.client.set_temperature_offset(device_serial, new_offset)
                                self._last_offset_update_time[device_serial] = time.time()
                            except TadoAuthError as auth_err:
                                _LOGGER.warning(
                                    "DomoLink-Tado: Session expirée lors de la calibration immédiate de %s: %s. Le mode AUTO est bien enregistré.",
                                    device_serial,
                                    auth_err,
                                )
                            except Exception as err:
                                _LOGGER.warning(
                                    "DomoLink-Tado: Impossible d'appliquer l'offset immédiat sur %s (%s). Le mode AUTO est bien enregistré et s'appliquera au prochain cycle.",
                                    device_serial,
                                    err,
                                )
                            break
        await self._safe_request_refresh()

    def _resolve_graphql_device_id(self, serial_or_id: str) -> str:
        """Resolve a device serial number or ID to GraphQL internal deviceId."""
        devs = (self.data or {}).get("devices", {})
        if serial_or_id in devs and devs[serial_or_id].get("graphql_id"):
            return str(devs[serial_or_id]["graphql_id"])
        if serial_or_id in self._graphql_devices_cache and self._graphql_devices_cache[serial_or_id].get("id"):
            return str(self._graphql_devices_cache[serial_or_id]["id"])
        return str(serial_or_id)

    async def async_identify_device(self, serial_or_id: str) -> dict[str, Any]:
        """Blink device screen to locate it physically."""
        dev_id = self._resolve_graphql_device_id(serial_or_id)
        budget = getattr(self.client, "budget", None)
        if budget and not budget.can_spend("command"):
            _LOGGER.warning("DomoLink-Tado: Quota épuisé pour identifier l'appareil %s", serial_or_id)
            return {"success": False, "failureReason": "QUOTA_EXHAUSTED"}
        return await self.client.identify_device(dev_id)

    async def async_reboot_device(self, serial_or_id: str) -> dict[str, Any]:
        """Remotely reboot a physical Tado device."""
        dev_id = self._resolve_graphql_device_id(serial_or_id)
        budget = getattr(self.client, "budget", None)
        if budget and not budget.can_spend("command"):
            _LOGGER.warning("DomoLink-Tado: Quota épuisé pour redémarrer l'appareil %s", serial_or_id)
            return {"success": False, "failureReason": "QUOTA_EXHAUSTED"}
        return await self.client.reboot_device(dev_id)

    async def async_set_device_dazzle(self, serial_or_id: str, enabled: bool) -> dict[str, Any]:
        """Toggle inverted / high brightness display mode on a valve."""
        dev_id = self._resolve_graphql_device_id(serial_or_id)
        res = await self.client.set_device_dazzle(dev_id, enabled)
        # Immediate local cache update
        if serial_or_id in self._graphql_devices_cache:
            self._graphql_devices_cache[serial_or_id]["dazzleEnabled"] = enabled
        if self.data and "devices" in self.data and serial_or_id in self.data["devices"]:
            self.data["devices"][serial_or_id]["dazzleEnabled"] = enabled
            self.async_set_updated_data(self.data)
        return res

    async def async_pair_local_bridge(self, pin: str) -> dict[str, Any]:
        """Pair Tado Internet Bridge via HomeKit Controller locally."""
        return await self.local_bridge.async_pair_homekit_bridge(pin)

    async def async_set_relay_mode(self, serial_or_id: str, relay_mode: str) -> dict[str, Any]:
        """Configure relay operating mode on boiler interface via GraphQL."""
        dev_id = self._resolve_graphql_device_id(serial_or_id)
        budget = getattr(self.client, "budget", None)
        if budget and not budget.can_spend("command"):
            return {"success": False, "failureReason": "QUOTA_EXHAUSTED"}
        res = await self.client.set_relay_mode(dev_id, relay_mode)
        if res.get("success"):
            if serial_or_id in self._graphql_devices_cache:
                self._graphql_devices_cache[serial_or_id]["relayMode"] = relay_mode
            if self.data and "devices" in self.data and serial_or_id in self.data["devices"]:
                self.data["devices"][serial_or_id]["relayMode"] = relay_mode
                self.async_set_updated_data(self.data)
        return res

    async def async_get_matter_provisioning(self, serial_or_id: str) -> dict[str, Any]:
        """Retrieve Matter pairing passcode and discriminator on demand (1 API call)."""
        dev_id = self._resolve_graphql_device_id(serial_or_id)
        return await self.client.get_matter_provisioning(self.home_id, dev_id)

    async def _async_refresh_extended_data(self, now: float, budget: Any) -> None:
        """Fetch slow/extended APK data with TTL caching and safe fallbacks."""
        self._extended_data_last_update = now

        async def _safe_fetch(coro: Coroutine[Any, Any, Any], default: Any, label: str) -> Any:
            try:
                res = await coro
                return res if res is not None else default
            except Exception as err:
                _LOGGER.debug("DomoLink-Tado: Extended fetch %s ignoré/indisponible: %s", label, err)
                return default

        if budget and not budget.can_spend("background", cost=2):
            return

        self._air_comfort_cache = await _safe_fetch(
            self.client.get_air_comfort(self.home_id), self._air_comfort_cache, "air_comfort"
        )
        self._mobile_devices_cache = await _safe_fetch(
            self.client.get_mobile_devices(self.home_id), self._mobile_devices_cache, "mobile_devices"
        )
        # Note: per-zone configs (early_start, away_configuration, open_window_detection,
        # default_overlay, measuring_device), heat_pump_state, flow_temp_opt, and
        # thread_border_routers are fetched on-demand when opening room/settings views
        # to strictly preserve the 100 req/day Tado Cloud quota.

    def _check_command_budget(self, action_name: str) -> dict[str, Any] | None:
        """Return a quota-exhausted error dict if command budget is depleted, else None."""
        budget = getattr(self.client, "budget", None)
        if budget and not budget.can_spend("command"):
            _LOGGER.warning("DomoLink-Tado: Quota épuisé pour %s", action_name)
            return {"success": False, "failureReason": "QUOTA_EXHAUSTED"}
        return None

    async def async_save_zone_schedule(
        self,
        zone_id: int,
        timetable_id: int | None = None,
        blocks: list[dict[str, Any]] | None = None,
        *,
        set_active: bool = True,
        tado_x_payload: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        """Save zone schedule (Tado v2 timetable/blocks or Tado X room schedule) and refresh."""
        if err := self._check_command_budget(f"async_save_zone_schedule(zone={zone_id})"):
            return err

        if tado_x_payload is not None:
            res = await self.client.set_tado_x_room_schedule(self.home_id, zone_id, tado_x_payload)
        else:
            res = {}
            if timetable_id is not None and set_active:
                res = await self.client.set_active_timetable(self.home_id, zone_id, timetable_id)
            if timetable_id is not None and blocks is not None:
                res_blocks = await self.client.set_timetable_blocks(self.home_id, zone_id, timetable_id, blocks)
                self._zone_schedules_raw[zone_id] = res_blocks if isinstance(res_blocks, list) else blocks
                self._last_schedule_fetch_time[zone_id] = time.time()
                res = res_blocks if isinstance(res_blocks, dict) else {"blocks": self._zone_schedules_raw[zone_id]}

        await self._safe_request_refresh()
        return {"success": True, "result": res}

    async def async_set_zone_config(
        self,
        zone_id: int,
        config_type: str,
        value: Any = None,
        **kwargs: Any,
    ) -> dict[str, Any]:
        """Update a zone configuration setting and update local cache."""
        if err := self._check_command_budget(f"async_set_zone_config(zone={zone_id}, type={config_type})"):
            return err

        key_map = {
            "earlyStart": "early_start",
            "openWindowDetection": "open_window_detection",
            "awayConfiguration": "away_configuration",
            "defaultOverlay": "default_overlay",
            "measuringDevice": "measuring_device",
        }
        norm_type = key_map.get(config_type, config_type)

        if norm_type == "early_start":
            res = await self.client.set_early_start(self.home_id, zone_id, bool(value))
        elif norm_type == "open_window_detection":
            res = await self.client.set_open_window_detection(
                self.home_id,
                zone_id,
                bool(value),
                timeout_in_seconds=kwargs.get("timeout_in_seconds"),
            )
        elif norm_type == "open_window_activate":
            res = await self.client.activate_open_window(self.home_id, zone_id)
        elif norm_type == "open_window_reset":
            res = await self.client.reset_open_window(self.home_id, zone_id)
        elif norm_type == "tado_x_open_window_reset":
            res = await self.client.reset_tado_x_open_window(self.home_id, zone_id)
        elif norm_type == "away_configuration":
            res = await self.client.set_away_configuration(self.home_id, zone_id, value)
        elif norm_type == "default_overlay":
            res = await self.client.set_default_overlay(self.home_id, zone_id, value)
        elif norm_type == "measuring_device":
            res = await self.client.set_measuring_device(self.home_id, zone_id, str(value))
        else:
            raise ValueError(f"Unsupported zone config type: {config_type}")

        if norm_type in ("early_start", "open_window_detection", "away_configuration", "default_overlay", "measuring_device"):
            self._zone_configs_cache.setdefault(zone_id, {})[norm_type] = res
            if self.data is not None:
                self.data["zone_configs"] = self._zone_configs_cache
                self.async_set_updated_data(self.data)

        await self._safe_request_refresh()
        return {"success": True, "result": res}

    async def async_get_day_report(
        self,
        zone_id: int,
        date_str: str,
        *,
        force_refresh: bool = False,
    ) -> dict[str, Any]:
        """Fetch a zone day report with local cache to save API quota."""
        cache_key = f"{zone_id}:{date_str}"
        if not force_refresh and cache_key in self._day_reports_cache:
            return self._day_reports_cache[cache_key]

        if err := self._check_command_budget(f"async_get_day_report(zone={zone_id}, date={date_str})"):
            return err

        report = await self.client.get_zone_day_report(self.home_id, zone_id, date_str)
        if isinstance(report, dict):
            self._day_reports_cache[cache_key] = report
        return report

    async def async_set_mobile_geotracking(self, device_id: int | str, enabled: bool) -> dict[str, Any]:
        """Enable or disable geo-tracking for a mobile device and update local cache."""
        if err := self._check_command_budget(f"async_set_mobile_geotracking(device={device_id})"):
            return err

        res = await self.client.set_mobile_device_geo_tracking(self.home_id, device_id, enabled)
        for dev in self._mobile_devices_cache:
            if str(dev.get("id")) == str(device_id):
                dev.setdefault("settings", {})["geoTrackingEnabled"] = bool(enabled)
                break
        if self.data is not None:
            self.data["mobile_devices"] = self._mobile_devices_cache
            self.async_set_updated_data(self.data)

        await self._safe_request_refresh()
        return {"success": True, "result": res}

    async def async_set_heat_pump_config(
        self,
        config_type: str,
        payload: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        """Update Heat Pump or Flow Temperature Optimization configuration and cache."""
        if err := self._check_command_budget(f"async_set_heat_pump_config(type={config_type})"):
            return err

        data_payload = payload or {}
        if config_type in ("flow_temperature_optimization", "flowTemperatureOptimization"):
            res = await self.client.set_flow_temperature_optimization(self.home_id, data_payload)
            self._flow_temp_opt_cache = res if isinstance(res, dict) and res else data_payload
            if self.data is not None:
                self.data["flow_temp_opt"] = self._flow_temp_opt_cache
                self.async_set_updated_data(self.data)
        elif config_type in ("heating_curve", "heatingCurve"):
            res = await self.client.set_heat_pump_heating_curve(self.home_id, data_payload)
            self._heat_pump_state_cache["heatingCurve"] = res if isinstance(res, dict) and res else data_payload
            if self.data is not None:
                self.data["heat_pump_state"] = self._heat_pump_state_cache
                self.async_set_updated_data(self.data)
        elif config_type in ("load_shifting", "loadShifting"):
            res = await self.client.set_heat_pump_load_shifting(self.home_id, data_payload)
            self._heat_pump_state_cache["loadShifting"] = res if isinstance(res, dict) and res else data_payload
            if self.data is not None:
                self.data["heat_pump_state"] = self._heat_pump_state_cache
                self.async_set_updated_data(self.data)
        elif config_type in ("dhw_boost", "domesticHotWaterBoost"):
            res = await self.client.set_heat_pump_dhw_boost(self.home_id, payload)
        else:
            raise ValueError(f"Unsupported heat pump config type: {config_type}")

        await self._safe_request_refresh()
        return {"success": True, "result": res}

    async def async_beep_device(self, serial_or_id: str) -> dict[str, Any]:
        """Make a Tado X device emit an audible beep via hops.tado.com."""
        if err := self._check_command_budget(f"async_beep_device(device={serial_or_id})"):
            return err

        dev_id = self._resolve_graphql_device_id(serial_or_id)
        res = await self.client.beep_device(self.home_id, dev_id)
        return res if isinstance(res, dict) and res else {"success": True}

    def get_dev_snapshot(self) -> dict[str, Any]:
        """Return complete zero-cloud-cost snapshot of all cached Tado telemetry for the DEV Cockpit."""
        now = time.time()
        data = self.data or {}
        budget = getattr(self.client, "budget", None)

        wg_episodes: dict[str, Any] = {}
        if self.window_guard and hasattr(self.window_guard, "_episodes"):
            for zid, ep in self.window_guard._episodes.items():
                wg_episodes[str(zid)] = {
                    "zone_id": zid,
                    "state": getattr(ep, "state", None),
                    "reason": getattr(ep, "reason", None),
                    "started_at": getattr(ep, "started_at", None),
                    "we_own_overlay": getattr(ep, "we_own_overlay", False),
                }

        zones_list: list[dict[str, Any]] = []
        for zid, z in (data.get("zones") or {}).items():
            zones_list.append({
                "zone_id": zid,
                "name": z.get("name"),
                "type": z.get("type"),
                "inside_temperature": z.get("inside_temperature"),
                "raw_inside_temperature": z.get("raw_inside_temperature"),
                "is_external_temp": z.get("is_external_temp", False),
                "humidity": z.get("humidity"),
                "raw_humidity": z.get("raw_humidity"),
                "is_external_humidity": z.get("is_external_humidity", False),
                "target_temperature": z.get("target_temperature"),
                "power": z.get("power"),
                "heating_power": z.get("heating_power", 0.0),
                "is_overlay_active": z.get("is_overlay_active", False),
                "open_window": z.get("open_window"),
                "rapid_window_drop": z.get("rapid_window_drop", False),
                "link_state": z.get("link_state", (z.get("state") or {}).get("link", {}).get("state")),
                "next_schedule_change": z.get("next_schedule_change") or (z.get("state") or {}).get("nextScheduleChange"),
                "next_time_block": z.get("next_time_block") or (z.get("state") or {}).get("nextTimeBlock"),
                "preparation": z.get("preparation") or (z.get("state") or {}).get("preparation"),
                "dazzle_supported": z.get("dazzle_supported", False),
                "early_start_enabled": z.get("early_start_enabled", False),
                "dew_point": z.get("dew_point"),
                "absolute_humidity": z.get("absolute_humidity"),
                "mold_risk_level": z.get("mold_risk_level"),
                "mold_risk_problem": z.get("mold_risk_problem", False),
                "ventilation_recommended": z.get("ventilation_recommended", False),
                "heating_rate": z.get("heating_rate"),
                "preheat_advisor": z.get("preheat_advisor"),
                "preheat_duration": z.get("preheat_duration", 0),
                "preheat_now": z.get("preheat_now", False),
                "local_entity": self.local_bridge._zone_to_local_entity.get(zid),
            })

        devices_list: list[dict[str, Any]] = []
        for serial, d in (data.get("devices") or {}).items():
            conn = d.get("connectionState") or {}
            mount = d.get("mountingState") or {}
            offset = d.get("currentMountedOffset") or (d.get("characteristics") or {}).get("temperatureOffset") or {}
            devices_list.append({
                "serial": serial,
                "device_type": d.get("deviceType"),
                "graphql_id": d.get("graphql_id"),
                "firmware": d.get("currentFirmwareVersion"),
                "battery_state": d.get("batteryState"),
                "child_lock": d.get("childLockEnabled"),
                "connected": conn.get("value", True) if isinstance(conn, dict) else bool(conn),
                "connection_timestamp": conn.get("timestamp") if isinstance(conn, dict) else None,
                "has_bad_signal": d.get("hasBadSignal", False),
                "dazzle_enabled": d.get("dazzleEnabled"),
                "supports_identify": d.get("supportsIdentify"),
                "control_mode": d.get("controlMode"),
                "relay_mode": d.get("relayMode"),
                "therm_interface_type": d.get("thermInterfaceType"),
                "mounted_offset": offset.get("celsius") if isinstance(offset, dict) else None,
                "mounting_state": mount.get("value") if isinstance(mount, dict) else None,
                "zone_id": d.get("zoneId"),
            })

        return {
            "home_id": self.home_id,
            "home_name": self.home_name,
            "last_update": data.get("last_update"),
            "update_interval_seconds": int(self.update_interval.total_seconds()) if self.update_interval else None,
            "consecutive_failures": self._consecutive_failures,
            "rate_limit": self.client.rate_limit_info,
            "budget": {
                "tier": getattr(budget, "tier", "UNKNOWN") if budget else "UNKNOWN",
                "can_spend_poll": budget.can_spend("poll") if budget else True,
                "can_spend_background": budget.can_spend("background") if budget else True,
                "can_spend_command": budget.can_spend("command") if budget else True,
                "discovery_age_s": round(now - self._last_discovery_time) if self._last_discovery_time else None,
                "graphql_age_s": round(now - self._graphql_devices_last_update) if self._graphql_devices_last_update else None,
                "minder_age_s": round(now - self._minder_last_update) if self._minder_last_update else None,
                "insights_age_s": round(now - self._energy_insights_last_update) if self._energy_insights_last_update else None,
            },
            "weather": data.get("weather") or {},
            "presence": data.get("presence"),
            "boiler_care": data.get("boiler_care") or {},
            "energy_insights": data.get("energy_insights") or {},
            "hops_actionable_devices": (data.get("energy_insights") or {}).get("actionable_devices", []),
            "local_bridge": {
                "active": self.local_bridge.has_local_entities,
                "zones_mapped": {str(k): v for k, v in self.local_bridge._zone_to_local_entity.items()},
                "serials_mapped": dict(self.local_bridge._serial_to_local_entity),
                "discovery": self.local_bridge.get_discovery_status(),
            },
            "window_guard": {
                "active_episodes": wg_episodes,
            },
            "zones": zones_list,
            "devices": devices_list,
        }

    async def async_backup_all_schedules(self) -> dict[str, Any]:
        """Fetch all zone schedules from Tado Cloud and persist a local backup."""
        from homeassistant.helpers.storage import Store  # noqa: PLC0415

        zones = self._zones_raw if isinstance(self._zones_raw, list) else []
        backup: dict[str, Any] = {"home_id": self.home_id, "zones": {}}
        for z in zones:
            zid = z.get("id")
            if zid is None:
                continue
            tt = await self.client.get_active_timetable(self.home_id, zid)
            tid = int((tt or {}).get("id", 0))
            blocks = await self.client.get_timetable_blocks(self.home_id, zid, tid)
            backup["zones"][str(zid)] = {
                "zone_id": zid,
                "name": z.get("name", f"Zone {zid}"),
                "timetable_id": tid,
                "blocks": blocks,
            }

        store = Store(self.hass, 1, f"{DOMAIN}_{self.home_id}_schedules_backup.json")
        await store.async_save(backup)
        return {"success": True, "zones_count": len(backup["zones"]), "backup": backup}

    async def async_restore_all_schedules(self) -> dict[str, Any]:
        """Restore previously backed-up schedules back to the Tado Cloud."""
        from homeassistant.helpers.storage import Store  # noqa: PLC0415

        store = Store(self.hass, 1, f"{DOMAIN}_{self.home_id}_schedules_backup.json")
        backup = await store.async_load()
        if not isinstance(backup, dict) or not backup.get("zones"):
            return {"success": False, "failureReason": "NO_BACKUP_FOUND"}

        restored = 0
        for item in backup["zones"].values():
            zid = item.get("zone_id")
            tid = item.get("timetable_id")
            blocks = item.get("blocks")
            if zid is None or tid is None or not isinstance(blocks, list):
                continue
            await self.client.set_active_timetable(self.home_id, int(zid), int(tid))
            await self.client.set_timetable_blocks(self.home_id, int(zid), int(tid), blocks)
            restored += 1

        await self._safe_request_refresh()
        return {"success": True, "restored_zones": restored}


