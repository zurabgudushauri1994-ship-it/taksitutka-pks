import { isInactiveEvent } from './signal-status.js';

// Reaaliaikaiset avoimen datan haut:
// 1. Open-Meteo (sää + 15 min sadetutka)
// 2. Fintraffic Digitraffic Rail (VR-kaukojunat + Kehäradan I/P-lentoasemajunien häiriöt)
// 3. OpenSky Network (Helsinki-Vantaan live ilmatilatutka)
// 4. Fintraffic Marine AIS (Helsingin live laivatutka)
// 5. Fintraffic Weathercam (PKS:n live tiekamerat)
// 6. Helsinki Linked Events & Fintraffic Road

const HELSINKI_COORDS = { lat: 60.1699, lng: 24.9384 };

// Tunnetut Helsingin matkustajalauttojen MMSI-numerot
const KNOWN_FERRIES = {
  276859000: { name: 'Tallink MyStar', terminal: 'Länsisatama T2', portId: 'lansisatama' },
  276829000: { name: 'Tallink Megastar', terminal: 'Länsisatama T2', portId: 'lansisatama' },
  276771000: { name: 'Tallink Victoria I', terminal: 'Länsisatama T2', portId: 'lansisatama' },
  230656000: { name: 'Eckerö Finlandia', terminal: 'Länsisatama T2', portId: 'lansisatama' },
  230175000: { name: 'Silja Serenade', terminal: 'Olympiaterminaali', portId: 'olympiaterminaali' },
  265177000: { name: 'Silja Symphony', terminal: 'Olympiaterminaali', portId: 'olympiaterminaali' },
  230184000: { name: 'Viking Gabriella', terminal: 'Katajanokka', portId: 'katajanokka' },
  266064000: { name: 'Viking Cinderella', terminal: 'Katajanokka', portId: 'katajanokka' },
  230629000: { name: 'Viking XPRS', terminal: 'Katajanokka', portId: 'katajanokka' },
  276810000: { name: 'Viking XPRS', terminal: 'Katajanokka', portId: 'katajanokka' },
};

export function weatherCodeToIcon(code) {
  if (code === 0) return '☀️';
  if (code <= 3) return '⛅';
  if (code <= 48) return '🌫️';
  if (code <= 67) return '🌧️';
  if (code <= 77) return '❄️';
  if (code <= 82) return '🌦️';
  if (code <= 86) return '🌨️';
  return '⛈️';
}

export async function fetchWeather() {
  const url =
    `https://api.open-meteo.com/v1/forecast?latitude=${HELSINKI_COORDS.lat}&longitude=${HELSINKI_COORDS.lng}` +
    `&current=temperature_2m,precipitation,rain,snowfall,weather_code,wind_speed_10m` +
    `&minutely_15=precipitation,snowfall` +
    `&forecast_minutely_15=8` +
    `&hourly=temperature_2m,precipitation,snowfall,weather_code,wind_speed_10m` +
    `&forecast_days=2&timezone=Europe%2FHelsinki`;

  const res = await fetch(url);
  if (!res.ok) throw new Error('Open-Meteo error');
  const data = await res.json();

  const current = {
    temp: Math.round(data.current.temperature_2m * 10) / 10,
    precipitation: data.current.precipitation || 0,
    snowfall: data.current.snowfall || 0,
    wind: Math.round(data.current.wind_speed_10m || 0),
    code: data.current.weather_code ?? 0,
    icon: weatherCodeToIcon(data.current.weather_code ?? 0),
  };

  // 15-minute incoming precipitation radar (next 2 hours)
  const minutely15 = [];
  if (data.minutely_15?.time) {
    data.minutely_15.time.forEach((t, idx) => {
      minutely15.push({
        time: t,
        precip: data.minutely_15.precipitation?.[idx] || 0,
        snow: data.minutely_15.snowfall?.[idx] || 0,
      });
    });
  }

  const hourlyMap = new Map();
  if (data.hourly?.time) {
    data.hourly.time.forEach((t, idx) => {
      hourlyMap.set(t.slice(0, 13), {
        temp: Math.round(data.hourly.temperature_2m[idx] * 10) / 10,
        precipitation: data.hourly.precipitation[idx] || 0,
        snowfall: data.hourly.snowfall[idx] || 0,
        wind: Math.round(data.hourly.wind_speed_10m[idx] || 0),
        code: data.hourly.weather_code[idx] ?? 0,
        icon: weatherCodeToIcon(data.hourly.weather_code[idx] ?? 0),
      });
    });
  }

  return { current, minutely15, hourlyMap };
}

export async function fetchLiveTrains() {
  const stations = [
    { code: 'HKI', name: 'Helsinki Päärautatieasema' },
    { code: 'PSL', name: 'Pasila' },
    { code: 'TKL', name: 'Tikkurila' },
  ];

  const allTrains = [];
  const results = await Promise.allSettled(
    stations.map(async (st) => {
      const url = `https://rata.digitraffic.fi/api/v1/live-trains/station/${st.code}?arrived_trains=0&arriving_trains=6&departed_trains=0&departing_trains=0&train_categories=Long-distance`;
      const res = await fetch(url, {
        headers: { 'Digitraffic-User': 'TaksitutkaPKS/1.0' },
      });
      if (!res.ok) throw new Error(`Rail ${st.code} HTTP ${res.status}`);
      const data = await res.json();
      return data
        .map((train) => {
          const row = train.timeTableRows?.find(
            (r) => r.stationShortCode === st.code && r.type === 'ARRIVAL'
          );
          if (!row) return null;
          const timeIso = row.liveEstimateTime || row.scheduledTime;
          const arrivalDate = new Date(timeIso);
          const timeStr = arrivalDate.toLocaleTimeString('fi-FI', {
            hour: '2-digit',
            minute: '2-digit',
          });
          const origin = train.timeTableRows?.[0]?.stationShortCode || '';
          return {
            id: `${train.trainType}${train.trainNumber}-${st.code}`,
            name: `${train.trainType} ${train.trainNumber}`,
            origin,
            station: st.code,
            stationName: st.name,
            arrivalDate,
            timeStr,
            lateMin: row.differenceInMinutes || 0,
            cancelled: Boolean(train.cancelled || row.cancelled),
          };
        })
        .filter(Boolean);
    })
  );

  if (results.every((result) => result.status === 'rejected')) throw new Error('Rail data unavailable');

  results.forEach((r) => {
    if (r.status === 'fulfilled') allTrains.push(...r.value);
  });

  return allTrains
    .filter((t) => t.arrivalDate.getTime() > Date.now() - 10 * 60000)
    .sort((a, b) => a.arrivalDate - b.arrivalDate)
    .slice(0, 12);
}

// Kehäradan (I/P-lentoasemajunat) & lähijunien häiriötutka
export async function fetchAirportCommuterAlerts() {
  const url =
    'https://rata.digitraffic.fi/api/v1/live-trains/station/LEN?arrived_trains=0&arriving_trains=12&departed_trains=0&departing_trains=12&train_categories=Commuter';
  const res = await fetch(url, {
    headers: { 'Digitraffic-User': 'TaksitutkaPKS/1.0' },
  });
  if (!res.ok) throw new Error('Airport rail error');
  const data = await res.json();

  const disrupted = [];
  for (const train of data) {
    const row = train.timeTableRows?.find((r) => r.stationShortCode === 'LEN');
    if (!row) continue;
    const lateMin = row.differenceInMinutes || 0;
    const cancelled = Boolean(train.cancelled || row.cancelled);
    if (cancelled || lateMin >= 6) {
      const timeIso = row.liveEstimateTime || row.scheduledTime;
      disrupted.push({
        id: `${train.commuterLineID || 'I/P'}-${train.trainNumber}`,
        line: train.commuterLineID || 'I/P',
        cancelled,
        lateMin,
        timeStr: new Date(timeIso).toLocaleTimeString('fi-FI', {
          hour: '2-digit',
          minute: '2-digit',
        }),
      });
    }
  }
  return disrupted;
}

// OpenSky Network: Helsinki-Vantaan live ilmatilatutka (ADS-B) + konekoko- & matkustaja-arvio
export function classifyCallsignCapacity(callsign = '') {
  const cs = String(callsign).trim().toUpperCase();
  // Kaukoliikenne / laajarunko (Aasia, USA, Lähi-itä: QTR, JAL, THY, FIN pitkät numerot)
  if (/^(QTR|JAL|THY|KAL|CCA|SIA|UAL|DAL|AAL)/.test(cs) || /^FIN(0?[1-9][0-9]?|[1-9][A-Z])$/.test(cs)) {
    return { seats: 295, cls: 'widebody', label: 'Laajarunko (~295 hlö)' };
  }
  // Aluekoneet (Norra ATR / potkurikoneet)
  if (/^(FCM|WIF|NYX)/.test(cs)) {
    return { seats: 70, cls: 'regional', label: 'Aluekone (~70 hlö)' };
  }
  // Standardi Eurooppa-kone (A320/A321/B737)
  return { seats: 170, cls: 'narrowbody', label: 'Eurooppa (~170 hlö)' };
}

export async function fetchOpenSkyPlanes() {
  const url = '/api/planes';
  const res = await fetch(url);
  if (!res.ok) throw new Error('OpenSky error');
  const data = await res.json();

  const planes = (data.states || [])
    .map((s) => {
      const lng = s[5];
      const lat = s[6];
      if (lat == null || lng == null) return null;
      const onGround = Boolean(s[8]);
      const altMeters = s[7] ?? s[13] ?? 0;
      const velMs = s[9] || 0;
      const heading = s[10] || 0;
      const vertRate = s[11] || 0;
      const callsign = (s[1] || 'LENTO').trim();
      const descending = !onGround && altMeters < 4800 && vertRate < -1.2;
      const cap = classifyCallsignCapacity(callsign);

      return {
        icao24: s[0],
        callsign,
        country: s[2] || '',
        lat,
        lng,
        onGround,
        altMeters: Math.round(altMeters),
        speedKmh: Math.round(velMs * 3.6),
        heading: Math.round(heading),
        vertRate: Math.round(vertRate * 10) / 10,
        descending,
        ...cap,
      };
    })
    .filter(Boolean);

  return planes;
}

// Fintraffic Marine AIS: Helsingin edustan live laivatutka
export async function fetchMarineAIS() {
  const fromMs = Date.now() - 15 * 60 * 1000;
  const url = `https://meri.digitraffic.fi/api/ais/v1/locations?from=${fromMs}&radius=32&latitude=60.15&longitude=24.94`;
  const res = await fetch(url, {
    headers: { 'Digitraffic-User': 'TaksitutkaPKS/1.0' },
  });
  if (!res.ok) throw new Error('Marine AIS error');
  const data = await res.json();

  const ships = [];
  for (const feat of data.features || []) {
    const mmsi = feat.mmsi;
    const coords = feat.geometry?.coordinates;
    if (!coords || coords.length < 2) continue;
    const [lng, lat] = coords;
    const sog = feat.properties?.sog || 0; // speed over ground (knots)
    const cog = feat.properties?.cog || 0; // course over ground (deg)
    const known = KNOWN_FERRIES[mmsi] || null;

    // Näytä tunnetut matkustajalautat aina, sekä muut liikkuvat alukset (sog >= 2 kn)
    if (!known && sog < 2.0) continue;

    // Etäisyys Helsingin satamiin (~60.155, 24.935)
    const dLat = (lat - 60.155) * 111;
    const dLng = (lng - 24.935) * 55;
    const distKm = Math.sqrt(dLat * dLat + dLng * dLng);

    // Lähestyykö pohjoiseen/satamaan (kurssi suunnilleen 290..360 tai 0..70)
    const headingNorth = cog >= 290 || cog <= 70;
    const approaching = sog >= 3 && headingNorth && distKm <= 22;
    const etaMin =
      approaching && sog > 0 ? Math.max(5, Math.round((distKm / (sog * 1.852)) * 60)) : null;

    ships.push({
      mmsi,
      name: known ? known.name : `Alus #${String(mmsi).slice(-4)}`,
      isFerry: Boolean(known),
      terminal: known ? known.terminal : 'Helsingin merialue',
      portId: known ? known.portId : 'lansisatama',
      lat,
      lng,
      sog: Math.round(sog * 10) / 10,
      cog: Math.round(cog),
      distKm: Math.round(distKm * 10) / 10,
      approaching,
      etaMin,
    });
  }

  // Sort ferries first, then closest
  return ships.sort((a, b) => Number(b.isFerry) - Number(a.isFerry) || a.distKm - b.distKm).slice(0, 20);
}

// Fintraffic Weathercam: PKS:n oikeasti aktiiviset live-tiekamerat (suodatetaan pois offline-kuvat)
export async function fetchRoadCameras() {
  const [stationsRes, dataRes] = await Promise.all([
    fetch('https://tie.digitraffic.fi/api/weathercam/v1/stations', {
      headers: { 'Digitraffic-User': 'TaksitutkaPKS/1.0' },
    }),
    fetch('https://tie.digitraffic.fi/api/weathercam/v1/stations/data', {
      headers: { 'Digitraffic-User': 'TaksitutkaPKS/1.0' },
    }),
  ]);
  if (!stationsRes.ok) throw new Error('Weathercam error');
  const stationsJson = await stationsRes.json();

  // Map stationId -> first fresh presetId (measured within last 3 hours)
  const freshPresetByStation = new Map();
  if (dataRes.ok) {
    const dataJson = await dataRes.json();
    const cutoff = Date.now() - 3 * 60 * 60 * 1000;
    for (const st of dataJson.stations || []) {
      const freshPreset = (st.presets || []).find(
        (p) => p.measuredTime && new Date(p.measuredTime).getTime() >= cutoff
      );
      if (freshPreset) {
        freshPresetByStation.set(st.id, freshPreset.id);
      }
    }
  }

  const pksCams = [];
  for (const feat of stationsJson.features || []) {
    const coords = feat.geometry?.coordinates;
    if (!coords || coords.length < 2) continue;
    const [lng, lat] = coords;
    if (lat < 60.13 || lat > 60.35 || lng < 24.68 || lng > 25.18) continue;

    const id = feat.properties?.id;
    const rawName = feat.properties?.name || id;
    if (!id) continue;

    // Require an active preset with a fresh live image
    const activePresetId = freshPresetByStation.get(id);
    if (freshPresetByStation.size > 0 && !activePresetId) continue;

    const prettyName = rawName
      .replace(/^st101_/i, 'Kehä I • ')
      .replace(/^kt50_/i, 'Kehä III • ')
      .replace(/^kt51_/i, 'Länsiväylä • ')
      .replace(/^kt45_/i, 'Tuusulanväylä • ')
      .replace(/^vt1_/i, 'Turunväylä • ')
      .replace(/^vt3_/i, 'Hämeenlinnanväylä • ')
      .replace(/^vt4_/i, 'Lahdenväylä • ')
      .replace(/^vt7_/i, 'Porvoonväylä • ')
      .replace(/_/g, ' ');

    const isKeyArtery = /Kehä I|Kehä III|Länsiväylä|Tuusulanväylä|Turunväylä|Lahdenväylä|Lentoasema|Leppävaara|Pakila|Keilaniemi|Tapiola/i.test(
      prettyName
    );

    pksCams.push({
      id,
      name: prettyName,
      rawName,
      lat,
      lng,
      isKeyArtery,
      imageUrl: `https://weathercam.digitraffic.fi/${activePresetId || `${id}01`}.jpg`,
    });
  }

  return pksCams;
}

export async function fetchCameraPresets(stationId) {
  const url = `https://tie.digitraffic.fi/api/weathercam/v1/stations/${stationId}`;
  const res = await fetch(url, {
    headers: { 'Digitraffic-User': 'TaksitutkaPKS/1.0' },
  });
  if (!res.ok) return null;
  const data = await res.json();
  return (data.properties?.presets || []).map((p) => ({
    id: p.id,
    name: p.presentationName || p.id,
    imageUrl: p.imageUrl,
  }));
}

export async function fetchHelsinkiEvents() {
  const url =
    'https://api.hel.fi/linkedevents/v1/event/?start=today&end=today&page_size=25&include=location&sort=end_time';
  const res = await fetch(url);
  if (!res.ok) throw new Error('LinkedEvents error');
  const json = await res.json();

  const events = [];
  const seen = new Set();
  for (const ev of json.data || []) {
    if (isInactiveEvent(ev)) continue;
    const loc = ev.location;
    const coords = loc?.position?.coordinates;
    if (!coords || coords.length < 2) continue;
    const [lng, lat] = coords;
    if (lat < 60.1 || lat > 60.4 || lng < 24.5 || lng > 25.3) continue;

    const name = ev.name?.fi || ev.name?.en || ev.name?.sv || 'Tapahtuma';
    const venue = loc?.name?.fi || loc?.name?.en || 'Helsinki / PKS';
    const dedupeKey = `${name}|${venue}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    const startTime = ev.start_time ? new Date(ev.start_time) : null;
    const endTime = ev.end_time ? new Date(ev.end_time) : null;

    events.push({
      id: ev.id,
      name,
      venue,
      lat,
      lng,
      startTime,
      endTime,
      timeLabel: endTime
        ? `Päättyy ${endTime.toLocaleTimeString('fi-FI', { hour: '2-digit', minute: '2-digit' })}`
        : startTime
          ? `Alkaa ${startTime.toLocaleTimeString('fi-FI', { hour: '2-digit', minute: '2-digit' })}`
          : 'Tänään',
    });
  }

  return events.slice(0, 18);
}

export async function fetchTrafficAnnouncements() {
  const url =
    'https://tie.digitraffic.fi/api/traffic-message/v1/messages?inactiveHours=0&includeAreaGeometry=false&situationType=TRAFFIC_ANNOUNCEMENT';
  const res = await fetch(url, {
    headers: { 'Digitraffic-User': 'TaksitutkaPKS/1.0' },
  });
  if (!res.ok) throw new Error('Digitraffic Road error');
  const json = await res.json();

  const items = [];
  for (const feat of json.features || []) {
    const ann =
      feat.properties?.announcements?.find((a) => a.language === 'fi') ||
      feat.properties?.announcements?.[0];
    if (!ann) continue;

    let lat = null;
    let lng = null;
    const geom = feat.geometry;
    if (geom?.type === 'Point') {
      [lng, lat] = geom.coordinates;
    } else if (geom?.type === 'MultiPoint' && geom.coordinates?.length) {
      [lng, lat] = geom.coordinates[0];
    } else if (geom?.type === 'LineString' && geom.coordinates?.length) {
      [lng, lat] = geom.coordinates[0];
    } else if (geom?.type === 'MultiLineString' && geom.coordinates?.[0]?.length) {
      [lng, lat] = geom.coordinates[0][0];
    }

    const textBlob = `${ann.title || ''} ${ann.location?.description || ''}`.toLowerCase();
    const hasCoords = lat != null && lng != null;
    const inPksBox = hasCoords && lat >= 60.08 && lat <= 60.42 && lng >= 24.5 && lng <= 25.35;
    const mentionsPks =
      !hasCoords &&
      /\b(helsinki|helsingin|espoo|espoon|vantaa|vantaan|kehä i|kehä ii|kehä iii|tuusulanväylä|länsiväylä|lahdenväylä|turunväylä)\b/.test(
        textBlob
      ) &&
      !/turku|tampere|oulu|lahti|kuopio/.test(textBlob);

    if (!inPksBox && !mentionsPks) continue;

    items.push({
      id: feat.properties?.situationId || Math.random().toString(36).slice(2),
      title: ann.title || 'Liikennetiedote',
      location: ann.location?.description || 'Pääkaupunkiseutu',
      lat,
      lng,
    });
  }

  return items.slice(0, 12);
}

// Fintraffic TMS / LAM: Reaaliaikainen ajonopeus & ruuhkatutka PKS:n pääväylillä
export async function fetchHighwaySpeeds() {
  const stRes = await fetch('https://tie.digitraffic.fi/api/tms/v1/stations', {
    headers: { 'Digitraffic-User': 'TaksitutkaPKS/1.0' },
  });
  if (!stRes.ok) throw new Error('TMS stations error');
  const stJson = await stRes.json();

  const pksStations = (stJson.features || []).filter((f) => {
    const [lng, lat] = f.geometry?.coordinates || [];
    return lat >= 60.14 && lat <= 60.34 && lng >= 24.70 && lng <= 25.15;
  });

  const targets = [
    { label: 'Tuusulanväylä (Lentoasema)', rx: /kt45_/i },
    { label: 'Kehä I (Helsinki/Espoo)', rx: /st101_/i },
    { label: 'Länsiväylä (Espoo)', rx: /kt51_/i },
    { label: 'Kehä III (Vantaa)', rx: /kt50_/i },
    { label: 'Turunväylä (Espoo)', rx: /vt1_/i },
    { label: 'Lahdenväylä (Helsinki/Vantaa)', rx: /vt4_/i },
  ];

  const picked = [];
  for (const t of targets) {
    const found = pksStations.find((f) => t.rx.test(f.properties?.name || ''));
    if (found) picked.push({ id: found.id, label: t.label });
  }

  const results = await Promise.allSettled(
    picked.map(async (p) => {
      const res = await fetch(`https://tie.digitraffic.fi/api/tms/v1/stations/${p.id}/data`, {
        headers: { 'Digitraffic-User': 'TaksitutkaPKS/1.0' },
      });
      if (!res.ok) return null;
      const d = await res.json();
      const vals = d.sensorValues || [];
      const s1 = vals.find((v) => v.name === 'KESKINOPEUS_5MIN_LIUKUVA_SUUNTA1')?.value;
      const s2 = vals.find((v) => v.name === 'KESKINOPEUS_5MIN_LIUKUVA_SUUNTA2')?.value;
      const f1 = vals.find((v) => v.name === 'KESKINOPEUS_5MIN_LIUKUVA_SUUNTA1_VVAPAAS1')?.value;
      const f2 = vals.find((v) => v.name === 'KESKINOPEUS_5MIN_LIUKUVA_SUUNTA2_VVAPAAS2')?.value;

      const speeds = [s1, s2].filter((x) => typeof x === 'number' && x > 0);
      const flows = [f1, f2].filter((x) => typeof x === 'number' && x > 0);
      if (speeds.length === 0) return null;

      const avgSpeed = Math.round(speeds.reduce((a, b) => a + b, 0) / speeds.length);
      const minFlow = flows.length ? Math.round(Math.min(...flows)) : 100;

      let status = 'Sujuva';
      let level = 'smooth';
      if (minFlow < 55 || avgSpeed < 40) {
        status = 'Ruuhka!';
        level = 'jam';
      } else if (minFlow < 75 || avgSpeed < 60) {
        status = 'Hidastunut';
        level = 'slow';
      }

      return { id: p.id, label: p.label, avgSpeed, minFlow, status, level };
    })
  );

  return results
    .filter((r) => r.status === 'fulfilled' && r.value)
    .map((r) => r.value);
}

// Fintraffic TMS / LAM: Kaikki PKS:n 54 live-liikenneanturia yhdellä haulla (nopeus km/h + autoa/h)
export async function fetchAllPksTrafficSensors() {
  const [stRes, dataRes] = await Promise.all([
    fetch('https://tie.digitraffic.fi/api/tms/v1/stations', {
      headers: { 'Digitraffic-User': 'TaksitutkaPKS/1.0' },
    }),
    fetch('https://tie.digitraffic.fi/api/tms/v1/stations/data', {
      headers: { 'Digitraffic-User': 'TaksitutkaPKS/1.0' },
    }),
  ]);
  if (!stRes.ok || !dataRes.ok) return [];
  const [stJson, dataJson] = await Promise.all([stRes.json(), dataRes.json()]);

  const dataById = new Map();
  for (const s of dataJson.stations || []) {
    dataById.set(s.id, s.sensorValues || []);
  }

  const sensors = [];
  for (const f of stJson.features || []) {
    const [lng, lat] = f.geometry?.coordinates || [];
    if (lat < 60.13 || lat > 60.35 || lng < 24.66 || lng > 25.18) continue;
    const vals = dataById.get(f.id);
    if (!vals) continue;

    const s1 = vals.find((v) => v.name === 'KESKINOPEUS_5MIN_LIUKUVA_SUUNTA1')?.value;
    const s2 = vals.find((v) => v.name === 'KESKINOPEUS_5MIN_LIUKUVA_SUUNTA2')?.value;
    const f1 = vals.find((v) => v.name === 'KESKINOPEUS_5MIN_LIUKUVA_SUUNTA1_VVAPAAS1')?.value;
    const f2 = vals.find((v) => v.name === 'KESKINOPEUS_5MIN_LIUKUVA_SUUNTA2_VVAPAAS2')?.value;
    const vol1 = vals.find((v) => v.name === 'OHITUKSET_60MIN_LIUKUVA_SUUNTA1')?.value || 0;
    const vol2 = vals.find((v) => v.name === 'OHITUKSET_60MIN_LIUKUVA_SUUNTA2')?.value || 0;

    const speeds = [s1, s2].filter((x) => typeof x === 'number' && x > 0);
    if (speeds.length === 0) continue;
    const flows = [f1, f2].filter((x) => typeof x === 'number' && x > 0);
    const avgSpeed = Math.round(speeds.reduce((a, b) => a + b, 0) / speeds.length);
    const minFlow = flows.length ? Math.round(Math.min(...flows)) : 100;
    const carsPerHour = Math.round(vol1 + vol2);

    let level = 'smooth';
    let color = '#30d158';
    if (minFlow < 55 || avgSpeed < 40) {
      level = 'jam';
      color = '#ff453a';
    } else if (minFlow < 75 || avgSpeed < 60) {
      level = 'slow';
      color = '#ff9f0a';
    }

    const name = (f.properties?.name || `LAM ${f.id}`)
      .replace(/^st101_/i, 'Kehä I · ')
      .replace(/^kt50_/i, 'Kehä III · ')
      .replace(/^kt51_/i, 'Länsiväylä · ')
      .replace(/^kt45_/i, 'Tuusulanväylä · ')
      .replace(/^vt1_/i, 'Turunväylä · ')
      .replace(/^vt3_/i, 'Hämeenlinnanväylä · ')
      .replace(/^vt4_/i, 'Lahdenväylä · ')
      .replace(/_/g, ' ');

    sensors.push({ id: f.id, name, lat, lng, avgSpeed, minFlow, carsPerHour, level, color });
  }
  return sensors;
}

// RainViewer: Live Doppler sade- & lumitutkakerros kartan päälle (ilmainen, ei API-avainta)
export async function fetchRainRadarTileUrl() {
  const res = await fetch('https://api.rainviewer.com/public/weather-maps.json');
  if (!res.ok) return null;
  const json = await res.json();
  const latest = json.radar?.past?.[json.radar.past.length - 1];
  if (!latest || !json.host) return null;
  return `${json.host}${latest.path}/256/{z}/{x}/{y}/6/1_1.png`;
}

// Fintraffic Maintenance: Live aura-autot, suolaus & liukkaudentorjunta PKS-alueella
export async function fetchMaintenanceVehicles() {
  const url =
    'https://tie.digitraffic.fi/api/maintenance/v1/tracking/routes/latest?xMin=24.60&yMin=60.10&xMax=25.25&yMax=60.38';
  const res = await fetch(url, {
    headers: { 'Digitraffic-User': 'TaksitutkaPKS/1.0' },
  });
  if (!res.ok) throw new Error('Maintenance API error');
  const json = await res.json();

  const taskLabels = {
    PLOUGHING_AND_SLUSH_REMOVAL: 'Lumenauraus / sohjonpoisto',
    SALTING: 'Suolaus (liukkaus)',
    LIQUID_SALTING: 'Liuossuolaus (liukkaus)',
    LINE_SANDING: 'Hiekoitus (liukkaus)',
    SPOT_SANDING: 'Hiekoitus',
    BRUSHING: 'Harjaus',
  };

  const vehicles = [];
  for (const feat of json.features || []) {
    const geom = feat.geometry;
    let lat = null;
    let lng = null;
    if (geom?.type === 'Point') {
      [lng, lat] = geom.coordinates;
    } else if (geom?.type === 'LineString' && geom.coordinates?.length) {
      [lng, lat] = geom.coordinates[geom.coordinates.length - 1];
    } else if (geom?.type === 'MultiLineString' && geom.coordinates?.[0]?.length) {
      const line = geom.coordinates[geom.coordinates.length - 1];
      [lng, lat] = line[line.length - 1];
    }
    if (!lat || !lng) continue;

    const rawTasks = feat.properties?.tasks || [];
    const prettyTasks = rawTasks.map((t) => taskLabels[t] || t.replace(/_/g, ' '));
    const isWinterUrgent = rawTasks.some((t) => /PLOUGH|SALT|SAND|SLUSH/i.test(t));

    vehicles.push({
      id: feat.properties?.id || Math.random().toString(36).slice(2),
      lat,
      lng,
      tasks: prettyTasks.length ? prettyTasks.join(', ') : 'Tiehuolto',
      isWinterUrgent,
      time: feat.properties?.time || '',
    });
  }

  return vehicles.slice(0, 30);
}

// OSRM: Oikea katutason ajoreitti, todellinen tie-etäisyys (km) ja ajoaika (min) (ei linnuntietä!)
export async function fetchRoadRoute(fromLat, fromLng, toLat, toLng) {
  const url = `https://router.project-osrm.org/route/v1/driving/${fromLng},${fromLat};${toLng},${toLat}?overview=simplified&geometries=geojson`;
  const res = await fetch(url);
  if (!res.ok) return null;
  const json = await res.json();
  const route = json.routes?.[0];
  if (!route) return null;
  return {
    distanceKm: Math.round((route.distance / 1000) * 10) / 10,
    durationMin: Math.max(2, Math.round(route.duration / 60)),
    // GeoJSON is [lng, lat] -> Leaflet expects [lat, lng]
    coords: (route.geometry?.coordinates || []).map(([lng, lat]) => [lat, lng]),
  };
}

// Ilmatieteen laitos (FMI): Viralliset Uudenmaan sää- ja liukkausvaroitukset
export async function fetchFmiAlerts() {
  const res = await fetch('/api/fmi-alerts');
  if (!res.ok) throw new Error('FMI alerts error');
  const json = await res.json();
  return json.alerts || [];
}

// Liiga Live: HIFK (Nordis) & Kiekko-Espoo (Metro Areena) kotiottelut + ulosvirtausajat
export async function fetchLiigaGames() {
  const res = await fetch('/api/liiga-games');
  if (!res.ok) throw new Error('Liiga API error');
  const json = await res.json();
  return json.games || [];
}

// Helsinki Linked Events: Suuret konsertit & urheilutapahtumat (musiikki, konsertit, urheilu)
export async function fetchMajorConcerts() {
  const url =
    'https://api.hel.fi/linkedevents/v1/event/?start=today&end=today&keyword=yso:p11185,yso:p1808,yso:p965&page_size=12&include=location&sort=end_time';
  const res = await fetch(url);
  if (!res.ok) return [];
  const json = await res.json();
  const seen = new Set();
  const list = [];
  for (const ev of json.data || []) {
    if (isInactiveEvent(ev)) continue;
    const name = ev.name?.fi || ev.name?.en || '';
    const venue = ev.location?.name?.fi || ev.location?.name?.en || 'Helsinki';
    if (!name || seen.has(`${name}|${venue}`)) continue;
    seen.add(`${name}|${venue}`);
    const endTime = ev.end_time ? new Date(ev.end_time) : null;
    const startTime = ev.start_time ? new Date(ev.start_time) : null;
    list.push({
      id: ev.id,
      name,
      venue,
      startTime,
      endTime,
      timeStr: endTime
        ? `Loppuu ${endTime.toLocaleTimeString('fi-FI', { hour: '2-digit', minute: '2-digit' })}`
        : startTime
          ? `Alkaa ${startTime.toLocaleTimeString('fi-FI', { hour: '2-digit', minute: '2-digit' })}`
          : 'Tänään',
    });
  }
  return list.slice(0, 8);
}

// Fintraffic Tiesääasemat: Oikea tienpinnan lämpötila, kitka ja pääkallokeli PKS-alueella
export async function fetchRoadWeather() {
  const [stRes, dataRes] = await Promise.all([
    fetch('https://tie.digitraffic.fi/api/weather/v1/stations', {
      headers: { 'Digitraffic-User': 'TaksitutkaPKS/1.0' },
    }),
    fetch('https://tie.digitraffic.fi/api/weather/v1/stations/data', {
      headers: { 'Digitraffic-User': 'TaksitutkaPKS/1.0' },
    }),
  ]);
  if (!stRes.ok || !dataRes.ok) return [];
  const [stJson, dataJson] = await Promise.all([stRes.json(), dataRes.json()]);

  const dataById = new Map();
  for (const s of dataJson.stations || []) dataById.set(s.id, s.sensorValues || []);

  const list = [];
  for (const f of stJson.features || []) {
    const [lng, lat] = f.geometry?.coordinates || [];
    if (lat < 60.13 || lat > 60.35 || lng < 24.66 || lng > 25.18) continue;
    const vals = dataById.get(f.id);
    if (!vals) continue;

    const roadTemp = vals.find((v) => v.name === 'TIE_1')?.value;
    const friction = vals.find((v) => v.name === 'KITKA1')?.value;
    const condObj = vals.find((v) => v.name === 'KELI_1');
    const condition = condObj?.sensorValueDescriptionFi || '';
    if (roadTemp == null && friction == null && !condition) continue;

    const name = (f.properties?.name || `Tiesää ${f.id}`)
      .replace(/^st101_/i, 'Kehä I · ')
      .replace(/^kt50_/i, 'Kehä III · ')
      .replace(/^kt51_/i, 'Länsiväylä · ')
      .replace(/^kt45_/i, 'Tuusulanväylä · ')
      .replace(/^vt1_/i, 'Turunväylä · ')
      .replace(/^vt4_/i, 'Lahdenväylä · ')
      .replace(/_/g, ' ');

    list.push({
      id: f.id,
      name,
      roadTemp: typeof roadTemp === 'number' ? Math.round(roadTemp * 10) / 10 : null,
      friction: typeof friction === 'number' ? Math.round(friction * 100) / 100 : null,
      condition,
      isIcy: /jää|kuura|lumi|sohjo/i.test(condition) || (typeof friction === 'number' && friction < 0.55),
    });
  }
  return list.slice(0, 8);
}

// HSL Viralliset häiriötiedotteet (GTFS-RT Service Alerts suomeksi)
export async function fetchHslOfficialAlerts() {
  try {
    const res = await fetch('/api/hsl-alerts');
    if (!res.ok) return [];
    const json = await res.json();
    return json.alerts || [];
  } catch {
    return [];
  }
}

// Pörssisähkö live (spot-hinta.fi)
export async function fetchSpotElectricityPrice() {
  try {
    const res = await fetch('/api/spot-price');
    if (!res.ok) return null;
    return res.json();
  } catch {
    return null;
  }
}

// Polttoaine.net: PKS:n halvimmat Diesel- ja 95E10-tankkauspaikat (Helsinki, Espoo, Vantaa)
export async function fetchFuelPrices() {
  try {
    const res = await fetch('/api/fuel-prices');
    if (!res.ok) return { cheapestDiesel: [], cheapest95: [] };
    return res.json();
  } catch {
    return { cheapestDiesel: [], cheapest95: [] };
  }
}

// Vapaaehtoinen anonyymi kuskiverkosto (Waze-malli: ei nimiä, 1 km ruudutus, vanhenee 5 min)
export async function sendAnonNetworkPing(anonId, lat, lng, status = 'free') {
  try {
    await fetch('/api/network/ping', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ anonId, lat, lng, status }),
    });
  } catch {
    // ignore network ping errors
  }
}

export async function fetchAnonNetworkDensity() {
  try {
    const res = await fetch('/api/network/density');
    if (!res.ok) return { totalOnline: 0, drivers: [] };
    return res.json();
  } catch {
    return { totalOnline: 0, drivers: [] };
  }
}

// Finavia HEL Arrivals (valinnainen API-avain localStoragesta tai palvelimelta)
export async function fetchFinaviaFlights() {
  const appId = localStorage.getItem('finavia_app_id') || '';
  const appKey = localStorage.getItem('finavia_app_key') || '';
  const headers = {};
  if (appId && appKey) {
    headers['X-Finavia-App-Id'] = appId;
    headers['X-Finavia-App-Key'] = appKey;
  }
  const res = await fetch('/api/finavia-flights', { headers });
  if (!res.ok) return { configured: false, flights: [] };
  return res.json();
}
