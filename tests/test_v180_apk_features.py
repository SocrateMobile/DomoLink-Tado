"""Unit tests for DomoLink-Tado v1.8.0 APK endpoints and coordinator methods."""
from __future__ import annotations

import json
import os
import time
import unittest
from unittest.mock import AsyncMock, MagicMock

from custom_components.domolink_tado.const import (
    TADO_API_BASE,
    TADO_HOPS_API_URL,
    TADO_HOPS_FALLBACK_URL,
    VERSION,
)
from custom_components.domolink_tado.coordinator import DomolinkTadoCoordinator
from custom_components.domolink_tado.quota_budget import QuotaBudget, QuotaSnapshot
from custom_components.domolink_tado.tado_api import TadoClient, TadoError


def _make_cm(status: int = 200, json_data: object = None, headers: dict | None = None, text_data: str = "") -> AsyncMock:
    resp = MagicMock()
    resp.status = status
    resp.headers = headers or {}
    resp.json = AsyncMock(return_value=json_data)
    resp.text = AsyncMock(return_value=text_data)
    cm = AsyncMock()
    cm.__aenter__.return_value = resp
    return cm


def _make_hass_and_entry() -> tuple[MagicMock, MagicMock]:
    hass = MagicMock()
    hass.states = MagicMock()
    hass.states.get.return_value = None
    entry = MagicMock()
    entry.entry_id = "test_entry_v180"
    entry.options = {}
    return hass, entry


class TestVersion180(unittest.TestCase):
    """Verify version bump in manifest.json and const.py."""

    def test_version_is_1_8_0(self) -> None:
        self.assertTrue(VERSION.startswith("1.8."))
        manifest_path = os.path.join(
            os.path.dirname(os.path.dirname(__file__)),
            "custom_components",
            "domolink_tado",
            "manifest.json",
        )
        with open(manifest_path, "r", encoding="utf-8") as f:
            manifest = json.load(f)
        self.assertTrue(manifest["version"].startswith("1.8."))


class TestTadoClientV180Endpoints(unittest.IsolatedAsyncioTestCase):
    """Unit tests for all new TadoClient v2, Heat Pump, and Tado X endpoints."""

    async def asyncSetUp(self) -> None:
        self.session = MagicMock()
        self.client = TadoClient(self.session, access_token="test_token")
        self.client.async_get_valid_token = AsyncMock(return_value="test_valid_token")

    async def test_schedule_write_endpoints(self) -> None:
        self.session.request.return_value = _make_cm(200, {"id": 1, "type": "THREE_DAY"})
        res = await self.client.set_active_timetable(100, 1, 1)
        self.assertEqual(res["id"], 1)
        call_args = self.session.request.call_args
        self.assertEqual(call_args[0][0], "PUT")
        self.assertEqual(call_args[0][1], f"{TADO_API_BASE}/homes/100/zones/1/schedule/activeTimetable")
        self.assertEqual(call_args[1]["json"], {"id": 1})

        blocks = [{"dayType": "MONDAY_TO_SUNDAY", "start": "07:00", "end": "22:00"}]
        self.session.request.return_value = _make_cm(200, blocks)
        res_blocks = await self.client.set_timetable_blocks(100, 1, 0, blocks)
        self.assertEqual(res_blocks, blocks)
        call_args = self.session.request.call_args
        self.assertEqual(call_args[0][0], "PUT")
        self.assertEqual(call_args[0][1], f"{TADO_API_BASE}/homes/100/zones/1/schedule/timetables/0/blocks")
        self.assertEqual(call_args[1]["json"], blocks)

    async def test_zone_config_endpoints(self) -> None:
        self.session.request.return_value = _make_cm(200, {"type": "HEATING", "preheatingLevel": "MEDIUM"})
        res = await self.client.get_away_configuration(100, 2)
        self.assertEqual(res["preheatingLevel"], "MEDIUM")
        self.assertEqual(self.session.request.call_args[0][1], f"{TADO_API_BASE}/homes/100/zones/2/awayConfiguration")

        cfg = {"type": "HEATING", "preheatingLevel": "OFF"}
        self.session.request.return_value = _make_cm(200, cfg)
        await self.client.set_away_configuration(100, 2, cfg)
        self.assertEqual(self.session.request.call_args[0][0], "PUT")
        self.assertEqual(self.session.request.call_args[1]["json"], cfg)

        self.session.request.return_value = _make_cm(200, {"enabled": True})
        res = await self.client.get_early_start(100, 2)
        self.assertTrue(res["enabled"])

        await self.client.set_early_start(100, 2, False)
        self.assertEqual(self.session.request.call_args[0][0], "PUT")
        self.assertEqual(self.session.request.call_args[1]["json"], {"enabled": False})

        self.session.request.return_value = _make_cm(200, {"enabled": True, "timeoutInSeconds": 900})
        res = await self.client.get_open_window_detection(100, 2)
        self.assertEqual(res["timeoutInSeconds"], 900)

        await self.client.set_open_window_detection(100, 2, True, timeout_in_seconds=600)
        self.assertEqual(self.session.request.call_args[1]["json"], {"enabled": True, "timeoutInSeconds": 600})

        self.session.request.return_value = _make_cm(204)
        await self.client.activate_open_window(100, 2)
        self.assertEqual(self.session.request.call_args[0][0], "POST")
        self.assertEqual(self.session.request.call_args[0][1], f"{TADO_API_BASE}/homes/100/zones/2/state/openWindow/activate")

        await self.client.reset_open_window(100, 2)
        self.assertEqual(self.session.request.call_args[0][0], "DELETE")
        self.assertEqual(self.session.request.call_args[0][1], f"{TADO_API_BASE}/homes/100/zones/2/state/openWindow")

        self.session.request.return_value = _make_cm(200, {"terminationCondition": {"type": "MANUAL"}})
        res = await self.client.get_default_overlay(100, 2)
        self.assertEqual(res["terminationCondition"]["type"], "MANUAL")

        await self.client.set_default_overlay(100, 2, {"type": "TIMER", "durationInSeconds": 1800})
        self.assertEqual(
            self.session.request.call_args[1]["json"],
            {"terminationCondition": {"type": "TIMER", "durationInSeconds": 1800}},
        )

        self.session.request.return_value = _make_cm(200, {"serialNo": "VA123"})
        res = await self.client.get_measuring_device(100, 2)
        self.assertEqual(res["serialNo"], "VA123")

        await self.client.set_measuring_device(100, 2, "VA999")
        self.assertEqual(self.session.request.call_args[1]["json"], {"serialNo": "VA999"})

    async def test_air_comfort_and_day_report(self) -> None:
        self.session.request.return_value = _make_cm(200, {"freshness": {"value": "FRESH"}})
        res = await self.client.get_air_comfort(100)
        self.assertEqual(res["freshness"]["value"], "FRESH")
        self.assertEqual(self.session.request.call_args[0][1], f"{TADO_API_BASE}/homes/100/airComfort")

        self.session.request.return_value = _make_cm(200, {"zoneType": "HEATING", "hoursInDay": 24})
        report = await self.client.get_zone_day_report(100, 3, "2026-12-12")
        self.assertEqual(report["zoneType"], "HEATING")
        call_args = self.session.request.call_args
        self.assertEqual(call_args[0][1], f"{TADO_API_BASE}/homes/100/zones/3/dayReport")
        self.assertEqual(call_args[1]["params"], {"date": "2026-12-12"})

    async def test_mobile_devices_endpoints(self) -> None:
        self.session.request.return_value = _make_cm(200, [{"id": 42, "name": "Phone", "settings": {"geoTrackingEnabled": True}}])
        devs = await self.client.get_mobile_devices(100)
        self.assertEqual(len(devs), 1)
        self.assertEqual(devs[0]["id"], 42)

        self.session.request.return_value = _make_cm(204)
        await self.client.set_mobile_device_geo_tracking(100, 42, False)
        call_args = self.session.request.call_args
        self.assertEqual(call_args[0][0], "PUT")
        self.assertEqual(call_args[0][1], f"{TADO_API_BASE}/homes/100/mobileDevices/42/settings")
        self.assertEqual(call_args[1]["json"], {"geoTrackingEnabled": False})

    async def test_heat_pump_and_flow_temp_endpoints(self) -> None:
        self.session.request.return_value = _make_cm(200, {"maxFlowTemperature": 55})
        res = await self.client.get_flow_temperature_optimization(100)
        self.assertEqual(res["maxFlowTemperature"], 55)

        await self.client.set_flow_temperature_optimization(100, {"maxFlowTemperature": 50})
        self.assertEqual(self.session.request.call_args[0][0], "PUT")
        self.assertEqual(self.session.request.call_args[0][1], f"{TADO_API_BASE}/homes/100/flowTemperatureOptimization")

        self.session.request.return_value = _make_cm(200, {"heating": {"status": "ON"}})
        hp = await self.client.get_heat_pump_state(100)
        self.assertEqual(hp["heating"]["status"], "ON")

        await self.client.set_heat_pump_heating_curve(100, {"slope": 1.2})
        self.assertEqual(self.session.request.call_args[0][1], f"{TADO_API_BASE}/homes/100/heatPump/heatingCurve")

        await self.client.set_heat_pump_load_shifting(100, {"enabled": True})
        self.assertEqual(self.session.request.call_args[0][1], f"{TADO_API_BASE}/homes/100/heatPump/heating/loadShifting")

        self.session.request.return_value = _make_cm(200, {"boostActive": True})
        res_boost = await self.client.set_heat_pump_dhw_boost(100, {"durationInSeconds": 1800})
        self.assertTrue(res_boost["boostActive"])
        self.assertEqual(self.session.request.call_args[0][0], "POST")
        self.assertEqual(self.session.request.call_args[0][1], f"{TADO_API_BASE}/homes/100/heatPump/domesticHotWater/boost")

    async def test_tado_x_hops_endpoints_and_fallback(self) -> None:
        # threadBorderRouters list response
        self.session.request.return_value = _make_cm(200, [{"deviceId": "BR1", "active": True}])
        brs = await self.client.get_thread_border_routers(100)
        self.assertEqual(len(brs), 1)
        self.assertEqual(self.session.request.call_args[0][1], f"{TADO_HOPS_API_URL}/homes/100/devices/threadBorderRouters")

        # beep_device with fallback on 404
        self.session.request.reset_mock()
        self.session.request.side_effect = [
            _make_cm(404),
            _make_cm(200, {"status": "OK"}),
        ]
        res_beep = await self.client.beep_device(100, "DEV_X1")
        self.assertEqual(res_beep["status"], "OK")
        self.assertEqual(self.session.request.call_args_list[1][0][1], f"{TADO_HOPS_FALLBACK_URL}/homes/100/devices/DEV_X1/beep")
        self.session.request.side_effect = None

        self.session.request.return_value = _make_cm(200, {"updated": True})
        res_sched = await self.client.set_tado_x_room_schedule(100, 5, {"days": []})
        self.assertTrue(res_sched["updated"])
        self.assertEqual(self.session.request.call_args[0][0], "PUT")
        self.assertEqual(self.session.request.call_args[0][1], f"{TADO_HOPS_API_URL}/homes/100/rooms/5/schedule")

        self.session.request.return_value = _make_cm(204)
        await self.client.reset_tado_x_open_window(100, 5)
        self.assertEqual(self.session.request.call_args[0][0], "DELETE")
        self.assertEqual(self.session.request.call_args[0][1], f"{TADO_HOPS_API_URL}/homes/100/rooms/5/openWindow")


class TestCoordinatorV180Features(unittest.IsolatedAsyncioTestCase):
    """Unit tests for DomolinkTadoCoordinator v1.8.0 extended caching & action methods."""

    async def asyncSetUp(self) -> None:
        self.hass, self.entry = _make_hass_and_entry()
        self.client = MagicMock()
        self.client.budget = QuotaBudget()
        self.client.rate_limit_info = {}
        self.client.get_air_comfort = AsyncMock(return_value={"freshness": {"value": "FRESH"}})
        self.client.get_mobile_devices = AsyncMock(
            return_value=[{"id": 10, "name": "iPhone", "settings": {"geoTrackingEnabled": True}}]
        )
        self.client.get_heat_pump_state = AsyncMock(side_effect=TadoError("404 Not Found"))
        self.client.get_flow_temperature_optimization = AsyncMock(side_effect=TadoError("404 Not Found"))
        self.client.get_thread_border_routers = AsyncMock(return_value=[])
        self.client.get_early_start = AsyncMock(return_value={"enabled": True})
        self.client.get_open_window_detection = AsyncMock(return_value={"enabled": True, "timeoutInSeconds": 900})
        self.client.get_away_configuration = AsyncMock(return_value={"preheatingLevel": "MEDIUM"})
        self.client.get_default_overlay = AsyncMock(return_value={"terminationCondition": {"type": "MANUAL"}})
        self.client.get_measuring_device = AsyncMock(return_value={"serialNo": "VA001"})

        self.coordinator = DomolinkTadoCoordinator(self.hass, self.entry, self.client, 100, "Home")
        self.coordinator._zones_raw = [{"id": 1, "name": "Living Room", "type": "HEATING"}]
        self.coordinator._safe_request_refresh = AsyncMock()
        self.coordinator.async_set_updated_data = MagicMock()
        self.coordinator.data = {
            "zones": {1: {"name": "Living Room"}},
            "devices": {"VA001": {"graphql_id": "gql_va001"}},
            "mobile_devices": [{"id": 10, "name": "iPhone", "settings": {"geoTrackingEnabled": True}}],
            "zone_configs": {},
            "heat_pump_state": {},
            "flow_temp_opt": {},
        }

    async def test_extended_data_safe_fallback_and_ttl(self) -> None:
        """Standard homes without Heat Pump/Tado X must never fail, and TTL prevents re-fetching."""
        now = time.time()
        await self.coordinator._async_refresh_extended_data(now, self.client.budget)

        self.assertEqual(self.coordinator._air_comfort_cache, {"freshness": {"value": "FRESH"}})
        self.assertEqual(len(self.coordinator._mobile_devices_cache), 1)
        self.assertEqual(self.coordinator._heat_pump_state_cache, {})
        self.assertEqual(self.coordinator._flow_temp_opt_cache, {})
        self.assertEqual(self.coordinator._zone_configs_cache, {})
        self.assertEqual(self.coordinator._extended_data_last_update, now)

    async def test_free_tier_skips_per_zone_config_polling(self) -> None:
        """FREE tier must skip per-zone config polling to preserve 100 req/day quota."""
        self.client.budget.update(QuotaSnapshot(limit=100, remaining=60, reset_in=3600, observed_at=time.time()))
        await self.coordinator._async_refresh_extended_data(time.time(), self.client.budget)

        self.client.get_air_comfort.assert_awaited_once()
        self.client.get_early_start.assert_not_awaited()

    async def test_save_zone_schedule_v2_and_tado_x(self) -> None:
        self.client.set_active_timetable = AsyncMock(return_value={"id": 1})
        blocks = [{"dayType": "MONDAY_TO_SUNDAY", "start": "08:00", "end": "20:00"}]
        self.client.set_timetable_blocks = AsyncMock(return_value=blocks)

        res = await self.coordinator.async_save_zone_schedule(1, timetable_id=1, blocks=blocks)
        self.assertTrue(res["success"])
        self.assertEqual(self.coordinator._zone_schedules_raw[1], blocks)
        self.client.set_active_timetable.assert_awaited_once_with(100, 1, 1)
        self.client.set_timetable_blocks.assert_awaited_once_with(100, 1, 1, blocks)

        self.client.set_tado_x_room_schedule = AsyncMock(return_value={"ok": True})
        res_x = await self.coordinator.async_save_zone_schedule(5, tado_x_payload={"days": []})
        self.assertTrue(res_x["success"])
        self.client.set_tado_x_room_schedule.assert_awaited_once_with(100, 5, {"days": []})

    async def test_set_zone_config_and_invalid_type(self) -> None:
        self.client.set_early_start = AsyncMock(return_value={"enabled": False})
        res = await self.coordinator.async_set_zone_config(1, "early_start", False)
        self.assertTrue(res["success"])
        self.assertFalse(self.coordinator._zone_configs_cache[1]["early_start"]["enabled"])

        self.client.set_open_window_detection = AsyncMock(return_value={"enabled": True, "timeoutInSeconds": 600})
        await self.coordinator.async_set_zone_config(1, "open_window_detection", True, timeout_in_seconds=600)
        self.client.set_open_window_detection.assert_awaited_once_with(100, 1, True, timeout_in_seconds=600)

        self.client.reset_tado_x_open_window = AsyncMock(return_value={})
        await self.coordinator.async_set_zone_config(1, "tado_x_open_window_reset")
        self.client.reset_tado_x_open_window.assert_awaited_once_with(100, 1)

        with self.assertRaises(ValueError):
            await self.coordinator.async_set_zone_config(1, "unknown_config", True)

    async def test_get_day_report_cached(self) -> None:
        self.client.get_zone_day_report = AsyncMock(return_value={"zoneType": "HEATING", "hoursInDay": 24})
        r1 = await self.coordinator.async_get_day_report(1, "2026-12-12")
        r2 = await self.coordinator.async_get_day_report(1, "2026-12-12")
        self.assertEqual(r1, r2)
        self.client.get_zone_day_report.assert_awaited_once()

        await self.coordinator.async_get_day_report(1, "2026-12-12", force_refresh=True)
        self.assertEqual(self.client.get_zone_day_report.await_count, 2)

    async def test_set_mobile_geotracking(self) -> None:
        self.coordinator._mobile_devices_cache = [{"id": 10, "name": "iPhone", "settings": {"geoTrackingEnabled": True}}]
        self.client.set_mobile_device_geo_tracking = AsyncMock(return_value={})

        res = await self.coordinator.async_set_mobile_geotracking(10, False)
        self.assertTrue(res["success"])
        self.assertFalse(self.coordinator._mobile_devices_cache[0]["settings"]["geoTrackingEnabled"])

    async def test_set_heat_pump_config_and_beep(self) -> None:
        self.client.set_flow_temperature_optimization = AsyncMock(return_value={"maxFlowTemperature": 45})
        res = await self.coordinator.async_set_heat_pump_config("flow_temperature_optimization", {"maxFlowTemperature": 45})
        self.assertTrue(res["success"])
        self.assertEqual(self.coordinator._flow_temp_opt_cache["maxFlowTemperature"], 45)

        self.client.set_heat_pump_dhw_boost = AsyncMock(return_value={"boostActive": True})
        res_dhw = await self.coordinator.async_set_heat_pump_config("dhw_boost")
        self.assertTrue(res_dhw["success"])

        with self.assertRaises(ValueError):
            await self.coordinator.async_set_heat_pump_config("invalid_hp_cfg")

        self.client.beep_device = AsyncMock(return_value={"beeping": True})
        res_beep = await self.coordinator.async_beep_device("VA001")
        self.assertTrue(res_beep["beeping"])
        self.client.beep_device.assert_awaited_once_with(100, "gql_va001")

    async def test_command_blocked_when_quota_exhausted(self) -> None:
        self.client.budget.update(QuotaSnapshot(limit=100, remaining=0, reset_in=3600, observed_at=time.time()))
        res = await self.coordinator.async_beep_device("VA001")
        self.assertEqual(res, {"success": False, "failureReason": "QUOTA_EXHAUSTED"})

    def test_switch_platform_classes_defined(self) -> None:
        from custom_components.domolink_tado import switch as tado_switch

        self.assertTrue(hasattr(tado_switch, "DomolinkTadoZoneEarlyStartSwitch"))
        self.assertTrue(hasattr(tado_switch, "DomolinkTadoZoneOpenWindowDetectionSwitch"))
        self.assertTrue(hasattr(tado_switch, "DomolinkTadoMobileGeoTrackingSwitch"))
