/**
 * DomoLink-Tado — Panneau Tactile Haute Résolution & Lovelace Card (v1.1.3)
 * 
 * Nouveautés majeures :
 * 1. Gros curseur vertical blanc tactile qui glisse de haut en bas le long de la règle de 5° à 30°C.
 * 2. Bouton AUTHENTIFICATION bien visible dans le bandeau supérieur et dans l'onglet Paramètres.
 * 3. Icônes vectorielles Tado distinctes (tête VA, thermostat RU/ST, sonde SU, relais chaudière, bridge)
 *    fiablement associées à chaque équipement et pièce.
 * 4. Dégradé dynamique thermique du bas (température mesurée) vers le haut (température consigne).
 * 5. Zéro scintillement, gestion des étiquettes (tags) et carte Lovelace standard.
 */

/* =========================================================================
 * 🎨 INTERPOLATION COULEUR & DÉGRADÉS DYNAMIQUES
 * ========================================================================= */
function interpolateColor(t) {
  const val = parseFloat(t);
  if (isNaN(val)) return { r: 100, g: 116, b: 139 };
  const stops = [
    { temp: 10.0, r: 2, g: 132, b: 199 },   // #0284c7 (Bleu froid)
    { temp: 16.0, r: 5, g: 150, b: 105 },   // #059669 (Émeraude éco)
    { temp: 18.0, r: 22, g: 163, b: 74 },   // #16a34a (Vert doux)
    { temp: 19.5, r: 217, g: 119, b: 6 },   // #d97706 (Ambre confort)
    { temp: 21.5, r: 234, g: 88, b: 12 },   // #ea580c (Orange chaud)
    { temp: 24.0, r: 220, g: 38, b: 38 },   // #dc2626 (Rouge corail)
    { temp: 28.0, r: 153, g: 27, b: 27 }    // #991b1b (Crimson)
  ];
  if (val <= stops[0].temp) return { r: stops[0].r, g: stops[0].g, b: stops[0].b };
  if (val >= stops[stops.length - 1].temp) {
    const last = stops[stops.length - 1];
    return { r: last.r, g: last.g, b: last.b };
  }
  for (let i = 0; i < stops.length - 1; i++) {
    const s1 = stops[i];
    const s2 = stops[i + 1];
    if (val >= s1.temp && val <= s2.temp) {
      const factor = (val - s1.temp) / (s2.temp - s1.temp);
      return {
        r: Math.round(s1.r + (s2.r - s1.r) * factor),
        g: Math.round(s1.g + (s2.g - s1.g) * factor),
        b: Math.round(s1.b + (s2.b - s1.b) * factor),
      };
    }
  }
  return { r: 217, g: 119, b: 6 };
}

function cleanRoomName(rawName) {
  if (!rawName) return "";
  let name = String(rawName).replace(/^Tado\s+/i, "").trim();
  const words = name.split(/\s+/);
  if (words.length >= 2 && words.length % 2 === 0) {
    const half = words.length / 2;
    const firstHalf = words.slice(0, half).join(" ");
    const secondHalf = words.slice(half).join(" ");
    if (firstHalf.toLowerCase() === secondHalf.toLowerCase()) {
      return firstHalf;
    }
  }
  return name;
}

function getCardBackgroundStyle(zone) {
  const isOff = zone.state === "off";
  if (isOff) {
    return {
      background: "#192133",
      borderColor: "rgba(255, 255, 255, 0.08)",
      boxShadow: "0 6px 20px rgba(0, 0, 0, 0.25)",
      accentColor: "#64748b",
      glow: "rgba(100, 116, 139, 0.15)",
      rgb: "100, 116, 139",
    };
  }

  // Dégradé du bas vers le haut :
  // En bas : température actuelle mesurée
  // En haut : température cible
  const curColor = interpolateColor(zone.current_temp);
  const tgtColor = interpolateColor(zone.target_num);

  const bg = `linear-gradient(to top, rgba(${curColor.r}, ${curColor.g}, ${curColor.b}, 0.50) 0%, rgba(${tgtColor.r}, ${tgtColor.g}, ${tgtColor.b}, 0.60) 100%), #131928`;
  const border = `rgba(${tgtColor.r}, ${tgtColor.g}, ${tgtColor.b}, 0.55)`;
  const shadow = `0 10px 28px rgba(0, 0, 0, 0.4), 0 0 20px rgba(${tgtColor.r}, ${tgtColor.g}, ${tgtColor.b}, 0.22)`;
  const accent = `rgb(${tgtColor.r}, ${tgtColor.g}, ${tgtColor.b})`;
  const glow = `rgba(${tgtColor.r}, ${tgtColor.g}, ${tgtColor.b}, 0.5)`;

  return {
    background: bg,
    borderColor: border,
    boxShadow: shadow,
    accentColor: accent,
    glow: glow,
    rgb: `${tgtColor.r}, ${tgtColor.g}, ${tgtColor.b}`,
  };
}

/* =========================================================================
 * ⚙️ ICÔNES VECTORIELLES STYLISÉES DOMOLINK-TADO
 * ========================================================================= */
function getDeviceTypeCategory(deviceType = "") {
  const dt = String(deviceType).toUpperCase();
  if (dt.startsWith("VA")) return "VALVE";
  if (dt.startsWith("RU") || dt.startsWith("ST") || dt.includes("THERMO")) return "THERMOSTAT";
  if (dt.startsWith("SU") || dt.includes("SENSOR")) return "SENSOR";
  if (dt.startsWith("BU") || dt.startsWith("EK") || dt.startsWith("BR") || dt.includes("BOILER")) return "BOILER";
  if (dt.startsWith("GW") || dt.startsWith("IB") || dt.includes("BRIDGE")) return "BRIDGE";
  return "VALVE";
}

function getValveSvg(size = 38, color = "currentColor") {
  return `<svg width="${size}" height="${size}" viewBox="0 0 48 48" fill="none" xmlns="http://www.w3.org/2000/svg" class="tado-device-icon icon-valve">
    <!-- Tête thermostatique cylindrique Tado -->
    <rect x="14" y="11" width="27" height="26" rx="7" fill="${color}" fill-opacity="0.18" stroke="${color}" stroke-width="2.5"/>
    <path d="M7 15H14V33H7C5.89543 33 5 32.1046 5 31V17C5 15.8954 5.89543 15 7 15Z" fill="${color}" fill-opacity="0.38" stroke="${color}" stroke-width="2"/>
    <line x1="10.5" y1="17" x2="10.5" y2="31" stroke="${color}" stroke-width="1.5" stroke-dasharray="2 2"/>
    <rect x="22" y="17" width="13" height="14" rx="3" fill="#090d16" stroke="${color}" stroke-width="1.2"/>
    <circle cx="26" cy="22" r="1.2" fill="${color}"/>
    <circle cx="29" cy="22" r="1.2" fill="${color}"/>
    <circle cx="31" cy="22" r="1.2" fill="${color}"/>
    <circle cx="26" cy="26" r="1.2" fill="${color}"/>
    <circle cx="29" cy="26" r="1.2" fill="${color}"/>
    <circle cx="38" cy="24" r="2.5" fill="${color}"/>
  </svg>`;
}

function getThermostatSvg(size = 38, color = "currentColor") {
  return `<svg width="${size}" height="${size}" viewBox="0 0 48 48" fill="none" xmlns="http://www.w3.org/2000/svg" class="tado-device-icon icon-thermostat">
    <!-- Thermostat d'ambiance mural Tado carré galbé -->
    <rect x="7" y="7" width="34" height="34" rx="9" fill="${color}" fill-opacity="0.18" stroke="${color}" stroke-width="2.5"/>
    <circle cx="24" cy="23" r="11" fill="#090d16" stroke="${color}" stroke-width="2"/>
    <circle cx="24" cy="23" r="13" stroke="${color}" stroke-width="1" stroke-dasharray="2 2" opacity="0.65"/>
    <text x="24" y="27" font-size="9" font-family="-apple-system, sans-serif" font-weight="900" fill="${color}" text-anchor="middle">20°</text>
    <circle cx="24" cy="36" r="2" fill="${color}"/>
  </svg>`;
}

function getSensorSvg(size = 38, color = "currentColor") {
  return `<svg width="${size}" height="${size}" viewBox="0 0 48 48" fill="none" xmlns="http://www.w3.org/2000/svg" class="tado-device-icon icon-sensor">
    <!-- Sonde de température et humidité sans fil -->
    <rect x="10" y="10" width="28" height="28" rx="8" fill="${color}" fill-opacity="0.18" stroke="${color}" stroke-width="2.5"/>
    <line x1="17" y1="18" x2="31" y2="18" stroke="${color}" stroke-width="2" stroke-linecap="round"/>
    <line x1="17" y1="23" x2="31" y2="23" stroke="${color}" stroke-width="2" stroke-linecap="round"/>
    <line x1="17" y1="28" x2="26" y2="28" stroke="${color}" stroke-width="2" stroke-linecap="round"/>
    <circle cx="30" cy="28" r="1.5" fill="${color}"/>
  </svg>`;
}

function getBoilerSvg(size = 38, color = "currentColor") {
  return `<svg width="${size}" height="${size}" viewBox="0 0 48 48" fill="none" xmlns="http://www.w3.org/2000/svg" class="tado-device-icon icon-boiler">
    <!-- Boîtier relais chaudière / Extension Kit -->
    <rect x="8" y="8" width="32" height="32" rx="7" fill="${color}" fill-opacity="0.18" stroke="${color}" stroke-width="2.5"/>
    <path d="M24 13C24 13 28.5 18.5 28.5 22.5C28.5 25.5 26.5 28 23.5 28C20 28 17.5 25.5 17.5 22.5C17.5 18.5 22 15 22 15C22 15 21 19 23.5 20.5C26 22 24 13 24 13Z" fill="${color}" fill-opacity="0.85"/>
    <rect x="12" y="33" width="24" height="4" rx="2" fill="${color}" fill-opacity="0.4"/>
    <circle cx="16" cy="35" r="1" fill="#ffffff"/>
    <circle cx="24" cy="35" r="1" fill="#ffffff"/>
    <circle cx="32" cy="35" r="1" fill="#ffffff"/>
  </svg>`;
}

function getBridgeSvg(size = 38, color = "currentColor") {
  return `<svg width="${size}" height="${size}" viewBox="0 0 48 48" fill="none" xmlns="http://www.w3.org/2000/svg" class="tado-device-icon icon-bridge">
    <!-- Passerelle Internet Bridge -->
    <rect x="9" y="12" width="30" height="24" rx="7" fill="${color}" fill-opacity="0.18" stroke="${color}" stroke-width="2.5"/>
    <circle cx="17" cy="24" r="2.5" fill="${color}"/>
    <circle cx="24" cy="24" r="2.5" fill="${color}"/>
    <circle cx="31" cy="24" r="2.5" fill="${color}"/>
    <path d="M19 36H29V39H19V36Z" fill="${color}" fill-opacity="0.45"/>
  </svg>`;
}

function getDeviceSvg(deviceType = "VA", size = 38, color = "currentColor") {
  const cat = getDeviceTypeCategory(deviceType);
  if (cat === "THERMOSTAT") return getThermostatSvg(size, color);
  if (cat === "SENSOR") return getSensorSvg(size, color);
  if (cat === "BOILER") return getBoilerSvg(size, color);
  if (cat === "BRIDGE") return getBridgeSvg(size, color);
  return getValveSvg(size, color);
}

/* =========================================================================
 * 📱 COMPOSANT PRINCIPAL : DOMOLINK-TADO
 * ========================================================================= */
class DomolinkTadoPanel extends HTMLElement {
  constructor() {
    super();
    this._initialized = false;
    this._activeTab = "rooms";
    this._selectedLabel = "__ALL__";
    this._activeModalZoneId = null;
    this._activeModalZone = null;
    this._cursorDragActive = false;
    this._selectedDuration = "NEXT_TIME_BLOCK";
    this._cardsMap = new Map();
    this._sliderDebounceTimer = null;
    this._allLabels = new Set();
    this._settingsDraft = {};
    this._narrow = false;
    this._modalActiveTab = "control";
    this._scheduleDraft = null;
    this._scheduleSelectedDay = null;
    this._historyDate = new Date().toISOString().slice(0, 10);
    this._historyReport = null;
    this._snapshotRequested = false;
  }

  set narrow(v) {
    this._narrow = !!v;
    this._updateNarrowState();
  }

  get narrow() {
    return !!this._narrow;
  }

  _updateNarrowState() {
    this.classList.toggle("is-narrow", this._narrow);
    const container = this.querySelector(".tado-container");
    if (container) {
      container.classList.toggle("is-narrow", this._narrow);
    }
  }

  set panel(panel) {
    this._panel = panel;
  }

  set hass(hass) {
    this._hass = hass;
    if (!this._initialized) {
      this._initialized = true;
      this._renderLayout();
      this._updateNarrowState();
    }
    if (!this._snapshotRequested && hass && typeof hass.callWS === "function") {
      this._snapshotRequested = true;
      this._fetchDevSnapshotSilent();
    }
    this._updateData();
  }

  setConfig(config) {
    this._config = config || {};
  }

  getCardSize() {
    return 6;
  }

  connectedCallback() {
    if (this._hass && !this._initialized) {
      this._initialized = true;
      this._renderLayout();
      this._updateData();
    }
  }

  _extractData() {
    if (!this._hass) return { zones: [], allDevices: [], weather: {}, activeCount: 0, labels: [] };
    const states = this._hass.states;

    const climateKeys = Object.keys(states).filter((k) => {
      if (!k.startsWith("climate.")) return false;
      const entity = states[k];
      if (!entity) return false;
      const attrs = entity.attributes || {};
      if (attrs.restored) return false;
      // Unification des têtes : ne pas afficher les entités HomeKit brutes comme des tuiles autonomes en double
      if (k.startsWith("climate.tado_smart_radiator_thermostat_") || k.startsWith("climate.tado_smart_thermostat_")) {
        return false;
      }
      if (attrs.integration === "domolink_tado") return true;
      if (attrs.zone_id !== undefined && (typeof attrs.zone_id === "number" || /^\d+$/.test(String(attrs.zone_id)))) return true;
      return false;
    });

    const zones = [];
    const allDevices = [];
    let activeCount = 0;
    const labelsSet = new Set();
    const valveModes = {};

    for (const key of climateKeys) {
      const entity = states[key];
      if (!entity) continue;

      const attrs = entity.attributes || {};
      const zoneId = attrs.zone_id || key;
      const name = cleanRoomName(attrs.friendly_name) || key;
      const currentTemp = attrs.current_temperature != null ? parseFloat(attrs.current_temperature).toFixed(1) : "--";
      const targetTemp = attrs.temperature != null ? parseFloat(attrs.temperature).toFixed(1) : (entity.state === "off" ? "Off" : "--");
      const humidity = attrs.current_humidity != null ? `${attrs.current_humidity}%` : "--%";
      const heatingPower = attrs.heating_power_percentage != null ? Math.round(attrs.heating_power_percentage) : 0;
      const isHeating = heatingPower > 0 || attrs.hvac_action === "heating";
      if (isHeating) activeCount++;

      const isOverlay = attrs.is_overlay_active || entity.state === "heat";
      const openWindow = attrs.open_window_detected || false;
      const devices = attrs.devices || [];
      const childLocked = devices.some((d) => d.child_lock === true);
      const labels = Array.isArray(attrs.labels) ? attrs.labels : [];
      labels.forEach((l) => labelsSet.add(l));

      if (attrs.valve_calibration_modes && typeof attrs.valve_calibration_modes === "object") {
        Object.assign(valveModes, attrs.valve_calibration_modes);
      }

      const primaryDevice = devices[0] || {};
      const primaryDeviceType = attrs.device_type || primaryDevice.device_type || primaryDevice.type || primaryDevice.deviceType || (name.toLowerCase().includes("thermostat") ? "RU01" : "VA01");

      for (const d of devices) {
        allDevices.push({
          serial: d.serial || d.serial_number || d.serialNo || "N/A",
          device_type: d.device_type || d.type || d.deviceType || "VA01",
          current_firmware: d.current_firmware_version || d.firmware || "v98.1",
          battery_state: d.battery_state || d.battery || "NORMAL",
          battery_percentage: d.battery_percentage != null ? `${d.battery_percentage}%` : (d.battery_state === "NORMAL" || d.battery === "NORMAL" ? "100%" : "Faible"),
          connection_state: d.connection_state || "CONNECTED",
          zone_name: name,
          zone_id: zoneId,
          offset: d.offset != null ? parseFloat(d.offset) : 0.0,
          raw_inside_temperature: attrs.raw_inside_temperature,
        });
      }

      // Statut de connexion unifié : Local (vert), Cloud (jaune), Hors ligne (gris)
      const isEntityOffline = entity.state === "unavailable" || entity.state === "unknown";
      let controlStatus = "cloud";
      if (isEntityOffline) {
        controlStatus = "offline";
      } else {
        const hasLocal = attrs.is_local === true ||
                         attrs.control_source === "local" ||
                         (attrs.local_entity && states[attrs.local_entity] && states[attrs.local_entity].state !== "unavailable" && states[attrs.local_entity].state !== "unknown") ||
                         (this._devSnapshot?.local_bridge?.zones_mapped && this._devSnapshot.local_bridge.zones_mapped[String(zoneId)]);
        controlStatus = hasLocal ? "local" : "cloud";
      }

      let controlTooltip = "Accès Cloud Tado (API distante)";
      if (controlStatus === "local") {
        controlTooltip = "Accès Local LAN (HomeKit Bridge - 0 jeton Cloud)";
      } else if (controlStatus === "offline") {
        controlTooltip = "Tête / Zone hors ligne ou indisponible";
      }

      const snapZone = (this._devSnapshot?.zones || []).find((sz) => String(sz.zone_id) === String(zoneId) || String(sz.id) === String(zoneId));
      const snapAirZone = this._devSnapshot?.air_comfort?.zones?.[String(zoneId)] ||
                          (Array.isArray(this._devSnapshot?.air_comfort?.roomComfort)
                            ? this._devSnapshot.air_comfort.roomComfort.find((r) => String(r.roomId) === String(zoneId))
                            : null) ||
                          snapZone?.air_comfort || null;
      const airComfort = attrs.air_comfort || snapAirZone || null;
      const earlyStart = attrs.early_start_enabled != null ? !!attrs.early_start_enabled : (attrs.early_start != null ? !!attrs.early_start : !!(snapZone?.early_start_enabled ?? snapZone?.early_start));
      const awayTemp = attrs.away_temp ?? attrs.away_temperature ?? snapZone?.away_temp ?? 16.0;
      const openWindowEnabled = attrs.open_window_enabled != null ? !!attrs.open_window_enabled : (snapZone?.open_window_enabled != null ? !!snapZone.open_window_enabled : true);
      const openWindowTimeout = attrs.open_window_timeout ?? snapZone?.open_window_timeout ?? 15;
      const defaultOverlay = attrs.default_overlay || snapZone?.default_overlay || { type: attrs.default_overlay_type || "NEXT_TIME_BLOCK", duration_seconds: attrs.default_overlay_duration || 1800 };
      const measuringDevice = attrs.measuring_device || attrs.measuring_device_serial || snapZone?.measuring_device || (devices[0]?.serial || devices[0]?.serial_number || "");

      zones.push({
        entity_id: key,
        zone_id: zoneId,
        name: name,
        control_status: controlStatus,
        control_tooltip: controlTooltip,
        is_local: controlStatus === "local",
        local_entity: attrs.local_entity || null,
        state: entity.state,
        current_temp: currentTemp,
        target_temp: targetTemp,
        target_num: parseFloat(attrs.temperature) || 20.0,
        humidity: humidity,
        heating_power: heatingPower,
        is_heating: isHeating,
        is_overlay: isOverlay,
        open_window: openWindow,
        child_locked: childLocked,
        labels: labels,
        temp_sensors: Array.isArray(attrs.zone_temp_sensors)
          ? attrs.zone_temp_sensors
          : (attrs.zone_temp_sensors ? [attrs.zone_temp_sensors] : []),
        raw_inside_temp: attrs.raw_inside_temperature,
        devices: devices,
        primary_device_type: primaryDeviceType,
        min_temp: attrs.min_temp != null ? parseFloat(attrs.min_temp) : 5.0,
        max_temp: attrs.max_temp != null ? parseFloat(attrs.max_temp) : (attrs.is_ac ? 30.0 : 25.0),
        is_ac: !!attrs.is_ac,
        air_comfort: airComfort,
        early_start: earlyStart,
        away_temp: awayTemp,
        open_window_enabled: openWindowEnabled,
        open_window_timeout: openWindowTimeout,
        default_overlay: defaultOverlay,
        measuring_device: measuringDevice,
      });
    }

    let outdoorTemp = "--°";
    for (const key of climateKeys) {
      const attrs = states[key]?.attributes;
      if (attrs?.outdoor_temperature != null && !isNaN(attrs.outdoor_temperature)) {
        outdoorTemp = `${parseFloat(attrs.outdoor_temperature).toFixed(1)}°`;
        break;
      }
    }
    if (outdoorTemp === "--°") {
      const outdoorSensor = Object.keys(states).find(
        (k) =>
          k.startsWith("sensor.") &&
          (k.includes("outdoor_temp") ||
            k.includes("temperature_exterieure") ||
            k.includes("tado_outdoor") ||
            k.includes("outdoor_temperature") ||
            (k.includes("tado") && (k.includes("exterieure") || k.includes("outdoor") || k.includes("ext"))))
      );
      const outdoorVal = outdoorSensor && states[outdoorSensor]?.state;
      if (outdoorVal && outdoorVal !== "unavailable" && outdoorVal !== "unknown" && !isNaN(outdoorVal)) {
        outdoorTemp = `${parseFloat(outdoorVal).toFixed(1)}°`;
      }
    }

    // Extraction télémétrie Quota & Requêtes API Tado
    let rateLimit = null;
    for (const key of climateKeys) {
      const entity = states[key];
      if (entity?.attributes?.rate_limit && (entity.attributes.rate_limit.limit != null || entity.attributes.rate_limit.remaining != null || entity.attributes.rate_limit.used != null)) {
        rateLimit = entity.attributes.rate_limit;
        break;
      }
    }

    if (!rateLimit) {
      const remKey = Object.keys(states).find(
        (k) => k.startsWith("sensor.") && k.includes("tado") && (k.includes("quota_remaining") || k.includes("restant"))
      );
      const limKey = Object.keys(states).find(
        (k) => k.startsWith("sensor.") && k.includes("tado") && (k.includes("quota_limit") || k.includes("plafond"))
      );
      const usedKey = Object.keys(states).find(
        (k) => k.startsWith("sensor.") && k.includes("tado") && (k.includes("quota_used") || k.includes("utilisees"))
      );

      const remVal = remKey && !isNaN(parseInt(states[remKey]?.state, 10)) ? parseInt(states[remKey].state, 10) : null;
      const limVal = limKey && !isNaN(parseInt(states[limKey]?.state, 10)) ? parseInt(states[limKey].state, 10) : null;
      const usedVal = usedKey && !isNaN(parseInt(states[usedKey]?.state, 10)) ? parseInt(states[usedKey].state, 10) : null;

      if (remVal !== null || limVal !== null || usedVal !== null) {
        rateLimit = {
          limit: limVal,
          remaining: remVal,
          used: usedVal,
          reset_seconds: remKey ? states[remKey]?.attributes?.reset_seconds : null,
        };
      }
    }

    const limitNum = rateLimit?.limit ?? 1000;
    const remainingNum = rateLimit?.remaining != null ? Number(rateLimit.remaining) : null;
    let usedNum = rateLimit?.used != null ? Number(rateLimit.used) : null;
    if (usedNum === null && remainingNum !== null && limitNum !== null) {
      usedNum = Math.max(0, limitNum - remainingNum);
    }

    this._allLabels = labelsSet;

    return {
      zones: zones,
      allDevices: allDevices,
      outdoor_temp: outdoorTemp,
      active_count: activeCount,
      labels: Array.from(labelsSet),
      valveModes: valveModes,
      rate_limit: {
        limit: limitNum,
        remaining: remainingNum,
        used: usedNum,
        reset_seconds: rateLimit?.reset_seconds,
      },
    };
  }

  _getTempColor(targetNum, state) {
    if (state === "off" || targetNum === null || isNaN(targetNum)) {
      return {
        bg: "#1e293b",
        accent: "#64748b",
        glow: "rgba(100, 116, 139, 0.3)",
      };
    }
    const c = interpolateColor(targetNum);
    return {
      bg: `rgb(${Math.max(0, c.r - 25)}, ${Math.max(0, c.g - 25)}, ${Math.max(0, c.b - 25)})`,
      accent: `rgb(${c.r}, ${c.g}, ${c.b})`,
      glow: `rgba(${c.r}, ${c.g}, ${c.b}, 0.5)`,
    };
  }

  _renderLayout() {
    this.innerHTML = `
      <style>
        :host {
          display: block;
          min-height: 100vh;
          width: 100%;
          background-color: #0b0f19;
          color: #ffffff;
          font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
          overflow-y: auto;
          box-sizing: border-box;
        }

        .tado-container {
          max-width: 1560px;
          margin: 0 auto;
          padding: 24px 28px 60px 28px;
        }

        /* ── Top Bar & Navigation Tabs ── */
        .tado-header {
          display: flex;
          align-items: center;
          justify-content: space-between;
          flex-wrap: wrap;
          gap: 16px;
          margin-bottom: 24px;
        }

        .tado-title-group {
          display: flex;
          align-items: center;
          gap: 14px;
        }

        .tado-app-icon {
          width: 44px;
          height: 44px;
          border-radius: 12px;
          background: linear-gradient(135deg, #0284c7, #2563eb);
          display: flex;
          align-items: center;
          justify-content: center;
          font-size: 22px;
          box-shadow: 0 4px 14px rgba(37, 99, 235, 0.4);
        }

        .domolink-tado-title {
          font-size: 24px;
          font-weight: 800;
          letter-spacing: -0.5px;
          margin: 0;
          cursor: pointer;
          user-select: none;
          display: flex;
          align-items: center;
          gap: 10px;
        }

        .tado-badge-pill {
          font-size: 11px;
          font-weight: 700;
          text-transform: uppercase;
          background: rgba(56, 189, 248, 0.15);
          color: #38bdf8;
          padding: 4px 10px;
          border-radius: 20px;
          border: 1px solid rgba(56, 189, 248, 0.3);
          letter-spacing: 0.5px;
        }

        .tado-nav-tabs {
          display: flex;
          background: rgba(255, 255, 255, 0.06);
          border-radius: 14px;
          padding: 4px;
          gap: 4px;
          border: 1px solid rgba(255, 255, 255, 0.08);
        }

        .nav-tab-btn {
          background: transparent;
          border: none;
          color: #94a3b8;
          font-size: 13px;
          font-weight: 700;
          padding: 8px 18px;
          border-radius: 10px;
          cursor: pointer;
          transition: all 0.2s ease;
          display: flex;
          align-items: center;
          gap: 8px;
        }

        .nav-tab-btn:hover {
          color: #ffffff;
          background: rgba(255, 255, 255, 0.06);
        }

        .nav-tab-btn.active {
          background: #0284c7;
          color: #ffffff;
          box-shadow: 0 2px 10px rgba(2, 132, 199, 0.4);
        }

        /* Bouton Statut Connexion / Authentification Principal */
        .header-auth-btn {
          background: rgba(34, 197, 94, 0.15);
          border: 1px solid rgba(34, 197, 94, 0.4);
          color: #4ade80;
          font-size: 12px;
          font-weight: 800;
          padding: 8px 16px;
          border-radius: 12px;
          cursor: pointer;
          transition: all 0.2s ease;
          display: flex;
          align-items: center;
          gap: 6px;
          user-select: none;
        }

        .header-auth-btn:hover {
          background: rgba(34, 197, 94, 0.25);
          color: #86efac;
          box-shadow: 0 0 14px rgba(34, 197, 94, 0.4);
          transform: translateY(-1px);
        }

        .header-auth-btn.auth-warning {
          background: rgba(245, 158, 11, 0.15);
          border: 1px solid rgba(245, 158, 11, 0.4);
          color: #f59e0b;
        }

        .header-auth-btn.auth-warning:hover {
          background: rgba(245, 158, 11, 0.3);
          color: #fbbf24;
          box-shadow: 0 0 14px rgba(245, 158, 11, 0.4);
        }

        .header-stats-group {
          display: flex;
          align-items: center;
          gap: 10px;
        }

        .header-stat-badge {
          background: #192038;
          border: 1px solid rgba(255, 255, 255, 0.08);
          border-radius: 12px;
          padding: 6px 14px;
          font-size: 13px;
          font-weight: 700;
          color: #ffffff;
          display: flex;
          align-items: center;
          gap: 6px;
        }

        #apiQuotaBadge {
          cursor: pointer;
          transition: all 0.2s ease;
          background: rgba(14, 165, 233, 0.12);
          border: 1px solid rgba(14, 165, 233, 0.25);
        }

        #apiQuotaBadge:hover {
          background: rgba(14, 165, 233, 0.22);
          transform: translateY(-1px);
        }

        /* ── Quota & API Telemetry Card ── */
        .quota-stats-grid {
          display: grid;
          grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
          gap: 14px;
          margin-top: 16px;
          margin-bottom: 16px;
        }

        .quota-stat-box {
          background: rgba(0, 0, 0, 0.25);
          border: 1px solid rgba(255, 255, 255, 0.08);
          border-radius: 16px;
          padding: 14px 16px;
          display: flex;
          flex-direction: column;
          align-items: flex-start;
          box-sizing: border-box;
        }

        .quota-stat-label {
          font-size: 11px;
          font-weight: 700;
          text-transform: uppercase;
          letter-spacing: 0.5px;
          color: #94a3b8;
          margin-bottom: 4px;
        }

        .quota-stat-value {
          font-size: 26px;
          font-weight: 800;
          color: #ffffff;
          letter-spacing: -0.5px;
        }

        .quota-stat-sub {
          font-size: 11px;
          color: #64748b;
          margin-top: 2px;
        }

        .quota-progress-container {
          background: rgba(0, 0, 0, 0.2);
          border: 1px solid rgba(255, 255, 255, 0.06);
          border-radius: 14px;
          padding: 12px 16px;
        }

        .quota-progress-bar-bg {
          width: 100%;
          height: 10px;
          background: rgba(255, 255, 255, 0.08);
          border-radius: 10px;
          overflow: hidden;
          margin-bottom: 8px;
        }

        .quota-progress-bar-fill {
          height: 100%;
          background: linear-gradient(90deg, #10b981, #06b6d4);
          border-radius: 10px;
          transition: width 0.4s ease, background 0.4s ease;
        }

        .quota-progress-labels {
          display: flex;
          justify-content: space-between;
          align-items: center;
          font-size: 12px;
          color: #94a3b8;
          font-weight: 600;
        }

        /* ── Label Filters Bar ── */
        .labels-filter-bar {
          display: flex;
          align-items: center;
          gap: 8px;
          overflow-x: auto;
          padding-bottom: 16px;
          margin-bottom: 8px;
          scrollbar-width: thin;
        }

        .label-chip {
          background: rgba(255, 255, 255, 0.06);
          border: 1px solid rgba(255, 255, 255, 0.1);
          color: #94a3b8;
          padding: 6px 14px;
          border-radius: 20px;
          font-size: 12px;
          font-weight: 700;
          cursor: pointer;
          white-space: nowrap;
          transition: all 0.2s ease;
          user-select: none;
        }

        .label-chip:hover {
          background: rgba(255, 255, 255, 0.12);
          color: #ffffff;
        }

        .label-chip.active {
          background: #38bdf8;
          color: #0b0f19;
          border-color: #38bdf8;
          box-shadow: 0 2px 12px rgba(56, 189, 248, 0.4);
        }

        /* ── Views (Rooms vs Settings) ── */
        .tab-view {
          display: none;
        }
        .tab-view.active-view {
          display: block;
        }

        /* ── Main Grid ── */
        .tado-dashboard-grid {
          display: grid;
          grid-template-columns: repeat(auto-fill, minmax(285px, 1fr));
          gap: 20px;
        }

        /* ── 4-Quadrant Quick Tile ── */
        .global-control-tile {
          background: #192038;
          border-radius: 24px;
          display: grid;
          grid-template-columns: 1fr 1fr;
          grid-template-rows: 1fr 1fr;
          min-height: 220px;
          overflow: hidden;
          box-shadow: 0 8px 24px rgba(0, 0, 0, 0.35);
          border: 1px solid rgba(255, 255, 255, 0.06);
        }

        .quadrant-btn {
          display: flex;
          flex-direction: column;
          align-items: center;
          justify-content: center;
          gap: 8px;
          background: transparent;
          border: none;
          color: #ffffff;
          font-size: 12px;
          font-weight: 800;
          letter-spacing: 0.5px;
          cursor: pointer;
          transition: all 0.2s ease;
          user-select: none;
        }

        .quadrant-btn:hover {
          background: rgba(255, 255, 255, 0.08);
        }

        .quadrant-btn:active {
          transform: scale(0.96);
        }

        .quadrant-btn svg, .quadrant-btn span.q-icon {
          font-size: 24px;
        }

        .quad-off { border-right: 1px solid rgba(255, 255, 255, 0.08); border-bottom: 1px solid rgba(255, 255, 255, 0.08); }
        .quad-boost { border-bottom: 1px solid rgba(255, 255, 255, 0.08); }
        .quad-eco { border-right: 1px solid rgba(255, 255, 255, 0.08); }

        /* ── Breathing Pulse Animation for Active Heating ── */
        @keyframes tado-breathe {
          0%, 100% {
            box-shadow: 0 8px 24px rgba(0, 0, 0, 0.4), 0 0 10px var(--pulse-color);
            border-color: rgba(var(--pulse-rgb), 0.45);
          }
          50% {
            box-shadow: 0 12px 34px rgba(0, 0, 0, 0.55), 0 0 24px var(--pulse-color);
            border-color: rgba(var(--pulse-rgb), 0.95);
          }
        }

        /* ── Room Cards ── */
        .room-card {
          background: #1a2236;
          border-radius: 24px;
          padding: 18px;
          position: relative;
          min-height: 220px;
          display: flex;
          flex-direction: column;
          justify-content: space-between;
          cursor: pointer;
          user-select: none;
          box-sizing: border-box;
          contain: layout style;
          will-change: transform, box-shadow, background;
          backface-visibility: hidden;
          transform: translateZ(0);
          transition: transform 0.22s cubic-bezier(0.16, 1, 0.3, 1), box-shadow 0.25s ease, border-color 0.25s ease, background 0.5s ease;
          border: 1px solid rgba(255, 255, 255, 0.08);
        }

        .room-card.heating-pulse {
          animation: tado-breathe 3.2s ease-in-out infinite;
        }

        .room-card:hover {
          transform: translateY(-4px) translateZ(0);
          box-shadow: 0 14px 34px rgba(0, 0, 0, 0.5) !important;
        }

        .room-card-header {
          display: flex;
          justify-content: space-between;
          align-items: center;
        }

        .room-card-header-left {
          display: flex;
          align-items: center;
          gap: 8px;
        }

        .control-status-dot {
          width: 10px;
          height: 10px;
          border-radius: 50%;
          display: inline-block;
          flex-shrink: 0;
          transition: background-color 0.3s ease, box-shadow 0.3s ease;
        }

        .control-status-dot.dot-local {
          background-color: #22c55e;
          box-shadow: 0 0 8px rgba(34, 197, 94, 0.75);
        }

        .control-status-dot.dot-cloud {
          background-color: #eab308;
          box-shadow: 0 0 8px rgba(234, 179, 8, 0.75);
        }

        .control-status-dot.dot-offline {
          background-color: #94a3b8;
          box-shadow: 0 0 4px rgba(148, 163, 184, 0.4);
        }

        .current-temp-label {
          font-size: 17px;
          font-weight: 800;
          color: rgba(255, 255, 255, 0.9);
          letter-spacing: -0.3px;
        }

        .room-indicators {
          display: flex;
          align-items: center;
          gap: 5px;
        }

        .indicator-badge {
          font-size: 11px;
          font-weight: 700;
          padding: 3px 7px;
          border-radius: 6px;
          background: rgba(255, 255, 255, 0.08);
          color: rgba(255, 255, 255, 0.7);
        }

        .indicator-badge.flame {
          background: rgba(239, 68, 68, 0.25);
          color: #ef4444;
          border: 1px solid rgba(239, 68, 68, 0.4);
        }

        .indicator-badge.window {
          background: rgba(56, 189, 248, 0.25);
          color: #38bdf8;
          border: 1px solid rgba(56, 189, 248, 0.4);
        }

        /* ── Center Dial with Stylized Device Icon ── */
        .room-dial-wrapper {
          display: flex;
          flex-direction: column;
          align-items: center;
          justify-content: center;
          margin: 6px 0;
          position: relative;
        }

        .room-ring {
          width: 84px;
          height: 84px;
          border-radius: 50%;
          border: 5px solid rgba(255, 255, 255, 0.1);
          position: relative;
          display: flex;
          align-items: center;
          justify-content: center;
          transition: border-color 0.3s ease, box-shadow 0.3s ease;
        }

        .room-ring.active-heat {
          border-color: #f59e0b;
          box-shadow: 0 0 18px rgba(245, 158, 11, 0.4);
        }

        .room-name {
          font-size: 16px;
          font-weight: 800;
          margin-top: 8px;
          text-align: center;
          color: #ffffff;
        }

        .room-labels-container {
          display: flex;
          gap: 4px;
          flex-wrap: wrap;
          justify-content: center;
          margin-top: 4px;
        }

        .room-mini-label {
          font-size: 9px;
          font-weight: 700;
          background: rgba(255, 255, 255, 0.1);
          color: #cbd5e1;
          padding: 1px 6px;
          border-radius: 4px;
          text-transform: uppercase;
        }

        .room-quick-adjust {
          display: flex;
          align-items: center;
          justify-content: center;
          gap: 8px;
          margin-top: 6px;
        }

        .quick-step-btn {
          width: 26px;
          height: 26px;
          border-radius: 50%;
          background: rgba(255, 255, 255, 0.12);
          border: 1px solid rgba(255, 255, 255, 0.15);
          color: #ffffff;
          font-size: 16px;
          font-weight: 800;
          display: flex;
          align-items: center;
          justify-content: center;
          cursor: pointer;
          transition: all 0.15s ease;
        }

        .quick-step-btn:hover {
          background: #0284c7;
          border-color: #0284c7;
          transform: scale(1.12);
        }

        .quick-target-val {
          font-size: 13px;
          font-weight: 700;
          color: rgba(255, 255, 255, 0.7);
          min-width: 50px;
          text-align: center;
        }

        .room-card-actions {
          display: flex;
          align-items: center;
          justify-content: center;
          gap: 12px;
          margin-top: 8px;
        }

        .room-action-btn {
          width: 32px;
          height: 32px;
          border-radius: 50%;
          background: rgba(255, 255, 255, 0.08);
          border: none;
          color: rgba(255, 255, 255, 0.7);
          display: flex;
          align-items: center;
          justify-content: center;
          cursor: pointer;
          transition: all 0.2s ease;
          font-size: 14px;
        }

        .room-action-btn:hover {
          background: rgba(255, 255, 255, 0.2);
          color: #ffffff;
          transform: scale(1.1);
        }

        /* ── MODALE DETAIL PIÈCE ── */
        .modal-overlay {
          position: fixed;
          top: 0;
          left: 0;
          width: 100vw;
          height: 100vh;
          background: rgba(0, 0, 0, 0.75);
          backdrop-filter: blur(10px);
          z-index: 10000;
          display: flex;
          align-items: center;
          justify-content: center;
          opacity: 0;
          pointer-events: none;
          visibility: hidden;
          transition: opacity 0.25s ease, visibility 0.25s ease;
        }

        .modal-overlay.open {
          opacity: 1;
          pointer-events: auto;
          visibility: visible;
        }

        .modal-card {
          width: 92%;
          max-width: 460px;
          height: 94vh;
          max-height: 900px;
          border-radius: 40px;
          padding: 22px 24px 26px 24px;
          box-sizing: border-box;
          display: flex;
          flex-direction: column;
          justify-content: space-between;
          position: relative;
          box-shadow: 0 25px 60px rgba(0, 0, 0, 0.6);
          transition: background-color 0.4s ease;
          overflow-y: auto;
          scrollbar-width: none;
        }

        .modal-card::-webkit-scrollbar {
          display: none;
        }

        .modal-close-btn {
          width: 40px;
          height: 40px;
          border-radius: 14px;
          background: rgba(255, 255, 255, 0.2);
          border: none;
          color: #ffffff;
          display: flex;
          align-items: center;
          justify-content: center;
          font-size: 18px;
          cursor: pointer;
          transition: all 0.2s ease;
          position: absolute;
          top: 20px;
          left: 20px;
          z-index: 20;
        }

        .modal-close-btn:hover {
          background: rgba(255, 255, 255, 0.35);
          transform: scale(1.06);
        }

        .modal-header-text {
          text-align: center;
          margin-top: 4px;
        }

        .modal-room-title {
          font-size: 24px;
          font-weight: 800;
          color: #ffffff;
          margin: 0;
        }

        .modal-room-subtitle {
          font-size: 11px;
          font-weight: 800;
          letter-spacing: 2px;
          text-transform: uppercase;
          color: rgba(255, 255, 255, 0.75);
          margin-top: 4px;
          display: flex;
          align-items: center;
          justify-content: center;
          gap: 6px;
        }

        .modal-capsules-grid {
          display: grid;
          grid-template-columns: 1fr 1fr;
          gap: 12px;
          margin-top: 14px;
        }

        .stat-capsule {
          background: rgba(0, 0, 0, 0.18);
          border-radius: 20px;
          padding: 12px 10px;
          text-align: center;
          border: 1px solid rgba(255, 255, 255, 0.08);
        }

        .stat-capsule-label {
          font-size: 9px;
          font-weight: 800;
          letter-spacing: 1.5px;
          text-transform: uppercase;
          color: rgba(255, 255, 255, 0.65);
        }

        .stat-capsule-val {
          font-size: 24px;
          font-weight: 800;
          color: #ffffff;
          margin-top: 2px;
        }

        .modal-sparkline-card {
          background: rgba(0, 0, 0, 0.16);
          border-radius: 18px;
          padding: 10px 14px;
          margin-top: 10px;
          border: 1px solid rgba(255, 255, 255, 0.06);
        }

        .sparkline-header {
          display: flex;
          justify-content: space-between;
          font-size: 10px;
          font-weight: 800;
          letter-spacing: 1px;
          color: rgba(255, 255, 255, 0.6);
          margin-bottom: 4px;
        }

        .sparkline-svg {
          width: 100%;
          height: 38px;
          overflow: visible;
        }

        /* ── RÉGLE ET GROS BOUTON CURSEUR VERTICAL SLIDER ── */
        .thermostat-vertical-card {
          background: rgba(0, 0, 0, 0.14);
          border-radius: 32px;
          padding: 16px 14px;
          margin: 10px 0;
          position: relative;
          border: 1px solid rgba(255, 255, 255, 0.1);
          height: 360px;
          min-height: 360px;
          box-sizing: border-box;
          overflow: hidden;
          user-select: none;
          touch-action: none;
        }

        .scale-markers {
          width: calc(100% - 32px);
          height: calc(100% - 40px);
          display: flex;
          flex-direction: column;
          justify-content: space-between;
          position: absolute;
          top: 20px;
          left: 16px;
          pointer-events: none;
          box-sizing: border-box;
          opacity: 0.35;
          z-index: 1;
        }

        .modal-overlay.open .scale-markers,
        .modal-overlay.open .scale-line {
          pointer-events: auto;
        }

        .scale-line {
          display: flex;
          align-items: center;
          gap: 10px;
          font-size: 11px;
          font-weight: 700;
          cursor: pointer;
          padding: 4px 0;
        }

        .scale-line:hover {
          opacity: 1;
          color: #38bdf8;
        }

        .scale-line::after {
          content: "";
          flex: 1;
          height: 1px;
          background: rgba(255, 255, 255, 0.35);
        }

        /* Le gros curseur blanc qui monte et qui descend */
        .thermostat-sliding-cursor {
          background: #ffffff;
          border-radius: 28px;
          width: calc(100% - 36px);
          height: 140px;
          position: absolute;
          left: 18px;
          top: 110px;
          padding: 12px 16px;
          box-sizing: border-box;
          text-align: center;
          box-shadow: 0 14px 35px rgba(0, 0, 0, 0.35), 0 0 25px rgba(255, 255, 255, 0.25);
          color: #000000;
          z-index: 10;
          cursor: grab;
          user-select: none;
          touch-action: none;
          display: flex;
          flex-direction: column;
          align-items: center;
          justify-content: space-between;
          transition: transform 0.15s ease, box-shadow 0.2s ease;
          will-change: top;
        }

        .thermostat-sliding-cursor:active {
          cursor: grabbing;
          transform: scale(1.02);
          box-shadow: 0 20px 45px rgba(0, 0, 0, 0.5), 0 0 30px rgba(255, 255, 255, 0.35);
        }

        .slider-pill-bar {
          width: 44px;
          height: 5px;
          background: #cbd5e1;
          border-radius: 10px;
          margin: 0 auto 4px auto;
        }

        .target-temp-big {
          font-size: 50px;
          font-weight: 900;
          color: #000000;
          letter-spacing: -2px;
          line-height: 1;
        }

        .target-consigne-label {
          font-size: 10px;
          font-weight: 800;
          letter-spacing: 2px;
          text-transform: uppercase;
          color: #64748b;
        }

        .cursor-step-row {
          display: flex;
          align-items: center;
          justify-content: center;
          gap: 16px;
          margin-top: 2px;
        }

        .cursor-step-btn {
          width: 26px;
          height: 26px;
          border-radius: 50%;
          background: #f1f5f9;
          border: 1px solid #cbd5e1;
          color: #0f172a;
          font-size: 16px;
          font-weight: 800;
          display: flex;
          align-items: center;
          justify-content: center;
          cursor: pointer;
          transition: all 0.15s ease;
        }

        .cursor-step-btn:hover {
          background: #0284c7;
          color: #ffffff;
          border-color: #0284c7;
        }

        /* Overlay Duration Selector Pills */
        .duration-selector-row {
          display: flex;
          gap: 6px;
          justify-content: center;
          flex-wrap: wrap;
          margin: 6px 0;
        }

        .duration-pill {
          background: rgba(255, 255, 255, 0.08);
          border: 1px solid rgba(255, 255, 255, 0.12);
          color: rgba(255, 255, 255, 0.7);
          padding: 4px 10px;
          border-radius: 12px;
          font-size: 10px;
          font-weight: 700;
          cursor: pointer;
          transition: all 0.15s ease;
        }

        .duration-pill:hover {
          background: rgba(255, 255, 255, 0.18);
          color: #ffffff;
        }

        .duration-pill.active {
          background: #0284c7;
          border-color: #0284c7;
          color: #ffffff;
          box-shadow: 0 2px 8px rgba(2, 132, 199, 0.4);
        }

        .mode-controls-capsule {
          background: rgba(0, 0, 0, 0.16);
          border-radius: 24px;
          padding: 6px 10px;
          display: flex;
          align-items: center;
          justify-content: space-around;
          border: 1px solid rgba(255, 255, 255, 0.08);
          margin-top: 6px;
        }

        .mode-btn {
          display: flex;
          flex-direction: column;
          align-items: center;
          justify-content: center;
          gap: 3px;
          background: transparent;
          border: none;
          color: rgba(255, 255, 255, 0.7);
          font-size: 10px;
          font-weight: 800;
          letter-spacing: 1px;
          text-transform: uppercase;
          padding: 6px 14px;
          border-radius: 16px;
          cursor: pointer;
          transition: all 0.2s ease;
        }

        .mode-btn.active {
          background: rgba(255, 255, 255, 0.25);
          color: #ffffff;
        }

        .modal-bottom-pills {
          display: grid;
          grid-template-columns: 1fr 1fr;
          gap: 12px;
          margin-top: 8px;
        }

        .footer-pill {
          background: rgba(0, 0, 0, 0.16);
          border-radius: 20px;
          padding: 10px 14px;
          display: flex;
          align-items: center;
          gap: 10px;
          border: 1px solid rgba(255, 255, 255, 0.08);
          color: #ffffff;
          cursor: pointer;
          user-select: none;
          transition: all 0.2s ease;
        }

        .footer-pill:hover {
          background: rgba(255, 255, 255, 0.15);
        }

        .footer-pill.active-pill {
          background: rgba(245, 158, 11, 0.35);
          border-color: #f59e0b;
        }

        .footer-pill-icon {
          font-size: 18px;
        }

        .footer-pill-text {
          display: flex;
          flex-direction: column;
        }

        .footer-pill-label {
          font-size: 8px;
          font-weight: 800;
          letter-spacing: 1.5px;
          text-transform: uppercase;
          color: rgba(255, 255, 255, 0.65);
        }

        .footer-pill-val {
          font-size: 13px;
          font-weight: 800;
        }

        /* ── SETTINGS VIEW STYLES ── */
        .settings-view-container {
          display: flex;
          flex-direction: column;
          gap: 24px;
        }

        .settings-card {
          background: #192038;
          border-radius: 24px;
          padding: 24px 28px;
          border: 1px solid rgba(255, 255, 255, 0.08);
          box-shadow: 0 8px 24px rgba(0, 0, 0, 0.3);
        }

        .settings-card-header {
          display: flex;
          align-items: center;
          justify-content: space-between;
          margin-bottom: 20px;
          border-bottom: 1px solid rgba(255, 255, 255, 0.08);
          padding-bottom: 14px;
        }

        .settings-card-title {
          font-size: 18px;
          font-weight: 800;
          display: flex;
          align-items: center;
          gap: 10px;
          margin: 0;
        }

        .settings-card-desc {
          font-size: 13px;
          color: #94a3b8;
          margin: 4px 0 0 0;
        }

        .settings-grid-form {
          display: grid;
          grid-template-columns: repeat(auto-fit, minmax(320px, 1fr));
          gap: 20px;
        }

        .form-group {
          display: flex;
          flex-direction: column;
          gap: 6px;
        }

        .form-label {
          font-size: 13px;
          font-weight: 700;
          color: #e2e8f0;
        }

        .form-desc {
          font-size: 11px;
          color: #94a3b8;
        }

        .form-input, .form-select {
          background: #0f172a;
          border: 1px solid rgba(255, 255, 255, 0.15);
          border-radius: 12px;
          padding: 10px 14px;
          color: #ffffff;
          font-size: 13px;
          outline: none;
        }

        .form-toggle-row {
          display: flex;
          align-items: center;
          justify-content: space-between;
          padding: 10px 0;
        }

        .switch {
          position: relative;
          display: inline-block;
          width: 46px;
          height: 26px;
        }

        .switch input {
          opacity: 0;
          width: 0;
          height: 0;
        }

        .slider-round {
          position: absolute;
          cursor: pointer;
          top: 0; left: 0; right: 0; bottom: 0;
          background-color: #334155;
          transition: 0.3s;
          border-radius: 34px;
        }

        .slider-round:before {
          position: absolute;
          content: "";
          height: 20px;
          width: 20px;
          left: 3px;
          bottom: 3px;
          background-color: white;
          transition: 0.3s;
          border-radius: 50%;
        }

        input:checked + .slider-round {
          background-color: #0284c7;
        }

        input:checked + .slider-round:before {
          transform: translateX(20px);
        }

        .room-labels-list {
          display: flex;
          flex-direction: column;
          gap: 12px;
        }

        .room-label-item {
          display: grid;
          grid-template-columns: 240px 1fr 1.6fr;
          align-items: start;
          background: #0f172a;
          border-radius: 14px;
          padding: 16px 20px;
          border: 1px solid rgba(255, 255, 255, 0.08);
          gap: 24px;
          box-sizing: border-box;
        }

        @media (max-width: 1200px) {
          .room-label-item {
            grid-template-columns: 200px 1fr 1.4fr;
            gap: 16px;
          }
        }

        @media (max-width: 960px) {
          .room-label-item {
            grid-template-columns: 1fr;
            gap: 14px;
          }
        }

        .room-label-item-left {
          display: flex;
          align-items: center;
          gap: 12px;
          min-width: 0;
          padding-top: 4px;
        }

        .room-label-item-name {
          font-weight: 800;
          font-size: 15px;
          color: #ffffff;
          line-height: 1.3;
          word-break: break-word;
        }

        .room-section-block {
          display: flex;
          flex-direction: column;
          gap: 8px;
          min-width: 0;
        }

        .room-section-title {
          font-size: 12px;
          color: #94a3b8;
          font-weight: 700;
          margin-bottom: 2px;
          letter-spacing: 0.3px;
        }

        .room-tags-editor {
          display: flex;
          flex-direction: column;
          gap: 8px;
          min-width: 0;
        }

        .pills-container {
          display: flex;
          align-items: center;
          gap: 6px;
          flex-wrap: wrap;
          width: 100%;
        }

        .tag-pill-badge {
          background: rgba(56, 189, 248, 0.15);
          color: #38bdf8;
          border: 1px solid rgba(56, 189, 248, 0.3);
          padding: 4px 10px;
          border-radius: 20px;
          font-size: 11px;
          font-weight: 700;
          display: inline-flex;
          align-items: center;
          gap: 6px;
        }

        .tag-remove-btn {
          cursor: pointer;
          opacity: 0.7;
          font-size: 13px;
          transition: opacity 0.2s, color 0.2s;
        }
        .tag-remove-btn:hover {
          opacity: 1;
          color: #ef4444;
        }

        .tag-input-row {
          display: flex;
          align-items: center;
          gap: 8px;
          width: 100%;
        }

        .add-tag-input {
          height: 36px;
          box-sizing: border-box;
          background: #1e293b;
          border: 1px solid rgba(255, 255, 255, 0.12);
          border-radius: 10px;
          padding: 0 12px;
          color: #ffffff;
          font-size: 12px;
          outline: none;
          width: 140px;
          max-width: 100%;
          transition: border-color 0.2s;
        }
        .add-tag-input:focus {
          border-color: #0284c7;
        }

        .btn-add-tag {
          height: 36px;
          box-sizing: border-box;
          background: #0284c7;
          border: none;
          color: #ffffff;
          border-radius: 10px;
          padding: 0 14px;
          font-size: 12px;
          font-weight: 700;
          cursor: pointer;
          white-space: nowrap;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          transition: all 0.2s ease;
        }
        .btn-add-tag:hover {
          background: #0369a1;
          transform: translateY(-1px);
        }

        .room-sensors-editor {
          display: flex;
          flex-direction: column;
          gap: 8px;
          min-width: 0;
        }

        .sensor-pill-badge {
          background: rgba(16, 185, 129, 0.15);
          color: #34d399;
          border: 1px solid rgba(16, 185, 129, 0.3);
          padding: 4px 10px;
          border-radius: 20px;
          font-size: 11px;
          font-weight: 600;
          display: inline-flex;
          align-items: center;
          gap: 6px;
        }

        .sensor-remove-btn {
          cursor: pointer;
          opacity: 0.7;
          font-size: 13px;
          transition: opacity 0.2s, color 0.2s;
        }
        .sensor-remove-btn:hover {
          opacity: 1;
          color: #ef4444;
        }

        .sensor-adder-controls {
          display: flex;
          align-items: center;
          gap: 8px;
          flex-wrap: wrap;
          width: 100%;
        }

        .sensor-autocomplete-input {
          height: 36px;
          box-sizing: border-box;
          background: #1e293b;
          border: 1px solid rgba(255, 255, 255, 0.12);
          border-radius: 10px;
          padding: 0 12px;
          color: #ffffff;
          font-size: 12px;
          outline: none;
          width: 260px;
          max-width: 100%;
          transition: border-color 0.2s;
        }
        .sensor-autocomplete-input:focus {
          border-color: #10b981;
        }

        .btn-add-sensor {
          height: 36px;
          box-sizing: border-box;
          background: #059669;
          border: none;
          color: #ffffff;
          border-radius: 10px;
          padding: 0 14px;
          font-size: 12px;
          font-weight: 700;
          cursor: pointer;
          white-space: nowrap;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          transition: all 0.2s ease;
        }
        .btn-add-sensor:hover {
          background: #10b981;
          transform: translateY(-1px);
        }

        .max-sensors-notice {
          font-size: 12px;
          color: #94a3b8;
          font-style: italic;
          line-height: 36px;
        }

        .calib-avg-badge {
          display: inline-flex;
          align-items: center;
          gap: 5px;
          background: rgba(56, 189, 248, 0.12);
          border: 1px solid rgba(56, 189, 248, 0.3);
          color: #38bdf8;
          padding: 4px 8px;
          border-radius: 8px;
          font-weight: 700;
          font-size: 12px;
          white-space: nowrap;
        }

        .calib-mode-toggle {
          display: inline-flex;
          background: rgba(15, 23, 42, 0.7);
          border: 1px solid rgba(255, 255, 255, 0.1);
          border-radius: 20px;
          padding: 2px;
          gap: 2px;
        }

        .calib-mode-btn {
          border: none;
          background: transparent;
          color: #64748b;
          font-size: 10px;
          font-weight: 700;
          padding: 4px 8px;
          border-radius: 14px;
          cursor: pointer;
          transition: all 0.2s ease;
        }

        .calib-mode-btn.active-manual {
          background: #334155;
          color: #f1f5f9;
        }

        .calib-mode-btn.active-auto {
          background: linear-gradient(135deg, #0284c7, #2563eb);
          color: #ffffff;
          box-shadow: 0 0 10px rgba(2, 132, 199, 0.4);
        }

        .calibration-table {
          width: 100%;
          border-collapse: collapse;
          font-size: 13px;
        }

        .calibration-table th {
          text-align: left;
          padding: 10px 14px;
          color: #94a3b8;
          font-weight: 700;
          border-bottom: 1px solid rgba(255, 255, 255, 0.1);
        }

        .calibration-table td {
          padding: 12px 14px;
          border-bottom: 1px solid rgba(255, 255, 255, 0.05);
          vertical-align: middle;
        }

        .calibration-stepper {
          display: flex;
          align-items: center;
          gap: 8px;
        }

        .calib-val-badge {
          font-family: monospace;
          font-size: 13px;
          font-weight: 800;
          min-width: 52px;
          text-align: center;
          background: #0f172a;
          padding: 4px 8px;
          border-radius: 6px;
          border: 1px solid rgba(255, 255, 255, 0.1);
        }

        .btn-apply-offset {
          background: #10b981;
          border: none;
          color: #ffffff;
          padding: 5px 12px;
          border-radius: 8px;
          font-size: 11px;
          font-weight: 700;
          cursor: pointer;
          transition: all 0.15s ease;
        }

        .btn-apply-offset:hover {
          background: #059669;
          transform: scale(1.05);
        }

        .btn-save-all {
          background: linear-gradient(135deg, #0284c7, #2563eb);
          border: none;
          color: #ffffff;
          padding: 12px 28px;
          border-radius: 14px;
          font-size: 14px;
          font-weight: 800;
          cursor: pointer;
          box-shadow: 0 4px 14px rgba(37, 99, 235, 0.4);
          transition: all 0.2s ease;
          align-self: flex-start;
          margin-top: 10px;
        }

        .btn-save-all:hover {
          transform: translateY(-2px);
          box-shadow: 0 6px 20px rgba(37, 99, 235, 0.6);
        }

        /* ── DEV COCKPIT STYLES ── */
        .dev-view-container {
          display: flex;
          flex-direction: column;
          gap: 20px;
        }
        .dev-toolbar {
          display: flex;
          flex-wrap: wrap;
          align-items: center;
          justify-content: space-between;
          gap: 12px;
          background: rgba(15, 23, 42, 0.85);
          border: 1px solid rgba(56, 189, 248, 0.25);
          border-radius: 16px;
          padding: 14px 20px;
        }
        .dev-btn {
          background: rgba(56, 189, 248, 0.14);
          border: 1px solid rgba(56, 189, 248, 0.35);
          color: #38bdf8;
          padding: 7px 14px;
          border-radius: 10px;
          font-size: 12px;
          font-weight: 700;
          cursor: pointer;
          transition: all 0.15s ease;
          display: inline-flex;
          align-items: center;
          gap: 6px;
        }
        .dev-btn:hover {
          background: rgba(56, 189, 248, 0.25);
          transform: translateY(-1px);
        }
        .dev-btn-warn {
          background: rgba(245, 158, 11, 0.14);
          border-color: rgba(245, 158, 11, 0.4);
          color: #fbbf24;
        }
        .dev-btn-danger {
          background: rgba(239, 68, 68, 0.14);
          border-color: rgba(239, 68, 68, 0.4);
          color: #f87171;
        }
        .dev-btn-ok {
          background: rgba(16, 185, 129, 0.14);
          border-color: rgba(16, 185, 129, 0.4);
          color: #34d399;
        }
        .dev-mini-btn {
          padding: 4px 8px;
          font-size: 11px;
          border-radius: 7px;
        }
        .dev-kpi-grid {
          display: grid;
          grid-template-columns: repeat(auto-fit, minmax(210px, 1fr));
          gap: 14px;
        }
        .dev-kpi-card {
          background: rgba(15, 23, 42, 0.72);
          border: 1px solid rgba(255, 255, 255, 0.08);
          border-radius: 14px;
          padding: 14px 16px;
          display: flex;
          flex-direction: column;
          gap: 6px;
        }
        .dev-kpi-title {
          font-size: 11px;
          text-transform: uppercase;
          letter-spacing: 0.7px;
          color: #94a3b8;
          font-weight: 700;
        }
        .dev-kpi-val {
          font-size: 20px;
          font-weight: 800;
          color: #f8fafc;
        }
        .dev-kpi-sub {
          font-size: 12px;
          color: #cbd5e1;
          line-height: 1.4;
        }
        .dev-pill {
          display: inline-flex;
          align-items: center;
          gap: 4px;
          padding: 2px 8px;
          border-radius: 999px;
          font-size: 11px;
          font-weight: 700;
          border: 1px solid rgba(255,255,255,0.12);
          background: rgba(255,255,255,0.06);
          color: #e2e8f0;
        }
        .dev-pill.ok {
          background: rgba(16, 185, 129, 0.15);
          border-color: rgba(16, 185, 129, 0.35);
          color: #4ade80;
        }
        .dev-pill.warn {
          background: rgba(245, 158, 11, 0.15);
          border-color: rgba(245, 158, 11, 0.35);
          color: #fbbf24;
        }
        .dev-pill.bad {
          background: rgba(239, 68, 68, 0.15);
          border-color: rgba(239, 68, 68, 0.35);
          color: #f87171;
        }
        .dev-pill.info {
          background: rgba(56, 189, 248, 0.15);
          border-color: rgba(56, 189, 248, 0.35);
          color: #38bdf8;
        }
        .dev-json-box {
          background: #090d16;
          border: 1px solid rgba(255, 255, 255, 0.1);
          border-radius: 12px;
          padding: 14px;
          font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
          font-size: 12px;
          line-height: 1.45;
          color: #a5f3fc;
          max-height: 440px;
          overflow: auto;
          white-space: pre-wrap;
          word-break: break-word;
        }

        /* ── Mobile / Narrow Hamburger & Responsive Layout ── */
        .ha-menu-btn {
          display: none;
          width: 40px;
          height: 40px;
          border-radius: 12px;
          background: rgba(255, 255, 255, 0.08);
          border: 1px solid rgba(255, 255, 255, 0.14);
          color: #ffffff;
          font-size: 20px;
          font-weight: 700;
          align-items: center;
          justify-content: center;
          cursor: pointer;
          transition: background 0.2s ease, transform 0.15s ease;
          flex-shrink: 0;
        }
        .ha-menu-btn:hover {
          background: rgba(255, 255, 255, 0.16);
        }
        .ha-menu-btn:active {
          transform: scale(0.95);
        }
        .tado-container.is-narrow .ha-menu-btn {
          display: flex;
        }

        @media (max-width: 870px) {
          .ha-menu-btn {
            display: flex;
          }
          .tado-container {
            padding: 14px 12px 56px 12px;
          }
          .tado-header {
            gap: 10px;
            margin-bottom: 16px;
          }
          .tado-app-icon {
            width: 36px;
            height: 36px;
            font-size: 18px;
          }
          .domolink-tado-title {
            font-size: 19px;
          }
          .tado-nav-tabs {
            width: 100%;
            overflow-x: auto;
            scrollbar-width: none;
          }
          .tado-nav-tabs::-webkit-scrollbar {
            display: none;
          }
          .nav-tab-btn {
            flex: 1;
            justify-content: center;
            padding: 8px 10px;
            font-size: 12px;
            white-space: nowrap;
          }
          .header-stats-group {
            width: 100%;
            flex-wrap: wrap;
            gap: 6px;
          }
          .header-stat-badge, .header-auth-btn {
            font-size: 11px;
            padding: 6px 10px;
          }
          .tado-dashboard-grid {
            grid-template-columns: repeat(auto-fill, minmax(168px, 1fr));
            gap: 12px;
          }
          .room-card {
            padding: 14px 12px;
            border-radius: 20px;
          }
          .modal-card {
            width: 96%;
            max-width: 96vw;
            height: auto;
            max-height: 94vh;
            border-radius: 28px;
            padding: 18px 14px 22px 14px;
          }
        }

        .tado-container.is-narrow {
          padding: 14px 12px 56px 12px;
        }
        .tado-container.is-narrow .tado-nav-tabs {
          width: 100%;
        }
        .tado-container.is-narrow .nav-tab-btn {
          flex: 1;
          justify-content: center;
          padding: 8px 10px;
          font-size: 12px;
        }

        /* ── Enriched Room Card Badges ── */
        .room-indicators {
          flex-wrap: wrap;
          justify-content: flex-end;
        }
        .indicator-badge.early-start {
          background: rgba(251, 191, 36, 0.18);
          color: #fbbf24;
          border: 1px solid rgba(251, 191, 36, 0.35);
        }
        .indicator-badge.ac-fresh {
          background: rgba(16, 185, 129, 0.2);
          color: #4ade80;
          border: 1px solid rgba(16, 185, 129, 0.4);
        }
        .indicator-badge.ac-humid {
          background: rgba(56, 189, 248, 0.22);
          color: #38bdf8;
          border: 1px solid rgba(56, 189, 248, 0.42);
        }
        .indicator-badge.ac-dry {
          background: rgba(245, 158, 11, 0.2);
          color: #fbbf24;
          border: 1px solid rgba(245, 158, 11, 0.4);
        }
        .indicator-badge.ac-hot {
          background: rgba(239, 68, 68, 0.22);
          color: #f87171;
          border: 1px solid rgba(239, 68, 68, 0.42);
        }
        .indicator-badge.ac-cold {
          background: rgba(99, 102, 241, 0.22);
          color: #a5b4fc;
          border: 1px solid rgba(99, 102, 241, 0.42);
        }
        .quick-ack-window-btn {
          width: 100%;
          margin-top: 8px;
          padding: 7px 10px;
          border-radius: 10px;
          border: 1px solid rgba(56, 189, 248, 0.5);
          background: rgba(56, 189, 248, 0.18);
          color: #e0f2fe;
          font-size: 11px;
          font-weight: 800;
          cursor: pointer;
          transition: all 0.2s ease;
          display: flex;
          align-items: center;
          justify-content: center;
          gap: 6px;
        }
        .quick-ack-window-btn:hover {
          background: rgba(56, 189, 248, 0.32);
          transform: translateY(-1px);
        }

        /* ── Modal 3-Tab Navigation & Sections ── */
        .modal-card {
          max-width: 520px;
          height: auto;
          max-height: 92vh;
          justify-content: flex-start;
          gap: 12px;
        }
        .modal-tabs-bar {
          display: grid;
          grid-template-columns: repeat(3, 1fr);
          gap: 6px;
          background: rgba(0, 0, 0, 0.28);
          padding: 4px;
          border-radius: 16px;
          border: 1px solid rgba(255, 255, 255, 0.1);
          margin-top: 6px;
          flex-shrink: 0;
        }
        .modal-tab-btn {
          background: transparent;
          border: none;
          color: rgba(255, 255, 255, 0.65);
          font-size: 11px;
          font-weight: 800;
          padding: 8px 6px;
          border-radius: 12px;
          cursor: pointer;
          transition: all 0.2s ease;
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
        }
        .modal-tab-btn:hover {
          color: #ffffff;
          background: rgba(255, 255, 255, 0.08);
        }
        .modal-tab-btn.active {
          background: rgba(255, 255, 255, 0.22);
          color: #ffffff;
          box-shadow: 0 2px 10px rgba(0, 0, 0, 0.25);
        }
        .modal-tab-pane {
          display: none;
          flex-direction: column;
          gap: 12px;
        }
        .modal-tab-pane.active {
          display: flex;
        }
        .modal-options-section {
          display: flex;
          flex-direction: column;
          gap: 10px;
          margin-top: 4px;
        }
        .modal-opt-card {
          background: rgba(0, 0, 0, 0.22);
          border: 1px solid rgba(255, 255, 255, 0.1);
          border-radius: 18px;
          padding: 12px 14px;
          display: flex;
          flex-direction: column;
          gap: 8px;
        }
        .modal-opt-row {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 10px;
          flex-wrap: wrap;
        }
        .modal-opt-title {
          font-size: 12px;
          font-weight: 800;
          color: #ffffff;
        }
        .modal-opt-sub {
          font-size: 11px;
          color: rgba(255, 255, 255, 0.65);
          line-height: 1.3;
        }
        .modal-opt-input, .modal-opt-select {
          background: rgba(15, 23, 42, 0.7);
          border: 1px solid rgba(255, 255, 255, 0.18);
          color: #ffffff;
          border-radius: 10px;
          padding: 7px 10px;
          font-size: 12px;
          font-weight: 700;
          outline: none;
        }
        .modal-opt-btn {
          background: rgba(255, 255, 255, 0.18);
          border: 1px solid rgba(255, 255, 255, 0.25);
          color: #ffffff;
          border-radius: 10px;
          padding: 7px 12px;
          font-size: 11px;
          font-weight: 800;
          cursor: pointer;
          transition: all 0.2s ease;
        }
        .modal-opt-btn:hover {
          background: rgba(255, 255, 255, 0.3);
        }
        .modal-opt-btn.primary {
          background: #0284c7;
          border-color: #38bdf8;
        }
        .modal-opt-btn.danger {
          background: rgba(239, 68, 68, 0.25);
          border-color: rgba(239, 68, 68, 0.45);
          color: #fecaca;
        }

        /* ── Schedule Editor (Modal Tab 2) ── */
        .sched-days-row {
          display: flex;
          flex-wrap: wrap;
          gap: 6px;
        }
        .sched-day-pill {
          background: rgba(0, 0, 0, 0.25);
          border: 1px solid rgba(255, 255, 255, 0.14);
          color: rgba(255, 255, 255, 0.75);
          border-radius: 999px;
          padding: 6px 11px;
          font-size: 11px;
          font-weight: 800;
          cursor: pointer;
          transition: all 0.18s ease;
        }
        .sched-day-pill.active {
          background: #ffffff;
          color: #0f172a;
          border-color: #ffffff;
        }
        .sched-blocks-list {
          display: flex;
          flex-direction: column;
          gap: 8px;
          max-height: 290px;
          overflow-y: auto;
        }
        .sched-block-row {
          display: grid;
          grid-template-columns: 1fr 1fr 78px 34px;
          gap: 6px;
          align-items: center;
          background: rgba(0, 0, 0, 0.22);
          border: 1px solid rgba(255, 255, 255, 0.1);
          border-radius: 12px;
          padding: 8px;
        }
        .sched-block-row input {
          width: 100%;
          box-sizing: border-box;
          background: rgba(15, 23, 42, 0.75);
          border: 1px solid rgba(255, 255, 255, 0.15);
          color: #ffffff;
          border-radius: 8px;
          padding: 6px;
          font-size: 12px;
          font-weight: 700;
        }

        /* ── History 24h Chart (Modal Tab 3) ── */
        .history-chart-card {
          background: rgba(0, 0, 0, 0.24);
          border: 1px solid rgba(255, 255, 255, 0.1);
          border-radius: 18px;
          padding: 12px;
        }
        .history-kpi-grid {
          display: grid;
          grid-template-columns: repeat(3, 1fr);
          gap: 8px;
        }
        .history-kpi-box {
          background: rgba(0, 0, 0, 0.22);
          border: 1px solid rgba(255, 255, 255, 0.08);
          border-radius: 12px;
          padding: 8px;
          text-align: center;
        }
        .history-kpi-label {
          font-size: 9px;
          font-weight: 800;
          letter-spacing: 0.8px;
          text-transform: uppercase;
          color: rgba(255, 255, 255, 0.6);
        }
        .history-kpi-val {
          font-size: 15px;
          font-weight: 800;
          color: #ffffff;
          margin-top: 2px;
        }

        /* ── Enriched Settings Cards ── */
        .apk-grid-list {
          display: grid;
          grid-template-columns: repeat(auto-fill, minmax(260px, 1fr));
          gap: 12px;
        }
        .apk-item-card {
          background: rgba(15, 23, 42, 0.65);
          border: 1px solid rgba(255, 255, 255, 0.09);
          border-radius: 14px;
          padding: 14px;
          display: flex;
          flex-direction: column;
          gap: 8px;
        }
        .apk-item-top {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 10px;
        }
      </style>

      <div class="tado-container">
        <!-- HEADER -->
        <div class="tado-header">
          <div class="tado-title-group">
            <button class="ha-menu-btn" id="btnHaToggleMenu" title="Menu Home Assistant" aria-label="Menu">☰</button>
            <div class="tado-app-icon">🔥</div>
            <div>
              <h1 class="domolink-tado-title">
                DomoLink-Tado
                <span class="tado-badge-pill" id="headerHomeBadge">Enghien</span>
              </h1>
            </div>
          </div>

          <!-- Navigation Tabs -->
          <div class="tado-nav-tabs">
            <button class="nav-tab-btn active" id="tabBtnRooms">
              <span>🏠</span> Domicile & Pièces
            </button>
            <button class="nav-tab-btn" id="tabBtnSettings">
              <span>⚙️</span> Paramètres & Configuration
            </button>
            <button class="nav-tab-btn" id="tabBtnDev">
              <span>🛠️</span> DEV
            </button>
          </div>

          <!-- Bouton Statut / Authentification & Quick Indicators -->
          <div class="header-stats-group">
            <button class="header-auth-btn" id="btnHeaderAuth" title="Connexion active avec les serveurs Tado (cliquez pour gérer l'authentification)">
              <span>🟢</span> CONNECTÉ
            </button>
            <div class="header-stat-badge" id="apiQuotaBadge" title="Requêtes API Tado : Faites / Restantes pour aujourd'hui (cliquez pour détails)">
              <span style="font-size: 14px;">⚡</span>
              <span id="api-quota-display">-- faites / -- rest.</span>
            </div>
            <div class="header-stat-badge" id="outdoorBadge">
              <span>🌡️</span>
              <span id="outdoor-temp-display">--° EXT</span>
            </div>
            <div class="header-stat-badge" id="activeHeatingBadge">
              <span>🔥</span>
              <span id="active-heating-count">0 en chauffe</span>
            </div>
          </div>
        </div>

        <!-- ═══════════════════════════════════════════════ -->
        <!-- VIEW 1 : DOMICILE & PIÈCES                      -->
        <!-- ═══════════════════════════════════════════════ -->
        <div class="tab-view active-view" id="viewRooms">
          <div class="labels-filter-bar" id="labelsFilterBar">
            <button class="label-chip active" data-label="__ALL__">Toutes les pièces</button>
          </div>

          <div class="tado-dashboard-grid" id="tado-grid">
            <div class="global-control-tile">
              <button class="quadrant-btn quad-off" id="btn-global-off">
                <span class="q-icon">⏻</span>
                <span>TOUT ÉTEINDRE</span>
              </button>
              <button class="quadrant-btn quad-boost" id="btn-global-boost">
                <span class="q-icon">🔥</span>
                <span>BOOST GÉNÉRAL</span>
              </button>
              <button class="quadrant-btn quad-eco" id="btn-global-eco">
                <span class="q-icon">🌿</span>
                <span>MODE ÉCO</span>
              </button>
              <button class="quadrant-btn quad-prog" id="btn-global-prog">
                <span class="q-icon">📅</span>
                <span>AUTO (PROG)</span>
              </button>
            </div>
          </div>
        </div>

        <!-- ═══════════════════════════════════════════════ -->
        <!-- VIEW 2 : PARAMÈTRES & CONFIGURATION             -->
        <!-- ═══════════════════════════════════════════════ -->
        <div class="tab-view" id="viewSettings">
          <div class="settings-view-container">
            <!-- Carte 0 : Authentification & Re-connexion Tado -->
            <div class="settings-card">
              <div class="settings-card-header">
                <div>
                  <h2 class="settings-card-title"><span>🔐</span> Authentification Tado & Persistance</h2>
                  <p class="settings-card-desc">Générez un nouveau jeton officiel Tado ou rétablissez la connexion sans réinstaller l'intégration.</p>
                </div>
                <button class="btn-save-all" id="btnSettingsAuth" style="margin: 0; background: linear-gradient(135deg, #f59e0b, #ea580c); box-shadow: 0 4px 14px rgba(245, 158, 11, 0.4);">
                  🔑 Lancer une Authentification (Device Flow)
                </button>
              </div>
              <div style="font-size: 13px; color: #cbd5e1; line-height: 1.5;">
                En cas de perte de session ou de redémarrage Home Assistant nécessitant une validation, cliquez sur le bouton ci-dessus pour démarrer instantanément le protocole officiel Tado Device Flow.
              </div>
            </div>

            <!-- Carte 0 ter : Connexion Locale Sans Cloud (HomeKit LAN & Matter) -->
            <div class="settings-card" id="localBridgeSettingsCard">
              <div class="settings-card-header">
                <div>
                  <h2 class="settings-card-title"><span>🏠</span> Connexion Locale Sans Cloud (HomeKit LAN & Matter)</h2>
                  <p class="settings-card-desc">Associez votre pont Tado V3/V3+ en HomeKit ou vos têtes Tado X en Matter pour piloter vos radiateurs localement avec 0 jeton Cloud.</p>
                </div>
                <div style="display: flex; align-items: center; gap: 10px; flex-wrap: wrap;">
                  <span id="localBridgeStatusPill" class="tado-badge-pill" style="background: rgba(148, 163, 184, 0.15); color: #cbd5e1; border-color: rgba(148, 163, 184, 0.3);">
                    ⚪ Vérification...
                  </span>
                  <button class="dev-btn" id="btnScanLocalBridge">🔍 Scanner Réseau Local (0 Token)</button>
                </div>
              </div>

              <div id="localBridgeDiscoveryInfo" style="font-size: 12px; color: #94a3b8; margin-bottom: 14px; line-height: 1.5;"></div>

              <div class="settings-grid-form" style="gap: 16px;">
                <!-- HomeKit Pairing -->
                <div style="background: rgba(15, 23, 42, 0.65); border: 1px solid rgba(56, 189, 248, 0.2); border-radius: 14px; padding: 16px; display: flex; flex-direction: column; gap: 10px;">
                  <div style="font-weight: 800; font-size: 14px; color: #f8fafc;">🍏 HomeKit Local (Bridge V3 / V3+)</div>
                  <div style="font-size: 12px; color: #94a3b8; line-height: 1.4;">
                    Saisissez le code PIN HomeKit à 8 chiffres imprimé sous votre Internet Bridge Tado (format <code>XXX-XX-XXX</code>).
                  </div>
                  <div style="display: flex; gap: 8px; flex-wrap: wrap;">
                    <input type="text" class="form-input" id="inputHomekitPin" placeholder="Ex: 123-45-678" style="flex: 1; min-width: 150px;" />
                    <button class="btn-save-all" id="btnPairHomekit" style="margin: 0; padding: 10px 18px; font-size: 13px; background: linear-gradient(135deg, #0ea5e9, #2563eb);">
                      🔗 Connecter HomeKit
                    </button>
                  </div>
                </div>

                <!-- Matter Pairing -->
                <div style="background: rgba(15, 23, 42, 0.65); border: 1px solid rgba(16, 185, 129, 0.2); border-radius: 14px; padding: 16px; display: flex; flex-direction: column; gap: 10px;">
                  <div style="font-weight: 800; font-size: 14px; color: #f8fafc;">🌐 Matter Local (Tado X)</div>
                  <div style="font-size: 12px; color: #94a3b8; line-height: 1.4;">
                    Saisissez le code d'appairage Matter à 11 ou 21 chiffres (ou récupérez le passcode secret depuis l'onglet <b>🛠️ DEV</b>).
                  </div>
                  <div style="display: flex; gap: 8px; flex-wrap: wrap;">
                    <input type="text" class="form-input" id="inputMatterCode" placeholder="Code Matter (11/21 chiffres)" style="flex: 1; min-width: 150px;" />
                    <button class="btn-save-all" id="btnPairMatter" style="margin: 0; padding: 10px 18px; font-size: 13px; background: linear-gradient(135deg, #10b981, #059669);">
                      🔗 Connecter Matter
                    </button>
                  </div>
                </div>
              </div>

              <div id="localBridgeActionResult" style="margin-top: 12px; font-size: 13px;"></div>
            </div>

            <!-- Carte 0 bis : Quota & Télémétrie API Tado -->
            <div class="settings-card" id="quotaSettingsCard">
              <div class="settings-card-header">
                <div>
                  <h2 class="settings-card-title"><span>📊</span> Quota & Requêtes API Tado</h2>
                  <p class="settings-card-desc">Suivi en direct de la consommation de vos requêtes API Tado (plafond journalier de 1000 requêtes).</p>
                </div>
                <div id="quotaStatusPill" class="tado-badge-pill" style="background: rgba(34, 197, 94, 0.15); color: #4ade80; border-color: rgba(34, 197, 94, 0.3);">
                  Optimal
                </div>
              </div>

              <div class="quota-stats-grid">
                <div class="quota-stat-box">
                  <div class="quota-stat-label">Requêtes Faites (Jour)</div>
                  <div class="quota-stat-value" id="quotaValUsed">--</div>
                  <div class="quota-stat-sub">appels effectués</div>
                </div>
                <div class="quota-stat-box">
                  <div class="quota-stat-label">Requêtes Restantes</div>
                  <div class="quota-stat-value" id="quotaValRemaining" style="color: #38bdf8;">--</div>
                  <div class="quota-stat-sub">disponibles aujourd'hui</div>
                </div>
                <div class="quota-stat-box">
                  <div class="quota-stat-label">Plafond Journalier</div>
                  <div class="quota-stat-value" id="quotaValLimit" style="color: #94a3b8;">1000</div>
                  <div class="quota-stat-sub">politique Tado perday</div>
                </div>
              </div>

              <div class="quota-progress-container">
                <div class="quota-progress-bar-bg">
                  <div class="quota-progress-bar-fill" id="quotaProgressFill" style="width: 0%;"></div>
                </div>
                <div class="quota-progress-labels">
                  <span id="quotaPercentLabel">0% utilisé</span>
                  <span id="quotaResetLabel">Plafond journalier Tado réinitialisé toutes les 24h</span>
                </div>
              </div>
            </div>

            <!-- Carte 1 : Automatisations -->
            <div class="settings-card">
              <div class="settings-card-header">
                <div>
                  <h2 class="settings-card-title"><span>⚡</span> Automatisations & Dérogations</h2>
                  <p class="settings-card-desc">Comportements automatiques, coupure fenêtre ouverte et température éco.</p>
                </div>
              </div>

              <div class="settings-grid-form">
                <div class="form-group">
                  <label class="form-label">Règle de fin de consigne manuelle</label>
                  <select class="form-select" id="optOverlayMode">
                    <option value="NEXT_TIME_BLOCK">Jusqu'au prochain changement de programmation (Auto)</option>
                    <option value="MANUAL">Permanent (jusqu'à annulation manuelle)</option>
                    <option value="TIMER">Minuterie personnalisée</option>
                  </select>
                </div>

                <div class="form-group">
                  <label class="form-label">Durée minuterie par défaut (minutes)</label>
                  <input type="number" class="form-input" id="optOverlayDuration" min="5" max="1440" step="5" value="60">
                </div>

                <div class="form-group">
                  <div class="form-toggle-row">
                    <div>
                      <div class="form-label">Coupure Fenêtre Ouverte (Auto-Assist Gratuit)</div>
                      <div class="form-desc">Coupe la chauffe sur détection de fenêtre sans abonnement Tado.</div>
                    </div>
                    <label class="switch">
                      <input type="checkbox" id="optAutoWindow" checked>
                      <span class="slider-round"></span>
                    </label>
                  </div>
                </div>

                <div class="form-group">
                  <label class="form-label">Durée de coupure fenêtre ouverte (minutes)</label>
                  <input type="number" class="form-input" id="optAutoWindowDuration" min="5" max="60" step="5" value="15">
                </div>

                <div class="form-group">
                  <label class="form-label">Température Mode Éco (°C)</label>
                  <input type="number" class="form-input" id="optEcoTemp" min="10" max="22" step="0.5" value="17.0">
                </div>

                <div class="form-group">
                  <div class="form-toggle-row">
                    <div>
                      <div class="form-label">Polling Adaptatif Intelligent</div>
                      <div class="form-desc">15s en chauffe, 60s en veille (protège contre le rate limit 429).</div>
                    </div>
                    <label class="switch">
                      <input type="checkbox" id="optAdaptivePolling" checked>
                      <span class="slider-round"></span>
                    </label>
                  </div>
                </div>
              </div>
            </div>

            <!-- Carte 2 : Étiquettes & Capteurs de Température -->
            <div class="settings-card">
              <div class="settings-card-header">
                <div>
                  <h2 class="settings-card-title"><span>🏷️</span> Étiquettes & Capteurs de Température</h2>
                  <p class="settings-card-desc">Attribuez des étiquettes et associez jusqu'à 4 capteurs de température externes par pièce pour calibrer vos vannes.</p>
                </div>
                <button class="btn-save-all" id="btnSaveLabels">💾 Sauvegarder les paramètres</button>
              </div>

              <div class="room-labels-list" id="roomLabelsList"></div>
            </div>

            <!-- Carte 3 : Calibration & Offset des Sondes -->
            <div class="settings-card">
              <div class="settings-card-header">
                <div>
                  <h2 class="settings-card-title"><span>🌡️</span> Calibration & Offset des Sondes</h2>
                  <p class="settings-card-desc">Corrigez les écarts de température mesurés par le matériel (-5.0°C à +5.0°C) en mode Manuel ou Auto.</p>
                </div>
              </div>

              <div style="overflow-x: auto;">
                <table class="calibration-table">
                  <thead>
                    <tr>
                      <th>Équipement</th>
                      <th>Pièce</th>
                      <th>Numéro de Série</th>
                      <th>Ajustement Offset (-5.0°C à +5.0°C)</th>
                      <th>Mode</th>
                      <th>T° Moyenne Capteurs</th>
                      <th>Action</th>
                    </tr>
                  </thead>
                  <tbody id="calibrationTableBody"></tbody>
                </table>
              </div>
            </div>

            <!-- Carte 4 : Diagnostic Matériel -->
            <div class="settings-card">
              <div class="settings-card-header">
                <div>
                  <h2 class="settings-card-title"><span>📡</span> Diagnostic Matériel & État des Piles</h2>
                  <p class="settings-card-desc">Surveillance de l'état des piles et de la liaison radio.</p>
                </div>
              </div>

              <div style="overflow-x: auto;">
                <table class="calibration-table">
                  <thead>
                    <tr>
                      <th>Type</th>
                      <th>Numéro de Série</th>
                      <th>Pièce assignée</th>
                      <th>Niveau Piles</th>
                      <th>Liaison Radio</th>
                      <th>Firmware</th>
                    </tr>
                  </thead>
                  <tbody id="hardwareTableBody"></tbody>
                </table>
              </div>
            </div>

            <!-- Carte 5 : Qualité de l'Air & Aération (airComfort) -->
            <div class="settings-card" id="airComfortSettingsCard">
              <div class="settings-card-header">
                <div>
                  <h2 class="settings-card-title"><span>🌬️</span> Qualité de l'Air & Aération</h2>
                  <p class="settings-card-desc">Indice de fraîcheur, humidité et conseils d'aération par pièce.</p>
                </div>
                <span id="airComfortSummaryPill" class="tado-badge-pill">Analyse...</span>
              </div>
              <div id="airComfortContainer" class="apk-grid-list"></div>
            </div>

            <!-- Carte 6 : Mobiles & Géolocalisation (mobileDevices) -->
            <div class="settings-card" id="mobileDevicesSettingsCard">
              <div class="settings-card-header">
                <div>
                  <h2 class="settings-card-title"><span>📱</span> Mobiles & Géolocalisation</h2>
                  <p class="settings-card-desc">Statut de présence des appareils mobiles et activation du GeoTracking Tado.</p>
                </div>
              </div>
              <div id="mobileDevicesContainer" class="apk-grid-list"></div>
            </div>

            <!-- Carte 7 : Pompe à chaleur & Loi d'eau -->
            <div class="settings-card" id="heatPumpSettingsCard" style="display: none;">
              <div class="settings-card-header">
                <div>
                  <h2 class="settings-card-title"><span>♨️</span> Pompe à chaleur & Loi d'eau</h2>
                  <p class="settings-card-desc">Optimisation de température de départ, décalage de charge et boost eau chaude sanitaire (ECS).</p>
                </div>
                <span id="heatPumpStatusPill" class="tado-badge-pill">Actif</span>
              </div>
              <div id="heatPumpContainer"></div>
            </div>

            <!-- Carte 8 : Tado X & Thread -->
            <div class="settings-card" id="tadoXThreadSettingsCard">
              <div class="settings-card-header">
                <div>
                  <h2 class="settings-card-title"><span>🧵</span> Tado X & Réseau Thread</h2>
                  <p class="settings-card-desc">État des routeurs de bordure Thread et localisation sonore des appareils (Bip).</p>
                </div>
              </div>
              <div id="tadoXThreadContainer"></div>
            </div>
          </div>
        </div>

        <!-- ═══════════════════════════════════════════════ -->
        <!-- VIEW 3 : COCKPIT DEV & TÉLÉMÉTRIE AVANCÉE       -->
        <!-- ═══════════════════════════════════════════════ -->
        <div class="tab-view" id="viewDev">
          <div class="dev-view-container">
            <!-- Barre d'outils DEV -->
            <div class="dev-toolbar">
              <div>
                <div style="font-size: 16px; font-weight: 800; color: #f8fafc; display: flex; align-items: center; gap: 8px;">
                  <span>🛠️</span> Cockpit Télémétrie & Données Bas-Niveau (DEV)
                </div>
                <div id="devLastSyncLabel" style="font-size: 12px; color: #94a3b8; margin-top: 2px;">
                  Lecture locale en RAM Home Assistant (0 appel Cloud Tado).
                </div>
              </div>
              <div style="display: flex; gap: 10px; flex-wrap: wrap;">
                <button class="dev-btn" id="btnDevRefreshSnapshot">🔄 Actualiser Snapshot Local (0 Token)</button>
                <button class="dev-btn dev-btn-warn" id="btnDevOpenLocalPairing">🔗 Connexion HomeKit / Matter</button>
                <button class="dev-btn dev-btn-ok" id="btnDevCopyJson">📋 Copier JSON Brut</button>
              </div>
            </div>

            <!-- 1. KPIs Moteur, QuotaBudget, Pont Local & WindowGuard -->
            <div class="dev-kpi-grid" id="devEngineKpiGrid"></div>

            <!-- 2. Microservices v10.9 : Boiler Care, Energy IQ, Hops, Météo Solaire -->
            <div class="settings-card">
              <div class="settings-card-header">
                <div>
                  <h2 class="settings-card-title"><span>🔬</span> Microservices Cloud v10.9 (Boiler Care, Energy IQ, Hops & Solaire)</h2>
                  <p class="settings-card-desc">Données issues de ext.api.tado.com/apps/graphql, minder.tado.com, ivar.tado.com et hops.tado.com.</p>
                </div>
              </div>
              <div class="dev-kpi-grid" id="devMicroservicesGrid"></div>
              <div id="devHopsAlertsContainer" style="margin-top: 14px;"></div>
            </div>

            <!-- 3. Matrice Avancée des Zones (Plannings & Physique de l'Air) -->
            <div class="settings-card">
              <div class="settings-card-header">
                <div>
                  <h2 class="settings-card-title"><span>📐</span> Matrice Zones : Plannings, Physique Hygrométrique & Pont Local</h2>
                  <p class="settings-card-desc">Exposition temps réel des champs cachés de zoneStates, physique de l'air et préchauffe adaptative.</p>
                </div>
              </div>
              <div style="overflow-x: auto;">
                <table class="calibration-table">
                  <thead>
                    <tr>
                      <th>Pièce (Zone ID)</th>
                      <th>Liaison & Pont LAN</th>
                      <th>Prochain Changement Planning</th>
                      <th>Physique Air (Rosée / Abs / Moisissure)</th>
                      <th>Préchauffe EMA (°C/h & Conseiller)</th>
                    </tr>
                  </thead>
                  <tbody id="devZonesTableBody"></tbody>
                </table>
              </div>
            </div>

            <!-- 4. Console Matériel Bas-Niveau GraphQL & Matter -->
            <div class="settings-card">
              <div class="settings-card-header">
                <div>
                  <h2 class="settings-card-title"><span>🔩</span> Console Matériel Bas-Niveau (GraphQL Devices, Ivar & Matter)</h2>
                  <p class="settings-card-desc">Identifiants internes GraphQL, qualité radio, modes relais/contrôle, et actions matérielles directes.</p>
                </div>
              </div>
              <div style="overflow-x: auto;">
                <table class="calibration-table">
                  <thead>
                    <tr>
                      <th>Appareil & N° Série</th>
                      <th>GraphQL ID & Capacités</th>
                      <th>Radio, Montage & Offset</th>
                      <th>Modes (Control / Relay / Interface)</th>
                      <th>Actions Matériel</th>
                    </tr>
                  </thead>
                  <tbody id="devDevicesTableBody"></tbody>
                </table>
              </div>
              <div id="devMatterSecretBanner" style="margin-top: 12px;"></div>
            </div>

            <!-- 5. Inspecteur JSON Brut Filtrable -->
            <div class="settings-card">
              <div class="settings-card-header">
                <div>
                  <h2 class="settings-card-title"><span>🧬</span> Inspecteur JSON Brut</h2>
                  <p class="settings-card-desc">Visualisation directe de la structure mémoire interne du coordinateur DomoLink-Tado.</p>
                </div>
                <select class="form-select" id="devJsonFilterSelect" style="width: auto; min-width: 210px;">
                  <option value="__ALL__">Tout le Snapshot DEV</option>
                  <option value="rate_limit">rate_limit (En-têtes & Disjoncteur)</option>
                  <option value="budget">budget (QuotaBudget & Âges Caches)</option>
                  <option value="weather">weather (Solaire & Physique Ext.)</option>
                  <option value="boiler_care">boiler_care (Minder & Ivar)</option>
                  <option value="energy_insights">energy_insights (Économies & COP)</option>
                  <option value="hops_actionable_devices">hops_actionable_devices</option>
                  <option value="local_bridge">local_bridge (HomeKit / Matter LAN)</option>
                  <option value="window_guard">window_guard (Épisodes actifs)</option>
                  <option value="zones">zones (Liste complète)</option>
                  <option value="devices">devices (Matériel GraphQL/REST)</option>
                </select>
              </div>
              <pre class="dev-json-box" id="devJsonOutput">Chargement du snapshot...</pre>
            </div>
          </div>
        </div>
      </div>

      <!-- MODALE DETAIL PIECE AVEC CURSEUR VERTICAL SLIDER -->
      <div class="modal-overlay" id="roomModalOverlay">
        <div class="modal-card" id="roomModalCard">
          <button class="modal-close-btn" id="modalCloseBtn">✕</button>

          <div class="modal-header-text">
            <h2 class="modal-room-title" id="modalRoomTitle">Pièce</h2>
            <div class="modal-room-subtitle">
              <span id="modalDeviceIconPlaceholder"></span>
              <span>CONTRÔLE CLIMAT TADO</span>
            </div>
          </div>

          <!-- 3 ONGLETS MODALE -->
          <div class="modal-tabs-bar" id="modalTabsBar">
            <button class="modal-tab-btn active" data-modal-tab="control">🎛️ Contrôle & Options</button>
            <button class="modal-tab-btn" data-modal-tab="schedule">📅 Planification</button>
            <button class="modal-tab-btn" data-modal-tab="history">📈 Historique 24h</button>
          </div>

          <!-- ONGLET 1 : CONTRÔLE & OPTIONS -->
          <div class="modal-tab-pane active" id="modalPaneControl">
            <div class="modal-capsules-grid">
              <div class="stat-capsule">
                <div class="stat-capsule-label">ACTUEL</div>
                <div class="stat-capsule-val" id="modalActuelVal">--°</div>
              </div>
              <div class="stat-capsule">
                <div class="stat-capsule-label">HUMIDITÉ</div>
                <div class="stat-capsule-val" id="modalHumiditeVal">--%</div>
              </div>
            </div>

            <div class="modal-sparkline-card">
              <div class="sparkline-header">
                <span>ÉVOLUTION RÉCENTE</span>
                <span id="modalSparklineCurrent">--°C</span>
              </div>
              <svg class="sparkline-svg" id="modalSparklineSvg" viewBox="0 0 320 38">
                <defs>
                  <linearGradient id="sparkGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stop-color="#38bdf8" stop-opacity="0.5"/>
                    <stop offset="100%" stop-color="#38bdf8" stop-opacity="0.0"/>
                  </linearGradient>
                </defs>
                <path id="sparklineArea" d="" fill="url(#sparkGrad)"/>
                <path id="sparklineLine" d="" fill="none" stroke="#38bdf8" stroke-width="2.5" stroke-linecap="round"/>
              </svg>
            </div>

            <!-- CARTE THERMOSTAT AVEC CURSEUR QUI MONTE ET QUI DESCEND -->
            <div class="thermostat-vertical-card" id="modalThermostatCard">
              <!-- Règle graduée en arrière-plan -->
              <div class="scale-markers" id="modalScaleMarkers">
                <div class="scale-line" data-temp="25"><span>25°</span></div>
                <div class="scale-line" data-temp="20"><span>20°</span></div>
                <div class="scale-line" data-temp="15"><span>15°</span></div>
                <div class="scale-line" data-temp="10"><span>10°</span></div>
                <div class="scale-line" data-temp="5"><span>5°</span></div>
              </div>

              <!-- GROS BOUTON CURSEUR BLANC QUI GLISSE VERTICALEMENT -->
              <div class="thermostat-sliding-cursor" id="thermostatSlidingCursor">
                <div class="slider-pill-bar"></div>
                <div class="target-temp-big" id="modalTargetBig">20.0</div>
                <div class="target-consigne-label">CONSIGNE •</div>
                <div class="cursor-step-row">
                  <button class="cursor-step-btn" id="btnCursorMinus" title="-0.5°C">−</button>
                  <button class="cursor-step-btn" id="btnCursorPlus" title="+0.5°C">+</button>
                </div>
              </div>
            </div>

            <!-- Durée de dérogation selector -->
            <div class="duration-selector-row" id="durationPillsRow">
              <button class="duration-pill active" data-duration="NEXT_TIME_BLOCK">⏰ Auto</button>
              <button class="duration-pill" data-duration="1800">⏳ 30m</button>
              <button class="duration-pill" data-duration="3600">⏳ 1h</button>
              <button class="duration-pill" data-duration="7200">⏳ 2h</button>
              <button class="duration-pill" data-duration="14400">⏳ 4h</button>
              <button class="duration-pill" data-duration="MANUAL">♾️ Permanent</button>
            </div>

            <!-- Contrôles OFF / AUTO / ON -->
            <div class="mode-controls-capsule">
              <button class="mode-btn" id="modalModeOff">
                <span>⏻</span>
                <span>OFF</span>
              </button>
              <button class="mode-btn active" id="modalModeAuto">
                <span>📅</span>
                <span>AUTO</span>
              </button>
              <button class="mode-btn" id="modalModeHeat">
                <span>🔥</span>
                <span>ON</span>
              </button>
            </div>

            <!-- Pied de page: Puissance & Sécurité -->
            <div class="modal-bottom-pills">
              <div class="footer-pill" id="modalPillPuissance">
                <span class="footer-pill-icon">🔥</span>
                <div class="footer-pill-text">
                  <span class="footer-pill-label">PUISSANCE</span>
                  <span class="footer-pill-val" id="modalValPuissance">0%</span>
                </div>
              </div>
              <div class="footer-pill" id="modalPillSecurite">
                <span class="footer-pill-icon">🔒</span>
                <div class="footer-pill-text">
                  <span class="footer-pill-label">SÉCURITÉ</span>
                  <span class="footer-pill-val" id="modalValSecurite">ENFANT</span>
                </div>
              </div>
            </div>

            <!-- Options avancées Tado APK -->
            <div class="modal-options-section">
              <div class="modal-opt-card">
                <div class="modal-opt-row">
                  <div>
                    <div class="modal-opt-title">🏃 Température Absent (Away)</div>
                    <div class="modal-opt-sub">Consigne appliquée lorsque tout le monde quitte le domicile</div>
                  </div>
                  <div style="display:flex;align-items:center;gap:6px;">
                    <input type="number" class="modal-opt-input" id="modalAwayTempInput" min="5" max="25" step="0.5" value="16.0" style="width:72px;" />
                    <button class="modal-opt-btn primary" id="btnSaveAwayTemp">OK</button>
                  </div>
                </div>
              </div>

              <div class="modal-opt-card">
                <div class="modal-opt-row">
                  <div>
                    <div class="modal-opt-title">⚡ Préchauffage anticipé (Early Start)</div>
                    <div class="modal-opt-sub">Atteint la température cible à l'heure prévue au planning</div>
                  </div>
                  <label class="switch">
                    <input type="checkbox" id="modalEarlyStartToggle">
                    <span class="slider-round"></span>
                  </label>
                </div>
              </div>

              <div class="modal-opt-card">
                <div class="modal-opt-row">
                  <div>
                    <div class="modal-opt-title">🪟 Détection fenêtre ouverte</div>
                    <div class="modal-opt-sub">Coupe la chauffe en cas de chute brutale de température</div>
                  </div>
                  <label class="switch">
                    <input type="checkbox" id="modalOpenWinToggle" checked>
                    <span class="slider-round"></span>
                  </label>
                </div>
                <div class="modal-opt-row">
                  <div style="display:flex;align-items:center;gap:6px;">
                    <span class="modal-opt-sub">Durée (min) :</span>
                    <input type="number" class="modal-opt-input" id="modalOpenWinTimeout" min="5" max="60" step="5" value="15" style="width:66px;" />
                    <button class="modal-opt-btn" id="btnSaveOpenWin">Appliquer</button>
                  </div>
                  <div style="display:flex;gap:6px;">
                    <button class="modal-opt-btn" id="btnTriggerOpenWin">Activer</button>
                    <button class="modal-opt-btn primary" id="btnAckOpenWin">✓ Acquitter</button>
                  </div>
                </div>
              </div>

              <div class="modal-opt-card">
                <div class="modal-opt-title">🎛️ Commande manuelle par défaut</div>
                <div class="modal-opt-row">
                  <select class="modal-opt-select" id="modalDefaultOverlaySelect" style="flex:1;">
                    <option value="NEXT_TIME_BLOCK">Jusqu'au prochain bloc (Auto)</option>
                    <option value="MANUAL">Permanent (jusqu'à annulation)</option>
                    <option value="TIMER">Minuterie fixe</option>
                  </select>
                  <button class="modal-opt-btn primary" id="btnSaveDefaultOverlay">OK</button>
                </div>
              </div>

              <div class="modal-opt-card">
                <div class="modal-opt-title">🌡️ Capteur de mesure de la pièce</div>
                <div class="modal-opt-row">
                  <select class="modal-opt-select" id="modalMeasuringDeviceSelect" style="flex:1;"></select>
                  <button class="modal-opt-btn primary" id="btnSaveMeasuringDevice">OK</button>
                </div>
              </div>
            </div>
          </div>

          <!-- ONGLET 2 : PLANIFICATION -->
          <div class="modal-tab-pane" id="modalPaneSchedule">
            <div class="modal-opt-card">
              <div class="modal-opt-row">
                <span class="modal-opt-title">Type de semaine</span>
                <select class="modal-opt-select" id="schedTimetableTypeSelect">
                  <option value="ONE_DAY">Tous les jours</option>
                  <option value="THREE_DAY">Semaine / Week-end</option>
                  <option value="SEVEN_DAY">7 jours séparés</option>
                </select>
              </div>
              <div class="sched-days-row" id="schedDaysRow"></div>
            </div>

            <div class="sched-blocks-list" id="schedBlocksList"></div>

            <div style="display:flex;gap:8px;flex-wrap:wrap;">
              <button class="modal-opt-btn" id="btnSchedAddBlock" style="flex:1;">+ Ajouter un créneau</button>
              <button class="modal-opt-btn primary" id="btnSchedSave" style="flex:1;">💾 Enregistrer le planning</button>
            </div>
            <div id="schedStatusMsg" style="font-size:11px;text-align:center;color:rgba(255,255,255,0.85);"></div>
          </div>

          <!-- ONGLET 3 : HISTORIQUE 24H -->
          <div class="modal-tab-pane" id="modalPaneHistory">
            <div class="modal-opt-card">
              <div class="modal-opt-row">
                <span class="modal-opt-title">📅 Date du rapport 24h</span>
                <input type="date" class="modal-opt-input" id="modalHistoryDate" />
              </div>
            </div>
            <div class="history-kpi-grid" id="modalHistoryKpis"></div>
            <div class="history-chart-card" id="modalHistoryChartContainer">
              <div style="text-align:center;font-size:12px;color:rgba(255,255,255,0.7);padding:24px 0;">
                Sélectionnez une date pour afficher l'historique 24h.
              </div>
            </div>
          </div>
        </div>
      </div>

      <!-- MODALE DIALOGUE D'AUTHENTIFICATION RAPIDE -->
      <div class="modal-overlay" id="authModalOverlay">
        <div class="modal-card" style="max-width: 500px; height: auto; padding: 28px; background: #131928;">
          <button class="modal-close-btn" id="authModalCloseBtn">✕</button>
          <div style="text-align: center; margin-bottom: 20px;">
            <div style="font-size: 42px; margin-bottom: 8px;">🔑</div>
            <h2 style="font-size: 22px; font-weight: 800; margin: 0; color: #ffffff;">Connexion & Jeton Tado</h2>
            <p style="font-size: 13px; color: #94a3b8; margin: 6px 0 0 0;">Protocole sécurisé officiel Tado Device Flow</p>
          </div>

          <div style="background: rgba(0, 0, 0, 0.28); border-radius: 16px; padding: 18px; text-align: left; margin-bottom: 20px; border: 1px solid rgba(255, 255, 255, 0.08); font-size: 13px; line-height: 1.6; color: #cbd5e1;">
            <p style="margin: 0 0 10px 0; font-weight: 700; color: #38bdf8;">Comment obtenir votre nouveau jeton permanent :</p>
            <ol style="margin: 0; padding-left: 18px;">
              <li style="margin-bottom: 8px;">Cliquez sur le bouton ci-dessous pour ouvrir la page <strong>Intégrations</strong> de Home Assistant.</li>
              <li style="margin-bottom: 8px;">Sur la carte <strong>DomoLink-Tado</strong>, cliquez sur <strong>« Reconfigurer »</strong> ou sur <strong>« Configurer »</strong> (puis cochez <em>🔑 Lancer une ré-authentification</em>).</li>
              <li>Home Assistant générera alors votre <strong>code personnel à 6 lettres</strong> et le lien direct pour autoriser votre compte sur login.tado.com.</li>
            </ol>
          </div>

          <button class="btn-save-all" id="btnLaunchReauthFlow" style="width: 100%; text-align: center; justify-content: center; font-size: 15px; padding: 14px;">
            🚀 Ouvrir la configuration dans Home Assistant
          </button>
          <div id="authDialogStatus" style="margin-top: 14px; text-align: center; font-size: 13px; font-weight: 700; color: #38bdf8;"></div>
        </div>
      </div>
    `;

    this._bindEvents();
  }

  _bindEvents() {
    this.querySelector("#btnHaToggleMenu")?.addEventListener("click", () => {
      this.dispatchEvent(new CustomEvent("hass-toggle-menu", { bubbles: true, composed: true }));
    });

    const title = this.querySelector(".domolink-tado-title");
    if (title) {
      let clicks = [];
      title.addEventListener("click", () => {
        const now = Date.now();
        clicks = clicks.filter((t) => now - t < 2000);
        clicks.push(now);
        if (clicks.length >= 3) {
          clicks = [];
          launchSocrateRulesEasterEgg(this);
        }
      });
    }

    // Tabs Navigation
    const tabRooms = this.querySelector("#tabBtnRooms");
    const tabSettings = this.querySelector("#tabBtnSettings");
    const tabDev = this.querySelector("#tabBtnDev");
    const viewRooms = this.querySelector("#viewRooms");
    const viewSettings = this.querySelector("#viewSettings");
    const viewDev = this.querySelector("#viewDev");

    const switchTab = (target) => {
      this._activeTab = target;
      tabRooms?.classList.toggle("active", target === "rooms");
      tabSettings?.classList.toggle("active", target === "settings");
      tabDev?.classList.toggle("active", target === "dev");
      viewRooms?.classList.toggle("active-view", target === "rooms");
      viewSettings?.classList.toggle("active-view", target === "settings");
      viewDev?.classList.toggle("active-view", target === "dev");
      if (target === "settings") {
        this._renderSettingsView();
        this._refreshLocalBridgeCard();
      }
      if (target === "dev") this._fetchDevSnapshot();
    };

    tabRooms?.addEventListener("click", () => switchTab("rooms"));
    tabSettings?.addEventListener("click", () => switchTab("settings"));
    tabDev?.addEventListener("click", () => switchTab("dev"));

    this.querySelector("#btnDevOpenLocalPairing")?.addEventListener("click", () => {
      switchTab("settings");
      setTimeout(() => {
        this.querySelector("#localBridgeSettingsCard")?.scrollIntoView({ behavior: "smooth" });
      }, 60);
    });

    this.querySelector("#btnScanLocalBridge")?.addEventListener("click", async () => {
      const resultEl = this.querySelector("#localBridgeActionResult");
      if (resultEl) resultEl.innerHTML = `<span class="dev-pill info">🔍 Scan du réseau local en cours...</span>`;
      try {
        const status = await this._hass.callWS({ type: "domolink_tado/scan_local_bridge" });
        this._applyLocalBridgeStatus(status);
        if (resultEl) {
          resultEl.innerHTML = `<span class="dev-pill ok">✓ Scan terminé : ${status?.mapped_count || 0} zone(s) mappée(s) en local.</span>`;
        }
      } catch (err) {
        if (resultEl) resultEl.innerHTML = `<span class="dev-pill bad">Erreur scan : ${err?.message || err}</span>`;
      }
    });

    this.querySelector("#btnPairHomekit")?.addEventListener("click", async () => {
      const pin = this.querySelector("#inputHomekitPin")?.value?.trim();
      const resultEl = this.querySelector("#localBridgeActionResult");
      if (!pin) {
        if (resultEl) resultEl.innerHTML = `<span class="dev-pill warn">Veuillez saisir le code PIN HomeKit à 8 chiffres (XXX-XX-XXX).</span>`;
        return;
      }
      if (resultEl) resultEl.innerHTML = `<span class="dev-pill info">🍏 Appairage HomeKit Controller en cours...</span>`;
      try {
        const res = await this._hass.callWS({ type: "domolink_tado/pair_local_bridge", pin });
        if (resultEl) {
          resultEl.innerHTML = `<span class="dev-pill ${res?.success ? "ok" : "warn"}">${res?.message || (res?.success ? "Succès !" : "Échec appairage.")}</span>`;
        }
        this._refreshLocalBridgeCard();
      } catch (err) {
        if (resultEl) resultEl.innerHTML = `<span class="dev-pill bad">Erreur HomeKit : ${err?.message || err}</span>`;
      }
    });

    this.querySelector("#btnPairMatter")?.addEventListener("click", async () => {
      const code = this.querySelector("#inputMatterCode")?.value?.trim();
      const resultEl = this.querySelector("#localBridgeActionResult");
      if (!code) {
        if (resultEl) resultEl.innerHTML = `<span class="dev-pill warn">Veuillez saisir le code d'appairage Matter (11 ou 21 chiffres).</span>`;
        return;
      }
      if (resultEl) resultEl.innerHTML = `<span class="dev-pill info">🌐 Commissioning Matter local en cours...</span>`;
      try {
        const res = await this._hass.callWS({ type: "domolink_tado/pair_matter", code });
        if (resultEl) {
          resultEl.innerHTML = `<span class="dev-pill ${res?.success ? "ok" : "warn"}">${res?.message || (res?.success ? "Succès !" : "Échec commissioning.")}</span>`;
        }
        this._refreshLocalBridgeCard();
      } catch (err) {
        if (resultEl) resultEl.innerHTML = `<span class="dev-pill bad">Erreur Matter : ${err?.message || err}</span>`;
      }
    });

    this.querySelector("#btnDevRefreshSnapshot")?.addEventListener("click", () => {
      this._fetchDevSnapshot();
    });

    this.querySelector("#btnDevCopyJson")?.addEventListener("click", () => {
      if (!this._devSnapshot) return;
      const filterKey = this.querySelector("#devJsonFilterSelect")?.value || "__ALL__";
      const payload = filterKey === "__ALL__" ? this._devSnapshot : (this._devSnapshot[filterKey] ?? {});
      const txt = JSON.stringify(payload, null, 2);
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(txt).then(() => {
          const btn = this.querySelector("#btnDevCopyJson");
          if (btn) {
            btn.textContent = "✓ Copié !";
            setTimeout(() => { btn.textContent = "📋 Copier JSON Brut"; }, 2000);
          }
        });
      }
    });

    this.querySelector("#devJsonFilterSelect")?.addEventListener("change", () => {
      this._renderDevJsonInspector();
    });

    this.querySelector("#apiQuotaBadge")?.addEventListener("click", () => {
      tabSettings?.click();
      setTimeout(() => {
        this.querySelector("#quotaSettingsCard")?.scrollIntoView({ behavior: "smooth" });
      }, 50);
    });

    // Bouton Authentification (Header & Settings)
    const authOverlay = this.querySelector("#authModalOverlay");
    const openAuthModal = () => {
      if (authOverlay) authOverlay.classList.add("open");
    };
    const closeAuthModal = () => {
      if (authOverlay) authOverlay.classList.remove("open");
    };

    this.querySelector("#btnHeaderAuth")?.addEventListener("click", openAuthModal);
    this.querySelector("#btnSettingsAuth")?.addEventListener("click", openAuthModal);
    this.querySelector("#authModalCloseBtn")?.addEventListener("click", closeAuthModal);
    authOverlay?.addEventListener("click", (e) => {
      if (e.target === authOverlay) closeAuthModal();
    });

    this.querySelector("#btnLaunchReauthFlow")?.addEventListener("click", () => {
      const statusEl = this.querySelector("#authDialogStatus");
      if (statusEl) statusEl.textContent = "Lancement de la procédure et redirection vers Home Assistant...";
      this._callService("domolink_tado", "reauthenticate", {});
      setTimeout(() => {
        closeAuthModal();
        window.location.href = "/config/integrations";
      }, 700);
    });

    // Boutons de la tuile globale 4 quadrants
    this.querySelector("#btn-global-off")?.addEventListener("click", () => {
      this._callService("domolink_tado", "set_all_off", {});
    });

    this.querySelector("#btn-global-boost")?.addEventListener("click", () => {
      this._callService("domolink_tado", "set_boost", { temperature: 25.0, duration: 1800 });
    });

    this.querySelector("#btn-global-eco")?.addEventListener("click", () => {
      const ecoVal = parseFloat(this.querySelector("#optEcoTemp")?.value) || 17.0;
      this._callService("domolink_tado", "set_eco_all", { temperature: ecoVal });
    });

    this.querySelector("#btn-global-prog")?.addEventListener("click", () => {
      this._callService("domolink_tado", "resume_all_schedules", {});
    });

    // Modale fermer
    const overlay = this.querySelector("#roomModalOverlay");
    this.querySelector("#modalCloseBtn")?.addEventListener("click", () => {
      this._closeModal();
    });

    overlay?.addEventListener("click", (e) => {
      if (e.target === overlay) {
        this._closeModal();
      }
    });

    // ── LE GROS CURSEUR BLANC COULISSANT DE HAUT EN BAS ──
    this._bindVerticalCursor();

    // Pilules de durée de dérogation
    const durationPills = this.querySelectorAll(".duration-pill");
    durationPills.forEach((pill) => {
      pill.addEventListener("click", () => {
        durationPills.forEach((p) => p.classList.remove("active"));
        pill.classList.add("active");
        this._selectedDuration = pill.dataset.duration;
        if (this._activeModalZone) {
          this._applyTargetTemperature(this._activeModalZone, this._activeModalZone.target_num);
        }
      });
    });

    // Modes dans la modale
    this.querySelector("#modalModeOff")?.addEventListener("click", () => {
      if (!this._activeModalZone) return;
      this._callService("climate", "set_hvac_mode", {
        entity_id: this._activeModalZone.entity_id,
        hvac_mode: "off",
      });
    });

    this.querySelector("#modalModeAuto")?.addEventListener("click", () => {
      if (!this._activeModalZone) return;
      this._callService("climate", "set_hvac_mode", {
        entity_id: this._activeModalZone.entity_id,
        hvac_mode: "auto",
      });
    });

    this.querySelector("#modalModeHeat")?.addEventListener("click", () => {
      if (!this._activeModalZone) return;
      this._callService("climate", "set_hvac_mode", {
        entity_id: this._activeModalZone.entity_id,
        hvac_mode: "heat",
      });
    });

    // Sécurité enfant
    this.querySelector("#modalPillSecurite")?.addEventListener("click", () => {
      if (!this._activeModalZone) return;
      const z = this._activeModalZone;
      const serial = z.devices && z.devices[0] && (z.devices[0].serial || z.devices[0].serial_number);
      if (serial) {
        this._callService("domolink_tado", "set_child_lock", {
          device_serial: serial,
          locked: !z.child_locked,
        });
      }
    });

    // Sauvegarde des étiquettes depuis le draft
    this.querySelector("#btnSaveLabels")?.addEventListener("click", () => {
      this._saveAllLabelsFromDraft();
    });

    // ── Modale : Navigation 3 onglets ──
    this.querySelectorAll("#modalTabsBar .modal-tab-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        this._switchModalTab(btn.dataset.modalTab);
      });
    });

    // ── Modale Onglet 1 : Options Tado APK ──
    this.querySelector("#btnSaveAwayTemp")?.addEventListener("click", async () => {
      if (!this._activeModalZone) return;
      const val = parseFloat(this.querySelector("#modalAwayTempInput")?.value);
      if (isNaN(val)) return;
      await this._wsOrService(
        "domolink_tado/set_away_temperature",
        { zone_id: this._activeModalZone.zone_id, away_temp: val, temperature: val },
        "set_away_temperature",
        { zone_id: this._activeModalZone.zone_id, away_temp: val }
      );
      this._flashBtn(this.querySelector("#btnSaveAwayTemp"), "✓");
    });

    this.querySelector("#modalEarlyStartToggle")?.addEventListener("change", async (e) => {
      if (!this._activeModalZone) return;
      const enabled = !!e.target.checked;
      await this._wsOrService(
        "domolink_tado/set_early_start",
        { zone_id: this._activeModalZone.zone_id, enabled },
        "set_early_start",
        { zone_id: this._activeModalZone.zone_id, enabled }
      );
    });

    this.querySelector("#modalOpenWinToggle")?.addEventListener("change", async () => {
      await this._saveOpenWindowConfig();
    });
    this.querySelector("#btnSaveOpenWin")?.addEventListener("click", async () => {
      await this._saveOpenWindowConfig();
      this._flashBtn(this.querySelector("#btnSaveOpenWin"), "✓");
    });
    this.querySelector("#btnTriggerOpenWin")?.addEventListener("click", async () => {
      if (!this._activeModalZone) return;
      await this._wsOrService(
        "domolink_tado/activate_open_window",
        { zone_id: this._activeModalZone.zone_id },
        "activate_open_window",
        { zone_id: this._activeModalZone.zone_id }
      );
      this._flashBtn(this.querySelector("#btnTriggerOpenWin"), "✓");
    });
    this.querySelector("#btnAckOpenWin")?.addEventListener("click", async () => {
      if (!this._activeModalZone) return;
      await this._acknowledgeOpenWindow(this._activeModalZone);
      this._flashBtn(this.querySelector("#btnAckOpenWin"), "✓");
    });

    this.querySelector("#btnSaveDefaultOverlay")?.addEventListener("click", async () => {
      if (!this._activeModalZone) return;
      const mode = this.querySelector("#modalDefaultOverlaySelect")?.value || "NEXT_TIME_BLOCK";
      await this._wsOrService(
        "domolink_tado/set_default_overlay",
        { zone_id: this._activeModalZone.zone_id, termination_mode: mode, type: mode },
        "set_default_overlay",
        { zone_id: this._activeModalZone.zone_id, termination_mode: mode }
      );
      this._flashBtn(this.querySelector("#btnSaveDefaultOverlay"), "✓");
    });

    this.querySelector("#btnSaveMeasuringDevice")?.addEventListener("click", async () => {
      if (!this._activeModalZone) return;
      const serial = this.querySelector("#modalMeasuringDeviceSelect")?.value;
      if (!serial) return;
      await this._wsOrService(
        "domolink_tado/set_measuring_device",
        { zone_id: this._activeModalZone.zone_id, device_serial: serial, serial_number: serial },
        "set_measuring_device",
        { zone_id: this._activeModalZone.zone_id, device_serial: serial }
      );
      this._flashBtn(this.querySelector("#btnSaveMeasuringDevice"), "✓");
    });

    // ── Modale Onglet 2 : Planification ──
    this.querySelector("#schedTimetableTypeSelect")?.addEventListener("change", (e) => {
      this._onScheduleTypeChange(e.target.value);
    });
    this.querySelector("#btnSchedAddBlock")?.addEventListener("click", () => {
      this._addScheduleBlock();
    });
    this.querySelector("#btnSchedSave")?.addEventListener("click", () => {
      this._saveZoneSchedule();
    });

    // ── Modale Onglet 3 : Historique 24h ──
    const histDateEl = this.querySelector("#modalHistoryDate");
    if (histDateEl) {
      histDateEl.value = this._historyDate;
      histDateEl.addEventListener("change", (e) => {
        this._historyDate = e.target.value || new Date().toISOString().slice(0, 10);
        if (this._activeModalZone) {
          this._loadZoneHistory(this._activeModalZone, this._historyDate);
        }
      });
    }
  }

  _updateScaleMarkers(z) {
    const container = this.querySelector("#modalScaleMarkers");
    if (!container) return;
    const maxTemp = z?.max_temp || (z?.is_ac ? 30.0 : 25.0);
    const minTemp = z?.min_temp || 5.0;
    const temps = [];
    for (let t = maxTemp; t >= minTemp; t -= 5.0) {
      temps.push(t);
    }
    container.innerHTML = temps
      .map((t) => `<div class="scale-line" data-temp="${t}"><span>${t}°</span></div>`)
      .join("");
    container.querySelectorAll(".scale-line").forEach((line) => {
      line.addEventListener("click", (e) => {
        e.stopPropagation();
        const t = parseFloat(line.dataset.temp);
        if (!isNaN(t) && this._activeModalZone) {
          const clamped = Math.max(minTemp, Math.min(maxTemp, t));
          this._activeModalZone.target_num = clamped;
          this._activeModalZone.target_temp = clamped.toFixed(1);
          this._setCursorPosition(clamped, true);
          this._updateModalBackgroundOnly(clamped);
          this._applyTargetTemperature(this._activeModalZone, clamped, 600);
        }
      });
    });
  }

  _bindVerticalCursor() {
    const card = this.querySelector("#modalThermostatCard");
    const cursor = this.querySelector("#thermostatSlidingCursor");
    if (!card || !cursor) return;

    let isDragging = false;

    const handleMove = (clientY) => {
      const z = this._activeModalZone;
      const minTemp = z?.min_temp || 5.0;
      const maxTemp = z?.max_temp || (z?.is_ac ? 30.0 : 25.0);
      const span = maxTemp - minTemp;

      const rect = card.getBoundingClientRect();
      const cursorHeight = cursor.offsetHeight || 140;
      const paddingTop = 16;
      const travel = rect.height - cursorHeight - 32;
      if (travel <= 0) return;

      const currentY = clientY - rect.top - cursorHeight / 2;
      const clampedY = Math.max(paddingTop, Math.min(paddingTop + travel, currentY));
      const ratio = 1.0 - (clampedY - paddingTop) / travel;
      const rawTemp = minTemp + ratio * span;
      const stepped = Math.max(minTemp, Math.min(maxTemp, Math.round(rawTemp * 2) / 2));

      cursor.style.transition = "none";
      cursor.style.top = `${clampedY}px`;

      const targetBig = this.querySelector("#modalTargetBig");
      if (targetBig) targetBig.textContent = stepped.toFixed(1);

      if (this._activeModalZone) {
        this._activeModalZone.target_num = stepped;
        this._activeModalZone.target_temp = stepped.toFixed(1);
        this._updateModalBackgroundOnly(stepped);
      }
    };

    const stopDrag = () => {
      if (!isDragging) return;
      isDragging = false;
      this._cursorDragActive = false;
      if (this._activeModalZone) {
        this._setCursorPosition(this._activeModalZone.target_num, true);
        this._applyTargetTemperature(this._activeModalZone, this._activeModalZone.target_num, 400);
      }
    };

    cursor.addEventListener("pointerdown", (e) => {
      if (e.target.closest(".cursor-step-btn")) return;
      isDragging = true;
      this._cursorDragActive = true;
      try { cursor.setPointerCapture(e.pointerId); } catch (_) {}
      handleMove(e.clientY);
    });

    card.addEventListener("pointerdown", (e) => {
      if (e.target.closest("#thermostatSlidingCursor")) return;
      isDragging = true;
      this._cursorDragActive = true;
      try { card.setPointerCapture(e.pointerId); } catch (_) {}
      handleMove(e.clientY);
    });

    window.addEventListener("pointermove", (e) => {
      if (!isDragging) return;
      handleMove(e.clientY);
    });

    window.addEventListener("pointerup", stopDrag);
    window.addEventListener("pointercancel", stopDrag);

    // Boutons − et + sur le curseur
    this.querySelector("#btnCursorMinus")?.addEventListener("click", (e) => {
      e.stopPropagation();
      this._adjustCursorTemp(-0.5);
    });

    this.querySelector("#btnCursorPlus")?.addEventListener("click", (e) => {
      e.stopPropagation();
      this._adjustCursorTemp(0.5);
    });
  }

  _adjustCursorTemp(delta) {
    if (!this._activeModalZone) return;
    const z = this._activeModalZone;
    const minTemp = z.min_temp || 5.0;
    const maxTemp = z.max_temp || (z.is_ac ? 30.0 : 25.0);
    let t = (z.target_num || 20.0) + delta;
    t = Math.max(minTemp, Math.min(maxTemp, Math.round(t * 2) / 2));
    z.target_num = t;
    z.target_temp = t.toFixed(1);
    this._setCursorPosition(t, true);
    this._updateModalBackgroundOnly(t);
    this._applyTargetTemperature(z, t, 650);
  }

  _setCursorPosition(temp, animate = true) {
    const card = this.querySelector("#modalThermostatCard");
    const cursor = this.querySelector("#thermostatSlidingCursor");
    if (!card || !cursor) return;

    const z = this._activeModalZone;
    const minTemp = z?.min_temp || 5.0;
    const maxTemp = z?.max_temp || (z?.is_ac ? 30.0 : 25.0);
    const span = maxTemp - minTemp;

    const t = Math.max(minTemp, Math.min(maxTemp, parseFloat(temp) || 20.0));
    const cursorHeight = cursor.offsetHeight || 140;
    const cardHeight = card.clientHeight || 360;
    const paddingTop = 16;
    const travel = cardHeight - cursorHeight - 32;
    if (travel <= 0) return;

    const ratio = (t - minTemp) / span;
    const topPos = paddingTop + (1.0 - ratio) * travel;

    cursor.style.transition = animate ? "top 0.26s cubic-bezier(0.16, 1, 0.3, 1)" : "none";
    cursor.style.top = `${topPos}px`;

    const targetBig = this.querySelector("#modalTargetBig");
    if (targetBig) {
      targetBig.textContent = this._activeModalZone && this._activeModalZone.state === "off" ? "OFF" : t.toFixed(1);
    }
    this._updateModalBackgroundOnly(t);
  }

  _updateModalBackgroundOnly(temp) {
    const card = this.querySelector("#roomModalCard");
    if (card && this._activeModalZone) {
      const curTemp = parseFloat(this._activeModalZone.current_temp) || temp;
      const curColor = interpolateColor(curTemp);
      const tgtColor = interpolateColor(temp);
      card.style.background = `linear-gradient(to top, rgba(${curColor.r}, ${curColor.g}, ${curColor.b}, 0.55) 0%, rgba(${tgtColor.r}, ${tgtColor.g}, ${tgtColor.b}, 0.65) 100%), #131928`;
    }
  }

  _applyTargetTemperature(zone, temp, debounceMs = 650) {
    if (!zone || !zone.entity_id) return;
    if (!this._tempDebounceTimers) {
      this._tempDebounceTimers = {};
    }
    const entityId = zone.entity_id;
    if (this._tempDebounceTimers[entityId]) {
      clearTimeout(this._tempDebounceTimers[entityId]);
    }

    if (debounceMs <= 0) {
      this._callService("climate", "set_temperature", {
        entity_id: zone.entity_id,
        temperature: temp,
      });
      return;
    }

    this._tempDebounceTimers[entityId] = setTimeout(() => {
      this._callService("climate", "set_temperature", {
        entity_id: zone.entity_id,
        temperature: temp,
      });
      delete this._tempDebounceTimers[entityId];
    }, debounceMs);
  }

  _openModal(zone) {
    this._activeModalZone = zone;
    this._activeModalZoneId = zone.zone_id;
    this._scheduleDraft = null;
    this._historyReport = null;
    this._switchModalTab("control");
    this._updateModalView(zone, true);
    const overlay = this.querySelector("#roomModalOverlay");
    if (overlay) overlay.classList.add("open");

    // Positionner le curseur une fois la modale visible
    setTimeout(() => {
      this._setCursorPosition(zone.target_num, false);
    }, 50);
  }

  _closeModal() {
    this._activeModalZone = null;
    this._activeModalZoneId = null;
    const overlay = this.querySelector("#roomModalOverlay");
    if (overlay) overlay.classList.remove("open");
  }

  _updateModalView(z, syncPosition = true) {
    if (!z) return;
    const card = this.querySelector("#roomModalCard");
    const colors = this._getTempColor(z.target_num, z.state);

    if (card) {
      card.style.backgroundColor = colors.bg;
    }

    const titleEl = this.querySelector("#modalRoomTitle");
    if (titleEl) titleEl.textContent = z.name;

    const iconPlaceholder = this.querySelector("#modalDeviceIconPlaceholder");
    if (iconPlaceholder) {
      iconPlaceholder.innerHTML = getDeviceSvg(z.primary_device_type, 22, colors.accent);
    }

    const actuelEl = this.querySelector("#modalActuelVal");
    if (actuelEl) actuelEl.textContent = `${z.current_temp}°`;

    const humiditeEl = this.querySelector("#modalHumiditeVal");
    if (humiditeEl) humiditeEl.textContent = z.humidity;

    const targetBigEl = this.querySelector("#modalTargetBig");
    if (targetBigEl) targetBigEl.textContent = z.state === "off" ? "OFF" : z.target_num.toFixed(1);

    this._updateScaleMarkers(z);

    if (syncPosition && !this._cursorDragActive) {
      this._setCursorPosition(z.target_num, false);
    }

    const btnOff = this.querySelector("#modalModeOff");
    const btnAuto = this.querySelector("#modalModeAuto");
    const btnHeat = this.querySelector("#modalModeHeat");

    btnOff?.classList.toggle("active", z.state === "off");
    btnAuto?.classList.toggle("active", z.state === "auto" && !z.is_overlay);
    btnHeat?.classList.toggle("active", z.state === "heat" || z.is_overlay);

    const valPuissance = this.querySelector("#modalValPuissance");
    if (valPuissance) valPuissance.textContent = `${z.heating_power}%`;

    const pillSecurite = this.querySelector("#modalPillSecurite");
    const valSecurite = this.querySelector("#modalValSecurite");
    if (pillSecurite && valSecurite) {
      pillSecurite.classList.toggle("active-pill", z.child_locked);
      valSecurite.textContent = z.child_locked ? "VERROUILLÉ" : "DÉVERROUILLÉ";
    }

    // Sync Onglet 1 : Options avancées
    const awayInput = this.querySelector("#modalAwayTempInput");
    if (awayInput && document.activeElement !== awayInput) {
      awayInput.value = z.away_temp != null ? parseFloat(z.away_temp).toFixed(1) : "16.0";
    }
    const earlyToggle = this.querySelector("#modalEarlyStartToggle");
    if (earlyToggle) earlyToggle.checked = !!z.early_start;

    const openWinToggle = this.querySelector("#modalOpenWinToggle");
    if (openWinToggle) openWinToggle.checked = z.open_window_enabled !== false;

    const openWinTimeout = this.querySelector("#modalOpenWinTimeout");
    if (openWinTimeout && document.activeElement !== openWinTimeout) {
      openWinTimeout.value = z.open_window_timeout != null ? parseInt(z.open_window_timeout, 10) : 15;
    }

    const overlaySel = this.querySelector("#modalDefaultOverlaySelect");
    if (overlaySel) {
      const ovType = typeof z.default_overlay === "string"
        ? z.default_overlay
        : (z.default_overlay?.type || z.default_overlay?.termination?.type || "NEXT_TIME_BLOCK");
      overlaySel.value = ["NEXT_TIME_BLOCK", "MANUAL", "TIMER"].includes(ovType) ? ovType : "NEXT_TIME_BLOCK";
    }

    const measSel = this.querySelector("#modalMeasuringDeviceSelect");
    if (measSel) {
      const devs = z.devices || [];
      if (devs.length > 0) {
        measSel.innerHTML = devs.map((d) => {
          const sn = d.serial || d.serial_number || d.serialNo || "";
          const dt = d.device_type || d.type || "Tado";
          return `<option value="${sn}">${dt} (${sn})</option>`;
        }).join("");
        if (z.measuring_device) measSel.value = z.measuring_device;
      } else {
        measSel.innerHTML = `<option value="">Aucun appareil détecté</option>`;
      }
    }

    this._renderSparkline(z);
  }

  _renderSparkline(z) {
    const sparkCurrent = this.querySelector("#modalSparklineCurrent");
    if (sparkCurrent) sparkCurrent.textContent = `${z.current_temp}°C`;

    const linePath = this.querySelector("#sparklineLine");
    const areaPath = this.querySelector("#sparklineArea");
    if (!linePath || !areaPath) return;

    const cur = parseFloat(z.current_temp) || 20.0;
    const tgt = z.target_num || 20.0;
    const pts = [
      cur - 0.5,
      cur - 0.3,
      cur - 0.6,
      cur - 0.2,
      cur + 0.2,
      cur,
      tgt > cur ? cur + (tgt - cur) * 0.4 : cur,
      cur
    ];

    const min = Math.min(...pts) - 0.5;
    const max = Math.max(...pts) + 0.5;
    const range = (max - min) || 1;

    const width = 320;
    const height = 34;
    const coords = pts.map((p, i) => {
      const x = (i / (pts.length - 1)) * width;
      const y = height - ((p - min) / range) * (height - 8) - 4;
      return { x, y };
    });

    let dLine = `M ${coords[0].x} ${coords[0].y}`;
    for (let i = 1; i < coords.length; i++) {
      const prev = coords[i - 1];
      const curr = coords[i];
      const cx = (prev.x + curr.x) / 2;
      dLine += ` C ${cx} ${prev.y}, ${cx} ${curr.y}, ${curr.x} ${curr.y}`;
    }

    const dArea = `${dLine} L ${width} 38 L 0 38 Z`;
    linePath.setAttribute("d", dLine);
    areaPath.setAttribute("d", dArea);
  }

  _callService(domain, service, data) {
    if (this._hass) {
      this._hass.callService(domain, service, data);
    }
  }

  async _wsOrService(wsType, wsPayload, serviceName, serviceData) {
    if (!this._hass) return null;
    if (typeof this._hass.callWS === "function") {
      try {
        return await this._hass.callWS({ type: wsType, ...wsPayload });
      } catch (err) {
        if (serviceName && (err?.code === "unknown_command" || String(err?.message || "").includes("unknown_command"))) {
          return this._hass.callService("domolink_tado", serviceName, serviceData || wsPayload);
        }
        return null;
      }
    }
    if (serviceName) {
      return this._hass.callService("domolink_tado", serviceName, serviceData || wsPayload);
    }
    return null;
  }

  _flashBtn(btn, label = "✓") {
    if (!btn) return;
    const orig = btn.textContent;
    btn.textContent = label;
    setTimeout(() => { btn.textContent = orig; }, 1600);
  }

  async _fetchDevSnapshotSilent() {
    try {
      if (this._hass && typeof this._hass.callWS === "function") {
        const snap = await this._hass.callWS({ type: "domolink_tado/get_dev_snapshot" });
        if (snap) {
          this._devSnapshot = snap;
          this._updateData();
          if (this._activeTab === "settings") {
            this._renderApkSettingsCards(this._extractData());
          }
        }
      }
    } catch (_) {}
  }

  _getAirComfortBadge(ac) {
    if (!ac) return null;
    if (typeof ac === "string") {
      const low = ac.toLowerCase();
      if (low.includes("humid")) return { label: "Humide", icon: "💧", cls: "ac-humid" };
      if (low.includes("sec") || low.includes("dry")) return { label: "Sec", icon: "🏜️", cls: "ac-dry" };
      if (low.includes("chaud") || low.includes("hot")) return { label: "Chaud", icon: "🌡️", cls: "ac-hot" };
      if (low.includes("froid") || low.includes("cold")) return { label: "Froid", icon: "❄️", cls: "ac-cold" };
      return { label: ac, icon: "🍃", cls: "ac-fresh" };
    }
    const rawLabel = ac.label || ac.comfort_label || ac.status;
    if (rawLabel) return this._getAirComfortBadge(String(rawLabel));
    const hum = String(ac.humidityLevel || ac.humidity_level || "").toUpperCase();
    const tmp = String(ac.temperatureLevel || ac.temperature_level || "").toUpperCase();
    const fresh = String(ac.freshness?.value || ac.freshness || "").toUpperCase();
    if (hum === "HUMID") return { label: "Humide", icon: "💧", cls: "ac-humid" };
    if (hum === "DRY") return { label: "Sec", icon: "🏜️", cls: "ac-dry" };
    if (tmp === "HOT") return { label: "Chaud", icon: "🌡️", cls: "ac-hot" };
    if (tmp === "COLD") return { label: "Froid", icon: "❄️", cls: "ac-cold" };
    if (fresh === "FRESH" || (tmp === "COMFY" && hum === "COMFY")) return { label: "Frais", icon: "🍃", cls: "ac-fresh" };
    if (fresh === "FAIR" || fresh === "STALE") return { label: fresh === "STALE" ? "Sec" : "Frais", icon: "🍃", cls: "ac-fresh" };
    return null;
  }

  async _acknowledgeOpenWindow(zone) {
    if (!zone) return;
    await this._wsOrService(
      "domolink_tado/acknowledge_open_window",
      { zone_id: zone.zone_id, entity_id: zone.entity_id },
      "acknowledge_open_window",
      { zone_id: zone.zone_id, entity_id: zone.entity_id }
    );
  }

  async _saveOpenWindowConfig() {
    if (!this._activeModalZone) return;
    const enabled = !!this.querySelector("#modalOpenWinToggle")?.checked;
    const timeoutMin = parseInt(this.querySelector("#modalOpenWinTimeout")?.value || "15", 10) || 15;
    await this._wsOrService(
      "domolink_tado/set_open_window_detection",
      { zone_id: this._activeModalZone.zone_id, enabled, timeout_seconds: timeoutMin * 60, timeout_minutes: timeoutMin },
      "set_open_window_detection",
      { zone_id: this._activeModalZone.zone_id, enabled, timeout_seconds: timeoutMin * 60 }
    );
  }

  _switchModalTab(tab) {
    this._modalActiveTab = tab || "control";
    this.querySelectorAll("#modalTabsBar .modal-tab-btn").forEach((b) => {
      b.classList.toggle("active", b.dataset.modalTab === this._modalActiveTab);
    });
    this.querySelector("#modalPaneControl")?.classList.toggle("active", this._modalActiveTab === "control");
    this.querySelector("#modalPaneSchedule")?.classList.toggle("active", this._modalActiveTab === "schedule");
    this.querySelector("#modalPaneHistory")?.classList.toggle("active", this._modalActiveTab === "history");

    if (this._modalActiveTab === "schedule" && this._activeModalZone) {
      this._loadZoneSchedule(this._activeModalZone);
    } else if (this._modalActiveTab === "history" && this._activeModalZone) {
      this._loadZoneHistory(this._activeModalZone, this._historyDate);
    } else if (this._modalActiveTab === "control" && this._activeModalZone) {
      setTimeout(() => this._setCursorPosition(this._activeModalZone.target_num, false), 30);
    }
  }

  _getScheduleDaysForType(ttType) {
    if (ttType === "ONE_DAY") return [{ key: "MONDAY_TO_SUNDAY", label: "Tous les jours" }];
    if (ttType === "THREE_DAY") {
      return [
        { key: "MONDAY_TO_FRIDAY", label: "Lun - Ven" },
        { key: "SATURDAY", label: "Samedi" },
        { key: "SUNDAY", label: "Dimanche" },
      ];
    }
    return [
      { key: "MONDAY", label: "Lun" },
      { key: "TUESDAY", label: "Mar" },
      { key: "WEDNESDAY", label: "Mer" },
      { key: "THURSDAY", label: "Jeu" },
      { key: "FRIDAY", label: "Ven" },
      { key: "SATURDAY", label: "Sam" },
      { key: "SUNDAY", label: "Dim" },
    ];
  }

  async _loadZoneSchedule(zone) {
    const statusEl = this.querySelector("#schedStatusMsg");
    if (statusEl) statusEl.textContent = "Chargement du planning...";
    let res = null;
    try {
      if (this._hass && typeof this._hass.callWS === "function") {
        res = await this._hass.callWS({ type: "domolink_tado/get_zone_schedule", zone_id: zone.zone_id });
      }
    } catch (_) {}

    const timetableType = res?.timetable_type || res?.type || "ONE_DAY";
    const days = this._getScheduleDaysForType(timetableType);
    const blocksByDay = {};
    for (const d of days) {
      const raw = res?.blocks_by_day?.[d.key] || res?.schedule?.[d.key] || res?.blocks || [];
      blocksByDay[d.key] = Array.isArray(raw) && raw.length > 0
        ? raw.map((b) => ({
            start: b.start || "07:00",
            end: b.end || "22:00",
            temp: b.setting?.power === "OFF" ? 5.0 : (b.temp ?? b.temperature ?? b.setting?.temperature?.celsius ?? 20.0),
          }))
        : [{ start: "07:00", end: "22:00", temp: 20.0 }, { start: "22:00", end: "07:00", temp: 17.0 }];
    }

    this._scheduleDraft = { timetable_type: timetableType, blocks_by_day: blocksByDay };
    this._scheduleSelectedDay = days[0].key;
    const sel = this.querySelector("#schedTimetableTypeSelect");
    if (sel) sel.value = timetableType;
    if (statusEl) statusEl.textContent = res ? "" : "Modèle par défaut prêt à être enregistré.";
    this._renderScheduleEditor();
  }

  _onScheduleTypeChange(newType) {
    const days = this._getScheduleDaysForType(newType);
    const oldBlocks = this._scheduleDraft?.blocks_by_day?.[this._scheduleSelectedDay] || [
      { start: "07:00", end: "22:00", temp: 20.0 },
    ];
    const blocksByDay = {};
    for (const d of days) {
      blocksByDay[d.key] = (this._scheduleDraft?.blocks_by_day?.[d.key] || oldBlocks).map((b) => ({ ...b }));
    }
    this._scheduleDraft = { timetable_type: newType, blocks_by_day: blocksByDay };
    this._scheduleSelectedDay = days[0].key;
    this._renderScheduleEditor();
  }

  _renderScheduleEditor() {
    if (!this._scheduleDraft) return;
    const daysRow = this.querySelector("#schedDaysRow");
    const listEl = this.querySelector("#schedBlocksList");
    const days = this._getScheduleDaysForType(this._scheduleDraft.timetable_type);

    if (daysRow) {
      daysRow.innerHTML = days.map((d) => `
        <button class="sched-day-pill ${d.key === this._scheduleSelectedDay ? "active" : ""}" data-day="${d.key}">${d.label}</button>
      `).join("");
      daysRow.querySelectorAll(".sched-day-pill").forEach((btn) => {
        btn.addEventListener("click", () => {
          this._scheduleSelectedDay = btn.dataset.day;
          this._renderScheduleEditor();
        });
      });
    }

    if (listEl) {
      const blocks = this._scheduleDraft.blocks_by_day[this._scheduleSelectedDay] || [];
      if (blocks.length === 0) {
        listEl.innerHTML = `<div style="text-align:center;font-size:12px;color:rgba(255,255,255,0.7);padding:14px;">Aucun créneau pour ce jour.</div>`;
        return;
      }
      listEl.innerHTML = blocks.map((b, idx) => `
        <div class="sched-block-row" data-idx="${idx}">
          <input type="time" class="sched-input-start" value="${b.start}" title="Début HH:MM" />
          <input type="time" class="sched-input-end" value="${b.end}" title="Fin HH:MM" />
          <input type="number" class="sched-input-temp" min="5" max="25" step="0.5" value="${parseFloat(b.temp).toFixed(1)}" title="Température °C" />
          <button class="modal-opt-btn danger sched-del-btn" title="Supprimer">✕</button>
        </div>
      `).join("");

      listEl.querySelectorAll(".sched-block-row").forEach((row) => {
        const idx = parseInt(row.dataset.idx, 10);
        row.querySelector(".sched-input-start")?.addEventListener("change", (e) => {
          blocks[idx].start = e.target.value;
        });
        row.querySelector(".sched-input-end")?.addEventListener("change", (e) => {
          blocks[idx].end = e.target.value;
        });
        row.querySelector(".sched-input-temp")?.addEventListener("change", (e) => {
          blocks[idx].temp = parseFloat(e.target.value) || 20.0;
        });
        row.querySelector(".sched-del-btn")?.addEventListener("click", () => {
          blocks.splice(idx, 1);
          this._renderScheduleEditor();
        });
      });
    }
  }

  _addScheduleBlock() {
    if (!this._scheduleDraft || !this._scheduleSelectedDay) return;
    const blocks = this._scheduleDraft.blocks_by_day[this._scheduleSelectedDay] || [];
    const lastEnd = blocks.length > 0 ? blocks[blocks.length - 1].end : "08:00";
    blocks.push({ start: lastEnd, end: "22:00", temp: 20.0 });
    this._scheduleDraft.blocks_by_day[this._scheduleSelectedDay] = blocks;
    this._renderScheduleEditor();
  }

  async _saveZoneSchedule() {
    if (!this._activeModalZone || !this._scheduleDraft) return;
    const statusEl = this.querySelector("#schedStatusMsg");
    if (statusEl) statusEl.textContent = "Enregistrement en cours...";
    try {
      await this._wsOrService(
        "domolink_tado/save_zone_schedule",
        {
          zone_id: this._activeModalZone.zone_id,
          timetable_type: this._scheduleDraft.timetable_type,
          blocks_by_day: this._scheduleDraft.blocks_by_day,
        },
        "save_zone_schedule",
        {
          zone_id: this._activeModalZone.zone_id,
          timetable_type: this._scheduleDraft.timetable_type,
          blocks_by_day: this._scheduleDraft.blocks_by_day,
        }
      );
      if (statusEl) statusEl.textContent = "✓ Planning enregistré avec succès !";
    } catch (err) {
      if (statusEl) statusEl.textContent = `Erreur : ${err?.message || err}`;
    }
  }

  async _loadZoneHistory(zone, dateStr) {
    const container = this.querySelector("#modalHistoryChartContainer");
    const kpiGrid = this.querySelector("#modalHistoryKpis");
    if (container) {
      container.innerHTML = `<div style="text-align:center;font-size:12px;color:rgba(255,255,255,0.75);padding:24px 0;">Chargement du rapport du ${dateStr}...</div>`;
    }
    if (kpiGrid) kpiGrid.innerHTML = "";

    let report = null;
    try {
      if (this._hass && typeof this._hass.callWS === "function") {
        report = await this._hass.callWS({
          type: "domolink_tado/get_day_report",
          zone_id: zone.zone_id,
          date: dateStr,
        });
      }
    } catch (_) {
      report = null;
    }
    this._renderHistoryChart(report, zone);
  }

  _renderHistoryChart(report, zone) {
    const container = this.querySelector("#modalHistoryChartContainer");
    const kpiGrid = this.querySelector("#modalHistoryKpis");
    if (!container) return;

    const tempPtsRaw = report?.measuredData?.insideTemperature?.dataPoints || report?.temperature_points || [];
    const humPtsRaw = report?.measuredData?.humidity?.dataPoints || report?.humidity_points || [];
    const heatRaw = report?.callForHeat?.dataIntervals || report?.heating_intervals || [];

    if (!tempPtsRaw.length && !humPtsRaw.length) {
      container.innerHTML = `<div style="text-align:center;font-size:12px;color:rgba(255,255,255,0.75);padding:24px 0;">Aucune donnée d'historique disponible pour cette date (${zone?.name || ""}).</div>`;
      return;
    }

    const temps = tempPtsRaw.map((p) => p.value?.celsius ?? p.value ?? p.temperature ?? 20);
    const hums = humPtsRaw.map((p) => (p.value?.percentage != null ? p.value.percentage : (typeof p.value === "number" && p.value <= 1 ? p.value * 100 : p.value ?? p.humidity ?? 50)));

    const minT = temps.length ? Math.floor(Math.min(...temps) - 1) : 15;
    const maxT = temps.length ? Math.ceil(Math.max(...temps) + 1) : 25;
    const rangeT = Math.max(2, maxT - minT);

    const W = 420;
    const H = 175;
    const padL = 32;
    const padR = 32;
    const padT = 14;
    const padB = 24;
    const plotW = W - padL - padR;
    const plotH = H - padT - padB;

    const toTimeRatio = (ts, idx, total) => {
      if (ts) {
        const d = new Date(ts);
        if (!isNaN(d.getTime())) {
          return (d.getHours() * 60 + d.getMinutes()) / 1440;
        }
      }
      return total > 1 ? idx / (total - 1) : 0;
    };

    const heatRects = heatRaw.map((iv) => {
      const val = String(iv.value || iv.level || "").toUpperCase();
      if (val === "NONE" || val === "OFF" || iv.value === 0) return "";
      const r1 = toTimeRatio(iv.from || iv.start, 0, 1);
      const r2 = toTimeRatio(iv.to || iv.end, 1, 1);
      const x = padL + Math.max(0, r1) * plotW;
      const w = Math.max(2, (Math.min(1, r2) - Math.max(0, r1)) * plotW);
      const op = val === "HIGH" ? "0.28" : (val === "MEDIUM" ? "0.18" : "0.11");
      return `<rect x="${x.toFixed(1)}" y="${padT}" width="${w.toFixed(1)}" height="${plotH}" fill="#f59e0b" opacity="${op}" rx="2"/>`;
    }).join("");

    const tempPath = temps.map((t, i) => {
      const r = toTimeRatio(tempPtsRaw[i]?.timestamp, i, temps.length);
      const x = padL + r * plotW;
      const y = padT + plotH - ((t - minT) / rangeT) * plotH;
      return `${i === 0 ? "M" : "L"} ${x.toFixed(1)} ${y.toFixed(1)}`;
    }).join(" ");

    const humPath = hums.map((h, i) => {
      const r = toTimeRatio(humPtsRaw[i]?.timestamp, i, hums.length);
      const x = padL + r * plotW;
      const y = padT + plotH - (Math.max(0, Math.min(100, h)) / 100) * plotH;
      return `${i === 0 ? "M" : "L"} ${x.toFixed(1)} ${y.toFixed(1)}`;
    }).join(" ");

    if (kpiGrid) {
      const avgT = temps.length ? (temps.reduce((a, b) => a + b, 0) / temps.length).toFixed(1) : "--";
      const maxValT = temps.length ? Math.max(...temps).toFixed(1) : "--";
      const avgH = hums.length ? Math.round(hums.reduce((a, b) => a + b, 0) / hums.length) : "--";
      kpiGrid.innerHTML = `
        <div class="history-kpi-box">
          <div class="history-kpi-label">T° Moy / Max</div>
          <div class="history-kpi-val" style="color:#38bdf8;">${avgT}° / ${maxValT}°</div>
        </div>
        <div class="history-kpi-box">
          <div class="history-kpi-label">Humidité Moy</div>
          <div class="history-kpi-val" style="color:#a78bfa;">${avgH}%</div>
        </div>
        <div class="history-kpi-box">
          <div class="history-kpi-label">Phases Chauffe</div>
          <div class="history-kpi-val" style="color:#fbbf24;">${heatRaw.filter((iv) => iv.value && iv.value !== "NONE").length}</div>
        </div>
      `;
    }

    container.innerHTML = `
      <svg viewBox="0 0 ${W} ${H}" style="width:100%;height:auto;display:block;">
        ${heatRects}
        <line x1="${padL}" y1="${padT + plotH}" x2="${W - padR}" y2="${padT + plotH}" stroke="rgba(255,255,255,0.18)" stroke-width="1"/>
        <text x="${padL - 4}" y="${padT + 8}" text-anchor="end" fill="#38bdf8" font-size="9" font-weight="700">${maxT}°</text>
        <text x="${padL - 4}" y="${padT + plotH}" text-anchor="end" fill="#38bdf8" font-size="9" font-weight="700">${minT}°</text>
        <text x="${W - padR + 4}" y="${padT + 8}" text-anchor="start" fill="#a78bfa" font-size="9" font-weight="700">100%</text>
        <text x="${W - padR + 4}" y="${padT + plotH}" text-anchor="start" fill="#a78bfa" font-size="9" font-weight="700">0%</text>
        ${[0, 6, 12, 18, 24].map((h) => {
          const x = padL + (h / 24) * plotW;
          return `<text x="${x.toFixed(1)}" y="${H - 5}" text-anchor="middle" fill="rgba(255,255,255,0.55)" font-size="9" font-weight="700">${String(h).padStart(2, "0")}h</text>`;
        }).join("")}
        ${humPath ? `<path d="${humPath}" fill="none" stroke="#a78bfa" stroke-width="1.8" stroke-dasharray="4 3" stroke-linecap="round"/>` : ""}
        ${tempPath ? `<path d="${tempPath}" fill="none" stroke="#38bdf8" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>` : ""}
      </svg>
      <div style="display:flex;justify-content:center;gap:14px;font-size:10px;font-weight:700;margin-top:6px;color:rgba(255,255,255,0.75);">
        <span><span style="color:#38bdf8;">━━</span> Température (°C)</span>
        <span><span style="color:#a78bfa;">╌╌</span> Humidité (%)</span>
        <span><span style="color:#f59e0b;">▮</span> Chauffe</span>
      </div>
    `;
  }

  _updateData() {
    const data = this._extractData();

    const outdoorEl = this.querySelector("#outdoor-temp-display");
    if (outdoorEl) outdoorEl.textContent = `${data.outdoor_temp} EXT`;

    const activeBadge = this.querySelector("#active-heating-count");
    if (activeBadge) activeBadge.textContent = `${data.active_count} en chauffe`;

    // Mise à jour Quota API Tado (Header et Carte Dédiée)
    if (data.rate_limit) {
      const rl = data.rate_limit;
      const limit = rl.limit ?? 1000;
      const remaining = rl.remaining;
      const used = rl.used;

      // 1. Header Badge
      const quotaBadge = this.querySelector("#apiQuotaBadge");
      const quotaDisplay = this.querySelector("#api-quota-display");
      if (quotaDisplay) {
        const usedTxt = used != null ? `${used}` : "--";
        const remTxt = remaining != null ? `${remaining}` : (used != null && limit != null ? `${Math.max(0, limit - used)}` : "--");
        quotaDisplay.textContent = `${usedTxt} faites / ${remTxt} rest.`;

        if (quotaBadge) {
          if (remaining != null && remaining <= 50) {
            quotaBadge.style.borderColor = "rgba(239, 68, 68, 0.6)";
            quotaBadge.style.color = "#f87171";
            quotaBadge.title = `ALERTE QUOTA CRITIQUE : Plus que ${remaining} requêtes restantes aujourd'hui !`;
          } else if (remaining != null && remaining <= 200) {
            quotaBadge.style.borderColor = "rgba(245, 158, 11, 0.6)";
            quotaBadge.style.color = "#fbbf24";
            quotaBadge.title = `Attention : ${remaining} requêtes restantes aujourd'hui.`;
          } else {
            quotaBadge.style.borderColor = "";
            quotaBadge.style.color = "";
            quotaBadge.title = `Requêtes API Tado : ${usedTxt} faites / ${remTxt} restantes pour aujourd'hui (cliquez pour détails)`;
          }
        }
      }

      // 2. Settings Card
      const quotaValUsed = this.querySelector("#quotaValUsed");
      const quotaValRemaining = this.querySelector("#quotaValRemaining");
      const quotaValLimit = this.querySelector("#quotaValLimit");
      const quotaProgressFill = this.querySelector("#quotaProgressFill");
      const quotaPercentLabel = this.querySelector("#quotaPercentLabel");
      const quotaResetLabel = this.querySelector("#quotaResetLabel");
      const quotaStatusPill = this.querySelector("#quotaStatusPill");

      if (quotaValUsed) {
        quotaValUsed.textContent = used != null ? `${used}` : "--";
      }
      if (quotaValRemaining) {
        const remVal = remaining != null ? remaining : (used != null && limit != null ? Math.max(0, limit - used) : null);
        quotaValRemaining.textContent = remVal != null ? `${remVal}` : "--";
        if (remVal != null && remVal <= 50) {
          quotaValRemaining.style.color = "#f87171";
        } else if (remVal != null && remVal <= 200) {
          quotaValRemaining.style.color = "#fbbf24";
        } else {
          quotaValRemaining.style.color = "#38bdf8";
        }
      }
      if (quotaValLimit) {
        quotaValLimit.textContent = `${limit}`;
      }

      if (quotaProgressFill && quotaPercentLabel) {
        let percent = 0;
        if (used != null && limit > 0) {
          percent = Math.min(100, Math.max(0, Math.round((used / limit) * 100)));
        } else if (remaining != null && limit > 0) {
          percent = Math.min(100, Math.max(0, Math.round(((limit - remaining) / limit) * 100)));
        }
        quotaProgressFill.style.width = `${percent}%`;
        quotaPercentLabel.textContent = `${percent}% consommé (${used ?? "--"} / ${limit})`;

        if (percent >= 90) {
          quotaProgressFill.style.background = "linear-gradient(90deg, #f59e0b, #ef4444)";
          if (quotaStatusPill) {
            quotaStatusPill.textContent = "Saturé (Critique)";
            quotaStatusPill.style.background = "rgba(239, 68, 68, 0.15)";
            quotaStatusPill.style.color = "#f87171";
            quotaStatusPill.style.borderColor = "rgba(239, 68, 68, 0.3)";
          }
        } else if (percent >= 70) {
          quotaProgressFill.style.background = "linear-gradient(90deg, #10b981, #f59e0b)";
          if (quotaStatusPill) {
            quotaStatusPill.textContent = "Élevé (Attention)";
            quotaStatusPill.style.background = "rgba(245, 158, 11, 0.15)";
            quotaStatusPill.style.color = "#fbbf24";
            quotaStatusPill.style.borderColor = "rgba(245, 158, 11, 0.3)";
          }
        } else {
          quotaProgressFill.style.background = "linear-gradient(90deg, #10b981, #06b6d4)";
          if (quotaStatusPill) {
            quotaStatusPill.textContent = "Optimal";
            quotaStatusPill.style.background = "rgba(34, 197, 94, 0.15)";
            quotaStatusPill.style.color = "#4ade80";
            quotaStatusPill.style.borderColor = "rgba(34, 197, 94, 0.3)";
          }
        }
      }

      if (quotaResetLabel) {
        if (rl.reset_seconds != null && rl.reset_seconds > 0) {
          const hrs = Math.floor(rl.reset_seconds / 3600);
          const mins = Math.floor((rl.reset_seconds % 3600) / 60);
          quotaResetLabel.textContent = `Réinitialisation du quota dans ${hrs > 0 ? `${hrs}h ` : ""}${mins}min`;
        } else {
          quotaResetLabel.textContent = "Plafond journalier Tado réinitialisé toutes les 24h";
        }
      }
    }

    // 3. Statut de connexion dynamique dans le header
    const btnAuth = this.querySelector("#btnHeaderAuth");
    if (btnAuth) {
      const isConnected = data.zones.length > 0 || (data.rate_limit && data.rate_limit.remaining != null);
      if (isConnected) {
        btnAuth.classList.remove("auth-warning");
        btnAuth.innerHTML = `<span>🟢</span> CONNECTÉ`;
        btnAuth.title = "Connexion active avec les serveurs Tado (cliquez pour gérer ou ré-authentifier)";
      } else {
        btnAuth.classList.add("auth-warning");
        btnAuth.innerHTML = `<span>🔑</span> AUTHENTIFICATION`;
        btnAuth.title = "Session Tado à configurer ou reconnecter (cliquez pour lancer l'authentification)";
      }
    }

    this._renderFilterChips(data.labels);

    const grid = this.querySelector("#tado-grid");
    if (!grid) return;

    // Message d'état si aucune pièce n'est détectée
    let emptyMsg = grid.querySelector("#tado-empty-state");
    if (data.zones.length === 0) {
      if (!emptyMsg) {
        emptyMsg = document.createElement("div");
        emptyMsg.id = "tado-empty-state";
        emptyMsg.style.cssText = "grid-column: 1 / -1; text-align: center; padding: 48px 24px; color: #94a3b8;";
        emptyMsg.innerHTML = `
          <div style="font-size: 42px; margin-bottom: 12px;">🏠</div>
          <div style="font-size: 16px; font-weight: 700; color: #f8fafc; margin-bottom: 6px;">Aucune pièce Tado trouvée</div>
          <div style="font-size: 13px; max-width: 480px; margin: 0 auto; line-height: 1.5;">
            Home Assistant synchronise les données Tado. Si vos pièces n'apparaissent pas après quelques secondes, vérifiez que l'intégration DomoLink-Tado est bien rechargée.
          </div>
        `;
        grid.appendChild(emptyMsg);
      }
    } else if (emptyMsg) {
      emptyMsg.remove();
    }

    if (!this._cardsMap) {
      this._cardsMap = new Map();
    }

    const currentZoneIds = new Set(data.zones.map((z) => String(z.zone_id)));

    for (const [zid, cardEl] of this._cardsMap.entries()) {
      if (!currentZoneIds.has(zid)) {
        cardEl.remove();
        this._cardsMap.delete(zid);
      }
    }

    for (const z of data.zones) {
      const zid = String(z.zone_id);
      let card = this._cardsMap.get(zid);
      const style = getCardBackgroundStyle(z);

      if (!card) {
        card = document.createElement("div");
        card.className = "room-card";
        card.dataset.zoneId = zid;
        grid.appendChild(card);
        this._cardsMap.set(zid, card);
      }

      card.style.background = style.background;
      card.style.borderColor = style.borderColor;
      card.style.boxShadow = style.boxShadow;
      card.style.setProperty("--pulse-color", style.glow);
      card.style.setProperty("--pulse-rgb", style.rgb);

      card.classList.toggle("heating-pulse", z.is_heating);

      const isVisible = this._selectedLabel === "__ALL__" || z.labels.includes(this._selectedLabel);
      card.style.display = isVisible ? "flex" : "none";

      const acBadge = this._getAirComfortBadge(z.air_comfort);
      const acKey = acBadge ? acBadge.label : "";
      const sig = `${z.name}|${z.current_temp}|${z.target_temp}|${z.state}|${z.heating_power}|${z.open_window}|${z.child_locked}|${z.early_start}|${acKey}|${z.labels.join(",")}|${z.primary_device_type}|${z.control_status}`;
      if (card._sig !== sig) {
        card._sig = sig;

        const deviceSvg = getDeviceSvg(z.primary_device_type, 38, style.accentColor);
        const labelsHtml = z.labels.map((lbl) => `<span class="room-mini-label">${lbl}</span>`).join("");

        card.innerHTML = `
          <div class="room-card-header">
            <div class="room-card-header-left">
              <span class="control-status-dot dot-${z.control_status}" title="${z.control_tooltip}"></span>
              <span class="current-temp-label">${z.current_temp}°C</span>
            </div>
            <div class="room-indicators">
              ${acBadge ? `<span class="indicator-badge ${acBadge.cls}" title="Qualité de l'air : ${acBadge.label}">${acBadge.icon} ${acBadge.label}</span>` : ""}
              ${z.early_start ? `<span class="indicator-badge early-start" title="Préchauffage anticipé actif">⚡ Préchauff.</span>` : ""}
              ${z.open_window ? `<span class="indicator-badge window">🪟 Ouverte</span>` : ""}
              ${z.is_heating ? `<span class="indicator-badge flame">🔥 ${z.heating_power}%</span>` : ""}
              ${z.child_locked ? `<span class="indicator-badge">🔒</span>` : ""}
            </div>
          </div>

          <div class="room-dial-wrapper">
            <div class="room-ring ${z.is_heating ? "active-heat" : ""}" style="border-color: ${style.accentColor}; box-shadow: 0 0 14px ${style.glow};">
              ${deviceSvg}
            </div>
            <div class="room-name">${z.name}</div>
            <div class="room-labels-container">${labelsHtml}</div>
            <div class="room-quick-adjust">
              <button class="quick-step-btn btn-quick-minus" title="Baisser de 0.5°C">−</button>
              <span class="quick-target-val">${z.state === "off" ? "Éteinte" : `${z.target_temp}°`}</span>
              <button class="quick-step-btn btn-quick-plus" title="Monter de 0.5°C">+</button>
            </div>
            ${z.open_window ? `<button class="quick-ack-window-btn" title="Acquitter la détection fenêtre ouverte">✓ Acquitter fenêtre</button>` : ""}
          </div>

          <div class="room-card-actions">
            <button class="room-action-btn btn-room-off" title="Éteindre">⏻</button>
            <button class="room-action-btn btn-room-auto" title="Planning automatique">📅</button>
            <button class="room-action-btn btn-room-heat" title="Chauffe">🔥</button>
          </div>
        `;

        card.querySelector(".quick-ack-window-btn")?.addEventListener("click", (e) => {
          e.stopPropagation();
          this._acknowledgeOpenWindow(z);
        });

        card.querySelector(".btn-quick-minus")?.addEventListener("click", (e) => {
          e.stopPropagation();
          const minTemp = z.min_temp || 5.0;
          const maxTemp = z.max_temp || (z.is_ac ? 30.0 : 25.0);
          let t = (z.target_num || 20.0) - 0.5;
          t = Math.max(minTemp, Math.min(maxTemp, Math.round(t * 2) / 2));
          z.target_num = t;
          z.target_temp = t.toFixed(1);
          const valSpan = card.querySelector(".quick-target-val");
          if (valSpan) valSpan.textContent = `${t.toFixed(1)}°`;
          const style = getCardBackgroundStyle(z);
          card.style.background = style.background;
          card.style.borderColor = style.borderColor;
          this._applyTargetTemperature(z, t, 700);
        });

        card.querySelector(".btn-quick-plus")?.addEventListener("click", (e) => {
          e.stopPropagation();
          const minTemp = z.min_temp || 5.0;
          const maxTemp = z.max_temp || (z.is_ac ? 30.0 : 25.0);
          let t = (z.target_num || 20.0) + 0.5;
          t = Math.max(minTemp, Math.min(maxTemp, Math.round(t * 2) / 2));
          z.target_num = t;
          z.target_temp = t.toFixed(1);
          const valSpan = card.querySelector(".quick-target-val");
          if (valSpan) valSpan.textContent = `${t.toFixed(1)}°`;
          const style = getCardBackgroundStyle(z);
          card.style.background = style.background;
          card.style.borderColor = style.borderColor;
          this._applyTargetTemperature(z, t, 700);
        });

        card.querySelector(".btn-room-off")?.addEventListener("click", (e) => {
          e.stopPropagation();
          this._callService("climate", "set_hvac_mode", { entity_id: z.entity_id, hvac_mode: "off" });
        });

        card.querySelector(".btn-room-auto")?.addEventListener("click", (e) => {
          e.stopPropagation();
          this._callService("climate", "set_hvac_mode", { entity_id: z.entity_id, hvac_mode: "auto" });
        });

        card.querySelector(".btn-room-heat")?.addEventListener("click", (e) => {
          e.stopPropagation();
          this._callService("climate", "set_hvac_mode", { entity_id: z.entity_id, hvac_mode: "heat" });
        });
      }

      card.onclick = () => this._openModal(z);
    }

    if (this._activeModalZoneId && !this._cursorDragActive) {
      const refreshedZone = data.zones.find((z) => String(z.zone_id) === String(this._activeModalZoneId));
      if (refreshedZone) {
        this._activeModalZone = refreshedZone;
        this._updateModalView(refreshedZone, false);
      }
    }
  }

  _renderFilterChips(labelsList) {
    const bar = this.querySelector("#labelsFilterBar");
    if (!bar) return;

    const currentSig = labelsList.sort().join(",");
    if (bar._sig === currentSig) return;
    bar._sig = currentSig;

    bar.innerHTML = `
      <button class="label-chip ${this._selectedLabel === "__ALL__" ? "active" : ""}" data-label="__ALL__">
        Toutes les pièces
      </button>
      ${labelsList
        .map(
          (lbl) => `
        <button class="label-chip ${this._selectedLabel === lbl ? "active" : ""}" data-label="${lbl}">
          ${lbl}
        </button>
      `
        )
        .join("")}
    `;

    bar.querySelectorAll(".label-chip").forEach((chip) => {
      chip.addEventListener("click", () => {
        bar.querySelectorAll(".label-chip").forEach((c) => c.classList.remove("active"));
        chip.classList.add("active");
        this._selectedLabel = chip.dataset.label;
        this._applyLabelFilter();
      });
    });
  }

  _applyLabelFilter() {
    for (const [zid, card] of this._cardsMap.entries()) {
      if (this._selectedLabel === "__ALL__") {
        card.style.display = "flex";
      } else {
        const data = this._extractData();
        const z = data.zones.find((item) => String(item.zone_id) === zid);
        card.style.display = z && z.labels.includes(this._selectedLabel) ? "flex" : "none";
      }
    }
  }

  _renderSettingsView() {
    const data = this._extractData();

    if (Object.keys(this._settingsDraft).length === 0) {
      for (const z of data.zones) {
        this._settingsDraft[String(z.zone_id)] = [...z.labels];
      }
    }

    if (!this._sensorDraft || Object.keys(this._sensorDraft).length === 0) {
      this._sensorDraft = {};
      for (const z of data.zones) {
        this._sensorDraft[String(z.zone_id)] = Array.isArray(z.temp_sensors)
          ? [...z.temp_sensors]
          : (z.temp_sensors ? [z.temp_sensors] : []);
      }
    }

    if (!this._valveModesDraft) {
      this._valveModesDraft = { ...(data.valveModes || {}) };
    }

    // Découverte de tous les capteurs de température disponibles dans Home Assistant
    const allTempSensors = [];
    if (this._hass && this._hass.states) {
      for (const entityId of Object.keys(this._hass.states)) {
        if (!entityId.startsWith("sensor.")) continue;
        const st = this._hass.states[entityId];
        if (!st) continue;
        const dc = st.attributes?.device_class;
        const uom = st.attributes?.unit_of_measurement;
        if (dc === "temperature" || uom === "°C" || uom === "°F" || entityId.includes("temperature")) {
          const friendly = st.attributes?.friendly_name || entityId;
          const currentVal = st.state !== "unavailable" && st.state !== "unknown" ? `${parseFloat(st.state).toFixed(1)}°C` : "--";
          allTempSensors.push({
            id: entityId,
            name: friendly,
            temp: currentVal,
          });
        }
      }
      allTempSensors.sort((a, b) => a.name.localeCompare(b.name));
    }

    const listEl = this.querySelector("#roomLabelsList");
    if (listEl) {
      const datalistHtml = `
        <datalist id="allTempSensorsDatalist">
          ${allTempSensors.map((s) => `<option value="${s.id}">${s.name} (${s.temp})</option>`).join("")}
        </datalist>
      `;

      listEl.innerHTML = datalistHtml + data.zones
        .map((z) => {
          const zid = String(z.zone_id);
          const currentTags = this._settingsDraft[zid] || [];
          const currentSensors = this._sensorDraft[zid] || [];
          const availableForRoom = allTempSensors.filter((s) => !currentSensors.includes(s.id));

          const tagsHtml = currentTags
            .map(
              (tag, idx) => `
            <span class="tag-pill-badge">
              ${tag}
              <span class="tag-remove-btn" data-zid="${zid}" data-idx="${idx}">✕</span>
            </span>
          `
            )
            .join("");

          const sensorsHtml = currentSensors
            .map((sId, sIdx) => {
              const entState = this._hass?.states?.[sId];
              const sName = entState?.attributes?.friendly_name || sId;
              const sVal = entState && entState.state !== "unavailable" && entState.state !== "unknown" ? `${parseFloat(entState.state).toFixed(1)}°C` : "--";
              return `
                <span class="sensor-pill-badge" title="${sId}">
                  🌡️ ${sName} (${sVal})
                  <span class="sensor-remove-btn" data-zid="${zid}" data-idx="${sIdx}">✕</span>
                </span>
              `;
            })
            .join("");

          const sensorAdderHtml = currentSensors.length < 4
            ? `
              <div class="sensor-adder-controls">
                <input type="text" class="sensor-autocomplete-input" id="inputSensor_${zid}" list="allTempSensorsDatalist" placeholder="🔍 Taper pour chercher (${availableForRoom.length} dispo)..." autocomplete="off" />
                <button class="btn-add-sensor" data-zid="${zid}">+ Associer</button>
              </div>
            `
            : `<span class="max-sensors-notice">✓ Limite de 4 capteurs atteinte</span>`;

          const tagsPillsHtml = tagsHtml ? `<div class="pills-container">${tagsHtml}</div>` : "";
          const sensorsPillsHtml = sensorsHtml ? `<div class="pills-container">${sensorsHtml}</div>` : "";

          return `
          <div class="room-label-item">
            <div class="room-label-item-left">
              ${getDeviceSvg(z.primary_device_type, 26, "#38bdf8")}
              <span class="room-label-item-name">${z.name}</span>
            </div>

            <div class="room-section-block">
              <div class="room-section-title">🏷️ Étiquettes (Filtres) :</div>
              <div class="room-tags-editor">
                ${tagsPillsHtml}
                <div class="tag-input-row">
                  <input type="text" class="add-tag-input" id="inputTag_${zid}" placeholder="Ajouter un tag..." />
                  <button class="btn-add-tag" data-zid="${zid}">+ Ajouter</button>
                </div>
              </div>
            </div>

            <div class="room-section-block">
              <div class="room-section-title">🌡️ Capteurs de Température (${currentSensors.length}/4 max) :</div>
              <div class="room-sensors-editor">
                ${sensorsPillsHtml}
                ${sensorAdderHtml}
              </div>
            </div>
          </div>
        `;
        })
        .join("");

      listEl.querySelectorAll(".tag-remove-btn").forEach((btn) => {
        btn.addEventListener("click", () => {
          const zid = btn.dataset.zid;
          const idx = parseInt(btn.dataset.idx, 10);
          if (this._settingsDraft[zid]) {
            this._settingsDraft[zid].splice(idx, 1);
            this._renderSettingsView();
          }
        });
      });

      listEl.querySelectorAll(".btn-add-tag").forEach((btn) => {
        btn.addEventListener("click", () => {
          const zid = btn.dataset.zid;
          const input = listEl.querySelector(`#inputTag_${zid}`);
          const val = input ? input.value.trim() : "";
          if (val) {
            if (!this._settingsDraft[zid]) this._settingsDraft[zid] = [];
            if (!this._settingsDraft[zid].includes(val)) {
              this._settingsDraft[zid].push(val);
            }
            input.value = "";
            this._renderSettingsView();
          }
        });
      });

      listEl.querySelectorAll(".add-tag-input").forEach((input) => {
        input.addEventListener("keydown", (e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            const zid = input.id.replace("inputTag_", "");
            const btn = listEl.querySelector(`.btn-add-tag[data-zid="${zid}"]`);
            btn?.click();
          }
        });
      });

      listEl.querySelectorAll(".sensor-remove-btn").forEach((btn) => {
        btn.addEventListener("click", () => {
          const zid = btn.dataset.zid;
          const idx = parseInt(btn.dataset.idx, 10);
          if (this._sensorDraft[zid]) {
            this._sensorDraft[zid].splice(idx, 1);
            this._renderSettingsView();
          }
        });
      });

      listEl.querySelectorAll(".btn-add-sensor").forEach((btn) => {
        btn.addEventListener("click", () => {
          const zid = btn.dataset.zid;
          const input = listEl.querySelector(`#inputSensor_${zid}`);
          let val = input ? input.value.trim() : "";
          // Vérification si la valeur entrée correspond à un friendly_name ou un entity_id
          const found = allTempSensors.find(
            (s) => s.id.toLowerCase() === val.toLowerCase() || s.name.toLowerCase() === val.toLowerCase()
          );
          if (found) val = found.id;

          if (val) {
            if (!this._sensorDraft[zid]) this._sensorDraft[zid] = [];
            if (!this._sensorDraft[zid].includes(val) && this._sensorDraft[zid].length < 4) {
              this._sensorDraft[zid].push(val);
            }
            this._renderSettingsView();
          }
        });
      });

      listEl.querySelectorAll(".sensor-autocomplete-input").forEach((input) => {
        input.addEventListener("keydown", (e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            const zid = input.id.replace("inputSensor_", "");
            const btn = listEl.querySelector(`.btn-add-sensor[data-zid="${zid}"]`);
            btn?.click();
          }
        });
      });
    }

    const calibBody = this.querySelector("#calibrationTableBody");
    if (calibBody) {
      calibBody.innerHTML = data.allDevices
        .filter((d) => getDeviceTypeCategory(d.device_type) === "VALVE" || getDeviceTypeCategory(d.device_type) === "THERMOSTAT" || getDeviceTypeCategory(d.device_type) === "SENSOR")
        .map((d) => {
          const zone = data.zones.find(
            (z) => String(z.zone_id) === String(d.zone_id) || z.name === d.zone_name
          );
          const zid = zone ? String(zone.zone_id) : String(d.zone_id || "");
          const roomSensors = (this._sensorDraft && this._sensorDraft[zid]) || zone?.temp_sensors || [];

          // Calcul de la température moyenne des capteurs externes de la pièce
          let validTemps = [];
          let sensorDetails = [];
          if (roomSensors.length > 0 && this._hass?.states) {
            for (const sId of roomSensors) {
              const st = this._hass.states[sId];
              if (st && st.state !== "unavailable" && st.state !== "unknown") {
                const num = parseFloat(st.state);
                if (!isNaN(num)) {
                  validTemps.push(num);
                  sensorDetails.push(`${st.attributes?.friendly_name || sId}: ${num.toFixed(1)}°C`);
                }
              }
            }
          }

          const hasSensors = roomSensors.length > 0 && validTemps.length > 0;
          const avgTemp = hasSensors
            ? (validTemps.reduce((acc, v) => acc + v, 0) / validTemps.length).toFixed(1)
            : null;

          // Mode actuel : AUTO vs MANUEL
          const currentMode = this._valveModesDraft?.[d.serial] || data.valveModes?.[d.serial] || "MANUAL";
          const isAuto = hasSensors && currentMode === "AUTO";

          // Calcul de l'offset cible
          const currOffset = d.offset != null ? parseFloat(d.offset) : 0.0;
          const rawTemp = parseFloat(d.raw_inside_temperature ?? zone?.raw_inside_temp ?? zone?.current_temp);
          let targetOffset = currOffset;
          if (hasSensors && !isNaN(rawTemp)) {
            const diff = parseFloat(avgTemp) - rawTemp;
            targetOffset = Math.round(Math.max(-5.0, Math.min(5.0, currOffset + diff)) * 10) / 10;
          }

          const displayedOffset = isAuto ? targetOffset : currOffset;

          const modeHtml = hasSensors
            ? `
              <td>
                <div class="calib-mode-toggle" data-serial="${d.serial}">
                  <button class="calib-mode-btn ${!isAuto ? 'active-manual' : ''}" data-serial="${d.serial}" data-mode="MANUAL">MANUEL</button>
                  <button class="calib-mode-btn ${isAuto ? 'active-auto' : ''}" data-serial="${d.serial}" data-mode="AUTO">AUTO</button>
                </div>
              </td>
            `
            : `<td><span style="color: #64748b; font-size: 11px;">—</span></td>`;

          const avgBadgeHtml = hasSensors
            ? `
              <td>
                <span class="calib-avg-badge" title="${sensorDetails.join('\n')}">
                  🌡️ ${avgTemp}°C <small>(${validTemps.length})</small>
                </span>
              </td>
            `
            : `<td><span style="color: #64748b; font-size: 11px;">—</span></td>`;

          return `
          <tr>
            <td>
              <div style="display: flex; align-items: center; gap: 8px;">
                ${getDeviceSvg(d.device_type, 24, "#38bdf8")}
                <strong>${d.device_type}</strong>
              </div>
            </td>
            <td>${d.zone_name}</td>
            <td><code>${d.serial}</code></td>
            <td>
              <div class="calibration-stepper">
                <input type="range" min="-5.0" max="5.0" step="0.1" value="${displayedOffset.toFixed(1)}" id="sliderCalib_${d.serial}" style="width: 120px; ${isAuto ? 'opacity: 0.6; cursor: not-allowed;' : ''}" ${isAuto ? 'disabled' : ''} />
                <span class="calib-val-badge" id="badgeCalib_${d.serial}">${displayedOffset > 0 ? '+' : ''}${displayedOffset.toFixed(1)}°C</span>
              </div>
            </td>
            ${modeHtml}
            ${avgBadgeHtml}
            <td>
              <button class="btn-apply-offset" data-serial="${d.serial}" ${isAuto ? 'disabled style="opacity: 0.4; cursor: not-allowed;"' : ''}>${isAuto ? 'Auto-calibré' : 'Appliquer'}</button>
            </td>
          </tr>
        `;
        })
        .join("");

      calibBody.querySelectorAll(".calib-mode-btn").forEach((btn) => {
        btn.addEventListener("click", () => {
          const serial = btn.dataset.serial;
          const mode = btn.dataset.mode;
          if (!this._valveModesDraft) this._valveModesDraft = {};
          this._valveModesDraft[serial] = mode;

          this._callService("domolink_tado", "set_valve_calibration_mode", {
            device_serial: serial,
            mode: mode,
          });

          this._renderSettingsView();
        });
      });

      calibBody.querySelectorAll("input[type='range']").forEach((slider) => {
        const serial = (slider.id || "").replace("sliderCalib_", "");
        const badge = calibBody.querySelector(`#badgeCalib_${serial}`);
        slider.addEventListener("input", () => {
          const val = parseFloat(slider.value).toFixed(1);
          if (badge) badge.textContent = `${val > 0 ? "+" : ""}${val}°C`;
        });
      });

      calibBody.querySelectorAll(".btn-apply-offset").forEach((btn) => {
        btn.addEventListener("click", () => {
          if (btn.disabled) return;
          const serial = btn.dataset.serial;
          const slider = calibBody.querySelector(`#sliderCalib_${serial}`);
          const offset = slider ? parseFloat(slider.value) : 0.0;
          this._callService("domolink_tado", "set_temperature_offset", {
            device_serial: serial,
            offset: offset,
          });
          btn.textContent = "✓ Appliqué";
          setTimeout(() => { btn.textContent = "Appliquer"; }, 2000);
        });
      });
    }

    const hwBody = this.querySelector("#hardwareTableBody");
    if (hwBody) {
      hwBody.innerHTML = data.allDevices
        .map(
          (d) => `
          <tr>
            <td>
              <div style="display: flex; align-items: center; gap: 8px;">
                ${getDeviceSvg(d.device_type, 22, "#94a3b8")}
                <span>${d.device_type}</span>
              </div>
            </td>
            <td><code>${d.serial}</code></td>
            <td>${d.zone_name}</td>
            <td>
              <span style="color: ${d.battery_state === 'NORMAL' ? '#10b981' : '#ef4444'}; font-weight: 700;">
                ${d.battery_percentage}
              </span>
            </td>
            <td>
              <span style="color: #38bdf8; font-weight: 700;">● En ligne</span>
            </td>
            <td><code>${d.current_firmware}</code></td>
          </tr>
        `
        )
        .join("");
    }

    this._renderApkSettingsCards(data);
  }

  _renderApkSettingsCards(data) {
    const snap = this._devSnapshot || {};

    // 1. Qualité de l'Air & Aération (airComfort)
    const acContainer = this.querySelector("#airComfortContainer");
    const acSummaryPill = this.querySelector("#airComfortSummaryPill");
    if (acContainer) {
      const acGlobal = snap.air_comfort || snap.airComfort || {};
      const comfortZones = data.zones.filter((z) => z.air_comfort);
      if (acSummaryPill) {
        const homeFresh = acGlobal.freshness?.value || acGlobal.home_freshness || (comfortZones.length ? "Surveillé" : "En attente");
        acSummaryPill.textContent = homeFresh;
      }
      if (comfortZones.length > 0) {
        acContainer.innerHTML = comfortZones.map((z) => {
          const badge = this._getAirComfortBadge(z.air_comfort) || { label: "Frais", icon: "🍃", cls: "ac-fresh" };
          const advice = z.air_comfort?.advice || z.air_comfort?.message || "";
          return `
            <div class="apk-item-card">
              <div class="apk-item-top">
                <span style="font-weight:800;font-size:14px;color:#fff;">${z.name}</span>
                <span class="indicator-badge ${badge.cls}">${badge.icon} ${badge.label}</span>
              </div>
              <div style="font-size:12px;color:#94a3b8;">
                Temp : <b style="color:#fff;">${z.current_temp}°C</b> • Humidité : <b style="color:#fff;">${z.humidity}</b>
              </div>
              ${advice ? `<div style="font-size:11px;color:#38bdf8;">${advice}</div>` : ""}
            </div>
          `;
        }).join("");
      } else {
        acContainer.innerHTML = `<div style="font-size:13px;color:#94a3b8;">Aucune donnée Air Comfort remontée pour le moment.</div>`;
      }
    }

    // 2. Mobiles & Géolocalisation (mobileDevices)
    const mobContainer = this.querySelector("#mobileDevicesContainer");
    if (mobContainer) {
      const mobs = snap.mobile_devices || snap.mobileDevices || [];
      if (mobs.length > 0) {
        mobContainer.innerHTML = mobs.map((m) => {
          const devId = m.id || m.device_id || m.name;
          const isHome = m.location?.atHome ?? m.at_home ?? m.atHome ?? false;
          const geoOn = m.settings?.geoTrackingEnabled ?? m.geo_tracking_enabled ?? true;
          const model = m.deviceMetadata?.model || m.model || m.os || "Mobile";
          return `
            <div class="apk-item-card">
              <div class="apk-item-top">
                <div>
                  <div style="font-weight:800;font-size:14px;color:#fff;">📱 ${m.name || devId}</div>
                  <div style="font-size:11px;color:#94a3b8;">${model}</div>
                </div>
                <span class="dev-pill ${isHome ? "ok" : "warn"}">${isHome ? "🏠 À la maison" : "🚶 Absent"}</span>
              </div>
              <div class="apk-item-top" style="margin-top:4px;">
                <span style="font-size:12px;color:#cbd5e1;">GeoTracking Tado</span>
                <label class="switch">
                  <input type="checkbox" class="mobile-geotrack-toggle" data-device-id="${devId}" ${geoOn ? "checked" : ""}>
                  <span class="slider-round"></span>
                </label>
              </div>
            </div>
          `;
        }).join("");

        mobContainer.querySelectorAll(".mobile-geotrack-toggle").forEach((inp) => {
          inp.addEventListener("change", async (e) => {
            await this._wsOrService(
              "domolink_tado/set_mobile_geotracking",
              { device_id: inp.dataset.deviceId, enabled: !!e.target.checked },
              "set_mobile_geotracking",
              { device_id: inp.dataset.deviceId, enabled: !!e.target.checked }
            );
          });
        });
      } else {
        mobContainer.innerHTML = `<div style="font-size:13px;color:#94a3b8;">Aucun appareil mobile Tado enregistré.</div>`;
      }
    }

    // 3. Pompe à chaleur & Loi d'eau
    const hpCard = this.querySelector("#heatPumpSettingsCard");
    const hpContainer = this.querySelector("#heatPumpContainer");
    const hpState = snap.heat_pump_state || snap.heatPumpState || null;
    const flowOpt = snap.flow_temp_opt || snap.flowTempOpt || null;
    if (hpCard && hpContainer) {
      if (hpState || flowOpt) {
        hpCard.style.display = "block";
        const maxFlow = flowOpt?.maxFlowTemperatureCelsius ?? flowOpt?.max_flow_temp ?? 55;
        const loadShift = hpState?.loadShiftingEnabled ?? hpState?.load_shifting_enabled ?? false;
        hpContainer.innerHTML = `
          <div class="apk-grid-list">
            <div class="apk-item-card">
              <div style="font-weight:800;font-size:13px;color:#fff;">🌡️ Température de départ max</div>
              <div style="display:flex;gap:8px;align-items:center;">
                <input type="number" class="form-input" id="inputMaxFlowTemp" min="25" max="80" step="1" value="${maxFlow}" style="width:90px;" />
                <span style="font-size:12px;color:#94a3b8;">°C</span>
                <button class="btn-save-all" id="btnSaveFlowTemp" style="margin:0;padding:8px 14px;font-size:12px;">Appliquer</button>
              </div>
            </div>
            <div class="apk-item-card">
              <div class="apk-item-top">
                <div>
                  <div style="font-weight:800;font-size:13px;color:#fff;">⚡ Décalage de charge (Load Shifting)</div>
                  <div style="font-size:11px;color:#94a3b8;">Optimise les cycles selon les tarifs</div>
                </div>
                <label class="switch">
                  <input type="checkbox" id="toggleLoadShifting" ${loadShift ? "checked" : ""}>
                  <span class="slider-round"></span>
                </label>
              </div>
              <button class="btn-save-all" id="btnDhwBoost" style="margin:4px 0 0 0;padding:9px 14px;font-size:12px;background:linear-gradient(135deg,#f59e0b,#ea580c);">
                🔥 Boost Eau Chaude (ECS)
              </button>
            </div>
          </div>
        `;
        hpContainer.querySelector("#btnSaveFlowTemp")?.addEventListener("click", async () => {
          const val = parseFloat(hpContainer.querySelector("#inputMaxFlowTemp")?.value);
          if (!isNaN(val)) {
            await this._wsOrService("domolink_tado/set_flow_temp_optimization", { max_flow_temp: val }, "set_flow_temp_optimization", { max_flow_temp: val });
            this._flashBtn(hpContainer.querySelector("#btnSaveFlowTemp"), "✓");
          }
        });
        hpContainer.querySelector("#toggleLoadShifting")?.addEventListener("change", async (e) => {
          await this._wsOrService("domolink_tado/set_heat_pump_load_shifting", { enabled: !!e.target.checked }, "set_heat_pump_load_shifting", { enabled: !!e.target.checked });
        });
        hpContainer.querySelector("#btnDhwBoost")?.addEventListener("click", async () => {
          await this._wsOrService("domolink_tado/boost_dhw", {}, "boost_dhw", {});
          this._flashBtn(hpContainer.querySelector("#btnDhwBoost"), "✓ Boost ECS lancé !");
        });
      } else {
        hpCard.style.display = "none";
      }
    }

    // 4. Tado X & Thread
    const txContainer = this.querySelector("#tadoXThreadContainer");
    if (txContainer) {
      const routers = snap.thread_border_routers || snap.threadBorderRouters || [];
      const devices = snap.devices || data.allDevices || [];
      const routersHtml = routers.length > 0
        ? routers.map((r) => `
            <div class="apk-item-card">
              <div class="apk-item-top">
                <span style="font-weight:800;font-size:13px;color:#fff;">🌐 ${r.name || r.borderRouterName || "Border Router Thread"}</span>
                <span class="dev-pill ${r.online !== false ? "ok" : "bad"}">${r.online !== false ? "🟢 En ligne" : "🔴 Hors ligne"}</span>
              </div>
              <div style="font-size:11px;color:#94a3b8;">ID : <code>${r.id || r.networkName || "Thread"}</code></div>
            </div>
          `).join("")
        : `<div class="apk-item-card"><div style="font-size:12px;color:#94a3b8;">Aucun routeur de bordure Thread Tado X détecté.</div></div>`;

      const devsHtml = devices.map((d) => {
        const sn = d.serial || d.serialNumber || d.serial_number || "";
        const name = d.zone_name || d.zoneName || d.device_type || d.deviceType || sn;
        if (!sn) return "";
        return `
          <div class="apk-item-card">
            <div class="apk-item-top">
              <div>
                <div style="font-weight:800;font-size:13px;color:#fff;">${name}</div>
                <div style="font-size:11px;color:#94a3b8;"><code>${sn}</code></div>
              </div>
              <button class="modal-opt-btn primary btn-beep-device" data-serial="${sn}">🔔 Biper</button>
            </div>
          </div>
        `;
      }).join("");

      txContainer.innerHTML = `<div class="apk-grid-list">${routersHtml}${devsHtml}</div>`;
      txContainer.querySelectorAll(".btn-beep-device").forEach((btn) => {
        btn.addEventListener("click", async () => {
          const serial = btn.dataset.serial;
          await this._wsOrService(
            "domolink_tado/beep_device",
            { device_serial: serial, serial_number: serial },
            "beep_device",
            { device_serial: serial }
          );
          this._flashBtn(btn, "🔔 Bip !");
        });
      });
    }
  }

  _saveAllLabelsFromDraft() {
    this._callService("domolink_tado", "save_room_labels", {
      labels: this._settingsDraft,
    });
    if (this._sensorDraft) {
      this._callService("domolink_tado", "save_room_sensors", {
        sensors: this._sensorDraft,
      });
    }
    const saveBtn = this.querySelector("#btnSaveLabels");
    if (saveBtn) {
      saveBtn.textContent = "✓ Paramètres enregistrés !";
      setTimeout(() => {
        saveBtn.textContent = "💾 Sauvegarder les paramètres";
      }, 2500);
    }
  }

  async _refreshLocalBridgeCard() {
    try {
      if (this._hass && typeof this._hass.callWS === "function") {
        const snap = await this._hass.callWS({ type: "domolink_tado/get_dev_snapshot" });
        const discovery = snap?.local_bridge?.discovery;
        if (discovery) {
          this._applyLocalBridgeStatus(discovery);
        }
      }
    } catch (_) {}
  }

  _applyLocalBridgeStatus(st) {
    const pill = this.querySelector("#localBridgeStatusPill");
    const info = this.querySelector("#localBridgeDiscoveryInfo");
    if (pill) {
      const cnt = st?.mapped_count || 0;
      if (cnt > 0) {
        pill.textContent = `🟢 Actif (${cnt} zone(s) en LAN)`;
        pill.style.background = "rgba(16, 185, 129, 0.15)";
        pill.style.color = "#4ade80";
        pill.style.borderColor = "rgba(16, 185, 129, 0.35)";
      } else {
        pill.textContent = "⚪ Non mappé (Cloud)";
        pill.style.background = "rgba(148, 163, 184, 0.15)";
        pill.style.color = "#cbd5e1";
        pill.style.borderColor = "rgba(148, 163, 184, 0.3)";
      }
    }
    if (info && st) {
      const hkList = (st.homekit_entries || []).map((e) => e.title).join(", ") || "Aucune";
      const matterList = (st.matter_entries || []).map((e) => e.title).join(", ") || "Aucune";
      const pendHk = (st.pending_homekit_flows || []).map((f) => f.title).join(", ") || "Aucun";
      info.innerHTML = `
        Intégrations HomeKit actives : <b>${hkList}</b> • Intégrations Matter : <b>${matterList}</b><br/>
        Ponts en attente d'appairage détectés sur le LAN : <b style="color:#38bdf8;">${pendHk}</b>
      `;
    }
  }

  async _fetchDevSnapshot() {
    const syncEl = this.querySelector("#devLastSyncLabel");
    if (syncEl) syncEl.textContent = "Chargement du snapshot mémoire Home Assistant...";
    try {
      if (this._hass && typeof this._hass.callWS === "function") {
        const snap = await this._hass.callWS({ type: "domolink_tado/get_dev_snapshot" });
        this._devSnapshot = snap || {};
        if (syncEl) {
          const ts = snap?.last_update ? new Date(snap.last_update).toLocaleTimeString("fr-FR") : new Date().toLocaleTimeString("fr-FR");
          syncEl.textContent = `Snapshot mémoire synchronisé à ${ts} • 0 requête Cloud Tado consommée`;
        }
        this._renderDevView();
      }
    } catch (err) {
      if (syncEl) syncEl.textContent = `Erreur lecture WebSocket DEV : ${err?.message || err}`;
      // Fallback: build partial snapshot from HA states if WS unavailable
      this._renderDevView();
    }
  }

  _fmtAge(sec) {
    if (sec === null || sec === undefined) return "Non chargé";
    if (sec < 60) return `${sec}s`;
    if (sec < 3600) return `${Math.floor(sec / 60)}min`;
    return `${(sec / 3600).toFixed(1)}h`;
  }

  _renderDevJsonInspector() {
    const pre = this.querySelector("#devJsonOutput");
    if (!pre || !this._devSnapshot) return;
    const filterKey = this.querySelector("#devJsonFilterSelect")?.value || "__ALL__";
    const payload = filterKey === "__ALL__" ? this._devSnapshot : (this._devSnapshot[filterKey] ?? {});
    pre.textContent = JSON.stringify(payload, null, 2);
  }

  _renderDevView() {
    const snap = this._devSnapshot;
    if (!snap) return;

    // 1. Engine KPIs: QuotaBudget, Circuit Breaker, Pont Local, WindowGuard
    const engineGrid = this.querySelector("#devEngineKpiGrid");
    if (engineGrid) {
      const rl = snap.rate_limit || {};
      const b = snap.budget || {};
      const lb = snap.local_bridge || {};
      const wg = snap.window_guard || {};
      const activeEps = Object.values(wg.active_episodes || {});
      const mappedCount = Object.keys(lb.zones_mapped || {}).length;

      engineGrid.innerHTML = `
        <div class="dev-kpi-card">
          <div class="dev-kpi-title">⚡ Quota & Palier (QuotaBudget)</div>
          <div class="dev-kpi-val">${rl.remaining ?? "--"} <span style="font-size: 13px; color: #94a3b8;">/ ${rl.limit ?? "--"} req</span></div>
          <div class="dev-kpi-sub">
            Palier : <span class="dev-pill info">${b.tier || rl.tier || "UNKNOWN"}</span>
            • Reset dans <b>${this._fmtAge(rl.seconds_to_reset ?? rl.reset_seconds)}</b><br/>
            Polling : <b>${snap.update_interval_seconds ?? "--"}s</b> • Échecs : <b>${snap.consecutive_failures ?? 0}</b>
          </div>
        </div>

        <div class="dev-kpi-card">
          <div class="dev-kpi-title">🛡️ Gouvernance & Disjoncteur</div>
          <div class="dev-kpi-val">${rl.circuit_breaker_active ? "🔴 DISJONCTEUR ACTIF" : "🟢 NOMINAL"}</div>
          <div class="dev-kpi-sub">
            Poll : <span class="dev-pill ${b.can_spend_poll ? "ok" : "bad"}">${b.can_spend_poll ? "OK" : "BLOQUÉ"}</span>
            Bg : <span class="dev-pill ${b.can_spend_background ? "ok" : "warn"}">${b.can_spend_background ? "OK" : "ÉCO"}</span>
            Cmd : <span class="dev-pill ${b.can_spend_command ? "ok" : "bad"}">${b.can_spend_command ? "OK" : "0"}</span><br/>
            Âges : Disc. ${this._fmtAge(b.discovery_age_s)} • GQL ${this._fmtAge(b.graphql_age_s)} • Minder ${this._fmtAge(b.minder_age_s)}
          </div>
        </div>

        <div class="dev-kpi-card">
          <div class="dev-kpi-title">🏠 Pont Local LAN (0 Token Cloud)</div>
          <div class="dev-kpi-val">${lb.active ? `🟢 ACTIF (${mappedCount} zones)` : "⚪ INACTIF"}</div>
          <div class="dev-kpi-sub">
            ${lb.active
              ? `Bypass HomeKit/Matter prêt : ${Object.values(lb.zones_mapped || {}).slice(0, 3).join(", ")}${mappedCount > 3 ? "..." : ""}`
              : "Aucune entité HomeKit Controller ou Matter Tado mappée sur le LAN."}
          </div>
        </div>

        <div class="dev-kpi-card">
          <div class="dev-kpi-title">🪟 WindowGuard (Événementiel)</div>
          <div class="dev-kpi-val">${activeEps.length > 0 ? `💨 ${activeEps.length} Ouverture(s)` : "🔒 Toutes Fermées"}</div>
          <div class="dev-kpi-sub">
            ${activeEps.length > 0
              ? activeEps.map((e) => `Zone ${e.zone_id} (${e.reason}, overlay=${e.we_own_overlay ? "oui" : "non"})`).join("<br/>")
              : "0 appel Cloud au repos • Protection gel 30min active."}
          </div>
        </div>
      `;
    }

    // 2. Microservices Cloud v10.9 & Solaire
    const msGrid = this.querySelector("#devMicroservicesGrid");
    if (msGrid) {
      const bc = snap.boiler_care || {};
      const ei = snap.energy_insights || {};
      const w = snap.weather || {};
      const incCount = (bc.incidents || []).length;
      const hopsList = snap.hops_actionable_devices || [];

      msGrid.innerHTML = `
        <div class="dev-kpi-card">
          <div class="dev-kpi-title">🔥 Boiler Care (Minder & Ivar)</div>
          <div class="dev-kpi-val">${bc.daily_running_hours ?? 0}h <span style="font-size: 13px; color: #94a3b8;">(${bc.daily_running_seconds ?? 0}s)</span></div>
          <div class="dev-kpi-sub">
            Modèle Ivar : <b>${bc.boiler_model || (bc.boiler_id ? `ID ${bc.boiler_id}` : "N/A")}</b><br/>
            Chaudière : <b>${bc.boiler_present ? "Oui" : "Non"}</b> • Plancher ch. : <b>${bc.underfloor_heating_present ? "Oui" : "Non"}</b><br/>
            Incidents : <span class="dev-pill ${incCount > 0 ? "bad" : "ok"}">${incCount > 0 ? `${incCount} Alerte(s)` : "Aucun"}</span>
          </div>
        </div>

        <div class="dev-kpi-card">
          <div class="dev-kpi-title">🌿 Energy IQ & Économies</div>
          <div class="dev-kpi-val">${ei.total_savings_percentage ?? 0}% <span style="font-size: 12px; color: #94a3b8;">ce mois</span></div>
          <div class="dev-kpi-sub">
            Auto-Assist : <span class="dev-pill ${ei.has_auto_assist ? "ok" : "info"}">${ei.has_auto_assist ? "Actif" : "Standard"}</span> • Fenêtres : <b>${ei.open_window_detections ?? 0}</b><br/>
            Soleil : <b>${ei.sunshine_duration_hours ?? 0}h</b> • Absence : <b>${ei.away_duration_hours ?? 0}h</b> • Manuel : <b>${ei.manual_control_saving ?? 0}%</b>
          </div>
        </div>

        <div class="dev-kpi-card">
          <div class="dev-kpi-title">♨️ Pompe à Chaleur (COP)</div>
          <div class="dev-kpi-val">${ei.cop_heating != null ? `COP ${ei.cop_heating}` : "N/A"}</div>
          <div class="dev-kpi-sub">
            Chauffage : <b>${ei.cop_heating ?? "--"}</b> • Eau Chaude (ECS) : <b>${ei.cop_dhw ?? "--"}</b><br/>
            Hops à traiter : <span class="dev-pill ${hopsList.length > 0 ? "warn" : "ok"}">${hopsList.length} appareil(s)</span>
          </div>
        </div>

        <div class="dev-kpi-card">
          <div class="dev-kpi-title">☀️ Météo & Physique Extérieure</div>
          <div class="dev-kpi-val">${w.solar_intensity ?? "--"}% <span style="font-size: 13px; color: #94a3b8;">solaire</span></div>
          <div class="dev-kpi-sub">
            État : <b>${w.weather_state || "--"}</b> • Ext. : <b>${w.outdoor_temperature ?? "--"}°C / ${w.outdoor_humidity ?? "--"}%</b><br/>
            Rosée ext. : <b>${w.outdoor_dew_point ?? "--"}°C</b> • Hum. abs. : <b>${w.outdoor_absolute_humidity ?? "--"} g/m³</b>
          </div>
        </div>
      `;

      const hopsEl = this.querySelector("#devHopsAlertsContainer");
      if (hopsEl) {
        if (hopsList.length > 0 || (ei.open_window_advice || []).length > 0) {
          hopsEl.innerHTML = `
            <div style="background: rgba(245, 158, 11, 0.1); border: 1px solid rgba(245, 158, 11, 0.35); border-radius: 12px; padding: 12px; font-size: 12px; color: #fde68a;">
              <b>⚠️ Alertes Hops & Conseils Cloud :</b>
              ${hopsList.map((h) => `<span class="dev-pill warn" style="margin-left: 6px;">${h.serialNumber || h.id || "Appareil"}: ${JSON.stringify(h)}</span>`).join("")}
              ${(ei.open_window_advice || []).map((a) => `<span class="dev-pill info" style="margin-left: 6px;">Conseil Fenêtre: ${a.id || "Actif"}</span>`).join("")}
            </div>
          `;
        } else {
          hopsEl.innerHTML = "";
        }
      }
    }

    // 3. Matrice Zones (Plannings, Physique, Pont LAN)
    const zBody = this.querySelector("#devZonesTableBody");
    if (zBody) {
      zBody.innerHTML = (snap.zones || []).map((z) => {
        const nsc = z.next_schedule_change;
        const nscText = nsc
          ? `${nsc.start ? new Date(nsc.start).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" }) : "--"} → <b>${nsc.setting?.power === "OFF" ? "OFF" : `${nsc.setting?.temperature?.celsius ?? "--"}°C`}</b>`
          : "<span style='color:#64748b'>Aucun</span>";
        const moldCls = z.mold_risk_problem ? "bad" : (z.mold_risk_level === "medium" ? "warn" : "ok");
        const preheatText = z.preheat_advisor
          ? `Départ ${new Date(z.preheat_advisor).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })} (${z.preheat_duration}m)`
          : "Pas de préchauffe";

        return `
          <tr>
            <td>
              <b>${z.name || "Zone"}</b> <code style="color:#94a3b8">#${z.zone_id}</code><br/>
              <span style="font-size:11px; color:#94a3b8;">${z.type || "HEATING"} • ${z.inside_temperature ?? "--"}°C / ${z.humidity ?? "--"}%</span>
            </td>
            <td>
              <span class="dev-pill ${z.link_state === "ONLINE" ? "ok" : "warn"}">${z.link_state || "ONLINE"}</span>
              ${z.preparation ? `<span class="dev-pill info">Préchauffe Tado</span>` : ""}<br/>
              <span style="font-size:11px; color:#cbd5e1;">LAN : ${z.local_entity ? `<code>${z.local_entity}</code>` : "<span style='color:#64748b'>Cloud</span>"}</span>
            </td>
            <td>
              ${nscText}<br/>
              <span style="font-size:11px; color:#94a3b8;">EarlyStart: ${z.early_start_enabled ? "Oui" : "Non"}</span>
            </td>
            <td>
              Rosée <b>${z.dew_point ?? "--"}°C</b> • Abs <b>${z.absolute_humidity ?? "--"} g/m³</b><br/>
              Moisissure : <span class="dev-pill ${moldCls}">${z.mold_risk_level || "normal"}</span>
              ${z.ventilation_recommended ? `<span class="dev-pill info">💨 Aérer</span>` : ""}
            </td>
            <td>
              <b>${z.heating_rate != null ? `${Number(z.heating_rate).toFixed(2)} °C/h` : "--"}</b><br/>
              <span style="font-size:11px; color:#cbd5e1;">${preheatText}</span>
            </td>
          </tr>
        `;
      }).join("");
    }

    // 4. Console Matériel Bas-Niveau GraphQL & Matter
    const dBody = this.querySelector("#devDevicesTableBody");
    if (dBody) {
      dBody.innerHTML = (snap.devices || []).map((d) => `
        <tr>
          <td>
            <b>${d.device_type || "Tado"}</b><br/>
            <code>${d.serial}</code><br/>
            <span style="font-size:11px; color:#94a3b8;">FW: <code>${d.firmware || "--"}</code> • Piles: <b>${d.battery_state || "--"}</b></span>
          </td>
          <td>
            GQL ID : <code>${d.graphql_id || "N/A"}</code><br/>
            <span class="dev-pill ${d.supports_identify ? "info" : ""}">LED: ${d.supports_identify ? "Oui" : "--"}</span>
            <span class="dev-pill ${d.dazzle_enabled ? "ok" : ""}">Dazzle: ${d.dazzle_enabled === true ? "ON" : (d.dazzle_enabled === false ? "OFF" : "--")}</span>
          </td>
          <td>
            Signal : <span class="dev-pill ${d.has_bad_signal ? "bad" : "ok"}">${d.has_bad_signal ? "Faible !" : "Bon"}</span>
            Montage : <b>${d.mounting_state || "--"}</b><br/>
            Offset : <b>${d.mounted_offset != null ? `${d.mounted_offset}°C` : "--"}</b><br/>
            <span style="font-size:10px; color:#64748b;">Contact : ${d.connection_timestamp ? new Date(d.connection_timestamp).toLocaleString("fr-FR") : "--"}</span>
          </td>
          <td style="font-size:11px;">
            Control : <code>${d.control_mode || "--"}</code><br/>
            Relay : <code>${d.relay_mode || "--"}</code><br/>
            Interface : <code>${d.therm_interface_type || "--"}</code>
          </td>
          <td>
            <div style="display:flex; flex-wrap:wrap; gap:6px;">
              <button class="dev-btn dev-mini-btn btn-dev-identify" data-serial="${d.serial}" title="Faire clignoter l'écran LED (1 req)">💡 LED</button>
              <button class="dev-btn dev-btn-warn dev-mini-btn btn-dev-reboot" data-serial="${d.serial}" title="Redémarrer l'appareil (1 req)">🔄 Reboot</button>
              <button class="dev-btn dev-mini-btn btn-dev-dazzle" data-serial="${d.serial}" data-enabled="${d.dazzle_enabled ? "true" : "false"}" title="Basculer Dazzle">🌓 Dazzle</button>
              <button class="dev-btn dev-btn-ok dev-mini-btn btn-dev-matter" data-serial="${d.serial}" title="Lire Passcode & Discriminator Matter (Tado X)">🔑 Matter</button>
            </div>
          </td>
        </tr>
      `).join("");

      dBody.querySelectorAll(".btn-dev-identify").forEach((btn) => {
        btn.addEventListener("click", () => {
          const serial = btn.dataset.serial;
          this._callService("domolink_tado", "identify_device", { device_serial: serial });
          btn.textContent = "✨ Clignote...";
          setTimeout(() => { btn.textContent = "💡 LED"; }, 2500);
        });
      });

      dBody.querySelectorAll(".btn-dev-reboot").forEach((btn) => {
        btn.addEventListener("click", () => {
          const serial = btn.dataset.serial;
          this._callService("domolink_tado", "reboot_device", { device_serial: serial });
          btn.textContent = "⏳ Envoyé";
          setTimeout(() => { btn.textContent = "🔄 Reboot"; }, 2500);
        });
      });

      dBody.querySelectorAll(".btn-dev-dazzle").forEach((btn) => {
        btn.addEventListener("click", () => {
          const serial = btn.dataset.serial;
          const currentlyEnabled = btn.dataset.enabled === "true";
          this._callService("domolink_tado", "set_device_dazzle", {
            device_serial: serial,
            enabled: !currentlyEnabled,
          });
          btn.textContent = !currentlyEnabled ? "🌓 ON" : "🌓 OFF";
          btn.dataset.enabled = !currentlyEnabled ? "true" : "false";
        });
      });

      dBody.querySelectorAll(".btn-dev-matter").forEach((btn) => {
        btn.addEventListener("click", async () => {
          const serial = btn.dataset.serial;
          const banner = this.querySelector("#devMatterSecretBanner");
          if (banner) {
            banner.innerHTML = `<div class="dev-pill info">Interrogation GraphQL Matter pour ${serial}...</div>`;
          }
          try {
            const res = await this._hass.callWS({
              type: "domolink_tado/get_matter_provisioning",
              device_serial: serial,
            });
            if (banner) {
              if (res && (res.passcode || res.discriminator)) {
                banner.innerHTML = `<div class="dev-pill ok" style="padding: 8px 14px; font-size: 13px;">🔑 Matter (${serial}) — Passcode : <b>${res.passcode}</b> • Discriminator : <b>${res.discriminator}</b></div>`;
              } else {
                banner.innerHTML = `<div class="dev-pill warn" style="padding: 8px 14px;">ℹ️ ${serial} ne retourne pas de données Matter Provisioning (appareil V3/V3+ ou non Tado X).</div>`;
              }
            }
          } catch (err) {
            if (banner) {
              banner.innerHTML = `<div class="dev-pill bad">Erreur Matter ${serial} : ${err?.message || err}</div>`;
            }
          }
        });
      });
    }

    // 5. Raw JSON Inspector
    this._renderDevJsonInspector();
  }
}

/* =========================================================================
 * 🎆 SOCRATE RULES - EASTER EGG MODULE
 * ========================================================================= */
function launchSocrateRulesEasterEgg(targetRoot) {
  if (targetRoot.getElementById?.("socrate-rules-overlay") || targetRoot.querySelector?.("#socrate-rules-overlay")) return;

  if (!document.getElementById("socrate-rules-fonts")) {
    const fontLink = document.createElement("link");
    fontLink.id = "socrate-rules-fonts";
    fontLink.rel = "stylesheet";
    fontLink.href = "https://fonts.googleapis.com/css2?family=Orbitron:wght@500;900&family=Poppins:wght@300;600&display=swap";
    document.head.appendChild(fontLink);
  }

  const overlay = document.createElement("div");
  overlay.id = "socrate-rules-overlay";
  overlay.innerHTML = `
    <style>
      #socrate-rules-overlay {
        position: fixed;
        top: 0;
        left: 0;
        width: 100vw;
        height: 100vh;
        z-index: 999999;
        background-color: #030008;
        font-family: 'Poppins', sans-serif;
        display: flex;
        justify-content: center;
        align-items: center;
        overflow: hidden;
        user-select: none;
        -webkit-user-select: none;
        opacity: 0;
        transition: opacity 0.35s ease, transform 0.35s ease;
      }
      #socrate-rules-overlay * {
        margin: 0;
        padding: 0;
        box-sizing: border-box;
      }
      #socrate-rules-overlay canvas {
        position: absolute;
        top: 0;
        left: 0;
        width: 100%;
        height: 100%;
        z-index: 1;
        pointer-events: none;
      }
      #socrate-rules-overlay .socrate-container {
        position: relative;
        z-index: 10;
        text-align: center;
        pointer-events: auto;
      }
      #socrate-rules-overlay h1.socrate-title {
        font-family: 'Orbitron', sans-serif;
        font-size: 6.5rem;
        font-weight: 900;
        letter-spacing: 12px;
        text-transform: uppercase;
        display: inline-block;
        line-height: 1.1;
        filter: 
          drop-shadow(0px 1px 0px #990066)
          drop-shadow(0px 2px 0px #660066)
          drop-shadow(0px 3px 0px #330066)
          drop-shadow(0px 4px 0px #1a0033)
          drop-shadow(0px 12px 15px rgba(0,0,0,0.9))
          drop-shadow(0 0 25px rgba(127, 0, 255, 0.6));
        transition: transform 0.5s cubic-bezier(0.175, 0.885, 0.32, 1.275), filter 0.5s;
        cursor: pointer;
      }
      #socrate-rules-overlay h1.socrate-title:hover {
        transform: scale(1.05);
        filter: 
          drop-shadow(0px 1px 0px #ff007f)
          drop-shadow(0px 2px 0px #990066)
          drop-shadow(0px 3px 0px #660066)
          drop-shadow(0px 4px 0px #330066)
          drop-shadow(0px 5px 0px #1a0033)
          drop-shadow(0px 15px 20px rgba(0,0,0,0.9))
          drop-shadow(0 0 40px rgba(0, 240, 255, 0.9));
      }
      #socrate-rules-overlay .socrate-letter {
        display: inline-block;
        background: linear-gradient(
          to bottom,
          #ff66b3 0%,
          #ff007f 35%,
          #7f00ff 65%,
          #00f0ff 100%
        );
        background-size: 100% 100%;
        -webkit-background-clip: text;
        -webkit-text-fill-color: transparent;
        animation: socrate-wave 1.6s ease-in-out infinite;
      }
      #socrate-rules-overlay p.socrate-sub {
        font-size: 1.1rem;
        color: rgba(255, 255, 255, 0.6);
        margin-top: 30px;
        letter-spacing: 4px;
        text-transform: uppercase;
        font-weight: 300;
        opacity: 0;
        animation: socrate-fadeIn 2s ease forwards 0.8s;
      }
      #socrate-rules-overlay p.socrate-sub strong {
        color: #00f0ff;
        font-weight: 600;
        text-shadow: 0 0 10px rgba(0, 240, 255, 0.5);
      }
      #socrate-rules-overlay p.socrate-exit-hint {
        font-size: 0.95rem;
        color: rgba(255, 255, 255, 0.6);
        margin-top: 16px;
        letter-spacing: 2px;
        text-transform: uppercase;
        font-weight: 300;
        opacity: 0;
        animation: socrate-fadeIn 2s ease forwards 1.1s;
        cursor: pointer;
      }
      #socrate-rules-overlay p.socrate-exit-hint strong {
        color: #ff007f;
        font-weight: 700;
        text-shadow: 0 0 10px rgba(255, 0, 127, 0.6);
      }
      #socrate-rules-overlay .socrate-instructions {
        position: absolute;
        bottom: 40px;
        left: 50%;
        transform: translateX(-50%);
        z-index: 10;
        color: rgba(255, 255, 255, 0.4);
        font-size: 0.8rem;
        letter-spacing: 2px;
        text-transform: uppercase;
        pointer-events: none;
        animation: socrate-pulse 2s infinite;
        text-align: center;
        white-space: nowrap;
      }
      @keyframes socrate-wave {
        0%, 100% { transform: translateY(0); }
        50% { transform: translateY(-25px); }
      }
      @keyframes socrate-fadeIn {
        to { opacity: 1; transform: translateY(0); }
      }
      @keyframes socrate-pulse {
        0%, 100% { opacity: 0.3; }
        50% { opacity: 0.8; }
      }
      @media (max-width: 768px) {
        #socrate-rules-overlay h1.socrate-title {
          font-size: 3rem;
          letter-spacing: 6px;
        }
      }
    </style>
    <canvas id="socrateParticleCanvas"></canvas>
    <div class="socrate-container">
      <h1 class="socrate-title" id="socrateTitle">Socrate Rules</h1>
      <p class="socrate-sub" id="socrateSub">Une expérience visuelle <strong>hautement philosophique</strong>.</p>
      <p class="socrate-exit-hint" id="socrateExitHint">Cliquez 3 fois sur <strong>SOCRATE RULES</strong> pour quitter</p>
    </div>
    <div class="socrate-instructions" id="socrateInstructions">Bougez votre souris & cliquez n'importe où</div>
  `;

  targetRoot.appendChild(overlay);

  requestAnimationFrame(() => {
    overlay.style.opacity = "1";
  });

  const canvas = overlay.querySelector("#socrateParticleCanvas");
  const ctx = canvas.getContext("2d");
  const title = overlay.querySelector("#socrateTitle");

  title.innerHTML = title.textContent
    .split("")
    .map((char, index) => {
      if (char === " ") return "&nbsp;";
      return `<span class="socrate-letter" style="animation-delay: ${index * 0.08}s">${char}</span>`;
    })
    .join("");

  let width, height;
  function resizeCanvas() {
    width = canvas.width = window.innerWidth;
    height = canvas.height = window.innerHeight;
  }
  resizeCanvas();

  const mouse = { x: width / 2, y: height / 2, radius: 180, isDown: false };
  const sparksArray = [];
  const sparksLimit = 400;

  class Spark {
    constructor(x, y) {
      this.x = x !== undefined ? x : Math.random() * width;
      this.y = y !== undefined ? y : Math.random() * height;
      this.vx = (Math.random() - 0.5) * 6;
      this.vy = (Math.random() - 0.5) * 6;
      this.size = Math.random() * 2.5 + 1;
      this.life = 0;
      this.maxLife = Math.random() * 80 + 40;
      const hues = [320, 280, 190, 45];
      this.hue = hues[Math.floor(Math.random() * hues.length)];
    }
    update() {
      this.x += this.vx;
      this.y += this.vy;
      this.vx *= 0.96;
      this.vy *= 0.96;
      this.life++;
      if (this.size > 0.1) this.size -= 0.015;
    }
    draw() {
      const progress = this.life / this.maxLife;
      const alpha = Math.max(0, 1 - progress);
      ctx.save();
      ctx.beginPath();
      ctx.arc(this.x, this.y, this.size, 0, Math.PI * 2);
      ctx.fillStyle = `hsla(${this.hue}, 100%, 65%, ${alpha})`;
      ctx.shadowBlur = 12;
      ctx.shadowColor = `hsla(${this.hue}, 100%, 50%, 0.8)`;
      ctx.fill();
      ctx.restore();
    }
  }

  const particlesArray = [];
  const numberOfParticles = Math.min(120, Math.floor((width * height) / 12000));

  class BackgroundParticle {
    constructor() {
      this.x = Math.random() * width;
      this.y = Math.random() * height;
      this.size = Math.random() * 2 + 1;
      this.baseX = this.x;
      this.baseY = this.y;
      this.density = Math.random() * 20 + 1;
      this.vx = (Math.random() - 0.5) * 0.8;
      this.vy = (Math.random() - 0.5) * 0.8;
      this.color = Math.random() > 0.5 ? "rgba(0, 240, 255," : "rgba(255, 0, 127,";
    }
    update() {
      this.baseX += this.vx;
      this.baseY += this.vy;
      if (this.baseX < 0 || this.baseX > width) this.vx = -this.vx;
      if (this.baseY < 0 || this.baseY > height) this.vy = -this.vy;

      const dx = mouse.x - this.x;
      const dy = mouse.y - this.y;
      const distance = Math.sqrt(dx * dx + dy * dy);
      if (distance < mouse.radius) {
        const force = (mouse.radius - distance) / mouse.radius;
        const directionX = (dx / distance) * force * this.density;
        const directionY = (dy / distance) * force * this.density;
        this.x -= directionX * 3;
        this.y -= directionY * 3;
      } else {
        if (this.x !== this.baseX) {
          const dxBase = this.x - this.baseX;
          this.x -= dxBase * 0.05;
        }
        if (this.y !== this.baseY) {
          const dyBase = this.y - this.baseY;
          this.y -= dyBase * 0.05;
        }
      }
    }
    draw() {
      ctx.beginPath();
      ctx.arc(this.x, this.y, this.size, 0, Math.PI * 2);
      ctx.fillStyle = `${this.color} 0.55)`;
      ctx.fill();
    }
  }

  function initParticles() {
    for (let i = 0; i < numberOfParticles; i++) {
      particlesArray.push(new BackgroundParticle());
    }
  }

  let animId = null;
  let isClosing = false;

  function animate() {
    ctx.fillStyle = "rgba(3, 0, 8, 0.25)";
    ctx.fillRect(0, 0, width, height);

    for (let i = 0; i < particlesArray.length; i++) {
      particlesArray[i].update();
      particlesArray[i].draw();
      for (let j = i + 1; j < particlesArray.length; j++) {
        const dx = particlesArray[i].x - particlesArray[j].x;
        const dy = particlesArray[i].y - particlesArray[j].y;
        const distance = Math.sqrt(dx * dx + dy * dy);
        if (distance < 110) {
          ctx.beginPath();
          ctx.strokeStyle = `rgba(127, 0, 255, ${0.35 - distance / 320})`;
          ctx.lineWidth = 0.7;
          ctx.moveTo(particlesArray[i].x, particlesArray[i].y);
          ctx.lineTo(particlesArray[j].x, particlesArray[j].y);
          ctx.stroke();
        }
      }
    }

    for (let i = 0; i < sparksArray.length; i++) {
      sparksArray[i].update();
      sparksArray[i].draw();
      if (sparksArray[i].life >= sparksArray[i].maxLife || sparksArray[i].size <= 0.1) {
        sparksArray.splice(i, 1);
        i--;
      }
    }

    animId = requestAnimationFrame(animate);
  }

  function onMouseMove(e) {
    mouse.x = e.clientX;
    mouse.y = e.clientY;
    if (sparksArray.length < sparksLimit) {
      for (let i = 0; i < 2; i++) {
        sparksArray.push(new Spark(mouse.x, mouse.y));
      }
    }
  }
  function onTouchMove(e) {
    if (e.touches.length > 0) {
      mouse.x = e.touches[0].clientX;
      mouse.y = e.touches[0].clientY;
      for (let i = 0; i < 3; i++) {
        sparksArray.push(new Spark(mouse.x, mouse.y));
      }
    }
  }
  function onOverlayClick(e) {
    const x = e.clientX || window.innerWidth / 2;
    const y = e.clientY || window.innerHeight / 2;
    for (let i = 0; i < 30; i++) {
      sparksArray.push(new Spark(x, y));
    }
  }

  window.addEventListener("resize", resizeCanvas);
  window.addEventListener("mousemove", onMouseMove);
  window.addEventListener("touchmove", onTouchMove, { passive: true });
  overlay.addEventListener("click", onOverlayClick);

  let exitClicks = [];
  function handleExitClick(clientX, clientY) {
    if (isClosing) return;
    const now = Date.now();
    exitClicks = exitClicks.filter((t) => now - t < 2000);
    exitClicks.push(now);

    const x = clientX || window.innerWidth / 2;
    const y = clientY || window.innerHeight / 2;
    for (let i = 0; i < 60; i++) {
      sparksArray.push(new Spark(x, y));
    }

    if (exitClicks.length >= 3) {
      isClosing = true;
      exitClicks = [];
      for (let i = 0; i < 120; i++) {
        sparksArray.push(new Spark(window.innerWidth / 2, window.innerHeight / 2));
      }
      overlay.style.transition = "opacity 0.38s ease, transform 0.38s ease";
      overlay.style.opacity = "0";
      overlay.style.transform = "scale(1.05)";
      setTimeout(() => {
        cleanup();
      }, 360);
    }
  }

  title.addEventListener("click", (e) => {
    e.stopPropagation();
    handleExitClick(e.clientX, e.clientY);
  });

  const exitHint = overlay.querySelector("#socrateExitHint");
  if (exitHint) {
    exitHint.addEventListener("click", (e) => {
      e.stopPropagation();
      handleExitClick(e.clientX, e.clientY);
    });
  }

  function cleanup() {
    if (animId) {
      cancelAnimationFrame(animId);
      animId = null;
    }
    window.removeEventListener("resize", resizeCanvas);
    window.removeEventListener("mousemove", onMouseMove);
    window.removeEventListener("touchmove", onTouchMove);
    if (overlay.parentNode) {
      overlay.parentNode.removeChild(overlay);
    }
  }

  initParticles();
  animate();
}

/* =========================================================================
 * 🔌 CUSTOM ELEMENT & LOVELACE CARD REGISTRATION
 * ========================================================================= */
class DomolinkTadoCard extends DomolinkTadoPanel {
  setConfig(config) {
    super.setConfig(config);
  }
}

if (!customElements.get("domolink-tado-panel")) {
  customElements.define("domolink-tado-panel", DomolinkTadoPanel);
}
if (!customElements.get("domolink_tado-panel")) {
  customElements.define("domolink_tado-panel", class extends DomolinkTadoPanel {});
}
if (!customElements.get("domolink-tado-card")) {
  customElements.define("domolink-tado-card", DomolinkTadoCard);
}

window.customCards = window.customCards || [];
if (!window.customCards.some((c) => c.type === "domolink-tado-card")) {
  window.customCards.push({
    type: "domolink-tado-card",
    name: "DomoLink-Tado Card",
    description: "Panneau de pilotage complet haute résolution pour radiateurs et thermostats Tado",
    preview: true,
  });
}
