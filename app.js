import {
  FERRY_WAVES,
  AIRPORT_WAVES,
  PIT_STOPS,
  computeWeatherBoost,
  scoreHotspots,
  buildAlphaAlerts,
  buildShiftStrategy,
  buildShiftComparison,
  runQuantitativeForecast,
  findWorstHslDelayZone,
  getScoreTier,
} from './data.js';
import {
  fetchWeather,
  fetchLiveTrains,
  fetchAirportCommuterAlerts,
  fetchOpenSkyPlanes,
  fetchMarineAIS,
  fetchRoadCameras,
  fetchCameraPresets,
  fetchHelsinkiEvents,
  fetchTrafficAnnouncements,
  fetchHighwaySpeeds,
  fetchAllPksTrafficSensors,
  fetchRainRadarTileUrl,
  fetchMaintenanceVehicles,
  fetchFmiAlerts,
  fetchLiigaGames,
  fetchMajorConcerts,
  fetchFinaviaFlights,
  fetchRoadRoute,
  sendAnonNetworkPing,
  fetchAnonNetworkDensity,
  fetchFuelPrices,
  fetchRoadWeather,
  fetchHslOfficialAlerts,
  fetchSpotElectricityPrice,
} from './api.js';

const state = {
  platform: 'all',
  vehicleType: localStorage.getItem('taksitutka_vehicle') || 'xl', // Default: Iso auto / XL (8 hlö)
  city: 'all',
  sortBy: 'copilot',
  searchQuery: '',
  timeOffsetHours: 0,
  camFilter: 'all',
  autoAlertEnabled: false,
  lastSpokenAlertTitle: '',
  lastSpokenBusZoneId: '',
  lastSuggestedSpotId: '',
  copilotDismissedId: '',
  gpsWatchId: null,
  gpsSource: 'none', // none | gps | manual
  gpsSpeedKmh: null,
  gpsAccuracyM: null,
  gpsTrail: [],
  activeRoadRoute: null, // { spotId, distanceKm, durationMin, coords }
  followDriver: true,
  shiftActive: false,
  lastGpsUpdatePos: null,
  wakeLock: null,
  userPos: null,
  trackPin: localStorage.getItem('taksitutka_track_pin') || '',
  sharePin: localStorage.getItem('taksitutka_share_pin') || '',
  lastSharePushTs: 0,
  driverWaitSession: null, // { startedAt, zoneId, zoneName, predictedEur }
  lockedRecommendation: null, // { spotId, lockedAt, rate } — 8 min hysteresis lock
  shiftLog: JSON.parse(localStorage.getItem('taksitutka_shift_log') || '[]'),
  trackedTaxi: null,
  weather: null,
  trains: [],
  commuterAlerts: [],
  planes: [],
  ships: [],
  cameras: [],
  events: [],
  traffic: [],
  highwaySpeeds: [],
  pksSensors: [],
  rainRadarUrl: null,
  plows: [],
  hslDelayed: [],
  hslLiveVehicles: [],
  fmiAlerts: [],
  liigaGames: [],
  majorConcerts: [],
  finavia: { configured: false, flights: [] },
  queueReports: JSON.parse(localStorage.getItem('taksitutka_queue_reports') || '{}'),
  learnedWaits: JSON.parse(localStorage.getItem('taksitutka_learned_waits') || '{}'),
  anonNetworkEnabled: localStorage.getItem('taksitutka_anon_net') === '1',
  anonId:
    localStorage.getItem('taksitutka_anon_id') ||
    (() => {
      const id = 'drv-' + Math.random().toString(36).slice(2, 10);
      localStorage.setItem('taksitutka_anon_id', id);
      return id;
    })(),
  anonNetwork: { totalOnline: 0, drivers: [] },
  fuelPrices: { cheapestDiesel: [], cheapest95: [] },
  fuelType: 'diesel',
  daylightMode: localStorage.getItem('taksitutka_daylight') === '1',
  roadWeather: [],
  hslOfficialAlerts: [],
  spotPrice: null,
  driverBehavior: {
    status: 'idle', // idle | waiting | cruising | jam
    waitZoneId: null,
    waitStartMs: null,
    waitStartPos: null,
  },
  showSatellite: false,
  showRadarTiles: false,
  showCrowding: false,
  showLamSensors: false,
  showHslLive: false,
  showPlanes: true,
  showShips: true,
  showHsl: true,
  showPlows: false,
  showPitStops: false,
  showCameras: false,
  showEvents: false,
  showTraffic: true,
  scoredSpots: [],
  latestAlerts: [],
  quantForecast: null,
};

let map;
let streetTileLayer;
let satelliteTileLayer;
let rainRadarLayer = null;
let heatLayer = null;
let targetLockMarker = null;
let vectorLine = null;
let gpsTrailLine = null;
let hotspotLayer;
let crowdingLayer;
let lamLayer;
let hslLiveLayer;
let planeLayer;
let shipLayer;
let hslLayer;
let plowLayer;
let pitStopLayer;
let cameraLayer;
let eventLayer;
let trafficLayer;
let userMarker = null;
let trackedTaxiMarker = null;
let trackedTaxiTrailLine = null;
const trackedTaxiTrailCoords = [];
let nasaGibsLayer = null;
let incidentLayer = null;
let lastDispatchSeenId = '';
let cachedPhoneBattery = null;
if (navigator.getBattery) {
  navigator.getBattery().then((b) => {
    cachedPhoneBattery = Math.round(b.level * 100);
    b.addEventListener('levelchange', () => {
      cachedPhoneBattery = Math.round(b.level * 100);
    });
  }).catch(() => {});
}
const markerById = new Map();
const hslDelayedMap = new Map();
const hslLiveMap = new Map();

function initMap() {
  map = L.map('map', {
    center: [60.225, 24.91],
    zoom: 11,
    zoomControl: true,
  });

  streetTileLayer = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    attribution: '&copy; OpenStreetMap contributors',
    maxZoom: 19,
  }).addTo(map);

  satelliteTileLayer = L.tileLayer(
    'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
    {
      attribution: '&copy; Esri World Imagery',
      maxZoom: 18,
    }
  );

  const mapEl = document.getElementById('map');
  const syncZoomClass = () => mapEl.classList.toggle('zoom-low', map.getZoom() < 12);
  map.on('zoomend', syncZoomClass);
  syncZoomClass();

  map.on('dragstart', () => {
    state.followDriver = false;
  });

  hotspotLayer = L.layerGroup().addTo(map);
  crowdingLayer = L.layerGroup().addTo(map);
  lamLayer = L.layerGroup().addTo(map);
  hslLiveLayer = L.layerGroup().addTo(map);
  planeLayer = L.layerGroup().addTo(map);
  shipLayer = L.layerGroup().addTo(map);
  hslLayer = L.layerGroup().addTo(map);
  plowLayer = L.layerGroup().addTo(map);
  pitStopLayer = L.layerGroup().addTo(map);
  cameraLayer = L.layerGroup().addTo(map);
  eventLayer = L.layerGroup().addTo(map);
  trafficLayer = L.layerGroup().addTo(map);
}

// Live HSL MQTT WebSocket (wss://mqtt.hsl.fi:443/) — seuraa yli 3 min myöhässä olevia busseja/ratikoita/junia
function startHslDelayRadar() {
  if (!window.mqtt) return;
  try {
    const client = window.mqtt.connect('wss://mqtt.hsl.fi:443/', {
      reconnectPeriod: 15000,
      connectTimeout: 8000,
    });

    client.on('connect', () => {
      client.subscribe([
        '/hfp/v2/journey/ongoing/vp/tram/#',
        '/hfp/v2/journey/ongoing/vp/metro/#',
        '/hfp/v2/journey/ongoing/vp/train/#',
        '/hfp/v2/journey/ongoing/vp/bus/#',
      ]);
    });

    client.on('message', (topic, message) => {
      try {
        const parsed = JSON.parse(message.toString());
        const vp = parsed.VP;
        if (!vp || vp.lat == null || vp.long == null) return;
        const key = `${vp.oper || ''}-${vp.veh || ''}`;
        const mode = topic.split('/')[5] || 'bus';
        const spdKmh = typeof vp.spd === 'number' ? Math.round(vp.spd * 3.6) : 0;

        // Track live moving fleet for God's Eye city traffic layer
        hslLiveMap.set(key, {
          id: key,
          mode,
          line: vp.desi || mode.toUpperCase(),
          lat: vp.lat,
          lng: vp.long,
          spdKmh,
          updatedAt: Date.now(),
        });

        // HSL HFP v2: dl < 0 means late (seconds). Keep significant delays >= 480s (8 min) or metro/train >= 240s
        const minDelaySec = mode === 'metro' || mode === 'train' ? -240 : -480;
        if (typeof vp.dl === 'number' && vp.dl <= minDelaySec) {
          hslDelayedMap.set(key, {
            id: key,
            mode,
            line: vp.desi || mode.toUpperCase(),
            lat: vp.lat,
            lng: vp.long,
            lateMin: Math.round(Math.abs(vp.dl) / 60),
            updatedAt: Date.now(),
          });
        } else {
          hslDelayedMap.delete(key);
        }
      } catch {
        // ignore malformed packet
      }
    });

    // Periodically prune stale entries & refresh radar UI without spamming DOM
    setInterval(() => {
      const now = Date.now();
      for (const [k, v] of hslDelayedMap.entries()) {
        if (now - v.updatedAt > 90000) hslDelayedMap.delete(k);
      }
      for (const [k, v] of hslLiveMap.entries()) {
        if (now - v.updatedAt > 45000) hslLiveMap.delete(k);
      }
      state.hslDelayed = Array.from(hslDelayedMap.values())
        .sort((a, b) => b.lateMin - a.lateMin)
        .slice(0, 40);
      state.hslLiveVehicles = Array.from(hslLiveMap.values()).slice(0, 180);
      renderOverlayLayers();
      renderAlphaRadar();
    }, 8000);
  } catch {
    // Graceful fallback if MQTT fails
  }
}

function getTargetDate() {
  const d = new Date();
  d.setHours(d.getHours() + state.timeOffsetHours);
  return d;
}

function getWeatherSliceForDate(targetDate) {
  if (!state.weather) return null;
  if (state.timeOffsetHours === 0) return state.weather.current;
  const pad = (n) => String(n).padStart(2, '0');
  const key = `${targetDate.getFullYear()}-${pad(targetDate.getMonth() + 1)}-${pad(targetDate.getDate())}T${pad(targetDate.getHours())}`;
  return state.weather.hourlyMap.get(key) || state.weather.current;
}

function googleMapsUrl(lat, lng) {
  return `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}&travelmode=driving`;
}

function wazeUrl(lat, lng) {
  return `https://waze.com/ul?ll=${lat},${lng}&navigate=yes`;
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// Finnish Speech Synthesis (Hands-free voice guidance)
function speakGuidance() {
  if (!('speechSynthesis' in window)) {
    alert('Selaimesi ei tue puheopastusta.');
    return;
  }
  const top = state.scoredSpots[0];
  if (!top) return;
  const bestApp = top.appRanking[0]?.label || 'Bolt';
  const urgent = state.latestAlerts.find((a) => a.severity === 'critical' || a.severity === 'high');

  let text = `Paras kohde juuri nyt on ${top.name}, ${top.city}. Avaa sovellus ${bestApp}. `;
  if (urgent) {
    text += `Ennakkohälytys: ${urgent.title}. `;
  }
  const jam = state.highwaySpeeds.find((s) => s.level === 'jam');
  if (jam) {
    text += `Huomio: ruuhkaa väylällä ${jam.label}, keskinopeus ${jam.avgSpeed} kilometriä tunnissa.`;
  }

  window.speechSynthesis.cancel();
  const utter = new SpeechSynthesisUtterance(text);
  utter.lang = 'fi-FI';
  utter.rate = 1.02;
  window.speechSynthesis.speak(utter);
}

function renderWeather(weatherSlice) {
  const iconEl = document.getElementById('weather-icon');
  const tempEl = document.getElementById('weather-temp');
  const boostEl = document.getElementById('weather-boost');
  const driverWeatherEl = document.getElementById('driver-weather');

  if (!weatherSlice) {
    iconEl.textContent = '☁️';
    tempEl.textContent = '--°C';
    boostEl.textContent = 'Sää --';
    return;
  }

  const { boost } = computeWeatherBoost(weatherSlice);
  iconEl.textContent = weatherSlice.icon;
  tempEl.textContent = `${weatherSlice.temp}°C • ${weatherSlice.wind} km/h`;
  boostEl.textContent = boost > 0 ? `+${boost}% kysyntä` : 'Normaali keli';
  driverWeatherEl.textContent = `${weatherSlice.icon} ${weatherSlice.temp}°C (${boost > 0 ? `+${boost}%` : 'normaali'})`;
  const easyW = document.getElementById('easy-weather');
  if (easyW) easyW.textContent = `${weatherSlice.icon} ${weatherSlice.temp}°C`;
}

function renderMapHotspots(spots) {
  hotspotLayer.clearLayers();
  markerById.clear();

  // Smooth Uber/Bolt-style thermal heatmap (Leaflet.heat)
  if (heatLayer) {
    map.removeLayer(heatLayer);
    heatLayer = null;
  }
  if (typeof L.heatLayer === 'function') {
    const heatPoints = [];
    spots.forEach((spot) => {
      const intensity = Math.max(0.25, Math.min(1.0, (spot.score - 20) / 80));
      heatPoints.push([spot.lat, spot.lng, intensity]);
      // Subtle surrounding halo points for smooth thermal cloud
      heatPoints.push([spot.lat + 0.004, spot.lng + 0.006, intensity * 0.55]);
      heatPoints.push([spot.lat - 0.004, spot.lng - 0.006, intensity * 0.55]);
    });
    state.hslDelayed.forEach((v) => {
      heatPoints.push([v.lat, v.lng, 0.45]);
    });
    heatLayer = L.heatLayer(heatPoints, {
      radius: 42,
      blur: 30,
      maxZoom: 13,
      minOpacity: 0.35,
      gradient: {
        0.25: '#3b82f6',
        0.5: '#2ed573',
        0.75: '#ff9f1a',
        0.95: '#ff4757',
      },
    }).addTo(map);
  }

  spots.forEach((spot, idx) => {
    const tier = getScoreTier(spot.score);

    // Pulsing CIA-style Target Lock ring & vector line on #1 highest priority hotspot
    if (idx === 0) {
      if (targetLockMarker) map.removeLayer(targetLockMarker);
      targetLockMarker = L.marker([spot.lat, spot.lng], {
        interactive: false,
        icon: L.divIcon({
          className: '',
          html: `<div class="target-lock-ring"></div>`,
          iconSize: [0, 0],
        }),
      }).addTo(map);

      if (vectorLine) {
        map.removeLayer(vectorLine);
        vectorLine = null;
      }
      if (state.userPos) {
        // Draw real OSRM street route if already fetched for this target, otherwise draw straight preview & fetch OSRM
        if (state.activeRoadRoute && state.activeRoadRoute.spotId === spot.id && state.activeRoadRoute.coords.length > 1) {
          vectorLine = L.polyline(state.activeRoadRoute.coords, {
            color: '#0a84ff',
            weight: 4.5,
            opacity: 0.9,
          }).addTo(map);
        } else {
          vectorLine = L.polyline(
            [
              [state.userPos.lat, state.userPos.lng],
              [spot.lat, spot.lng],
            ],
            { color: '#0a84ff', weight: 2.5, dashArray: '6, 8', opacity: 0.85 }
          ).addTo(map);
          refreshRealStreetRoute(spot);
        }
      }
    }

    const icon = L.divIcon({
      className: '',
      html: `
        <div class="hotspot-marker">
          <div class="hotspot-badge ${tier.cls}">${spot.score}</div>
          <div class="hotspot-label">${escapeHtml(spot.shortName)}</div>
        </div>
      `,
      iconSize: [0, 0],
    });

    const bestApp = spot.appRanking[0];
    const distLine =
      spot.distanceKm != null
        ? `<p>📍 <strong>${spot.distanceKm.toFixed(1)} km</strong> (~${spot.driveMin} min)</p>`
        : '';

    const popupHtml = `
      <div class="popup-box">
        <h4>${escapeHtml(spot.name)}</h4>
        <div style="font-size:11.5px;color:#98a9c7;margin-bottom:4px;">${spot.city} • ${tier.label} (${spot.score}/100) • ~${spot.avgFareEur} €</div>
        ${distLine}
        <p><strong>Miksi nyt:</strong> ${escapeHtml(spot.primaryReason)}</p>
        <p style="font-size:11.5px;color:#93c5fd;">${escapeHtml(spot.returnTip)}</p>
        <p><strong>Avaa:</strong> <span class="app-badge ${bestApp.cls}">${bestApp.label}</span></p>
        <div class="popup-links">
          <a href="${googleMapsUrl(spot.lat, spot.lng)}" target="_blank" rel="noopener" style="background:#f5b700;color:#111;">🧭 Maps</a>
          <a href="${wazeUrl(spot.lat, spot.lng)}" target="_blank" rel="noopener" style="background:#33ccff;color:#09131c;">🚗 Waze</a>
          <button type="button" onclick="window.sendDispatchToIosif('${spot.id}')" style="border:none;border-radius:8px;padding:6px 10px;background:#30d158;color:#05140b;font-weight:700;cursor:pointer;">📨 Lähetä Iosifille</button>
        </div>
      </div>
    `;

    const marker = L.marker([spot.lat, spot.lng], { icon })
      .bindPopup(popupHtml)
      .addTo(hotspotLayer);

    markerById.set(spot.id, marker);
  });
}

async function openCameraModal(cam) {
  const modal = document.getElementById('cam-modal');
  const titleEl = document.getElementById('cam-modal-title');
  const subEl = document.getElementById('cam-modal-sub');
  const imgEl = document.getElementById('cam-modal-img');
  const presetsEl = document.getElementById('cam-presets');

  titleEl.textContent = `📷 ${cam.name}`;
  subEl.textContent = `Fintraffic Live-tiekamera • ${new Date().toLocaleTimeString('fi-FI', { hour: '2-digit', minute: '2-digit' })}`;
  imgEl.src = `${cam.imageUrl}?t=${Date.now()}`;
  presetsEl.innerHTML = `<span class="empty-msg">Haetaan kamerasuuntia...</span>`;
  modal.hidden = false;

  const presets = await fetchCameraPresets(cam.id);
  if (!presets || presets.length === 0) {
    presetsEl.innerHTML = '';
    return;
  }

  presetsEl.innerHTML = presets
    .map(
      (p, idx) =>
        `<button class="cam-preset-btn ${idx === 0 ? 'active' : ''}" data-url="${escapeHtml(p.imageUrl)}">${escapeHtml(p.name)}</button>`
    )
    .join('');

  presetsEl.querySelectorAll('.cam-preset-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      presetsEl.querySelectorAll('.cam-preset-btn').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      imgEl.src = `${btn.dataset.url}?t=${Date.now()}`;
    });
  });
}

function renderOverlayLayers() {
  crowdingLayer.clearLayers();
  lamLayer.clearLayers();
  hslLiveLayer.clearLayers();
  planeLayer.clearLayers();
  shipLayer.clearLayers();
  hslLayer.clearLayers();
  plowLayer.clearLayers();
  pitStopLayer.clearLayers();
  cameraLayer.clearLayers();
  eventLayer.clearLayers();
  trafficLayer.clearLayers();

  document.getElementById('net-online-count').textContent = state.anonNetwork?.totalOnline || 0;
  document.getElementById('lam-count').textContent = state.pksSensors.length;
  document.getElementById('hsl-live-count').textContent = state.hslLiveVehicles.length;
  document.getElementById('plane-count').textContent = state.planes.length;
  document.getElementById('ship-count').textContent = state.ships.length;
  document.getElementById('hsl-count').textContent = state.hslDelayed.length;
  document.getElementById('plow-count').textContent = state.plows.length;
  document.getElementById('pitstop-count').textContent = PIT_STOPS.length;
  document.getElementById('camera-count').textContent = state.cameras.length;
  document.getElementById('event-count').textContent = state.events.length;
  document.getElementById('traffic-count').textContent = state.traffic.length;

  // Taxi Crowding / Oversaturation Rings on Map (shows where taxis already pile up!)
  if (state.showCrowding) {
    state.scoredSpots.forEach((spot) => {
      if (spot.taxiCrowding.level === 'low') return;
      const isHigh = spot.taxiCrowding.level === 'high';
      L.circle([spot.lat, spot.lng], {
        radius: isHigh ? 1300 : 900,
        color: spot.taxiCrowding.color,
        weight: 2,
        dashArray: '5, 5',
        fillColor: spot.taxiCrowding.color,
        fillOpacity: isHigh ? 0.22 : 0.12,
        interactive: false,
      }).addTo(crowdingLayer);
    });
  }

  // God's Eye: 54 Fintraffic LAM live highway speed & traffic volume sensors
  if (state.showLamSensors) {
    state.pksSensors.forEach((s) => {
      const icon = L.divIcon({
        className: '',
        html: `<div style="background:${s.color};color:#05080f;font-size:10px;font-weight:800;padding:2px 5px;border-radius:99px;border:1px solid rgba(255,255,255,0.85);box-shadow:0 2px 6px rgba(0,0,0,0.5);transform:translate(-50%,-50%);white-space:nowrap;">${s.avgSpeed}</div>`,
        iconSize: [0, 0],
      });
      L.marker([s.lat, s.lng], { icon })
        .bindPopup(
          `<div class="popup-box"><h4>🚦 ${escapeHtml(s.name)}</h4><p>Keskinopeus: <strong>${s.avgSpeed} km/h</strong> (sujuvuus ${s.minFlow}%)</p><p>Liikennemäärä: <strong>~${s.carsPerHour} autoa/h</strong></p></div>`
        )
        .addTo(lamLayer);
    });
  }

  // God's Eye: Live moving HSL buses, trams, metros & trains colored by speed
  if (state.showHslLive) {
    state.hslLiveVehicles.forEach((v) => {
      const col = v.spdKmh >= 28 ? '#30d158' : v.spdKmh >= 12 ? '#ff9f0a' : '#ff453a';
      L.circleMarker([v.lat, v.lng], {
        radius: 4.5,
        color: '#fff',
        weight: 1,
        fillColor: col,
        fillOpacity: 0.92,
      })
        .bindPopup(`<div class="popup-box"><h4>Linja ${escapeHtml(v.line)}</h4><p>Live-nopeus: <strong>${v.spdKmh} km/h</strong> (${v.mode})</p></div>`)
        .addTo(hslLiveLayer);
    });
  }

  if (state.showPlanes) {
    state.planes.forEach((p) => {
      const color = p.descending ? '#ff9f1a' : '#38bdf8';
      const rot = (p.heading || 0) - 45;
      const icon = L.divIcon({
        className: '',
        html: `<div style="font-size:17px;color:${color};transform:translate(-50%,-50%) rotate(${rot}deg);filter:drop-shadow(0 2px 4px rgba(0,0,0,0.9));">✈️</div>`,
        iconSize: [0, 0],
      });
      const statusTxt = p.descending ? '🛬 Laskeutumassa Helsinki-Vantaalle!' : 'Ilmatilassa';
      L.marker([p.lat, p.lng], { icon })
        .bindPopup(`<div class="popup-box"><h4>✈️ ${escapeHtml(p.callsign)}</h4><p><strong>${statusTxt}</strong></p><p>${escapeHtml(p.label)} • ${p.altMeters} m • ${p.speedKmh} km/h</p></div>`)
        .addTo(planeLayer);
    });
  }

  if (state.showShips) {
    state.ships.forEach((s) => {
      const size = s.isFerry ? '19px' : '14px';
      const icon = L.divIcon({
        className: '',
        html: `<div style="font-size:${size};transform:translate(-50%,-50%);filter:drop-shadow(0 2px 5px rgba(0,0,0,0.9));">${s.isFerry ? '⛴️' : '🚢'}</div>`,
        iconSize: [0, 0],
      });
      const etaTxt = s.etaMin ? `<p style="color:#2ed573;font-weight:700;">Lähestyy satamaa — ETA ~${s.etaMin} min</p>` : '';
      L.marker([s.lat, s.lng], { icon })
        .bindPopup(`<div class="popup-box"><h4>🚢 ${escapeHtml(s.name)}</h4><p>${escapeHtml(s.terminal)} • ${s.distKm} km</p>${etaTxt}</div>`)
        .addTo(shipLayer);
    });
  }

  if (state.showHsl) {
    state.hslDelayed.slice(0, 25).forEach((v) => {
      const emoji = v.mode === 'tram' ? '🚊' : v.mode === 'train' ? '🚆' : '🚌';
      const icon = L.divIcon({
        className: '',
        html: `<div style="font-size:12px;background:rgba(255,71,87,0.9);color:#fff;border:1px solid #fff;border-radius:99px;padding:1px 5px;font-weight:800;white-space:nowrap;transform:translate(-50%,-50%);">${emoji} -${v.lateMin}m</div>`,
        iconSize: [0, 0],
      });
      L.marker([v.lat, v.lng], { icon })
        .bindPopup(`<div class="popup-box"><h4>${emoji} HSL Linja ${escapeHtml(v.line)}</h4><p style="color:#ff6b7a;font-weight:700;">Myöhässä ${v.lateMin} min!</p><p>Pysäkeillä mahdollisesti taksia tilaavia matkustajia.</p></div>`)
        .addTo(hslLayer);
    });
  }

  if (state.showPlows) {
    state.plows.forEach((p) => {
      const icon = L.divIcon({
        className: '',
        html: `<div style="font-size:15px;transform:translate(-50%,-50%);filter:drop-shadow(0 2px 4px rgba(0,0,0,0.9));">🚜</div>`,
        iconSize: [0, 0],
      });
      L.marker([p.lat, p.lng], { icon })
        .bindPopup(`<div class="popup-box"><h4>🚜 Tiehuolto / Aura-auto</h4><p>${escapeHtml(p.tasks)}</p></div>`)
        .addTo(plowLayer);
    });
  }

  if (state.showPitStops) {
    PIT_STOPS.forEach((ps) => {
      const icon = L.divIcon({
        className: '',
        html: `<div style="width:24px;height:24px;display:grid;place-items:center;font-size:13px;background:rgba(16,25,43,0.94);border:1.5px solid #00e676;border-radius:50%;transform:translate(-50%,-50%);">⚡</div>`,
        iconSize: [0, 0],
      });
      L.marker([ps.lat, ps.lng], { icon })
        .bindPopup(
          `<div class="popup-box"><h4>⚡ ${escapeHtml(ps.name)}</h4><p>${escapeHtml(ps.info)}</p><div class="popup-links"><a href="${googleMapsUrl(ps.lat, ps.lng)}" target="_blank" rel="noopener" style="background:#00e676;color:#05140b;">🧭 Aja laturille</a></div></div>`
        )
        .addTo(pitStopLayer);
    });
  }

  if (state.showCameras) {
    const mapCams = state.cameras.filter((c, idx) => c.isKeyArtery || idx % 3 === 0).slice(0, 30);
    const ts = Math.floor(Date.now() / 60000);
    mapCams.forEach((cam) => {
      const icon = L.divIcon({
        className: '',
        html: `<div style="width:24px;height:24px;display:grid;place-items:center;font-size:13px;background:rgba(18,26,42,0.92);border:1px solid #38bdf8;border-radius:50%;transform:translate(-50%,-50%);box-shadow:0 2px 6px rgba(0,0,0,0.6);">📷</div>`,
        iconSize: [0, 0],
      });
      const marker = L.marker([cam.lat, cam.lng], { icon }).addTo(cameraLayer);
      marker.bindPopup(() => {
        const container = document.createElement('div');
        container.className = 'popup-box';
        container.innerHTML = `
          <h4>📷 ${escapeHtml(cam.name)}</h4>
          <img class="cam-popup-img" src="${cam.imageUrl}?t=${ts}" alt="${escapeHtml(cam.name)}" />
          <p style="font-size:11px;color:#98a9c7;margin-top:5px;">Klikkaa kuvaa avataksesi suurena</p>
        `;
        container.querySelector('img').addEventListener('click', () => openCameraModal(cam));
        return container;
      });
    });
  }

  if (state.showEvents) {
    state.events.forEach((ev) => {
      const icon = L.divIcon({
        className: '',
        html: `<div style="font-size:15px;filter:drop-shadow(0 2px 4px rgba(0,0,0,0.8));transform:translate(-50%,-50%);">🎭</div>`,
        iconSize: [0, 0],
      });
      L.marker([ev.lat, ev.lng], { icon })
        .bindPopup(`<div class="popup-box"><h4>🎭 ${escapeHtml(ev.name)}</h4><p>${escapeHtml(ev.venue)}</p><p style="color:#2ed573;font-weight:700;">${escapeHtml(ev.timeLabel)}</p></div>`)
        .addTo(eventLayer);
    });
  }

  if (state.showTraffic) {
    state.traffic.forEach((tr) => {
      if (!tr.lat || !tr.lng) return;
      const icon = L.divIcon({
        className: '',
        html: `<div style="font-size:15px;filter:drop-shadow(0 2px 4px rgba(0,0,0,0.8));transform:translate(-50%,-50%);">⚠️</div>`,
        iconSize: [0, 0],
      });
      L.marker([tr.lat, tr.lng], { icon })
        .bindPopup(`<div class="popup-box"><h4>⚠️ ${escapeHtml(tr.title)}</h4><p>${escapeHtml(tr.location)}</p></div>`)
        .addTo(trafficLayer);
    });
  }
}

function renderHeroAndDriverMode(spots) {
  const topSpot = spots[0];
  if (!topSpot) return;
  const tier = getScoreTier(topSpot.score);

  // Sidebar Target Card (Apple Clean Style + Location-Aware Guidance)
  let kickerText =
    state.timeOffsetHours === 0 ? 'Paras kohde nyt' : `Ennuste +${state.timeOffsetHours} h`;
  if (state.timeOffsetHours === 0 && state.userPos) {
    kickerText = topSpot.isAlreadyHere
      ? 'Pysy alueella · olet jo kohteessa'
      : `Aja ${topSpot.directionText} · ${topSpot.driveMin} min`;
  }
  document.getElementById('hero-kicker').textContent = kickerText;
  document.getElementById('hero-conf').textContent = `Luottamus ${topSpot.confidence}%`;
  const tierEl = document.getElementById('hero-tier');
  tierEl.textContent = `${tier.label}`;
  tierEl.style.background = tier.color;
  tierEl.style.color = topSpot.score >= 80 || topSpot.score < 40 ? '#fff' : '#111';

  const trendEl = document.getElementById('hero-trend');
  trendEl.textContent = `${topSpot.trend.icon} ${topSpot.trend.label}`;
  trendEl.className = `trend-pill ${topSpot.trend.dir}`;
  const crowdEl = document.getElementById('hero-crowding');
  crowdEl.textContent = topSpot.taxiCrowding.label;
  crowdEl.className = `crowd-pill ${topSpot.taxiCrowding.level}`;
  document.getElementById('hero-wait').textContent = `Odotus ~${topSpot.expectedWaitMin} min`;
  document.getElementById('hero-eur').textContent = `~${topSpot.estEurPerHour} €/h kate`;
  document.getElementById('hero-coords').textContent = `${topSpot.lat.toFixed(4)}°N ${topSpot.lng.toFixed(4)}°E`;

  // Highlight active queue report button for #1 spot
  const activeQ = state.queueReports[topSpot.id];
  const isFreshQ = activeQ && Date.now() - activeQ.ts < 45 * 60000;
  document.querySelectorAll('#hero-queue-row .q-btn').forEach((btn) => {
    btn.classList.toggle('active', Boolean(isFreshQ && activeQ.level === btn.dataset.q));
  });

  // Update Proactive Co-Pilot Suggestion Toast
  updateCopilotSuggestion(topSpot);

  // 6-hour sparkline inside #1 Target Lock
  const sparkEl = document.getElementById('hero-sparkline');
  if (sparkEl && topSpot.next6h) {
    sparkEl.innerHTML = topSpot.next6h
      .map((pt, i) => {
        const hPct = Math.max(18, Math.round((pt.val / 100) * 100));
        const col = pt.val >= 80 ? '#ff3b5c' : pt.val >= 60 ? '#ff9f1a' : '#00e676';
        return `<div class="spark-col"><div class="spark-bar" style="height:${hPct}%;background:${col};opacity:${i === 0 ? 1 : 0.72};"></div><span class="spark-lbl">${i === 0 ? 'Nyt' : `${String(pt.hour).padStart(2, '0')}h`}</span></div>`;
      })
      .join('');
  }

  document.getElementById('hero-title').textContent = topSpot.name;
  const distText =
    topSpot.distanceKm != null
      ? ` • ${topSpot.distanceKm.toFixed(1)} km (~${topSpot.driveMin} min)`
      : '';
  document.getElementById('hero-meta').textContent = `${topSpot.city} • Arvioitu kyyti ~${topSpot.avgFareEur} €${distText} • ${topSpot.activeSignals} live-signaalia`;
  document.getElementById('hero-reason').textContent = topSpot.primaryReason;

  document.getElementById('hero-platforms').innerHTML = topSpot.appRanking
    .slice(0, 2)
    .map((app, idx) => `<span class="app-badge ${app.cls}">${idx === 0 ? '★ ' : ''}${app.label}</span>`)
    .join('');

  document.getElementById('hero-gmaps').href = googleMapsUrl(topSpot.lat, topSpot.lng);
  document.getElementById('hero-waze').href = wazeUrl(topSpot.lat, topSpot.lng);

  // Full-Screen Driver Mode Sync
  document.getElementById('driver-dest').textContent = topSpot.name;
  document.getElementById('driver-sub').textContent = `${topSpot.city} • ${tier.label}kysyntä • Keskim. kyyti ~${topSpot.avgFareEur} €${distText}`;
  document.getElementById('driver-reason').textContent = topSpot.primaryReason;
  document.getElementById('driver-best-app').textContent = topSpot.appRanking.slice(0, 2).map((a) => a.label).join(' + ');
  document.getElementById('driver-gmaps').href = googleMapsUrl(topSpot.lat, topSpot.lng);
  document.getElementById('driver-waze').href = wazeUrl(topSpot.lat, topSpot.lng);

  const backups = spots.slice(1, 3);
  document.getElementById('driver-backups').innerHTML = backups
    .map(
      (b) => `
      <div class="backup-card">
        <div>
          <h4>${escapeHtml(b.shortName)} <span style="color:#98a9c7;font-size:14px;">(${b.city})</span></h4>
          <p>★ ${b.appRanking[0].label} • ${escapeHtml(b.primaryReason)}</p>
        </div>
        <a class="backup-nav" href="${googleMapsUrl(b.lat, b.lng)}" target="_blank" rel="noopener">🧭 Navigoi</a>
      </div>
    `
    )
    .join('');

  // Sync Senior-Friendly Easy Phone App View
  const easyDest = document.getElementById('easy-dest');
  if (easyDest) {
    document.getElementById('easy-kicker').textContent = topSpot.isAlreadyHere
      ? 'PYSY ALUEELLA · OLET JO HYVÄSSÄ PAIKASSA'
      : state.userPos && topSpot.driveMin
        ? `AJA ${topSpot.directionText.toUpperCase()} · ${topSpot.driveMin} MIN`
        : 'PARAS PAIKKA NYT';
    easyDest.textContent = topSpot.name;
    document.getElementById('easy-city-line').textContent = `${topSpot.city}${distText}`;
    document.getElementById('easy-eur').textContent = `~${topSpot.estEurPerHour} €`;

    // Animate Apple Fitness SVG Earnings Ring (0..45 €/h scale, circumference = 226.2)
    const ringEl = document.getElementById('easy-ring-fill');
    if (ringEl) {
      const ratio = Math.max(0.15, Math.min(1, topSpot.estEurPerHour / 45));
      ringEl.style.strokeDashoffset = String(Math.round(226.2 * (1 - ratio)));
      ringEl.style.stroke = topSpot.estEurPerHour >= 32 ? '#30d158' : topSpot.estEurPerHour >= 24 ? '#0a84ff' : '#ff9f0a';
    }

    const easy90m = document.getElementById('easy-90m');
    if (easy90m && state.quantForecast?.bestChain) {
      easy90m.textContent = `~${state.quantForecast.bestChain.total90Profit} €`;
    }

    // Dynamic Island live ticker summary (includes live GPS behavior & self-learning count)
    const diText = document.getElementById('di-text');
    if (diText) {
      const totalLearned = Object.values(state.learnedWaits).reduce((s, e) => s + (e.count || 0), 0);
      const behMap = {
        waiting: '🚕 Odotat kyytiä',
        cruising: '🛣️ Ajossa',
        jam: '🚦 Hidas liikenne',
        idle: 'LIVE',
      };
      const behLabel = behMap[state.driverBehavior.status] || 'LIVE';
      diText.textContent = `${behLabel} · ${state.planes.length} konetta · ${state.pksSensors.length || 6} anturia · ${state.cameras.length} kameraa${totalLearned ? ` · 🧠 ${totalLearned} opittua` : ''}`;
    }

    const bannerSub = document.getElementById('easy-radar-banner-sub');
    if (bannerSub) {
      bannerSub.textContent = `Lämpökartta · ${state.cameras.length} live-kameraa · ${state.pksSensors.length || 59} nopeusanturia · ${state.planes.length} lentoa`;
    }

    const waitSpotEl = document.getElementById('easy-wait-spot');
    if (waitSpotEl) {
      waitSpotEl.textContent = topSpot.waitSpot || topSpot.pickupTip;
    }

    document.getElementById('easy-wait').textContent = `~${topSpot.expectedWaitMin} min`;
    const easyCrowd = document.getElementById('easy-crowd');
    easyCrowd.textContent = topSpot.taxiCrowding.label;
    easyCrowd.style.color = topSpot.taxiCrowding.color;
    document.getElementById('easy-reason').textContent = topSpot.primaryReason;
    document.getElementById('easy-best-app').textContent = topSpot.appRanking
      .slice(0, 2)
      .map((a) => a.label)
      .join(' tai ');
    document.getElementById('easy-gmaps').href = googleMapsUrl(topSpot.lat, topSpot.lng);
    document.getElementById('easy-waze').href = wazeUrl(topSpot.lat, topSpot.lng);

    const activeQEasy = state.queueReports[topSpot.id];
    const isFreshQEasy = activeQEasy && Date.now() - activeQEasy.ts < 45 * 60000;
    document.querySelectorAll('#easy-queue-bar .q-btn').forEach((btn) => {
      btn.classList.toggle('active', Boolean(isFreshQEasy && activeQEasy.level === btn.dataset.q));
    });

    document.getElementById('easy-backups').innerHTML = spots
      .slice(1, 4)
      .map(
        (b) => `
        <div class="easy-backup-card" data-detail-id="${b.id}" style="cursor:pointer;">
          <div>
            <h4>${escapeHtml(b.shortName)} <span style="color:#a1a1a6;font-weight:500;">(${b.city})</span></h4>
            <p style="color:#64d2ff;font-size:12px;margin:2px 0 4px;">🅿️ ${escapeHtml(b.waitSpot || b.pickupTip)}</p>
            <p><strong style="color:#30d158;">~${b.estEurPerHour} €/h</strong> · Odotus ~${b.expectedWaitMin} min · ${b.taxiCrowding.label} · ${b.appRanking[0].label}</p>
          </div>
          <a class="easy-backup-nav" href="${googleMapsUrl(b.lat, b.lng)}" target="_blank" rel="noopener" onclick="event.stopPropagation()">Navigoi</a>
        </div>
      `
      )
      .join('');

    document.querySelectorAll('#easy-backups .easy-backup-card').forEach((card) => {
      card.addEventListener('click', () => {
        const s = state.scoredSpots.find((x) => x.id === card.dataset.detailId);
        if (s) openAreaDetailSheet(s);
      });
    });

    renderEasyBentoTiles();
  }
}

function renderEasyBentoTiles() {
  // 1. Live Remaining-Wait Airport Assistant (Sunk-Cost Safe + XL Probability + Tikkurila Comparison)
  const airSpot = state.scoredSpots.find((s) => s.id === 'hel-airport');
  const tikSpot = state.scoredSpots.find((s) => s.id === 'tikkurila');
  const airMain = document.getElementById('bento-airport-main');
  const airSub = document.getElementById('bento-airport-sub');
  if (airSpot && airMain) {
    const queuedMin =
      state.driverWaitSession && state.driverWaitSession.zoneId === 'hel-airport'
        ? Math.max(0, Math.round((Date.now() - state.driverWaitSession.startedAt) / 60000))
        : 0;
    const remainingWait = Math.max(4, airSpot.expectedWaitMin - Math.round(queuedMin * 0.55));
    const remCycle = remainingWait + (airSpot.pickupMin || 6) + (airSpot.paidTripMin || 28) + (airSpot.recoveryMin || 6);
    const rateFromNow = Math.round((60 * (airSpot.netContributionStay || 18)) / remCycle);
    const tikRate = tikSpot ? tikSpot.estEurPerHour : 22;
    const stayWorthIt = rateFromNow >= tikRate - 1 && remainingWait <= airSpot.maxProfitableWaitMin + 4;
    airMain.textContent = stayWorthIt
      ? `🟢 Jää jonoon (~${rateFromNow} €/h tästä hetkestä)`
      : `🔴 Poistu → Tikkurila (~${tikRate} €/h vs. ${rateFromNow} €/h)`;
    airMain.style.color = stayWorthIt ? '#30d158' : '#ff453a';
    const xlTxt = airSpot.xlSharePct ? ` · XL ~${airSpot.xlSharePct} %` : '';
    const qTxt = queuedMin > 0 ? `Jonotettu ${queuedMin} min · ` : '';
    airSub.textContent = `${qTxt}Jäljellä ~${remainingWait} min${xlTxt} · ${state.planes.length} konetta tutkassa`;
  }

  // 2. Traffic & Cameras Tile
  const trMain = document.getElementById('bento-traffic-main');
  const trSub = document.getElementById('bento-traffic-sub');
  if (trMain) {
    const jam = state.highwaySpeeds.find((s) => s.level === 'jam');
    const slow = state.highwaySpeeds.find((s) => s.level === 'slow');
    if (jam) {
      trMain.textContent = `🔴 Ruuhka: ${jam.label.split(' ')[0]}`;
      trMain.style.color = '#ff453a';
      trSub.textContent = `Nopeus ${jam.avgSpeed} km/h · ${state.cameras.length} live-kameraa`;
    } else if (slow) {
      trMain.textContent = `🟡 Hidastunut (${slow.avgSpeed} km/h)`;
      trMain.style.color = '#ff9f0a';
      trSub.textContent = `${slow.label} · ${state.cameras.length} live-kameraa`;
    } else if (state.highwaySpeeds.length > 0) {
      const avg = Math.round(state.highwaySpeeds.reduce((a, b) => a + b.avgSpeed, 0) / state.highwaySpeeds.length);
      trMain.textContent = `🟢 Väylät vetävät (${avg} km/h)`;
      trMain.style.color = '#30d158';
      trSub.textContent = `${state.pksSensors.length || 6} anturia · ${state.cameras.length} live-kameraa`;
    }
  }

  // 3. Next Big Peak Tile (Quant Rising Wave / Liiga / Train)
  const pkMain = document.getElementById('bento-peaks-main');
  const pkSub = document.getElementById('bento-peaks-sub');
  if (pkMain) {
    if (state.quantForecast?.bestChain) {
      const ch = state.quantForecast.bestChain;
      const same = ch.leg1.id === ch.leg2.id;
      pkMain.textContent = same
        ? `📈 ${ch.leg1.shortName} (90 min)`
        : `📈 ${ch.leg1.shortName} → ${ch.leg2.shortName}`;
      pkSub.textContent = `90 min ennuste ~${ch.total90Profit} € (${ch.p10Total}–${ch.p90Total} €)`;
    } else if (state.liigaGames.length > 0) {
      const g = state.liigaGames[0];
      const ex = new Date(g.exitIso).toLocaleTimeString('fi-FI', { hour: '2-digit', minute: '2-digit' });
      pkMain.textContent = `🏒 ${g.title}`;
      pkSub.textContent = `${g.venue} · Ulosvirtaus ~klo ${ex}`;
    } else if (state.trains.length > 0) {
      const t = state.trains[0];
      pkMain.textContent = `🚆 ${t.name} → ${t.station}`;
      pkSub.textContent = `Saapuu klo ${t.timeStr}${t.lateMin >= 8 ? ` (myöhässä +${t.lateMin} min)` : ''}`;
    } else {
      pkMain.textContent = '🚢 Satamat & lennot';
      pkSub.textContent = 'Katso seuraavat aallot →';
    }
  }

  // 4. Best 9h Shift Tile
  const shMain = document.getElementById('bento-shift-main');
  const shSub = document.getElementById('bento-shift-sub');
  if (shMain) {
    const rows = buildShiftComparison(getTargetDate(), getWeatherSliceForDate(getTargetDate()), state.vehicleType, state.platform);
    const best = [...rows].sort((a, b) => b.total9h - a.total9h)[0];
    if (best) {
      shMain.textContent = `Klo ${best.label} (~${best.total9h} €)`;
      shSub.textContent = `Keskimäärin ~${best.avgPerHour} €/h nettokate`;
    }
  }
}

function openAreaDetailSheet(spot) {
  const modal = document.getElementById('area-detail-modal');
  document.getElementById('detail-title').textContent = spot.name;
  document.getElementById('detail-sub').textContent = `${spot.city} · Kysyntä ${spot.score}/100 · ${spot.taxiCrowding.label}`;

  const body = document.getElementById('detail-body');
  const distLine = spot.driveMin ? `<div class="detail-math-row"><span>Siirtymäaika sijainnistasi</span><span>${spot.driveMin} min (${spot.distanceKm.toFixed(1)} km)</span></div>` : '';

  body.innerHTML = `
    <div class="detail-math-box">
      <div class="detail-math-row"><span>Arvioitu keskikyyti</span><span>~${spot.avgFareEur} €</span></div>
      ${distLine}
      <div class="detail-math-row"><span>Arvioitu odotusaika jonossa</span><span>~${spot.expectedWaitMin} min</span></div>
      <div class="detail-math-row"><span>Maksullinen ajo + nouto + paluu</span><span>~${spot.paidTripMin + spot.pickupMin + spot.recoveryMin} min</span></div>
      <div class="detail-math-row"><span>Kokonaiskiertoaika</span><span>${spot.totalCycleMin} min</span></div>
      <div class="detail-math-row total"><span>Arvioitu nettokate (provisio &amp; kulut pois)</span><span>~${spot.estEurPerHour} €/h</span></div>
    </div>

    <div>
      <div class="muted-label" style="margin-bottom:6px;">Miksi tämä alue juuri nyt?</div>
      <div class="detail-signals">
        ${spot.reasons.map((r) => `<div class="detail-signal-item">• ${escapeHtml(r)}</div>`).join('')}
        <div class="detail-signal-item" style="color:#64d2ff;">♻️ ${escapeHtml(spot.returnTip)}</div>
      </div>
    </div>

    <div class="queue-report-row" id="detail-queue-row" style="margin:0;">
      <span class="muted-label">Päivitä jono:</span>
      <button class="q-btn" data-q="fast">🟢 Nopea</button>
      <button class="q-btn" data-q="normal">🟡 Norm.</button>
      <button class="q-btn" data-q="long">🔴 Pitkä</button>
    </div>

    <div class="hero-actions">
      <a class="apple-btn primary" href="${googleMapsUrl(spot.lat, spot.lng)}" target="_blank" rel="noopener">🧭 Navigoi (Maps)</a>
      <a class="apple-btn secondary" href="${wazeUrl(spot.lat, spot.lng)}" target="_blank" rel="noopener">Waze</a>
    </div>
  `;

  body.querySelectorAll('#detail-queue-row .q-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.queueReports[spot.id] = { level: btn.dataset.q, ts: Date.now() };
      localStorage.setItem('taksitutka_queue_reports', JSON.stringify(state.queueReports));
      updateDashboard();
      const updated = state.scoredSpots.find((x) => x.id === spot.id);
      if (updated) openAreaDetailSheet(updated);
    });
  });

  modal.hidden = false;
}

let lastRouteKey = '';
async function refreshRealStreetRoute(spot) {
  if (!state.userPos || !spot) return;
  const key = `${state.userPos.lat.toFixed(3)},${state.userPos.lng.toFixed(3)}->${spot.id}`;
  if (key === lastRouteKey) return;
  lastRouteKey = key;

  try {
    const route = await fetchRoadRoute(state.userPos.lat, state.userPos.lng, spot.lat, spot.lng);
    if (!route || !route.coords.length) return;
    state.activeRoadRoute = { spotId: spot.id, ...route };

    // Upgrade map line to real street geometry!
    if (vectorLine) map.removeLayer(vectorLine);
    vectorLine = L.polyline(route.coords, {
      color: '#0a84ff',
      weight: 4.5,
      opacity: 0.92,
    }).addTo(map);

    // Update live ETA text with true street driving time & km
    const kickerEl = document.getElementById('hero-kicker');
    if (kickerEl && !spot.isAlreadyHere) {
      kickerEl.textContent = `Ajoreitti ${route.distanceKm} km · ${route.durationMin} min`;
    }
    const easyKicker = document.getElementById('easy-kicker');
    if (easyKicker && !spot.isAlreadyHere) {
      easyKicker.textContent = `AJA ${spot.directionText.toUpperCase()} · ${route.distanceKm} KM (${route.durationMin} MIN)`;
    }
    const copilotTitle = document.getElementById('copilot-title');
    if (copilotTitle && !spot.isAlreadyHere) {
      copilotTitle.textContent = `Ehdotus: Aja kohteeseen ${spot.shortName} (${route.durationMin} min)`;
    }
  } catch {
    // Keep dashed fallback if OSRM is unreachable
  }
}

// GPS-liiketila telemetriaa varten (EI enää sokeaa pysähdysoppimista kahvitauoista/tankkauksesta!)
// Oikea odotusaika opitaan nyt VAIN vahvistetuista kuljettajan tapahtumanapeista (Sain kyydin / Lähdin ilman kyytiä).
function analyzeDriverGpsBehavior(lat, lng, speedKmh) {
  const b = state.driverBehavior;
  if (speedKmh == null) return;
  if (speedKmh < 5) {
    b.status = 'waiting';
  } else if (speedKmh >= 18) {
    b.status = 'cruising';
  } else {
    b.status = 'jam';
  }
}

// Vahvistettu tapahtumapohjainen oppiminen + 30 päivän työvuoroloki
function recordDriverEvent(eventType) {
  const statusEl = document.getElementById('driver-event-status');
  const now = Date.now();
  const nearest =
    state.scoredSpots
      .filter((s) => s.distanceKm != null)
      .sort((a, b) => a.distanceKm - b.distanceKm)[0] || state.scoredSpots[0];

  const zoneId = state.driverWaitSession?.zoneId || nearest?.id || 'unknown';
  const zoneName = state.driverWaitSession?.zoneName || nearest?.shortName || 'PKS';
  const h = new Date().getHours();
  const bucket = h < 6 ? 'night' : h < 12 ? 'morning' : h < 18 ? 'day' : 'evening';
  const key = `${zoneId}:${bucket}`;

  let waitedMin = null;
  if (state.driverWaitSession) {
    waitedMin = Math.max(1, Math.round((now - state.driverWaitSession.startedAt) / 60000));
  }

  if (eventType === 'ride_ended') {
    state.driverWaitSession = {
      startedAt: now,
      zoneId: nearest?.id || 'unknown',
      zoneName: nearest?.shortName || 'PKS',
      predictedEur: nearest?.stayEurPerHour || nearest?.estEurPerHour || 0,
    };
    if (statusEl) {
      statusEl.textContent = `🔵 Vapaa (${state.driverWaitSession.zoneName}) — odotusajastin käynnissä!`;
    }
    renderEasyBentoTiles();
  } else if (eventType === 'break') {
    state.driverWaitSession = null;
    if (statusEl) {
      statusEl.textContent = `🟡 Tauko päällä — oppiminen keskeytetty.`;
    }
  } else if (eventType === 'got_ride') {
    if (waitedMin != null && waitedMin <= 90) {
      const prev = state.learnedWaits[key] || { avgWaitMin: waitedMin, count: 0, failedCount: 0 };
      const newCount = prev.count + 1;
      const newAvg = Math.round(((prev.avgWaitMin * prev.count + waitedMin) / newCount) * 10) / 10;
      state.learnedWaits[key] = { avgWaitMin: newAvg, count: newCount, failedCount: prev.failedCount || 0 };
      localStorage.setItem('taksitutka_learned_waits', JSON.stringify(state.learnedWaits));
    }
    if (statusEl) {
      statusEl.textContent =
        waitedMin != null
          ? `🟢 Kyyti kirjattu (${zoneName}, odotus ${waitedMin} min)!`
          : `🟢 Kyyti kirjattu (${zoneName})!`;
    }
    state.driverWaitSession = null;
  } else if (eventType === 'left_empty') {
    // Sensuroitu epäonnistunut odotus — ei koskaan lasketa onnistuneeksi nopeaksi kyydiksi!
    const prev = state.learnedWaits[key] || { avgWaitMin: waitedMin || 20, count: 0, failedCount: 0 };
    state.learnedWaits[key] = {
      avgWaitMin: prev.avgWaitMin,
      count: prev.count + 1,
      failedCount: (prev.failedCount || 0) + 1,
    };
    localStorage.setItem('taksitutka_learned_waits', JSON.stringify(state.learnedWaits));
    if (statusEl) {
      statusEl.textContent = `🔴 Kirjattu tyhjä odotus (${zoneName}${waitedMin ? `, ${waitedMin} min` : ''}) — malli huomioi ruuhkan.`;
    }
    state.driverWaitSession = null;
  }

  const logEntry = {
    ts: new Date(now).toISOString(),
    eventType,
    zoneId,
    zoneName,
    waitedMin,
    platform: state.platform,
    vehicleType: state.vehicleType,
    predictedEurPerHour: state.driverWaitSession?.predictedEur ?? nearest?.estEurPerHour ?? null,
    lat: state.userPos?.lat ?? null,
    lng: state.userPos?.lng ?? null,
  };
  state.shiftLog.push(logEntry);
  if (state.shiftLog.length > 500) state.shiftLog.shift();
  localStorage.setItem('taksitutka_shift_log', JSON.stringify(state.shiftLog));

  // Tallenna myös palvelimelle (30 pv kannattavuusloki & CSV-vienti)
  fetch('/api/shift-log', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(logEntry),
  }).catch(() => {});

  updateDashboard();
}

function setDriverPosition(lat, lng, source = 'gps', extras = {}) {
  state.userPos = { lat, lng };
  state.gpsSource = source;
  state.gpsSpeedKmh = typeof extras.speed === 'number' && extras.speed >= 0 ? Math.round(extras.speed * 3.6) : null;
  state.gpsAccuracyM = typeof extras.accuracy === 'number' ? Math.round(extras.accuracy) : null;
  state.activeRoadRoute = null;
  document.getElementById('gps-btn').classList.add('active');

  if (source === 'gps') {
    analyzeDriverGpsBehavior(lat, lng, state.gpsSpeedKmh);
    pushSharedDriverLocation(lat, lng, state.gpsSpeedKmh, extras.heading);
  }

  // Record breadcrumb trail for live GPS movement
  if (source === 'gps') {
    state.gpsTrail.push([lat, lng]);
    if (state.gpsTrail.length > 35) state.gpsTrail.shift();
    if (gpsTrailLine) map.removeLayer(gpsTrailLine);
    if (state.gpsTrail.length >= 2) {
      gpsTrailLine = L.polyline(state.gpsTrail, {
        color: '#30d158',
        weight: 3,
        opacity: 0.55,
      }).addTo(map);
    }
  }

  const telemetryLine =
    source === 'tracked'
      ? `Live-seuranta (PIN ${state.trackPin})${state.gpsSpeedKmh != null ? ` · ${state.gpsSpeedKmh} km/h` : ''}`
      : source === 'gps'
        ? `GPS aktiivinen${state.gpsSpeedKmh != null ? ` · ${state.gpsSpeedKmh} km/h` : ''}${state.gpsAccuracyM != null ? ` (±${state.gpsAccuracyM} m)` : ''}`
        : 'Asetettu kartalta (paina 📍 palataksesi GPS:ään)';

  const markerTitle = source === 'tracked' ? '🚕 Isän taksi (LIVE)' : 'Sinun sijaintisi';

  if (userMarker) map.removeLayer(userMarker);
  userMarker = L.marker([lat, lng], {
    icon: L.divIcon({
      className: '',
      html: `<div class="driver-puck"></div>`,
      iconSize: [0, 0],
    }),
  })
    .bindPopup(`<div class="popup-box"><h4>${markerTitle}</h4><p>${telemetryLine}</p></div>`)
    .addTo(map);

  if (state.followDriver && source === 'gps') {
    map.panTo([lat, lng], { animate: true, duration: 0.6 });
  }

  updateDashboard();
}

function startContinuousGps(centerOnFix = false) {
  if (!navigator.geolocation) return;
  if (state.gpsWatchId != null) {
    navigator.geolocation.clearWatch(state.gpsWatchId);
  }
  if (centerOnFix) state.followDriver = true;
  let hasCentered = !centerOnFix;
  state.gpsWatchId = navigator.geolocation.watchPosition(
    (pos) => {
      const { latitude, longitude } = pos.coords;
      // Ignore inaccurate desktop IP-geolocation outside PKS (> 65 km from Helsinki center)
      const dLat = (latitude - 60.22) * 111;
      const dLng = (longitude - 24.91) * 55;
      if (Math.sqrt(dLat * dLat + dLng * dLng) > 65 && !centerOnFix) return;

      // Always share live GPS heartbeat if dad enabled PIN sharing (even when parked)
      if (state.sharePin) {
        const kmh = typeof pos.coords.speed === 'number' && pos.coords.speed >= 0 ? Math.round(pos.coords.speed * 3.6) : 0;
        pushSharedDriverLocation(latitude, longitude, kmh, pos.coords.heading || 0);
      }

      // Throttle tiny GPS jitter (< 80 m) to keep UI smooth and battery-friendly
      if (state.lastGpsUpdatePos) {
        const mLat = (latitude - state.lastGpsUpdatePos.lat) * 111000;
        const mLng = (longitude - state.lastGpsUpdatePos.lng) * 55000;
        if (Math.sqrt(mLat * mLat + mLng * mLng) < 80 && !centerOnFix) return;
      }
      state.lastGpsUpdatePos = { lat: latitude, lng: longitude };

      setDriverPosition(latitude, longitude, 'gps', {
        speed: pos.coords.speed,
        accuracy: pos.coords.accuracy,
        heading: pos.coords.heading,
      });
      if (!hasCentered) {
        hasCentered = true;
        map.flyTo([latitude, longitude], 13, { duration: 0.7 });
      }
    },
    () => {
      // If browser blocks auto-GPS, show a clean tip in the Co-Pilot toast once
      if (!state.userPos) {
        const toast = document.getElementById('copilot-toast');
        document.getElementById('copilot-title').textContent = 'Aseta sijaintisi älykästä opastusta varten';
        document.getElementById('copilot-sub').textContent =
          'Salli GPS (📍) tai klikkaa hiiren oikealla napilla mitä tahansa kohtaa kartalla.';
        document.getElementById('copilot-nav').style.display = 'none';
        toast.hidden = false;
      }
    },
    { enableHighAccuracy: true, maximumAge: 15000, timeout: 10000 }
  );
}

function updateCopilotSuggestion(topSpot) {
  const toast = document.getElementById('copilot-toast');
  if (!topSpot || state.timeOffsetHours !== 0) {
    toast.hidden = true;
    return;
  }
  if (!state.userPos) return; // keep prompt until location is set
  if (state.copilotDismissedId === topSpot.id) {
    toast.hidden = true;
    return;
  }

  const navBtn = document.getElementById('copilot-nav');
  navBtn.style.display = 'inline-flex';
  navBtn.href = googleMapsUrl(topSpot.lat, topSpot.lng);

  const bestApp = topSpot.appRanking[0]?.label || 'Bolt';
  if (topSpot.isAlreadyHere) {
    document.getElementById('copilot-title').textContent = `Pysy alueella · ${topSpot.shortName}`;
    document.getElementById('copilot-sub').textContent = `Olet jo huippualueella (~${topSpot.estEurPerHour} €/h) · Pidä ${bestApp} auki`;
  } else {
    document.getElementById('copilot-title').textContent = `Ehdotus: Aja kohteeseen ${topSpot.shortName} (${topSpot.driveMin} min)`;
    document.getElementById('copilot-sub').textContent = `${topSpot.distanceKm.toFixed(1)} km ${topSpot.directionText} · ~${topSpot.estEurPerHour} €/h · Avaa ${bestApp}`;
  }
  toast.hidden = false;

  // Proactively speak suggestion when target changes and auto-alerts are enabled
  if (
    state.autoAlertEnabled &&
    topSpot.id !== state.lastSuggestedSpotId &&
    'speechSynthesis' in window
  ) {
    state.lastSuggestedSpotId = topSpot.id;
    const msg = topSpot.isAlreadyHere
      ? `Pysy alueella ${topSpot.shortName}. Pidä ${bestApp} auki.`
      : `Ehdotus: Aja kohteeseen ${topSpot.shortName}, ajoaika ${topSpot.driveMin} minuuttia ${topSpot.directionText}. Avaa ${bestApp}.`;
    const u = new SpeechSynthesisUtterance(msg);
    u.lang = 'fi-FI';
    window.speechSynthesis.speak(u);
  }
}

async function setScreenWakeLock(enable) {
  if (!('wakeLock' in navigator)) return;
  try {
    if (enable && !state.wakeLock) {
      state.wakeLock = await navigator.wakeLock.request('screen');
    } else if (!enable && state.wakeLock) {
      await state.wakeLock.release();
      state.wakeLock = null;
    }
  } catch {
    // ignore wake lock errors
  }
}

function focusSpotById(spotId) {
  const spot = state.scoredSpots.find((s) => s.id === spotId);
  if (spot) focusSpot(spot);
}

function focusSpot(spot) {
  map.flyTo([spot.lat, spot.lng], 13, { duration: 0.7 });
  const marker = markerById.get(spot.id);
  if (marker) setTimeout(() => marker.openPopup(), 450);
}

function renderAlphaRadar() {
  const alerts = buildAlphaAlerts({
    weather: state.weather,
    trains: state.trains,
    commuterAlerts: state.commuterAlerts,
    planes: state.planes,
    ships: state.ships,
    hslDelayed: state.hslDelayed,
    plows: state.plows,
    fmiAlerts: state.fmiAlerts,
    events: state.events,
    liigaGames: state.liigaGames,
    finaviaFlights: state.finavia.flights || [],
  });

  // Add live highway jam alert if any major PKS road is jammed
  const jammedRoads = state.highwaySpeeds.filter((s) => s.level === 'jam');
  if (jammedRoads.length > 0) {
    alerts.unshift({
      severity: 'critical',
      icon: '🚦',
      title: `Ruuhka: ${jammedRoads[0].label} (${jammedRoads[0].avgSpeed} km/h)`,
      detail: 'Fintrafficin tieanturi mittaa ruuhkaa — kierrä tarvittaessa toista väylää.',
      targetId: 'pasila-messukeskus',
      badge: 'RUUHKA NYT',
    });
  }

  state.latestAlerts = alerts;

  const banner = document.getElementById('alpha-banner');
  const driverStrip = document.getElementById('driver-alert-strip');
  const easyAlert = document.getElementById('easy-alert-box');
  const urgent = alerts.find((a) => a.severity === 'critical' || a.severity === 'high');

  if (urgent) {
    banner.hidden = false;
    banner.innerHTML = `<span>${urgent.icon}</span><div><strong>${escapeHtml(urgent.badge)}:</strong> ${escapeHtml(urgent.title)}</div>`;
    banner.onclick = () => {
      document.querySelector('[data-tab="radar"]').click();
      focusSpotById(urgent.targetId);
    };

    driverStrip.hidden = false;
    driverStrip.textContent = `${urgent.icon} ${urgent.badge}: ${urgent.title} — ${urgent.detail}`;

    if (easyAlert) {
      easyAlert.hidden = false;
      easyAlert.textContent = `${urgent.icon} Huomio: ${urgent.title}`;
    }

    // Auto-alert Finnish voice chime if enabled and this is a new urgent alert
    if (state.autoAlertEnabled && urgent.title !== state.lastSpokenAlertTitle && 'speechSynthesis' in window) {
      state.lastSpokenAlertTitle = urgent.title;
      const u = new SpeechSynthesisUtterance(`Uusi hälytys. ${urgent.title}`);
      u.lang = 'fi-FI';
      window.speechSynthesis.speak(u);
    }
  } else {
    banner.hidden = true;
    driverStrip.hidden = true;
    if (easyAlert) easyAlert.hidden = true;
  }

  const listEl = document.getElementById('alpha-list');
  listEl.innerHTML = alerts
    .map(
      (a) => `
      <div class="alpha-card ${a.severity}" data-target="${a.targetId}">
        <div class="alpha-card-head">
          <span class="alpha-card-title">${a.icon} ${escapeHtml(a.title)}</span>
          <span class="alpha-pill">${escapeHtml(a.badge)}</span>
        </div>
        <div class="alpha-card-detail">${escapeHtml(a.detail)}</div>
      </div>
    `
    )
    .join('');

  listEl.querySelectorAll('.alpha-card').forEach((card) => {
    card.addEventListener('click', () => focusSpotById(card.dataset.target));
  });

  // Live HSL Bus/Tram Delay Interceptor Card on Easy Home Screen
  const busCard = document.getElementById('bus-delay-card');
  const worstBus = findWorstHslDelayZone(state.hslDelayed);
  if (busCard) {
    if (worstBus) {
      const sampleLines = worstBus.nearby
        .slice(0, 3)
        .map((v) => `linja ${v.line} (-${v.lateMin} min)`)
        .join(', ');
      document.getElementById('bus-delay-count').textContent = `${worstBus.count} vuoroa myöhässä`;
      document.getElementById('bus-delay-title').textContent = `Aja kohteeseen ${worstBus.spot.shortName} (${worstBus.spot.city})`;
      document.getElementById('bus-delay-detail').textContent = `HSL-myöhästymisiä alueella: ${sampleLines}. Pysäkeiltä tilataan nyt herkemmin Bolt/Uber!`;
      document.getElementById('bus-delay-nav').href = googleMapsUrl(worstBus.spot.lat, worstBus.spot.lng);
      document.getElementById('bus-delay-map').onclick = () => {
        document.getElementById('easy-app').hidden = true;
        setTimeout(() => {
          map.invalidateSize();
          focusSpotById(worstBus.spot.id);
        }, 120);
      };
      busCard.hidden = false;

      if (
        state.autoAlertEnabled &&
        worstBus.spot.id !== state.lastSpokenBusZoneId &&
        'speechSynthesis' in window
      ) {
        state.lastSpokenBusZoneId = worstBus.spot.id;
        const u = new SpeechSynthesisUtterance(
          `Bussit myöhässä alueella ${worstBus.spot.shortName}. Esimerkiksi linja ${worstBus.worst.line} on ${worstBus.worst.lateMin} minuuttia myöhässä.`
        );
        u.lang = 'fi-FI';
        window.speechSynthesis.speak(u);
      }
    } else {
      busCard.hidden = true;
    }
  }

  // Update CIA/Ops Telemetry Bar & Live Intel Wire
  renderOpsTelemetryAndWire();
}

function renderOpsTelemetryAndWire() {
  const setChip = (id, val, alert = false) => {
    const el = document.getElementById(id);
    if (!el) return;
    el.querySelector('b').textContent = val;
    el.classList.toggle('alert', alert);
  };

  const descPlanes = state.planes.filter((p) => p.descending).length;
  setChip('sens-fmi', state.fmiAlerts.length ? `${state.fmiAlerts.length}` : 'OK', state.fmiAlerts.length > 0);
  setChip('sens-adsb', `${state.planes.length}`, descPlanes >= 2);
  setChip('sens-ais', state.ships.length, state.ships.some((s) => s.approaching && s.isFerry));
  setChip('sens-hsl', `${state.hslDelayed.length}`, state.hslDelayed.length >= 5);
  setChip('sens-rail', state.trains.length, state.commuterAlerts.length > 0 || state.trains.some((t) => t.lateMin >= 12));
  setChip('sens-lam', `${state.highwaySpeeds.length}/6`, state.highwaySpeeds.some((s) => s.level === 'jam'));
  setChip('sens-cams', state.cameras.length, false);
  setChip('sens-plow', state.plows.length, state.plows.filter((p) => p.isWinterUrgent).length >= 5);

  // Shift Strategy Advisor
  const stratEl = document.getElementById('shift-strategy-text');
  if (stratEl) {
    stratEl.textContent = buildShiftStrategy(getTargetDate(), state.scoredSpots[0]);
  }

  // 2-hour 15-min Rain/Snow Radar Bars
  const rainEl = document.getElementById('rain-bars');
  if (rainEl && state.weather?.minutely15?.length) {
    rainEl.innerHTML = state.weather.minutely15
      .slice(0, 8)
      .map((slot) => {
        const amt = (slot.precip || 0) + (slot.snow || 0);
        const hPct = amt <= 0.02 ? 12 : Math.min(100, Math.round(25 + amt * 90));
        const cls = amt <= 0.02 ? 'dry' : amt >= 0.3 ? 'heavy' : '';
        return `<div class="rain-col" title="${slot.time.slice(11, 16)}: ${amt.toFixed(2)} mm"><div class="rain-bar ${cls}" style="height:${hPct}%;"></div><span class="rain-lbl">${slot.time.slice(11, 16)}</span></div>`;
      })
      .join('');
  }

  const routeEl = document.getElementById('ops-route-status');
  const jam = state.highwaySpeeds.find((s) => s.level === 'jam');
  const slow = state.highwaySpeeds.find((s) => s.level === 'slow');
  if (jam) {
    routeEl.textContent = `Ruuhka: ${jam.label} (${jam.avgSpeed} km/h)`;
    routeEl.classList.add('jam');
  } else if (slow) {
    routeEl.textContent = `Hidastunut (${slow.avgSpeed} km/h)`;
    routeEl.classList.remove('jam');
  } else if (state.highwaySpeeds.length > 0) {
    const avgAll = Math.round(
      state.highwaySpeeds.reduce((a, b) => a + b.avgSpeed, 0) / state.highwaySpeeds.length
    );
    routeEl.textContent = `Väylät sujuvat · ${avgAll} km/h`;
    routeEl.classList.remove('jam');
  }

  // Live Intelligence Wire lines
  const wireEl = document.getElementById('intel-wire');
  const ts = new Date().toLocaleTimeString('fi-FI', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const lines = [];
  const top = state.scoredSpots[0];
  if (top) {
    lines.push({
      warn: false,
      text: `TARGET LOCK → ${top.shortName.toUpperCase()} (${top.city}) | LUOTTAMUS ${top.confidence}% | ${top.trend.icon} ${top.trend.label}`,
    });
  }
  if (descPlanes > 0) {
    const cs = state.planes.filter((p) => p.descending).slice(0, 3).map((p) => p.callsign).join(', ');
    lines.push({ warn: true, text: `ADS-B EFHK → ${descPlanes} konetta lähestymiskorkeudella (${cs}) → T2 aalto +30m` });
  }
  if (state.hslDelayed.length > 0) {
    const worst = state.hslDelayed[0];
    lines.push({
      warn: true,
      text: `HSL-MQTT → ${state.hslDelayed.length} vuoroa myöhässä (pahin linja ${worst.line}: -${worst.lateMin} min)`,
    });
  }
  if (state.plows.length > 0) {
    lines.push({ warn: false, text: `FINTRAFFIC-PLOW → ${state.plows.length} aura-/tiehuoltoautoa aktiivisena PKS:ssä` });
  }
  if (state.trains.length > 0) {
    const t = state.trains[0];
    lines.push({ warn: t.lateMin >= 12, text: `VR-RAIL → Seuraava kaukojuna ${t.name} → ${t.station} klo ${t.timeStr}` });
  }
  if (state.liigaGames.length > 0) {
    const g = state.liigaGames[0];
    const dStr = new Date(g.startIso).toLocaleDateString('fi-FI', { weekday: 'short', day: 'numeric', month: 'numeric' });
    const exitStr = new Date(g.exitIso).toLocaleTimeString('fi-FI', { hour: '2-digit', minute: '2-digit' });
    lines.push({ warn: true, text: `LIIGA-ARENA → ${g.title} (${g.venue}) ${dStr} — ulosvirtaus ~klo ${exitStr} (${g.capacity} hlö)` });
  }

  wireEl.innerHTML = lines
    .map((l) => `<div class="wire-line ${l.warn ? 'warn' : ''}"><span class="wire-ts">[${ts}]</span>${escapeHtml(l.text)}</div>`)
    .join('');
}

function renderHighwaySpeeds() {
  const el = document.getElementById('speed-grid');
  if (state.highwaySpeeds.length === 0) {
    el.innerHTML = `<div class="empty-msg">Nopeusantureita ei saatavilla.</div>`;
    return;
  }

  el.innerHTML = state.highwaySpeeds
    .map(
      (s) => `
      <div class="speed-card">
        <div class="speed-road" title="${escapeHtml(s.label)}">${escapeHtml(s.label)}</div>
        <div class="speed-val-row">
          <span class="speed-kmh">${s.avgSpeed} km/h</span>
          <span class="speed-status ${s.level}">${escapeHtml(s.status)}</span>
        </div>
      </div>
    `
    )
    .join('');
}

function renderCameraGrid() {
  const gridEl = document.getElementById('camera-grid');
  const summaryEl = document.getElementById('cam-summary');
  summaryEl.textContent = `${state.cameras.length} live-kameraa`;

  if (state.cameras.length === 0) {
    gridEl.innerHTML = `<div class="empty-msg">Ei kameroita saatavilla.</div>`;
    return;
  }

  let pool = state.cameras;
  if (state.camFilter === 'vantaa') {
    pool = state.cameras.filter((c) => /Vantaa|Tuusulanväylä|Kehä III|kt45|kt50/i.test(c.name + c.rawName));
  } else if (state.camFilter === 'espoo') {
    pool = state.cameras.filter((c) => /Espoo|Länsiväylä|Turunväylä|kt51|vt1/i.test(c.name + c.rawName));
  } else if (state.camFilter === 'helsinki') {
    pool = state.cameras.filter((c) => /Helsinki|Lahdenväylä|Pakila|vt4/i.test(c.name + c.rawName));
  }

  const featured = [];
  const usedIds = new Set();

  if (state.camFilter === 'all') {
    const wantedPatterns = [
      /Tuusulanväylä|kt45/i,
      /Länsiväylä|kt51/i,
      /Kehä I.*Espoo|st101.*Espoo/i,
      /Kehä I.*Helsinki|st101.*Helsinki/i,
      /Kehä III|kt50/i,
      /Lahdenväylä|vt4/i,
    ];
    wantedPatterns.forEach((rx) => {
      const match = pool.find((c) => !usedIds.has(c.id) && (rx.test(c.name) || rx.test(c.rawName)));
      if (match) {
        featured.push(match);
        usedIds.add(match.id);
      }
    });
  }

  for (const c of pool) {
    if (featured.length >= 6) break;
    if (!usedIds.has(c.id)) {
      featured.push(c);
      usedIds.add(c.id);
    }
  }

  const ts = Math.floor(Date.now() / 60000);
  gridEl.innerHTML = featured
    .map(
      (cam) => `
      <div class="cam-tile" data-id="${cam.id}">
        <img src="${cam.imageUrl}?t=${ts}" alt="${escapeHtml(cam.name)}" loading="lazy" />
        <div class="cam-tile-label" title="${escapeHtml(cam.name)}">${escapeHtml(cam.name)}</div>
      </div>
    `
    )
    .join('');

  gridEl.querySelectorAll('.cam-tile').forEach((tile) => {
    tile.addEventListener('click', () => {
      const cam = state.cameras.find((c) => c.id === tile.dataset.id);
      if (cam) openCameraModal(cam);
    });
  });
}

function renderHotspotList(spots) {
  const listEl = document.getElementById('hotspot-list');

  listEl.innerHTML = spots
    .map((spot) => {
      const tier = getScoreTier(spot.score);
      const bestApp = spot.appRanking[0];
      const distBadge =
        spot.distanceKm != null ? ` • ${spot.distanceKm.toFixed(1)} km (${spot.driveMin} min)` : '';

      return `
        <div class="hotspot-card" data-id="${spot.id}">
          <div class="hotspot-top">
            <div>
              <div class="hotspot-name">${escapeHtml(spot.name)}</div>
              <div class="hotspot-meta">${spot.city} • <strong style="color:#30d158;">~${spot.estEurPerHour} €/h</strong> • <span class="crowd-pill ${spot.taxiCrowding.level}" style="padding:1px 6px;font-size:10px;">${spot.taxiCrowding.label}</span> • ~${spot.expectedWaitMin} min${distBadge}</div>
            </div>
            <div class="tier-pill ${tier.cls}">${tier.label}</div>
          </div>
          <div class="hotspot-reason">${escapeHtml(spot.primaryReason)}</div>
          <div class="hotspot-footer">
            <span class="app-badge ${bestApp.cls}">★ ${bestApp.label}</span>
            <a class="mini-link" href="${googleMapsUrl(spot.lat, spot.lng)}" target="_blank" rel="noopener" onclick="event.stopPropagation()">Navigoi →</a>
          </div>
        </div>
      `;
    })
    .join('');

  listEl.querySelectorAll('.hotspot-card').forEach((card) => {
    card.addEventListener('click', () => {
      const spot = spots.find((s) => s.id === card.dataset.id);
      if (spot) focusSpot(spot);
    });
  });
}

function renderQuantitativePanel() {
  const q = state.quantForecast;
  const chainEl = document.getElementById('quant-chain-box');
  const matEl = document.getElementById('quant-matrix');
  if (!q || !chainEl || !matEl) return;

  if (q.bestChain) {
    const ch = q.bestChain;
    const same = ch.leg1.id === ch.leg2.id;
    chainEl.innerHTML = same
      ? `<div><strong>Optimaalinen 90 min suunnitelma:</strong> Pysy alueella <strong>${escapeHtml(ch.leg1.shortName)}</strong> (${ch.leg1Rate} €/h → ${ch.leg2Rate} €/h)</div><div class="quant-chain-total">90 min nettokate ~${ch.total90Profit} € <span style="color:#a1a1a6;font-weight:500;">(P10–P90: ${ch.p10Total}–${ch.p90Total} €)</span></div>`
      : `<div><strong>Optimaalinen 90 min ajoketju:</strong><br/>1) Nyt–45m: <strong>${escapeHtml(ch.leg1.shortName)}</strong> (~${ch.leg1Rate} €/h)<br/>2) 45–90m: <strong>${escapeHtml(ch.leg2.shortName)}</strong> (~${ch.leg2Rate} €/h, siirtymä ~${ch.moveMin} min)</div><div class="quant-chain-total">90 min nettokate ~${ch.total90Profit} € <span style="color:#a1a1a6;font-weight:500;">(P10–P90: ${ch.p10Total}–${ch.p90Total} €)</span></div>`;
  }

  const cellCls = (v) => (v >= 33 ? 'hot' : v >= 28 ? 'good' : v >= 23 ? 'mid' : 'low');
  matEl.innerHTML =
    `<div class="qm-row head"><span>Alue (€/h)</span><span>Nyt</span><span>+15</span><span>+30</span><span>+45</span><span>+60</span><span>+90</span></div>` +
    q.topMatrix
      .map(
        (r) => `
        <div class="qm-row">
          <span class="qm-name" title="${escapeHtml(r.name)} (${r.p10}–${r.p90} €/h)" onclick="window.__focusSpot && window.__focusSpot('${r.id}')">${escapeHtml(r.shortName)}</span>
          ${r.series.map((v) => `<span class="qm-cell ${cellCls(v)}">${v}</span>`).join('')}
        </div>
      `
      )
      .join('');
}

function renderFlightCapacityAndArenas() {
  // Render Airport Queue Profitability Verdict & Shift Comparison
  const verdictEl = document.getElementById('airport-verdict');
  const airportSpot = state.scoredSpots.find((s) => s.id === 'hel-airport');
  const bestNonAirport = state.scoredSpots.find((s) => s.id !== 'hel-airport');
  if (verdictEl && airportSpot) {
    const altRate = bestNonAirport ? bestNonAirport.estEurPerHour : 26;
    const stayWorthIt = airportSpot.estEurPerHour >= altRate - 2 && airportSpot.expectedWaitMin <= airportSpot.maxProfitableWaitMin + 4;
    verdictEl.className = `airport-verdict ${stayWorthIt ? 'stay' : 'skip'}`;
    verdictEl.innerHTML = `
      <strong>${stayWorthIt ? '🟢 Kannattaa odottaa' : '🔴 Älä jää pitkään jonoon'}</strong><br/>
      Arvioitu odotus <strong>${airportSpot.expectedWaitMin} min</strong> (max kannattava ~${airportSpot.maxProfitableWaitMin} min) · Kate <strong>~${airportSpot.estEurPerHour} €/h</strong>${bestNonAirport ? ` vs. ${bestNonAirport.shortName} ~${bestNonAirport.estEurPerHour} €/h` : ''}
    `;
  }

  const shiftEl = document.getElementById('shift-comparison');
  if (shiftEl) {
    const rows = buildShiftComparison(getTargetDate(), getWeatherSliceForDate(getTargetDate()), state.vehicleType, state.platform);
    const maxEur = Math.max(...rows.map((r) => r.total9h), 1);
    shiftEl.innerHTML = rows
      .map((r) => {
        const isBest = r.total9h === maxEur;
        const pct = Math.round((r.total9h / maxEur) * 100);
        return `
          <div class="shift-row ${isBest ? 'best' : ''}">
            <strong>${r.label}</strong>
            <div class="shift-bar-wrap"><div class="shift-bar-fill" style="width:${pct}%"></div></div>
            <span>${r.avgPerHour} €/h</span>
            <strong>${r.total9h} €</strong>
          </div>
        `;
      })
      .join('');
  }

  // Render Flight Capacity Board (Finavia Official OR OpenSky Widebody Estimator)
  const flEl = document.getElementById('flight-capacity-list');
  if (flEl) {
    const finFlights = state.finavia?.flights || [];
    if (finFlights.length > 0) {
      flEl.innerHTML = finFlights
        .slice(0, 6)
        .map(
          (f) => `
          <div class="trigger-item">
            <div>
              <strong>${escapeHtml(f.flightNo)} (${escapeHtml(f.origin)}) <span class="cap-tag ${f.cls}">${escapeHtml(f.label)}</span></strong>
              <span class="trigger-sub">Konetyyppi: ${escapeHtml(f.acType)}${f.belt ? ` • Hihna ${escapeHtml(f.belt)}` : ''}</span>
            </div>
            <span class="trigger-time">klo ${f.timeStr}</span>
          </div>
        `
        )
        .join('');
    } else {
      const desc = state.planes.filter((p) => p.descending);
      const list = desc.length ? desc : state.planes.slice(0, 5);
      if (list.length === 0) {
        flEl.innerHTML = `<div class="empty-msg">Ei koneita tutkassa juuri nyt. Voit kytkeä 6 h Finavia-taulun 🔑-napista.</div>`;
      } else {
        const totalPax = list.reduce((s, p) => s + (p.seats || 170), 0);
        flEl.innerHTML =
          `<div class="trigger-item" style="border-left:2px solid #00e5ff;"><div><strong>Arvio tutkassa: ~${totalPax} matkustajaa (${list.length} konetta)</strong><span class="trigger-sub">${desc.length ? `${desc.length} laskeutumassa T2:lle (~25–35 min)` : 'PKS-ilmatilassa (OpenSky arvio)'}</span></div></div>` +
          list
            .slice(0, 5)
            .map(
              (p) => `
            <div class="trigger-item">
              <div>
                <strong>✈️ ${escapeHtml(p.callsign)} <span class="cap-tag ${p.cls}">${escapeHtml(p.label)}</span></strong>
                <span class="trigger-sub">${p.descending ? '🛬 Laskeutumassa HEL' : 'Ilmatilassa'} • ${p.altMeters} m</span>
              </div>
              <span class="trigger-time">${p.speedKmh} km/h</span>
            </div>
          `
            )
            .join('');
      }
    }
  }

  // Render Hockey Games (Liiga HIFK / K-Espoo) & Major Concerts
  const arenaEl = document.getElementById('arenas-list');
  if (arenaEl) {
    const items = [];
    state.liigaGames.slice(0, 4).forEach((g) => {
      const start = new Date(g.startIso);
      const exit = new Date(g.exitIso);
      const dayLbl = start.toLocaleDateString('fi-FI', { weekday: 'short', day: 'numeric', month: 'numeric' });
      const startStr = start.toLocaleTimeString('fi-FI', { hour: '2-digit', minute: '2-digit' });
      const exitStr = exit.toLocaleTimeString('fi-FI', { hour: '2-digit', minute: '2-digit' });
      items.push(`
        <div class="trigger-item" style="cursor:pointer;" onclick="window.__focusSpot && window.__focusSpot('${g.spotId}')">
          <div>
            <strong>🏒 ${escapeHtml(g.title)} (~${g.capacity} hlö)</strong>
            <span class="trigger-sub">${escapeHtml(g.venue)} • Alkaa ${dayLbl} ${startStr}</span>
          </div>
          <span class="trigger-time">Ulos ~${exitStr}</span>
        </div>
      `);
    });
    state.majorConcerts.slice(0, 4).forEach((c) => {
      items.push(`
        <div class="trigger-item">
          <div>
            <strong>🎤 ${escapeHtml(c.name)}</strong>
            <span class="trigger-sub">${escapeHtml(c.venue)}</span>
          </div>
          <span class="trigger-time">${escapeHtml(c.timeStr)}</span>
        </div>
      `);
    });
    arenaEl.innerHTML = items.length
      ? items.join('')
      : `<div class="empty-msg">Ei HIFK/K-Espoo kotiotteluita seuraavaan 72 tuntiin tai suuria konsertteja tänään.</div>`;
  }
}

function renderRoadWeatherAndHslAlerts() {
  const rwEl = document.getElementById('road-weather-list');
  const rwSum = document.getElementById('road-weather-summary');
  if (rwEl) {
    if (state.roadWeather.length === 0) {
      rwEl.innerHTML = `<div class="empty-msg">Ei tiesäätietoja saatavilla.</div>`;
    } else {
      const icyCount = state.roadWeather.filter((r) => r.isIcy).length;
      if (rwSum) rwSum.textContent = icyCount ? `⚠️ ${icyCount} liukasta` : 'Normaali pito';
      rwEl.innerHTML = state.roadWeather
        .slice(0, 5)
        .map(
          (r) => `
          <div class="trigger-item">
            <div>
              <strong>${escapeHtml(r.name)}</strong>
              <span class="trigger-sub">${r.condition ? `${escapeHtml(r.condition)}` : 'Tienpinta'}${r.roadTemp != null ? ` · Tie ${r.roadTemp}°C` : ''}</span>
            </div>
            <span class="trigger-time" style="color:${r.isIcy ? '#ff453a' : '#30d158'};">${r.friction != null ? `Kitka ${r.friction}` : r.isIcy ? 'Liukas' : 'OK'}</span>
          </div>
        `
        )
        .join('');
    }
  }

  const hslEl = document.getElementById('hsl-official-alerts-list');
  if (hslEl) {
    if (state.hslOfficialAlerts.length === 0) {
      hslEl.innerHTML = `<div class="empty-msg">Ei aktiivisia HSL-häiriötiedotteita juuri nyt.</div>`;
    } else {
      hslEl.innerHTML = state.hslOfficialAlerts
        .slice(0, 5)
        .map((txt) => `<div class="trigger-item"><div><span class="trigger-sub" style="color:#e5e5ea;">• ${escapeHtml(txt)}</span></div></div>`)
        .join('');
    }
  }

  const spotRow = document.getElementById('spot-price-row');
  const spotVal = document.getElementById('spot-price-val');
  const spotSub = document.getElementById('spot-price-sub');
  if (spotRow && spotVal && state.spotPrice?.centsPerKwh != null) {
    spotRow.hidden = false;
    spotVal.textContent = `${state.spotPrice.centsPerKwh.toFixed(1)} snt/kWh`;
    spotVal.style.color = state.spotPrice.centsPerKwh <= 8 ? '#30d158' : state.spotPrice.centsPerKwh >= 20 ? '#ff453a' : '#ff9f0a';
    if (spotSub && state.spotPrice.cheapestToday) {
      spotSub.textContent = `Päivän halvin klo ${state.spotPrice.cheapestToday.hourStr}: ${state.spotPrice.cheapestToday.centsPerKwh.toFixed(1)} snt/kWh`;
    }
  }
}

function getCurrentDriverCity() {
  if (state.city !== 'all') return state.city;
  if (!state.userPos) return null;
  // Simple bounding heuristic for Helsinki / Espoo / Vantaa
  if (state.userPos.lat >= 60.265) return 'Vantaa';
  if (state.userPos.lng <= 24.855) return 'Espoo';
  return 'Helsinki';
}

function getLiveDynamicCostPerKm() {
  const cheapestDiesel = state.fuelPrices?.cheapestDiesel?.[0]?.diesel;
  if (typeof cheapestDiesel !== 'number') return null;
  // XL 8-seater diesel van ~8.5 l/100km + 0.09 €/km wear/tires; standard car ~6.2 l/100km + 0.08 €/km
  const litersPer100 = state.vehicleType === 'xl' ? 8.5 : 6.2;
  const wear = state.vehicleType === 'xl' ? 0.09 : 0.08;
  return Math.round(((cheapestDiesel * litersPer100) / 100 + wear) * 100) / 100;
}

function renderFuelPrices() {
  const listEl = document.getElementById('fuel-prices-list');
  const easyTitle = document.getElementById('bento-fuel-title');
  const easyMain = document.getElementById('bento-fuel-main');
  const easySub = document.getElementById('bento-fuel-sub');

  const dieselAll = state.fuelPrices?.cheapestDiesel || [];
  const p95All = state.fuelPrices?.cheapest95 || [];
  const driverCity = getCurrentDriverCity();

  // Prefer cheapest station in driver's current city so they don't drive 20 km just to save 2 cents!
  const dieselLocal = driverCity ? dieselAll.find((s) => s.city === driverCity) || dieselAll[0] : dieselAll[0];
  const p95Local = driverCity ? p95All.find((s) => s.city === driverCity) || p95All[0] : p95All[0];

  if (easyTitle) {
    easyTitle.textContent = driverCity ? `Halvin tankkaus & sähkö (${driverCity})` : 'Halvin tankkaus & sähkö (PKS)';
  }

  if (easyMain && easySub) {
    const parts = [];
    if (dieselLocal) parts.push(`Diesel ${dieselLocal.diesel.toFixed(3)} €`);
    if (p95Local) parts.push(`95E10 ${p95Local.p95.toFixed(3)} €`);
    if (state.spotPrice?.centsPerKwh != null) parts.push(`⚡ ${state.spotPrice.centsPerKwh.toFixed(1)} snt`);
    if (parts.length > 0) {
      easyMain.textContent = parts.join(' · ');
      const liveCost = getLiveDynamicCostPerKm();
      const cheapEvTxt = state.spotPrice?.cheapestToday
        ? ` · Halvin sähkö klo ${state.spotPrice.cheapestToday.hourStr} (${state.spotPrice.cheapestToday.centsPerKwh.toFixed(1)} snt)`
        : '';
      easySub.textContent = `${dieselLocal ? `${dieselLocal.name} (${dieselLocal.city})` : ''}${liveCost ? ` · ~${liveCost.toFixed(2)} €/km` : ''}${cheapEvTxt}`;
    } else {
      easyMain.textContent = 'Hintoja ei saatavilla juuri nyt';
    }
  }

  if (!listEl) return;

  // 3rd Fuel Tab: Cheapest EV Fast Chargers in selected city / PKS
  if (state.fuelType === 'ev') {
    const evList = driverCity
      ? PIT_STOPS.filter((p) => p.city === driverCity)
      : PIT_STOPS;
    const shown = evList.length ? evList : PIT_STOPS;
    listEl.innerHTML = shown
      .map(
        (ps) => `
        <div class="trigger-item">
          <div>
            <strong>⚡ ${escapeHtml(ps.name)}</strong>
            <span class="trigger-sub">${escapeHtml(ps.city)} · ${escapeHtml(ps.info)} · <a class="mini-link" href="${googleMapsUrl(ps.lat, ps.lng)}" target="_blank" rel="noopener">Navigoi →</a></span>
          </div>
          <span class="trigger-time" style="color:#64d2ff;">Pikalataus</span>
        </div>
      `
      )
      .join('');
    return;
  }

  const allRows = state.fuelType === 'p95' ? p95All : dieselAll;
  const cityFiltered = state.city !== 'all' ? allRows.filter((s) => s.city === state.city) : allRows;
  const rows = cityFiltered.length ? cityFiltered : allRows;
  if (rows.length === 0) {
    listEl.innerHTML = `<div class="empty-msg">Ei hintatietoja saatavilla.</div>`;
    return;
  }

  listEl.innerHTML = rows
    .slice(0, 6)
    .map((st) => {
      const price = state.fuelType === 'p95' ? st.p95 : st.diesel;
      const mapsQ = encodeURIComponent(`${st.name}, ${st.city}`);
      const nearTag = driverCity && st.city === driverCity ? ' · Lähelläsi' : '';
      return `
        <div class="trigger-item">
          <div>
            <strong>${escapeHtml(st.name)}</strong>
            <span class="trigger-sub">${escapeHtml(st.city)}${nearTag} · ${escapeHtml(st.date)} · <a class="mini-link" href="https://www.google.com/maps/search/?api=1&query=${mapsQ}" target="_blank" rel="noopener">Navigoi →</a></span>
          </div>
          <span class="trigger-time">${price.toFixed(3)} €</span>
        </div>
      `;
    })
    .join('');
}

function renderTrainsAndPorts(targetDate) {
  const trainsEl = document.getElementById('trains-list');
  if (state.trains.length === 0) {
    trainsEl.innerHTML = `<div class="empty-msg">Ei saapuvia kaukojunia lähiaikoina.</div>`;
  } else {
    trainsEl.innerHTML = state.trains
      .slice(0, 6)
      .map(
        (t) => `
        <div class="trigger-item">
          <div>
            <strong>${escapeHtml(t.name)} → ${escapeHtml(t.stationName)}</strong>
            <span class="trigger-sub">${t.lateMin >= 10 ? `🔥 Myöhässä +${t.lateMin} min` : t.lateMin > 2 ? `Myöhässä +${t.lateMin} min` : 'Ajassa'}</span>
          </div>
          <span class="trigger-time">klo ${t.timeStr}</span>
        </div>
      `
      )
      .join('');
  }

  const portsEl = document.getElementById('ports-list');
  const nowMins = targetDate.getHours() * 60 + targetDate.getMinutes();
  const upcomingFerries = FERRY_WAVES.map((w) => {
    let diff = w.hour * 60 + w.min - nowMins;
    if (diff < -30) diff += 24 * 60;
    return { ...w, diff };
  })
    .sort((a, b) => a.diff - b.diff)
    .slice(0, 3);

  const hour = targetDate.getHours();
  const activeAirWave =
    AIRPORT_WAVES.find((w) => hour >= w.startHour && hour <= w.endHour) || AIRPORT_WAVES[0];

  portsEl.innerHTML =
    `
    <div class="trigger-item">
      <div>
        <strong>✈️ Helsinki-Vantaa (T2)</strong>
        <span class="trigger-sub">${escapeHtml(activeAirWave.label)}</span>
      </div>
      <span class="trigger-time">klo ${String(activeAirWave.startHour).padStart(2, '0')}–${String(activeAirWave.endHour).padStart(2, '0')}</span>
    </div>
  ` +
    upcomingFerries
      .map(
        (f) => `
      <div class="trigger-item">
        <div>
          <strong>🚢 ${f.terminal === 'lansisatama' ? 'Länsisatama T2' : 'Olympia / Katajanokka'}</strong>
          <span class="trigger-sub">${escapeHtml(f.label)}</span>
        </div>
        <span class="trigger-time">klo ${String(f.hour).padStart(2, '0')}:${String(f.min).padStart(2, '0')}</span>
      </div>
    `
      )
      .join('');
}

function updateDashboard() {
  const targetDate = getTargetDate();
  const weatherSlice = getWeatherSliceForDate(targetDate);

  document.getElementById('clock-display').textContent = new Date().toLocaleTimeString('fi-FI', {
    hour: '2-digit',
    minute: '2-digit',
  });

  renderWeather(weatherSlice);

  const isNearLive = state.timeOffsetHours <= 1;
  const allScored = scoreHotspots({
    targetDate,
    platform: state.platform,
    vehicleType: state.vehicleType,
    weatherSlice,
    trains: isNearLive ? state.trains : [],
    commuterAlerts: isNearLive ? state.commuterAlerts : [],
    planes: isNearLive ? state.planes : [],
    ships: isNearLive ? state.ships : [],
    hslDelayed: isNearLive ? state.hslDelayed : [],
    plows: isNearLive ? state.plows : [],
    fmiAlerts: isNearLive ? state.fmiAlerts : [],
    liigaGames: isNearLive ? state.liigaGames : [],
    finaviaFlights: isNearLive ? state.finavia.flights || [] : [],
    queueReports: state.queueReports,
    learnedWaits: state.learnedWaits,
    anonNetwork: state.anonNetwork,
    customCostPerKm: getLiveDynamicCostPerKm(),
    events: state.events,
    userPos: state.userPos,
  });

  let filtered = allScored;
  if (state.city !== 'all') {
    filtered = filtered.filter((s) => s.city === state.city);
  }
  if (state.searchQuery.trim()) {
    const q = state.searchQuery.trim().toLowerCase();
    filtered = filtered.filter(
      (s) =>
        s.name.toLowerCase().includes(q) ||
        s.city.toLowerCase().includes(q) ||
        s.pickupTip.toLowerCase().includes(q)
    );
  }

  filtered.sort((a, b) => {
    if (state.sortBy === 'copilot') return b.copilotScore - a.copilotScore;
    if (state.sortBy === 'eur') return b.estEurPerHour - a.estEurPerHour;
    if (state.sortBy === 'value') return b.valueScore - a.valueScore;
    return b.score - a.score;
  });

  // 8 minuutin suosituslukitus (estää edestakaisin pomppimisen, ellei uusi alue voita >= +6 €/h!)
  if (filtered.length > 0) {
    const now = Date.now();
    const topNow = filtered[0];
    const lock = state.lockedRecommendation;
    if (lock && now - lock.lockedAt < 8 * 60 * 1000) {
      const lockedIdx = filtered.findIndex((s) => s.id === lock.spotId);
      if (lockedIdx > 0) {
        const lockedSpot = filtered[lockedIdx];
        const diff = (topNow.estEurPerHourRaw ?? topNow.estEurPerHour) - (lockedSpot.estEurPerHourRaw ?? lockedSpot.estEurPerHour);
        if (diff < 6) {
          filtered.splice(lockedIdx, 1);
          filtered.unshift(lockedSpot);
        } else {
          state.lockedRecommendation = { spotId: topNow.id, lockedAt: now, rate: topNow.estEurPerHourRaw ?? topNow.estEurPerHour };
        }
      }
    } else if (!topNow.isAlreadyHere) {
      state.lockedRecommendation = { spotId: topNow.id, lockedAt: now, rate: topNow.estEurPerHourRaw ?? topNow.estEurPerHour };
    }
  }

  state.scoredSpots = filtered;

  // Run Quantitative 90-Minute Multi-Horizon Forecast & 2-Step Bellman Optimizer
  state.quantForecast = runQuantitativeForecast({
    nowDate: targetDate,
    platform: state.platform,
    vehicleType: state.vehicleType,
    weather: state.weather,
    trains: state.trains,
    events: state.events,
    userPos: state.userPos,
    planes: state.planes,
    ships: state.ships,
    commuterAlerts: state.commuterAlerts,
    hslDelayed: state.hslDelayed,
    plows: state.plows,
    fmiAlerts: state.fmiAlerts,
    liigaGames: state.liigaGames,
    finaviaFlights: state.finavia.flights || [],
    queueReports: state.queueReports,
  });

  renderMapHotspots(filtered);
  renderAlphaRadar();
  renderHeroAndDriverMode(filtered);
  renderHotspotList(filtered);
  renderOverlayLayers();
  renderHighwaySpeeds();
  renderQuantitativePanel();
  renderFlightCapacityAndArenas();
  renderRoadWeatherAndHslAlerts();
  renderFuelPrices();
  renderTrainsAndPorts(targetDate);
}

async function refreshAllLiveData() {
  const refreshBtn = document.getElementById('refresh-btn');
  refreshBtn.style.opacity = '0.6';

  const [
    weatherRes,
    trainsRes,
    commuterRes,
    planesRes,
    shipsRes,
    camerasRes,
    eventsRes,
    trafficRes,
    speedsRes,
    pksSensorsRes,
    rainRadarRes,
    plowsRes,
    fmiRes,
    liigaRes,
    concertsRes,
    finaviaRes,
    anonNetRes,
    fuelRes,
    roadWeatherRes,
    hslAlertsRes,
    spotRes,
  ] = await Promise.allSettled([
    fetchWeather(),
    fetchLiveTrains(),
    fetchAirportCommuterAlerts(),
    fetchOpenSkyPlanes(),
    fetchMarineAIS(),
    fetchRoadCameras(),
    fetchHelsinkiEvents(),
    fetchTrafficAnnouncements(),
    fetchHighwaySpeeds(),
    fetchAllPksTrafficSensors(),
    fetchRainRadarTileUrl(),
    fetchMaintenanceVehicles(),
    fetchFmiAlerts(),
    fetchLiigaGames(),
    fetchMajorConcerts(),
    fetchFinaviaFlights(),
    fetchAnonNetworkDensity(),
    fetchFuelPrices(),
    fetchRoadWeather(),
    fetchHslOfficialAlerts(),
    fetchSpotElectricityPrice(),
  ]);

  if (weatherRes.status === 'fulfilled') state.weather = weatherRes.value;
  if (trainsRes.status === 'fulfilled') state.trains = trainsRes.value;
  if (commuterRes.status === 'fulfilled') state.commuterAlerts = commuterRes.value;
  if (planesRes.status === 'fulfilled') state.planes = planesRes.value;
  if (shipsRes.status === 'fulfilled') state.ships = shipsRes.value;
  if (camerasRes.status === 'fulfilled') state.cameras = camerasRes.value;
  if (eventsRes.status === 'fulfilled') state.events = eventsRes.value;
  if (trafficRes.status === 'fulfilled') state.traffic = trafficRes.value;
  if (speedsRes.status === 'fulfilled') state.highwaySpeeds = speedsRes.value;
  if (pksSensorsRes.status === 'fulfilled') state.pksSensors = pksSensorsRes.value;
  if (rainRadarRes.status === 'fulfilled') state.rainRadarUrl = rainRadarRes.value;
  if (plowsRes.status === 'fulfilled') state.plows = plowsRes.value;
  if (fmiRes.status === 'fulfilled') state.fmiAlerts = fmiRes.value;
  if (liigaRes.status === 'fulfilled') state.liigaGames = liigaRes.value;
  if (concertsRes.status === 'fulfilled') state.majorConcerts = concertsRes.value;
  if (finaviaRes.status === 'fulfilled') state.finavia = finaviaRes.value;
  if (anonNetRes.status === 'fulfilled') state.anonNetwork = anonNetRes.value;
  if (fuelRes.status === 'fulfilled') state.fuelPrices = fuelRes.value;
  if (roadWeatherRes.status === 'fulfilled') state.roadWeather = roadWeatherRes.value;
  if (hslAlertsRes.status === 'fulfilled') state.hslOfficialAlerts = hslAlertsRes.value;
  if (spotRes.status === 'fulfilled') state.spotPrice = spotRes.value;

  // Send anonymous network ping if driver opted in and GPS is active
  if (state.anonNetworkEnabled && state.userPos) {
    const st = state.driverBehavior.status === 'cruising' ? 'busy' : 'free';
    sendAnonNetworkPing(state.anonId, state.userPos.lat, state.userPos.lng, st);
  }

  if (state.showRadarTiles && state.rainRadarUrl) {
    syncRainRadarLayer();
  }

  refreshBtn.style.opacity = '1';
  renderOverlayLayers();
  renderCameraGrid();
  updateDashboard();
}

function bindEvents() {
  const syncVehicleButtons = () => {
    document.querySelectorAll('#vehicle-filter .seg-btn').forEach((b) =>
      b.classList.toggle('active', b.dataset.vehicle === state.vehicleType)
    );
    document.querySelectorAll('#easy-vehicle-filter .easy-veh-btn').forEach((b) =>
      b.classList.toggle('active', b.dataset.vehicle === state.vehicleType)
    );
  };
  syncVehicleButtons();

  const onVehicleSelect = (veh) => {
    state.vehicleType = veh;
    localStorage.setItem('taksitutka_vehicle', veh);
    syncVehicleButtons();
    updateDashboard();
  };

  document.getElementById('vehicle-filter').addEventListener('click', (e) => {
    const btn = e.target.closest('.seg-btn');
    if (btn) onVehicleSelect(btn.dataset.vehicle);
  });
  document.getElementById('easy-vehicle-filter').addEventListener('click', (e) => {
    const btn = e.target.closest('.easy-veh-btn');
    if (btn) onVehicleSelect(btn.dataset.vehicle);
  });

  document.getElementById('platform-filter').addEventListener('click', (e) => {
    const btn = e.target.closest('.seg-btn');
    if (!btn) return;
    document.querySelectorAll('#platform-filter .seg-btn').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    state.platform = btn.dataset.platform;
    updateDashboard();
  });

  const selectCity = (city) => {
    state.city = city;
    document.querySelectorAll('#city-filter .ctrl-btn').forEach((b) =>
      b.classList.toggle('active', b.dataset.city === city)
    );
    document.querySelectorAll('#easy-city-filter .easy-plat-btn').forEach((b) =>
      b.classList.toggle('active', b.dataset.city === city)
    );

    if (city === 'Helsinki') map.flyTo([60.178, 24.94], 12, { duration: 0.6 });
    else if (city === 'Espoo') map.flyTo([60.185, 24.795], 12, { duration: 0.6 });
    else if (city === 'Vantaa') map.flyTo([60.295, 24.96], 12, { duration: 0.6 });
    else map.flyTo([60.225, 24.91], 11, { duration: 0.6 });

    updateDashboard();
  };

  document.getElementById('city-filter').addEventListener('click', (e) => {
    const btn = e.target.closest('.ctrl-btn');
    if (btn) selectCity(btn.dataset.city);
  });

  document.getElementById('easy-city-filter').addEventListener('click', (e) => {
    const btn = e.target.closest('.easy-plat-btn');
    if (btn) selectCity(btn.dataset.city);
  });

  document.getElementById('time-quick-bar').addEventListener('click', (e) => {
    const btn = e.target.closest('.ctrl-btn');
    if (!btn) return;
    document.querySelectorAll('#time-quick-bar .ctrl-btn').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    state.timeOffsetHours = Number(btn.dataset.offset);
    updateDashboard();
  });

  // Apple Maps Layers Popover
  const layersBtn = document.getElementById('layers-trigger');
  const layersPop = document.getElementById('layers-popover');
  layersBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    const isHidden = layersPop.hidden;
    layersPop.hidden = !isHidden;
    layersBtn.setAttribute('aria-expanded', String(isHidden));
  });
  document.addEventListener('click', (e) => {
    if (!layersPop.hidden && !layersPop.contains(e.target) && e.target !== layersBtn) {
      layersPop.hidden = true;
      layersBtn.setAttribute('aria-expanded', 'false');
    }
  });

  document.getElementById('sort-select').addEventListener('change', (e) => {
    state.sortBy = e.target.value;
    updateDashboard();
  });

  document.getElementById('spot-search').addEventListener('input', (e) => {
    state.searchQuery = e.target.value;
    updateDashboard();
  });

  document.getElementById('auto-alert-btn').addEventListener('click', () => {
    state.autoAlertEnabled = !state.autoAlertEnabled;
    document.getElementById('auto-alert-btn').classList.toggle('active', state.autoAlertEnabled);
  });

  document.querySelectorAll('.tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.tab-btn').forEach((b) => b.classList.remove('active'));
      document.querySelectorAll('.tab-panel').forEach((p) => p.classList.remove('active'));
      btn.classList.add('active');
      document.getElementById(`tab-${btn.dataset.tab}`).classList.add('active');
    });
  });

  document.getElementById('cam-filter-row').addEventListener('click', (e) => {
    const btn = e.target.closest('.cam-filter-btn');
    if (!btn) return;
    document.querySelectorAll('.cam-filter-btn').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    state.camFilter = btn.dataset.camfilter;
    renderCameraGrid();
  });

  const bindToggle = (id, key) => {
    document.getElementById(id).addEventListener('change', (e) => {
      state[key] = e.target.checked;
      renderOverlayLayers();
    });
  };
  // God's Eye Toggles: Satellite, RainViewer Doppler Radar, 54 LAM Sensors, Live HSL Fleet
  document.getElementById('toggle-satellite').addEventListener('change', (e) => {
    state.showSatellite = e.target.checked;
    const mapEl = document.getElementById('map');
    if (state.showSatellite) {
      map.removeLayer(streetTileLayer);
      satelliteTileLayer.addTo(map);
      mapEl.classList.add('satellite-on');
    } else {
      map.removeLayer(satelliteTileLayer);
      streetTileLayer.addTo(map);
      mapEl.classList.remove('satellite-on');
    }
  });

  const toggleNasa = document.getElementById('toggle-nasa-gibs');
  if (toggleNasa) {
    toggleNasa.addEventListener('change', (e) => {
      if (e.target.checked) {
        if (!nasaGibsLayer) {
          const d = new Date(Date.now() - 24 * 3600 * 1000);
          const isoDate = d.toISOString().slice(0, 10);
          nasaGibsLayer = L.tileLayer(
            `https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/VIIRS_SNPP_CorrectedReflectance_TrueColor/default/${isoDate}/GoogleMapsCompatible_Level9/{z}/{y}/{x}.jpg`,
            { maxNativeZoom: 9, maxZoom: 18, opacity: 0.72, attribution: 'NASA GIBS VIIRS' }
          );
        }
        nasaGibsLayer.addTo(map);
      } else if (nasaGibsLayer) {
        map.removeLayer(nasaGibsLayer);
      }
    });
  }

  const toggleIncidents = document.getElementById('toggle-incidents');
  if (toggleIncidents) {
    toggleIncidents.addEventListener('change', (e) => {
      if (incidentLayer) {
        if (e.target.checked) incidentLayer.addTo(map);
        else map.removeLayer(incidentLayer);
      }
    });
  }

  const dismissDispatchBtn = document.getElementById('dispatch-dismiss-btn');
  if (dismissDispatchBtn) {
    dismissDispatchBtn.addEventListener('click', () => {
      const b = document.getElementById('iosif-dispatch-banner');
      if (b) b.hidden = true;
    });
  }

  document.getElementById('toggle-radar-tiles').addEventListener('change', (e) => {
    state.showRadarTiles = e.target.checked;
    syncRainRadarLayer();
  });

  bindToggle('toggle-crowding', 'showCrowding');

  const anonToggle = document.getElementById('toggle-anon-network');
  if (anonToggle) {
    anonToggle.checked = state.anonNetworkEnabled;
    anonToggle.addEventListener('change', (e) => {
      state.anonNetworkEnabled = e.target.checked;
      localStorage.setItem('taksitutka_anon_net', state.anonNetworkEnabled ? '1' : '0');
      if (state.anonNetworkEnabled && state.userPos) {
        sendAnonNetworkPing(state.anonId, state.userPos.lat, state.userPos.lng, 'free');
      }
      refreshAllLiveData();
    });
  }
  bindToggle('toggle-lam', 'showLamSensors');
  bindToggle('toggle-hsl-live', 'showHslLive');
  bindToggle('toggle-planes', 'showPlanes');
  bindToggle('toggle-ships', 'showShips');
  bindToggle('toggle-hsl', 'showHsl');
  bindToggle('toggle-plows', 'showPlows');
  bindToggle('toggle-pitstops', 'showPitStops');
  bindToggle('toggle-cameras', 'showCameras');
  bindToggle('toggle-events', 'showEvents');
  bindToggle('toggle-traffic', 'showTraffic');

  // One-Tap Autonomous Shift Start ("Aloita vuoro": GPS Follow + Auto Voice + Wake Lock)
  const startShiftBtn = document.getElementById('start-shift-btn');
  const easyShiftBtn = document.getElementById('easy-shift-btn');
  const toggleShift = () => {
    state.shiftActive = !state.shiftActive;
    if (state.shiftActive) {
      state.followDriver = true;
      state.autoAlertEnabled = true;
      state.copilotDismissedId = '';
      document.getElementById('auto-alert-btn').classList.add('active');
      startShiftBtn.classList.add('live');
      startShiftBtn.textContent = '● Vuoro käynnissä';
      if (easyShiftBtn) {
        easyShiftBtn.classList.add('active');
        easyShiftBtn.textContent = '● Vuoro käynnissä (GPS & puhe päällä) — Lopeta';
      }
      setScreenWakeLock(true);
      startContinuousGps(true);
      speakGuidance();
    } else {
      state.autoAlertEnabled = false;
      document.getElementById('auto-alert-btn').classList.remove('active');
      startShiftBtn.classList.remove('live');
      startShiftBtn.textContent = 'Aloita vuoro';
      if (easyShiftBtn) {
        easyShiftBtn.classList.remove('active');
        easyShiftBtn.textContent = '▶ Aloita vuoro (GPS & puhe päälle)';
      }
      setScreenWakeLock(false);
    }
  };
  startShiftBtn.addEventListener('click', toggleShift);
  if (easyShiftBtn) easyShiftBtn.addEventListener('click', toggleShift);

  // Senior-Friendly Easy Phone App Navigation & Sync
  const easyApp = document.getElementById('easy-app');
  const openMapMode = (tabName = 'hotspots') => {
    easyApp.hidden = true;
    const tabBtn = document.querySelector(`[data-tab="${tabName}"]`);
    if (tabBtn) tabBtn.click();
    setTimeout(() => map.invalidateSize(), 120);
  };

  document.getElementById('easy-to-map-btn').addEventListener('click', () => openMapMode('hotspots'));
  document.getElementById('open-easy-mode-btn').addEventListener('click', () => (easyApp.hidden = false));
  document.getElementById('easy-speak-btn').addEventListener('click', speakGuidance);
  document.getElementById('easy-details-btn').addEventListener('click', () => {
    if (state.scoredSpots[0]) openAreaDetailSheet(state.scoredSpots[0]);
  });
  document.getElementById('easy-open-map-target').addEventListener('click', () => {
    openMapMode('hotspots');
    if (state.scoredSpots[0]) focusSpot(state.scoredSpots[0]);
  });

  // Bento Tile & Radar Preview Navigation
  document.getElementById('bento-airport').addEventListener('click', () => openMapMode('radar'));
  document.getElementById('bento-traffic').addEventListener('click', () => openMapMode('cameras'));
  document.getElementById('bento-peaks').addEventListener('click', () => openMapMode('radar'));
  document.getElementById('bento-shift').addEventListener('click', () => openMapMode('radar'));
  document.getElementById('bento-fuel').addEventListener('click', () => openMapMode('radar'));
  document.getElementById('easy-radar-banner').addEventListener('click', () => openMapMode('hotspots'));

  // Fuel type toggle (Diesel / 95E10)
  document.getElementById('fuel-type-toggle').addEventListener('click', (e) => {
    const btn = e.target.closest('.seg-btn');
    if (!btn) return;
    document.querySelectorAll('#fuel-type-toggle .seg-btn').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    state.fuelType = btn.dataset.fuel;
    renderFuelPrices();
  });

  const detailModal = document.getElementById('area-detail-modal');
  document.getElementById('close-detail-modal').addEventListener('click', () => (detailModal.hidden = true));
  detailModal.addEventListener('click', (e) => {
    if (e.target === detailModal) detailModal.hidden = true;
  });

  document.getElementById('easy-platform-filter').addEventListener('click', (e) => {
    const btn = e.target.closest('.easy-plat-btn');
    if (!btn) return;
    document.querySelectorAll('#easy-platform-filter .easy-plat-btn').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    state.platform = btn.dataset.platform;
    document.querySelectorAll('#platform-filter .seg-btn').forEach((b) =>
      b.classList.toggle('active', b.dataset.platform === state.platform)
    );
    updateDashboard();
  });

  // Collapsible Map Sidebar ("Pienennä paneeli" -> full-screen map!)
  const sidebarEl = document.getElementById('floating-sidebar');
  const collapseBtn = document.getElementById('sidebar-collapse-btn');
  const collapseLbl = document.getElementById('sidebar-collapse-label');
  const setSidebarCollapsed = (collapsed) => {
    if (!sidebarEl) return;
    sidebarEl.classList.toggle('collapsed', collapsed);
    document.body.classList.toggle('sidebar-is-collapsed', collapsed);
    if (collapseLbl) {
      collapseLbl.textContent = collapsed
        ? '▲ Näytä tiedot & kohteet'
        : '▼ Pienennä paneeli (näytä kartta)';
    }
    setTimeout(() => map && map.invalidateSize(), 220);
  };
  if (collapseBtn) {
    collapseBtn.addEventListener('click', () => {
      setSidebarCollapsed(!sidebarEl.classList.contains('collapsed'));
    });
  }
  window.__setSidebarCollapsed = setSidebarCollapsed;

  // Floating Iosif Live Pill click -> fly directly to Iosif's taxi
  const iosifLivePill = document.getElementById('iosif-live-pill');
  if (iosifLivePill) {
    iosifLivePill.addEventListener('click', () => {
      if (state.trackedTaxi && typeof state.trackedTaxi.lat === 'number') {
        map.flyTo([state.trackedTaxi.lat, state.trackedTaxi.lng], 15, { duration: 0.7 });
        if (trackedTaxiMarker) trackedTaxiMarker.openPopup();
      } else {
        pollTrackedTaxi();
      }
    });
  }

  // 4 Safe Parked-Only Driver Event Buttons
  document.querySelectorAll('#driver-event-card .drv-ev-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      recordDriverEvent(btn.dataset.ev);
    });
  });

  // Private PIN-Protected Live Taxi Sharing & Tracking (Direct Browser GPS + Traccar)
  const trackModal = document.getElementById('track-taxi-modal');
  const pinInput = document.getElementById('track-pin-input');
  const urlBox = document.getElementById('traccar-url-box');

  const updateTraccarUrlPreview = () => {
    const pin = (pinInput.value || '').trim();
    if (pin.length >= 4) {
      const origin = window.location.origin;
      urlBox.innerHTML =
        `<strong>1. Suora linkki isälle (ei tarvitse sovelluksia):</strong><br/>` +
        `<code>${origin}/?share=${encodeURIComponent(pin)}</code><br/><br/>` +
        `<strong>2. Vaihtoehtoinen Traccar Client -osoite (taustaseuranta):</strong><br/>` +
        `<code>${origin}/api/traccar?pin=${encodeURIComponent(pin)}</code>`;
    } else {
      urlBox.textContent = 'Syötä vähintään 4 merkkiä pitkä PIN-koodi (esim. 1994).';
    }
  };

  const openTrackModal = () => {
    pinInput.value = state.sharePin || state.trackPin || '1994';
    updateTraccarUrlPreview();
    trackModal.hidden = false;
  };

  pinInput.addEventListener('input', updateTraccarUrlPreview);
  document.getElementById('open-track-taxi-btn').addEventListener('click', openTrackModal);
  const easyTrackBtn = document.getElementById('easy-track-btn');
  if (easyTrackBtn) easyTrackBtn.addEventListener('click', openTrackModal);
  document.getElementById('close-track-taxi').addEventListener('click', () => (trackModal.hidden = true));
  trackModal.addEventListener('click', (e) => {
    if (e.target === trackModal) trackModal.hidden = true;
  });

  // Isän puhelin: jaa oma selain-GPS suoraan PIN-koodilla
  const startShareBtn = document.getElementById('start-share-pin-btn');
  if (startShareBtn) {
    startShareBtn.addEventListener('click', () => {
      const pin = pinInput.value.trim();
      if (pin.length < 4) return;
      state.sharePin = pin;
      state.trackPin = '';
      localStorage.setItem('taksitutka_share_pin', pin);
      localStorage.removeItem('taksitutka_track_pin');
      updateShareTrackButtonsUi();
      trackModal.hidden = true;
      startContinuousGps(true);
      if (state.userPos) {
        state.lastSharePushTs = 0;
        pushSharedDriverLocation(state.userPos.lat, state.userPos.lng, state.gpsSpeedKmh || 0, 0);
      }
    });
  }

  // Sinun koneesi: seuraa isän taksia kartalla
  document.getElementById('save-track-pin-btn').addEventListener('click', () => {
    const pin = pinInput.value.trim();
    if (pin.length < 4) return;
    state.trackPin = pin;
    state.sharePin = '';
    localStorage.setItem('taksitutka_track_pin', pin);
    localStorage.removeItem('taksitutka_share_pin');
    updateShareTrackButtonsUi();
    trackModal.hidden = true;
    const easyAppEl = document.getElementById('easy-app');
    if (easyAppEl) easyAppEl.hidden = true;
    if (window.__setSidebarCollapsed) window.__setSidebarCollapsed(true);
    setTimeout(() => map && map.invalidateSize(), 120);
    pollTrackedTaxi();
  });

  document.getElementById('stop-track-pin-btn').addEventListener('click', () => {
    state.trackPin = '';
    state.sharePin = '';
    state.trackedTaxi = null;
    localStorage.removeItem('taksitutka_track_pin');
    localStorage.removeItem('taksitutka_share_pin');
    updateShareTrackButtonsUi();
    trackModal.hidden = true;
  });

  // Waze Live Crowd-GPS Street Traffic Map Modal
  const wazeModal = document.getElementById('waze-live-modal');
  const wazeIframe = document.getElementById('waze-live-iframe');
  const openWazeLiveMap = () => {
    const lat = state.userPos ? state.userPos.lat.toFixed(4) : '60.1950';
    const lng = state.userPos ? state.userPos.lng.toFixed(4) : '24.9250';
    const targetSrc = `https://embed.waze.com/iframe?zoom=12&lat=${lat}&lon=${lng}&ct=livemap`;
    if (wazeIframe.src !== targetSrc) wazeIframe.src = targetSrc;
    wazeModal.hidden = false;
  };
  document.getElementById('open-waze-live-btn').addEventListener('click', openWazeLiveMap);
  document.getElementById('close-waze-live').addEventListener('click', () => (wazeModal.hidden = true));
  wazeModal.addEventListener('click', (e) => {
    if (e.target === wazeModal) wazeModal.hidden = true;
  });

  document.querySelectorAll('.easy-tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = btn.dataset.easyNav;
      if (target === 'home') easyApp.hidden = false;
      else if (target === 'map') openMapMode('hotspots');
      else if (target === 'waze') openWazeLiveMap();
      else if (target === 'cameras') openMapMode('cameras');
      else if (target === 'shifts') openMapMode('radar');
    });
  });

  // Driver Mode + Screen Wake Lock (keeps phone screen awake in car)
  const driverOverlay = document.getElementById('driver-overlay');
  document.getElementById('driver-mode-btn').addEventListener('click', () => {
    driverOverlay.hidden = false;
    setScreenWakeLock(true);
  });
  document.getElementById('exit-driver-mode').addEventListener('click', () => {
    driverOverlay.hidden = true;
    setScreenWakeLock(false);
  });

  // 1-Tap Queue Report buttons (both Map card & Easy Home card)
  const handleQueueTap = (e) => {
    const btn = e.target.closest('.q-btn');
    if (!btn || !state.scoredSpots[0]) return;
    const spotId = state.scoredSpots[0].id;
    state.queueReports[spotId] = { level: btn.dataset.q, ts: Date.now() };
    localStorage.setItem('taksitutka_queue_reports', JSON.stringify(state.queueReports));
    updateDashboard();
  };
  document.getElementById('hero-queue-row').addEventListener('click', handleQueueTap);
  document.getElementById('easy-queue-bar').addEventListener('click', handleQueueTap);

  // Daylight / Night Contrast Mode Toggle (great for sunny dashboard driving)
  const themeBtn = document.getElementById('theme-toggle-btn');
  const applyTheme = () => {
    document.body.classList.toggle('daylight-mode', state.daylightMode);
    if (themeBtn) themeBtn.textContent = state.daylightMode ? '🌙' : '☀️';
  };
  applyTheme();
  if (themeBtn) {
    themeBtn.addEventListener('click', () => {
      state.daylightMode = !state.daylightMode;
      localStorage.setItem('taksitutka_daylight', state.daylightMode ? '1' : '0');
      applyTheme();
    });
  }

  // Co-Pilot dismiss button
  document.getElementById('copilot-dismiss').addEventListener('click', () => {
    if (state.scoredSpots[0]) state.copilotDismissedId = state.scoredSpots[0].id;
    document.getElementById('copilot-toast').hidden = true;
  });

  // Right-click on map to manually set/simulate driver location anywhere in PKS
  map.on('contextmenu', (e) => {
    state.copilotDismissedId = '';
    setDriverPosition(e.latlng.lat, e.latlng.lng, 'manual');
  });

  // Voice Guidance
  document.getElementById('speak-btn').addEventListener('click', speakGuidance);
  document.getElementById('driver-speak').addEventListener('click', speakGuidance);

  // GPS button (starts/re-centers continuous GPS)
  document.getElementById('gps-btn').addEventListener('click', () => {
    state.copilotDismissedId = '';
    if (!navigator.geolocation) {
      alert('Selaimesi ei tue GPS-paikannusta. Voit asettaa sijainnin klikkaamalla karttaa hiiren oikealla napilla.');
      return;
    }
    startContinuousGps(true);
  });

  document.getElementById('refresh-btn').addEventListener('click', refreshAllLiveData);

  const infoModal = document.getElementById('info-modal');
  document.getElementById('info-btn').addEventListener('click', () => (infoModal.hidden = false));
  document.getElementById('close-modal').addEventListener('click', () => (infoModal.hidden = true));
  infoModal.addEventListener('click', (e) => {
    if (e.target === infoModal) infoModal.hidden = true;
  });

  const camModal = document.getElementById('cam-modal');
  document.getElementById('close-cam-modal').addEventListener('click', () => (camModal.hidden = true));
  camModal.addEventListener('click', (e) => {
    if (e.target === camModal) camModal.hidden = true;
  });

  // Finavia API Key Modal
  const finaviaModal = document.getElementById('finavia-modal');
  const finIdInput = document.getElementById('finavia-id-input');
  const finKeyInput = document.getElementById('finavia-key-input');
  document.getElementById('finavia-key-btn').addEventListener('click', () => {
    finIdInput.value = localStorage.getItem('finavia_app_id') || '';
    finKeyInput.value = localStorage.getItem('finavia_app_key') || '';
    finaviaModal.hidden = false;
  });
  document.getElementById('close-finavia-modal').addEventListener('click', () => (finaviaModal.hidden = true));
  finaviaModal.addEventListener('click', (e) => {
    if (e.target === finaviaModal) finaviaModal.hidden = true;
  });
  document.getElementById('save-finavia-btn').addEventListener('click', () => {
    localStorage.setItem('finavia_app_id', finIdInput.value.trim());
    localStorage.setItem('finavia_app_key', finKeyInput.value.trim());
    finaviaModal.hidden = true;
    refreshAllLiveData();
  });
  document.getElementById('clear-finavia-btn').addEventListener('click', () => {
    localStorage.removeItem('finavia_app_id');
    localStorage.removeItem('finavia_app_key');
    finIdInput.value = '';
    finKeyInput.value = '';
    finaviaModal.hidden = true;
    refreshAllLiveData();
  });

  window.__focusSpot = focusSpotById;

  // 3x3 Live Surveillance Camera Wall
  const camWallModal = document.getElementById('cam-wall-modal');
  const renderCamWall = () => {
    const grid = document.getElementById('cam-wall-grid');
    const cams = state.cameras.filter((c) => c.isKeyArtery).slice(0, 9);
    const list = cams.length >= 9 ? cams : state.cameras.slice(0, 9);
    const ts = Date.now();
    grid.innerHTML = list
      .map(
        (cam) => `
        <div class="cam-wall-tile" data-id="${cam.id}">
          <img src="${cam.imageUrl}?t=${ts}" alt="${escapeHtml(cam.name)}" />
          <div class="cam-wall-meta">
            <span>${escapeHtml(cam.name)}</span>
            <span class="cam-live-dot">● LIVE</span>
          </div>
        </div>
      `
      )
      .join('');
    grid.querySelectorAll('.cam-wall-tile').forEach((t) => {
      t.addEventListener('click', () => {
        const cam = state.cameras.find((c) => c.id === t.dataset.id);
        if (cam) openCameraModal(cam);
      });
    });
  };

  document.getElementById('open-cam-wall-btn').addEventListener('click', () => {
    renderCamWall();
    camWallModal.hidden = false;
  });
  document.getElementById('refresh-cam-wall-btn').addEventListener('click', renderCamWall);
  document.getElementById('close-cam-wall').addEventListener('click', () => (camWallModal.hidden = true));
  camWallModal.addEventListener('click', (e) => {
    if (e.target === camWallModal) camWallModal.hidden = true;
  });

  // Auto-refresh camera wall images every 60s when open
  setInterval(() => {
    if (!camWallModal.hidden) renderCamWall();
  }, 60 * 1000);

  // Keyboard shortcuts: D = Ajotila, S = Lue ääneen, R = Päivitä, Esc = Sulje
  document.addEventListener('keydown', (e) => {
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') return;
    const k = e.key.toLowerCase();
    if (k === 'd') driverOverlay.hidden = !driverOverlay.hidden;
    else if (k === 's') speakGuidance();
    else if (k === 'r') refreshAllLiveData();
    else if (k === 'escape') {
      driverOverlay.hidden = true;
      infoModal.hidden = true;
      camModal.hidden = true;
      finaviaModal.hidden = true;
    }
  });
}

function syncRainRadarLayer() {
  if (rainRadarLayer) {
    map.removeLayer(rainRadarLayer);
    rainRadarLayer = null;
  }
  if (state.showRadarTiles && state.rainRadarUrl) {
    rainRadarLayer = L.tileLayer(state.rainRadarUrl, {
      opacity: 0.62,
      maxZoom: 18,
      zIndex: 400,
    }).addTo(map);
  }
}

function updateShareTrackButtonsUi() {
  const mapBtn = document.getElementById('open-track-taxi-btn');
  const easyBtn = document.getElementById('easy-track-btn');
  const livePill = document.getElementById('iosif-live-pill');
  const livePillText = document.getElementById('iosif-live-pill-text');

  // Driver-Only mode: Iosif sees ONLY the simple Easy view!
  document.body.classList.toggle('driver-only', Boolean(state.sharePin && !state.trackPin));

  if (state.sharePin) {
    if (mapBtn) {
      mapBtn.classList.add('live');
      mapBtn.textContent = `📡 Jaetaan (${state.sharePin})`;
    }
    if (easyBtn) easyBtn.textContent = `📡 LIVE`;
    if (livePill) livePill.hidden = true;
  } else if (state.trackPin) {
    if (mapBtn) {
      mapBtn.classList.add('live');
      mapBtn.textContent = `🚕 Seurataan`;
    }
    if (easyBtn) easyBtn.textContent = `👀 LIVE`;
    if (livePill) {
      livePill.hidden = false;
      if (!state.trackedTaxi && livePillText) {
        livePill.classList.remove('is-live');
        livePillText.textContent = `🟡 Odotetaan Iosifin GPS-signaalia (PIN ${state.trackPin})...`;
      }
    }
  } else {
    if (mapBtn) {
      mapBtn.classList.remove('live');
      mapBtn.textContent = `🚕 Seuraa`;
    }
    if (easyBtn) easyBtn.textContent = `🚕 PIN`;
    if (livePill) livePill.hidden = true;
    if (trackedTaxiMarker && map) {
      map.removeLayer(trackedTaxiMarker);
      trackedTaxiMarker = null;
    }
    if (trackedTaxiTrailLine && map) {
      map.removeLayer(trackedTaxiTrailLine);
      trackedTaxiTrailLine = null;
    }
  }
}

async function pushSharedDriverLocation(lat, lng, speedKmh = 0, heading = 0) {
  if (!state.sharePin) return;
  const now = Date.now();
  if (now - state.lastSharePushTs < 8000) return;
  state.lastSharePushTs = now;
  try {
    const speedKnots = ((speedKmh || 0) / 1.852).toFixed(2);
    const battParam = cachedPhoneBattery != null ? `&batt=${cachedPhoneBattery}` : '';
    const accParam = state.gpsAccuracyM != null ? `&accuracy=${state.gpsAccuracyM}` : '';
    const url = `/api/traccar?pin=${encodeURIComponent(state.sharePin)}&lat=${encodeURIComponent(lat.toFixed(6))}&lon=${encodeURIComponent(lng.toFixed(6))}&speed=${speedKnots}&bearing=${Math.round(heading || 0)}${battParam}${accParam}`;
    await fetch(url, { method: 'POST' });
  } catch {
    // ignore transient network errors
  }
}

function compassArrowFromBearing(deg) {
  if (deg == null || Number.isNaN(deg)) return '';
  const dirs = ['⬆️ P', '↗️ KO', '➡️ I', '↘️ KA', '⬇️ E', '↙️ LO', '⬅️ L', '↖️ LU'];
  return dirs[Math.round((((deg % 360) + 360) % 360) / 45) % 8];
}

// Fetch Live NOAA Space Weather (GPS Satellite Precision & Aurora Alert) + Fintraffic Road Incidents
async function refreshSpaceAndRoadApis() {
  try {
    const swRes = await fetch('/api/space-weather');
    if (swRes.ok) {
      const sw = await swRes.json();
      const swEl = document.getElementById('space-weather-line');
      if (swEl) {
        swEl.textContent = `🛰️ NOAA GPS-satelliitit: Kp ${sw.kp} · ${sw.gpsStatus}${sw.auroraLikely ? ' · 🌌 Revontulia!' : ''}`;
      }
    }
  } catch {
    // ignore
  }

  try {
    const incRes = await fetch('/api/road-incidents');
    if (incRes.ok && map) {
      const incData = await incRes.json();
      const countEl = document.getElementById('incident-count');
      if (countEl) countEl.textContent = String(incData.count || 0);
      if (!incidentLayer) incidentLayer = L.layerGroup().addTo(map);
      incidentLayer.clearLayers();
      for (const inc of incData.incidents || []) {
        L.marker([inc.lat, inc.lng], {
          icon: L.divIcon({
            className: '',
            html: `<div class="incident-pin">${inc.severity === 'high' ? '🚨' : '🚧'}</div>`,
            iconSize: [0, 0],
          }),
        })
          .bindPopup(
            `<div class="popup-box"><h4>${inc.severity === 'high' ? '🚨' : '🚧'} ${escapeHtml(inc.title)}</h4><p>${escapeHtml(inc.desc || inc.road || 'Fintraffic liikennetiedote')}</p></div>`
          )
          .addTo(incidentLayer);
      }
    }
  } catch {
    // ignore
  }
}

// 2-Way Dispatcher Push: Son sends a target from map -> Iosif receives banner + Finnish voice!
window.sendDispatchToIosif = async function sendDispatchToIosif(spotId) {
  const pin = state.trackPin || '1994';
  const spot = state.scoredSpots.find((s) => s.id === spotId);
  if (!spot) return;
  const note = window.prompt(`Lähetä kohde "${spot.shortName}" Iosifille.\nKirjoita halutessasi lyhyt viesti (tai jätä tyhjäksi):`, spot.waitSpot || '');
  if (note === null) return;
  try {
    await fetch(`/api/dispatch?pin=${encodeURIComponent(pin)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        spotId: spot.id,
        spotName: spot.shortName,
        waitSpot: spot.waitSpot || spot.pickupTip || '',
        note: note || spot.primaryReason || '',
        lat: spot.lat,
        lng: spot.lng,
      }),
    });
    alert(`✅ Lähetetty Iosifille: ${spot.shortName}`);
  } catch {
    alert('Lähetys epäonnistui.');
  }
};

async function pollIncomingDispatch() {
  if (!state.sharePin) return;
  try {
    const res = await fetch(`/api/dispatch?pin=${encodeURIComponent(state.sharePin)}`);
    if (!res.ok) return;
    const data = await res.json();
    if (data.active && data.id && data.id !== lastDispatchSeenId) {
      lastDispatchSeenId = data.id;
      const banner = document.getElementById('iosif-dispatch-banner');
      const titleEl = document.getElementById('dispatch-title');
      const subEl = document.getElementById('dispatch-sub');
      const navBtn = document.getElementById('dispatch-nav-btn');
      if (banner && titleEl && subEl && navBtn) {
        titleEl.textContent = `Aja kohteeseen: ${data.spotName}`;
        subEl.textContent = [data.note, data.waitSpot].filter(Boolean).join(' · ');
        if (data.lat != null && data.lng != null) {
          navBtn.href = googleMapsUrl(data.lat, data.lng);
        }
        banner.hidden = false;
      }
      if ('speechSynthesis' in window) {
        const u = new SpeechSynthesisUtterance(`Uusi ehdotus kartalta: aja kohteeseen ${data.spotName}. ${data.note || ''}`);
        u.lang = 'fi-FI';
        window.speechSynthesis.speak(u);
      }
    }
  } catch {
    // ignore
  }
}

async function pollTrackedTaxi() {
  if (!state.trackPin) return;
  try {
    const res = await fetch(`/api/driver-live?pin=${encodeURIComponent(state.trackPin)}`);
    if (!res.ok) return;
    const data = await res.json();
    const livePill = document.getElementById('iosif-live-pill');
    const livePillText = document.getElementById('iosif-live-pill-text');

    if (data.active && typeof data.lat === 'number' && typeof data.lng === 'number') {
      const firstFix = !state.trackedTaxi;
      state.trackedTaxi = data;
      const kmh = data.speedKmh || 0;
      const ageSec = data.ageSec != null ? data.ageSec : Math.max(0, Math.round((Date.now() - (data.ts || Date.now())) / 1000));
      const dirArrow = compassArrowFromBearing(data.bearing);
      const battTxt = data.battery != null ? ` · 🔋 ${data.battery}%` : '';
      const odoTxt = data.odometerKm ? ` · ${data.odometerKm} km` : '';

      // Live reverse geocode -> exact street address!
      let streetAddr = state.trackedTaxiAddress || '';
      try {
        const gRes = await fetch(`/api/reverse-geocode?lat=${data.lat.toFixed(5)}&lng=${data.lng.toFixed(5)}`);
        if (gRes.ok) {
          const gJson = await gRes.json();
          if (gJson.address) {
            streetAddr = gJson.address;
            state.trackedTaxiAddress = streetAddr;
          }
        }
      } catch {
        // ignore
      }

      const mapBtn = document.getElementById('open-track-taxi-btn');
      if (mapBtn) mapBtn.textContent = `🚕 Iosif ${kmh} km/h`;
      const easyBtn = document.getElementById('easy-track-btn');
      if (easyBtn) easyBtn.textContent = `🚕 ${kmh} km/h`;

      if (livePill && livePillText) {
        livePill.hidden = false;
        livePill.classList.add('is-live');
        livePillText.textContent = `🟢 Iosif ${kmh} km/h ${dirArrow}${streetAddr ? ` · ${streetAddr}` : ''}${battTxt}${odoTxt}`;
      }

      // Dedicated high-visibility yellow taxi marker (never overwritten by your own PC GPS!)
      if (map) {
        if (trackedTaxiMarker) map.removeLayer(trackedTaxiMarker);
        trackedTaxiMarker = L.marker([data.lat, data.lng], {
          zIndexOffset: 1200,
          icon: L.divIcon({
            className: '',
            html: `<div class="iosif-taxi-marker">🚕 Iosif · ${kmh} km/h ${dirArrow}</div>`,
            iconSize: [0, 0],
          }),
        })
          .bindPopup(
            `<div class="popup-box"><h4>🚕 Iosifin taksi (LIVE)</h4><p><strong>${escapeHtml(streetAddr || 'Sijainti aktiivinen')}</strong><br/>Nopeus: <strong>${kmh} km/h</strong> ${dirArrow}<br/>Vuoro: ${data.odometerKm || 0} km${battTxt}<br/>Päivitetty: ${ageSec} s sitten</p></div>`
          )
          .addTo(map);

        trackedTaxiTrailCoords.push([data.lat, data.lng]);
        if (trackedTaxiTrailCoords.length > 40) trackedTaxiTrailCoords.shift();
        if (trackedTaxiTrailLine) map.removeLayer(trackedTaxiTrailLine);
        if (trackedTaxiTrailCoords.length >= 2) {
          trackedTaxiTrailLine = L.polyline(trackedTaxiTrailCoords, {
            color: '#ffd60a',
            weight: 4,
            opacity: 0.85,
          }).addTo(map);
        }

        if (firstFix) {
          map.flyTo([data.lat, data.lng], 14, { duration: 0.8 });
        } else {
          map.panTo([data.lat, data.lng], { animate: true, duration: 0.6 });
        }
      }
    } else if (livePill && livePillText) {
      livePill.hidden = false;
      livePill.classList.remove('is-live');
      livePillText.textContent = `🟡 Odotetaan Iosifin GPS-signaalia (PIN ${state.trackPin})...`;
    }
  } catch {
    // ignore transient poll errors
  }
}

// Auto-configure from URL parameters (?share=1994 for dad's phone, ?track=1994 for your PC)
const urlParams = new URLSearchParams(window.location.search);
const urlSharePin = (urlParams.get('share') || '').trim();
const urlTrackPin = (urlParams.get('track') || '').trim();
if (urlSharePin.length >= 4) {
  state.sharePin = urlSharePin;
  state.trackPin = '';
  localStorage.setItem('taksitutka_share_pin', urlSharePin);
  localStorage.removeItem('taksitutka_track_pin');
} else if (urlTrackPin.length >= 4) {
  state.trackPin = urlTrackPin;
  state.sharePin = '';
  localStorage.setItem('taksitutka_track_pin', urlTrackPin);
  localStorage.removeItem('taksitutka_share_pin');
}

// Personalized "Hei Iosif" PIN Gate (PIN: 1994)
const DRIVER_REQUIRED_PIN = '1994';

function setupIosifPinGate() {
  const gate = document.getElementById('iosif-gate');
  const pinInput = document.getElementById('iosif-pin-input');
  const errEl = document.getElementById('iosif-error');
  const loginBtn = document.getElementById('iosif-login-btn');
  const trackerLink = document.getElementById('iosif-tracker-link');
  if (!gate || !pinInput || !loginBtn) return;

  // Skip gate if already in tracking mode (?track=1994 or saved trackPin) or already unlocked
  const alreadyUnlocked =
    Boolean(state.trackPin) ||
    localStorage.getItem('taksitutka_iosif_unlocked') === '1';

  if (!alreadyUnlocked) {
    gate.hidden = false;
    setTimeout(() => pinInput.focus(), 150);
  }

  const unlockAndShareGps = () => {
    const val = (pinInput.value || '').trim();
    if (val !== DRIVER_REQUIRED_PIN) {
      if (errEl) errEl.hidden = false;
      pinInput.focus();
      pinInput.select();
      return;
    }
    if (errEl) errEl.hidden = true;
    localStorage.setItem('taksitutka_iosif_unlocked', '1');
    state.sharePin = DRIVER_REQUIRED_PIN;
    state.trackPin = '';
    localStorage.setItem('taksitutka_share_pin', DRIVER_REQUIRED_PIN);
    localStorage.removeItem('taksitutka_track_pin');
    updateShareTrackButtonsUi();
    gate.hidden = true;

    // Immediately request GPS permission on user gesture and push live position!
    if (navigator.geolocation) {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          const { latitude, longitude, speed, accuracy, heading } = pos.coords;
          const kmh = typeof speed === 'number' && speed >= 0 ? Math.round(speed * 3.6) : 0;
          state.lastSharePushTs = 0;
          pushSharedDriverLocation(latitude, longitude, kmh, heading || 0);
          setDriverPosition(latitude, longitude, 'gps', { speed, accuracy, heading });
          startContinuousGps(true);
        },
        () => {
          startContinuousGps(true);
        },
        { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 }
      );
    } else {
      startContinuousGps(true);
    }
  };

  loginBtn.addEventListener('click', unlockAndShareGps);
  pinInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') unlockAndShareGps();
  });

  if (trackerLink) {
    trackerLink.addEventListener('click', () => {
      const val = (pinInput.value || '').trim();
      if (val !== DRIVER_REQUIRED_PIN) {
        if (errEl) {
          errEl.textContent = 'Kirjoita ensin PIN-koodi (1994) seurantaa varten.';
          errEl.hidden = false;
        }
        pinInput.focus();
        return;
      }
      if (errEl) errEl.hidden = true;
      state.trackPin = DRIVER_REQUIRED_PIN;
      state.sharePin = '';
      localStorage.setItem('taksitutka_track_pin', DRIVER_REQUIRED_PIN);
      localStorage.removeItem('taksitutka_share_pin');
      updateShareTrackButtonsUi();
      gate.hidden = true;
      const easyAppEl = document.getElementById('easy-app');
      if (easyAppEl) easyAppEl.hidden = true;
      if (window.__setSidebarCollapsed) window.__setSidebarCollapsed(true);
      setTimeout(() => map && map.invalidateSize(), 150);
      pollTrackedTaxi();
    });
  }
}

initMap();
bindEvents();
updateDashboard();
refreshAllLiveData();
startHslDelayRadar();
setupIosifPinGate();
if (state.sharePin || localStorage.getItem('taksitutka_iosif_unlocked') === '1') {
  startContinuousGps(Boolean(state.sharePin));
}
updateShareTrackButtonsUi();

if (state.trackPin) {
  const easyAppEl = document.getElementById('easy-app');
  if (easyAppEl) easyAppEl.hidden = true;
  if (window.__setSidebarCollapsed) window.__setSidebarCollapsed(true);
  setTimeout(() => map && map.invalidateSize(), 150);
  pollTrackedTaxi();
}
setInterval(pollTrackedTaxi, 5 * 1000);
setInterval(pollIncomingDispatch, 6 * 1000);
refreshSpaceAndRoadApis();
setInterval(refreshSpaceAndRoadApis, 3 * 60 * 1000);

// Auto-detect new deployments so Iosif ALWAYS gets updates automatically without pressing F5!
let knownServerVersion = null;
async function checkAppVersionAndAutoUpdate() {
  try {
    const res = await fetch('/api/version', { cache: 'no-store' });
    if (!res.ok) return;
    const data = await res.json();
    if (!data.version) return;
    if (knownServerVersion && knownServerVersion !== data.version) {
      window.location.reload();
      return;
    }
    knownServerVersion = data.version;
  } catch {
    // ignore offline errors
  }
}
checkAppVersionAndAutoUpdate();
setInterval(checkAppVersionAndAutoUpdate, 45 * 1000);

// Fast 45-second live data refresh + instant refresh when returning to the app
setInterval(refreshAllLiveData, 45 * 1000);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    checkAppVersionAndAutoUpdate();
    refreshAllLiveData();
    if (state.trackPin) pollTrackedTaxi();
  }
});

// Register PWA Service Worker for "Add to Home Screen" installation
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js').catch(() => {});
}

setInterval(() => {
  document.getElementById('clock-display').textContent = new Date().toLocaleTimeString('fi-FI', {
    hour: '2-digit',
    minute: '2-digit',
  });
}, 30 * 1000);
