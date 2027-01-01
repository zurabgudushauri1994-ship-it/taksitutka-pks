import http from 'node:http';
import { createAvailabilityReader } from './taxi-availability.mjs';
const readTaxiAvailability = createAvailabilityReader({ url: process.env.AVAILABILITY_FEED_URL, token: process.env.AVAILABILITY_FEED_TOKEN });
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 8765;
const HOST = process.env.PORT ? '0.0.0.0' : '127.0.0.1';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

function parseFmiRss(xml) {
  const items = [];
  const itemMatches = xml.matchAll(/<item>([\s\S]*?)<\/item>/gi);
  for (const m of itemMatches) {
    const block = m[1];
    const title = (block.match(/<title>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/title>/i)?.[1] || '').trim();
    const desc = (block.match(/<description>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/description>/i)?.[1] || '')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (!title) continue;
    const blob = `${title} ${desc}`.toLowerCase();
    const isUusimaa = /uusimaa|helsinki|espoo|vantaa|suomenlahti|koko maa|etelä-suomi/.test(blob);
    if (!isUusimaa) continue;

    let severity = 'info';
    if (/punainen|red/i.test(title)) severity = 'critical';
    else if (/oranssi|orange|keltainen|yellow/i.test(title)) severity = 'high';

    items.push({ title, desc: desc.slice(0, 180), severity });
  }
  return items;
}

function estimateSeatsFromAircraft(acType = '', flightNo = '') {
  const ac = String(acType).toUpperCase();
  if (/359|350|333|330|777|77W|787|788|789|747|380|340/.test(ac)) {
    return { seats: 300, cls: 'widebody', label: 'Laajarunko (~300 hlö)' };
  }
  if (/AT7|ATR|DH8|CRJ|E70|E75|E90/.test(ac)) {
    return { seats: 80, cls: 'regional', label: 'Aluekone (~80 hlö)' };
  }
  if (/^(QR|JL|TK|AY00|AY01|AY02|AY03|AY04|AY05|AY06|AY07|AY08|AY09)/i.test(flightNo)) {
    return { seats: 290, cls: 'widebody', label: 'Kaukoliikenne (~290 hlö)' };
  }
  return { seats: 170, cls: 'narrowbody', label: 'Eurooppa (~170 hlö)' };
}

function parseFinaviaXml(xml) {
  const flights = [];
  const matches = xml.matchAll(/<flight>([\s\S]*?)<\/flight>/gi);
  const tag = (blk, name) => (blk.match(new RegExp(`<${name}>([\\s\\S]*?)<\\/${name}>`, 'i'))?.[1] || '').trim();

  for (const m of matches) {
    const blk = m[1];
    const fltnr = tag(blk, 'fltnr');
    const route = tag(blk, 'route_n_1') || tag(blk, 'route_1');
    const sdt = tag(blk, 'sdt');
    const est = tag(blk, 'est_d') || tag(blk, 'act_d') || sdt;
    const acType = tag(blk, 'actype');
    const belt = tag(blk, 'b_belt');
    const status = tag(blk, 'prt_f') || tag(blk, 'prt') || '';
    if (!fltnr || !sdt) continue;

    const estDate = new Date(est);
    const diffMin = (estDate.getTime() - Date.now()) / 60000;
    if (diffMin < -35 || diffMin > 360) continue;

    const cap = estimateSeatsFromAircraft(acType, fltnr);
    flights.push({
      flightNo: fltnr,
      origin: route || 'Kansainvälinen',
      timeIso: est,
      timeStr: estDate.toLocaleTimeString('fi-FI', { hour: '2-digit', minute: '2-digit' }),
      diffMin: Math.round(diffMin),
      acType: acType || 'A320',
      belt,
      status,
      ...cap,
    });
  }
  return flights.sort((a, b) => a.diffMin - b.diffMin).slice(0, 15);
}

// Simple 10-minute cache for Liiga schedule
let liigaCache = { ts: 0, games: [] };
// Simple 15-minute cache for Polttoaine.net PKS fuel prices
let fuelCache = { ts: 0, data: null };
// Simple 2-minute cache for HSL GTFS-RT alerts & 10-min cache for spot electricity
let hslAlertsCache = { ts: 0, alerts: [] };
let spotPriceCache = { ts: 0, data: null };

// Lightweight zero-dependency UTF-8 Finnish alert extractor for HSL GTFS-RT protobuf
function extractHslFinnishAlerts(buf) {
  const results = [];
  const seen = new Set();
  // Scan length-delimited UTF-8 strings in protobuf that look like Finnish transit alert descriptions
  let i = 0;
  while (i < buf.length - 3) {
    // Protobuf field 1 (string text = 1) inside TranslatedString.Translation has wire tag 0x0a
    if (buf[i] === 0x0a) {
      let len = 0;
      let shift = 0;
      let j = i + 1;
      while (j < buf.length && (buf[j] & 0x80)) {
        len |= (buf[j] & 0x7f) << shift;
        shift += 7;
        j++;
      }
      if (j < buf.length) {
        len |= (buf[j] & 0x7f) << shift;
        j++;
      }
      if (len >= 22 && len <= 420 && j + len <= buf.length) {
        const str = buf.subarray(j, j + len).toString('utf8').trim();
        // Check that it's clean Finnish text (not binary gibberish, not URL, not Swedish/English duplicates)
        const isCleanText = /^[\p{L}\p{N}\s.,:;!?()\-–/+€%&'"°]+$/u.test(str);
        const looksFinnish = /\b(linja|linjat|bussi|raitiovaunu|metro|juna|pysäkki|pysäkit|myöhässä|peruttu|poikkeus|liikenne|klo|vuoro|suuntaan|asema|katko)\b/i.test(str);
        if (isCleanText && looksFinnish && !seen.has(str)) {
          seen.add(str);
          results.push(str);
          i = j + len;
          continue;
        }
      }
    }
    i++;
  }
  return results.slice(0, 8);
}

async function getHslOfficialAlerts() {
  if (Date.now() - hslAlertsCache.ts < 2 * 60 * 1000 && hslAlertsCache.alerts.length > 0) {
    return hslAlertsCache.alerts;
  }
  const res = await fetch('https://realtime.hsl.fi/realtime/service-alerts/v2/hsl', {
    headers: { 'User-Agent': 'TaksitutkaPKS/1.0' },
  });
  if (!res.ok) return [];
  const arrBuf = await res.arrayBuffer();
  const alerts = extractHslFinnishAlerts(Buffer.from(arrBuf));
  hslAlertsCache = { ts: Date.now(), alerts };
  return alerts;
}

async function getSpotElectricityPrice() {
  if (Date.now() - spotPriceCache.ts < 10 * 60 * 1000 && spotPriceCache.data) {
    return spotPriceCache.data;
  }
  const [nowRes, todayRes] = await Promise.allSettled([
    fetch('https://api.spot-hinta.fi/JustNow', { headers: { 'User-Agent': 'TaksitutkaPKS/1.0' } }),
    fetch('https://api.spot-hinta.fi/Today', { headers: { 'User-Agent': 'TaksitutkaPKS/1.0' } }),
  ]);

  let centsPerKwh = null;
  let rank = null;
  if (nowRes.status === 'fulfilled' && nowRes.value.ok) {
    const j = await nowRes.value.json();
    centsPerKwh = Math.round((j.PriceWithTax || 0) * 1000) / 10;
    rank = j.Rank || null;
  }

  let cheapestToday = null;
  if (todayRes.status === 'fulfilled' && todayRes.value.ok) {
    const arr = await todayRes.value.json();
    if (Array.isArray(arr) && arr.length > 0) {
      const best = [...arr].sort((a, b) => (a.PriceWithTax ?? 99) - (b.PriceWithTax ?? 99))[0];
      if (best) {
        const dt = new Date(best.DateTime);
        cheapestToday = {
          hourStr: dt.toLocaleTimeString('fi-FI', { hour: '2-digit', minute: '2-digit' }),
          centsPerKwh: Math.round((best.PriceWithTax || 0) * 1000) / 10,
        };
      }
    }
  }

  const data = { centsPerKwh, rank, cheapestToday };
  if (centsPerKwh != null || cheapestToday) {
    spotPriceCache = { ts: Date.now(), data };
  }
  return data;
}

async function getPksFuelPrices() {
  if (Date.now() - fuelCache.ts < 15 * 60 * 1000 && fuelCache.data) {
    return fuelCache.data;
  }
  const cities = ['Helsinki', 'Espoo', 'Vantaa'];
  const stations = [];

  await Promise.allSettled(
    cities.map(async (city) => {
      const res = await fetch(`https://www.polttoaine.net/${city}`, {
        headers: { 'User-Agent': 'TaksitutkaPKS/1.0' },
      });
      if (!res.ok) return;
      const html = await res.text();
      const rows = html.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi);
      for (const m of rows) {
        const tds = [...m[1].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map((td) =>
          td[1]
            .replace(/<[^>]+>/g, ' ')
            .replace(/&nbsp;/gi, ' ')
            .replace(/\s+/g, ' ')
            .trim()
        );
        // Typical row has station name, date (DD.MM.), 95E10, 98E, Diesel
        const dateIdx = tds.findIndex((c) => /^\d{1,2}\.\d{1,2}\.$/.test(c));
        if (dateIdx < 1) continue;
        const name = tds[dateIdx - 1].replace(/\(\s*\*?\s*Vpower\s*\)/gi, '').replace(/\s+/g, ' ').trim();
        if (!name || name.length < 4) continue;

        const parsePrice = (s) => {
          const mm = String(s || '').match(/(\d\.\d{3})/);
          return mm ? parseFloat(mm[1]) : null;
        };
        const p95 = parsePrice(tds[dateIdx + 1]);
        const p98 = parsePrice(tds[dateIdx + 2]);
        const diesel = parsePrice(tds[dateIdx + 3]);
        if (!p95 && !diesel) continue;

        stations.push({
          city,
          name,
          date: tds[dateIdx],
          p95,
          p98,
          diesel,
        });
      }
    })
  );

  const cheapestDiesel = [...stations]
    .filter((s) => typeof s.diesel === 'number')
    .sort((a, b) => a.diesel - b.diesel)
    .slice(0, 8);

  const cheapest95 = [...stations]
    .filter((s) => typeof s.p95 === 'number')
    .sort((a, b) => a.p95 - b.p95)
    .slice(0, 8);

  const data = { cheapestDiesel, cheapest95, updatedAt: new Date().toISOString() };
  if (stations.length > 0) {
    fuelCache = { ts: Date.now(), data };
  }
  return data;
}

// Anonymous opt-in driver network (in-memory only, no names, auto-expires after 5 min)
const anonDrivers = new Map(); // anonId -> { lat, lng, status, ts }

// Private PIN-protected live taxi tracking (Traccar Client OsmAnd + OwnTracks HTTP)
const trackedTaxis = new Map(); // pin -> { lat, lng, speedKmh, battery, ts }

function pruneAnonDrivers() {
  const cutoff = Date.now() - 5 * 60 * 1000;
  for (const [id, d] of anonDrivers.entries()) {
    if (d.ts < cutoff) anonDrivers.delete(id);
  }
}

function readJsonBody(req) {
  return new Promise((resolve) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 4096) req.destroy();
    });
    req.on('end', () => {
      try {
        resolve(JSON.parse(raw || '{}'));
      } catch {
        resolve({});
      }
    });
    req.on('error', () => resolve({}));
  });
}

async function getLiigaPksGames() {
  if (Date.now() - liigaCache.ts < 10 * 60 * 1000 && liigaCache.games.length > 0) {
    return liigaCache.games;
  }
  const now = new Date();
  const season = now.getMonth() >= 7 ? now.getFullYear() + 1 : now.getFullYear();
  const res = await fetch(`https://liiga.fi/api/v2/games?tournament=runkosarja&season=${season}`, {
    headers: { 'User-Agent': 'TaksitutkaPKS/1.0' },
  });
  if (!res.ok) return [];
  const all = await res.json();

  const windowStart = Date.now() - 4 * 60 * 60 * 1000;
  const windowEnd = Date.now() + 72 * 60 * 60 * 1000;

  const pksGames = [];
  for (const g of all) {
    const home = g.homeTeam?.teamName || '';
    const away = g.awayTeam?.teamName || '';
    const isHifk = /HIFK/i.test(home);
    const isKespoo = /K-Espoo|Kiekko-Espoo/i.test(home);
    if (!isHifk && !isKespoo) continue;

    const startDate = new Date(g.start);
    const startMs = startDate.getTime();
    if (startMs < windowStart || startMs > windowEnd) continue;

    // Hockey game lasts ~2h 20min -> exit wave starts ~140 min after puck drop
    const exitDate = new Date(startMs + 140 * 60 * 1000);
    pksGames.push({
      id: g.id,
      home,
      away,
      title: `${home} – ${away}`,
      venue: isHifk ? 'Helsingin Jäähalli (Nordis)' : 'Espoo Metro Areena',
      city: isHifk ? 'Helsinki' : 'Espoo',
      spotId: isHifk ? 'meilahti-toolo' : 'metro-areena',
      lat: isHifk ? 60.1892 : 60.1782,
      lng: isHifk ? 24.9222 : 24.7865,
      capacity: isHifk ? 8200 : 6982,
      startIso: g.start,
      exitIso: exitDate.toISOString(),
      started: Boolean(g.started),
      ended: Boolean(g.ended),
    });
  }

  pksGames.sort((a, b) => new Date(a.startIso) - new Date(b.startIso));
  liigaCache = { ts: Date.now(), games: pksGames };
  return pksGames;
}

const server = http.createServer(async (req, res) => {
  const urlPath = (req.url || '/').split('?')[0];

  if (urlPath === '/api/taxi-availability') {
    res.writeHead(req.method === 'GET' ? 200 : 405, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', Allow: 'GET' });
    res.end(JSON.stringify(req.method === 'GET' ? await readTaxiAvailability() : { error: 'Method not allowed' }));
    return;
  }

  if (urlPath === '/api/planes') {
    try {
      const upstream = await fetch(
        'https://opensky-network.org/api/states/all?lamin=60.05&lomin=24.25&lamax=60.62&lomax=25.65',
        { headers: { 'User-Agent': 'TaksitutkaPKS/1.0' } }
      );
      const body = await upstream.text();
      res.writeHead(upstream.ok ? 200 : 502, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
      });
      res.end(body);
    } catch (err) {
      res.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ states: [], error: String(err) }));
    }
    return;
  }

  if (urlPath === '/api/fmi-alerts') {
    try {
      const upstream = await fetch('https://alerts.fmi.fi/cap/feed/rss_fi-FI.rss', {
        headers: { 'User-Agent': 'TaksitutkaPKS/1.0' },
      });
      const xml = await upstream.text();
      const alerts = parseFmiRss(xml);
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
      });
      res.end(JSON.stringify({ alerts }));
    } catch (err) {
      res.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ alerts: [], error: String(err) }));
    }
    return;
  }

  if (urlPath === '/api/hsl-alerts') {
    try {
      const alerts = await getHslOfficialAlerts();
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ alerts }));
    } catch (err) {
      res.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ alerts: [], error: String(err) }));
    }
    return;
  }

  if (urlPath === '/api/spot-price') {
    try {
      const data = await getSpotElectricityPrice();
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(data || { centsPerKwh: null }));
    } catch (err) {
      res.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ centsPerKwh: null, error: String(err) }));
    }
    return;
  }

  if (urlPath === '/api/fuel-prices') {
    try {
      const data = await getPksFuelPrices();
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
      });
      res.end(JSON.stringify(data));
    } catch (err) {
      res.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ cheapestDiesel: [], cheapest95: [], error: String(err) }));
    }
    return;
  }

  if (urlPath === '/api/liiga-games') {
    try {
      const games = await getLiigaPksGames();
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
      });
      res.end(JSON.stringify({ games }));
    } catch (err) {
      res.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ games: [], error: String(err) }));
    }
    return;
  }

  // Private PIN-protected Traccar Client (OsmAnd protocol: GET/POST /api/traccar?pin=1234&lat=..&lon=..&speed=..)
  if (urlPath === '/api/traccar') {
    const fullUrl = new URL(req.url || '/', 'http://localhost');
    const pin = (fullUrl.searchParams.get('pin') || fullUrl.searchParams.get('id') || '').trim();
    const lat = parseFloat(fullUrl.searchParams.get('lat') || '');
    const lng = parseFloat(fullUrl.searchParams.get('lon') || fullUrl.searchParams.get('lng') || '');
    const speedKnots = parseFloat(fullUrl.searchParams.get('speed') || '0');
    const batt = parseFloat(fullUrl.searchParams.get('batt') || '');
    const bearing = parseFloat(fullUrl.searchParams.get('bearing') || '');
    const accuracy = parseFloat(fullUrl.searchParams.get('accuracy') || '');

    if (pin.length >= 4 && !Number.isNaN(lat) && !Number.isNaN(lng)) {
      const key = pin.slice(0, 24);
      const prev = trackedTaxis.get(key);
      let odometerKm = prev?.odometerKm || 0;
      if (prev && Date.now() - prev.ts < 30 * 60 * 1000) {
        const dLat = (lat - prev.lat) * 111.32;
        const dLng = (lng - prev.lng) * 111.32 * Math.cos((lat * Math.PI) / 180);
        const stepKm = Math.sqrt(dLat * dLat + dLng * dLng);
        if (stepKm > 0.025 && stepKm < 5) odometerKm = Math.round((odometerKm + stepKm) * 10) / 10;
      }
      trackedTaxis.set(key, {
        lat,
        lng,
        speedKmh: Number.isNaN(speedKnots) ? 0 : Math.round(speedKnots * 1.852),
        battery: Number.isNaN(batt) ? (prev?.battery ?? null) : Math.round(batt),
        bearing: Number.isNaN(bearing) ? (prev?.bearing ?? null) : Math.round(bearing),
        accuracy: Number.isNaN(accuracy) ? (prev?.accuracy ?? null) : Math.round(accuracy),
        odometerKm,
        ts: Date.now(),
      });
    }
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('OK');
    return;
  }

  // Live 2-way Dispatcher Push (Son -> Iosif: POST /api/dispatch?pin=1994, GET /api/dispatch?pin=1994)
  if (urlPath === '/api/dispatch') {
    const fullUrl = new URL(req.url || '/', 'http://localhost');
    const pin = (fullUrl.searchParams.get('pin') || '').trim().slice(0, 24);
    if (req.method === 'POST' && pin.length >= 4) {
      const body = await readJsonBody(req);
      if (body && body.spotName) {
        dispatchQueue.set(pin, {
          id: String(Date.now()),
          spotId: String(body.spotId || ''),
          spotName: String(body.spotName).slice(0, 80),
          waitSpot: String(body.waitSpot || '').slice(0, 140),
          note: String(body.note || '').slice(0, 160),
          lat: typeof body.lat === 'number' ? body.lat : null,
          lng: typeof body.lng === 'number' ? body.lng : null,
          ts: Date.now(),
        });
      }
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ ok: true }));
      return;
    }
    const msg = pin.length >= 4 ? dispatchQueue.get(pin) : null;
    const isFresh = msg && Date.now() - msg.ts < 20 * 60 * 1000;
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(isFresh ? { active: true, ...msg } : { active: false }));
    return;
  }

  // NOAA SWPC Live Space Weather / Geomagnetic Kp-Index (GPS Satellite Accuracy + Aurora Alert!)
  if (urlPath === '/api/space-weather') {
    const now = Date.now();
    if (spaceWeatherCache.data && now - spaceWeatherCache.ts < 15 * 60 * 1000) {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(spaceWeatherCache.data));
      return;
    }
    try {
      const upstream = await fetch('https://services.swpc.noaa.gov/products/noaa-planetary-k-index.json');
      const rows = await upstream.json();
      const last = Array.isArray(rows) && rows.length > 0 ? rows[rows.length - 1] : null;
      const kp = last ? parseFloat(last.Kp ?? last[1] ?? '2') : 2;
      const gpsStatus = kp >= 6 ? 'Häiriintynyt (G2+ myrsky)' : kp >= 5 ? 'Hieman epätarkka (G1)' : 'Tarkka (normaali)';
      const auroraLikely = kp >= 5;
      const payload = {
        kp: Number.isNaN(kp) ? 2 : Math.round(kp * 10) / 10,
        gpsStatus,
        auroraLikely,
        updatedAt: last?.time_tag || new Date().toISOString(),
      };
      spaceWeatherCache = { ts: now, data: payload };
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(payload));
    } catch {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ kp: 2, gpsStatus: 'Tarkka (normaali)', auroraLikely: false }));
    }
    return;
  }

  // Fintraffic Digitraffic Live Road Incidents / Accidents / Roadworks in PKS
  if (urlPath === '/api/road-incidents') {
    const now = Date.now();
    if (roadIncidentsCache.data && now - roadIncidentsCache.ts < 3 * 60 * 1000) {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(roadIncidentsCache.data));
      return;
    }
    try {
      const upstream = await fetch(
        'https://tie.digitraffic.fi/api/traffic-message/v1/messages?inactiveHours=0&includeAreaGeometry=false&situationType=TRAFFIC_ANNOUNCEMENT',
        { headers: { 'Digitraffic-User': 'TaksitutkaPKS/2.2', 'Accept-Encoding': 'gzip' } }
      );
      const json = await upstream.json();
      const incidents = [];
      for (const feat of json?.features || []) {
        const coords = feat?.geometry?.coordinates;
        let lat = null;
        let lng = null;
        if (feat?.geometry?.type === 'Point' && Array.isArray(coords)) {
          lng = coords[0];
          lat = coords[1];
        } else if (feat?.geometry?.type === 'MultiPoint' && Array.isArray(coords?.[0])) {
          lng = coords[0][0];
          lat = coords[0][1];
        } else if (feat?.geometry?.type === 'LineString' && Array.isArray(coords?.[0])) {
          lng = coords[0][0];
          lat = coords[0][1];
        }
        if (lat == null || lng == null) continue;
        if (lat < 60.10 || lat > 60.42 || lng < 24.55 || lng > 25.30) continue;
        const ann = feat?.properties?.announcements?.[0];
        incidents.push({
          id: feat?.properties?.situationId || String(incidents.length),
          lat,
          lng,
          title: ann?.title || 'Liikennetiedote',
          desc: ann?.comment || ann?.location?.description || '',
          road: ann?.location?.description || '',
          severity: /onnettomuus|suljettu|kaista|ruuhka/i.test(ann?.title || '') ? 'high' : 'med',
        });
      }
      const payload = { count: incidents.length, incidents: incidents.slice(0, 25) };
      roadIncidentsCache = { ts: now, data: payload };
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(payload));
    } catch {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ count: 0, incidents: [] }));
    }
    return;
  }

  // Live Reverse Geocoding (GPS lat/lng -> Exact Street Address via OpenStreetMap Nominatim, cached by ~100m grid)
  if (urlPath === '/api/reverse-geocode') {
    const fullUrl = new URL(req.url || '/', 'http://localhost');
    const lat = parseFloat(fullUrl.searchParams.get('lat') || '');
    const lng = parseFloat(fullUrl.searchParams.get('lng') || '');
    if (Number.isNaN(lat) || Number.isNaN(lng)) {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ address: '' }));
      return;
    }
    const gridKey = `${lat.toFixed(3)},${lng.toFixed(3)}`;
    const cached = geocodeCache.get(gridKey);
    if (cached && Date.now() - cached.ts < 10 * 60 * 1000) {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ address: cached.address }));
      return;
    }
    try {
      const upstream = await fetch(
        `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat.toFixed(5)}&lon=${lng.toFixed(5)}&zoom=17&addressdetails=1`,
        { headers: { 'User-Agent': 'TaksitutkaPKS/2.2 (contact@taksitutka-pks.onrender.com)', 'Accept-Language': 'fi' } }
      );
      const data = await upstream.json();
      const a = data?.address || {};
      const road = [a.road || a.pedestrian || a.suburb || '', a.house_number || ''].filter(Boolean).join(' ');
      const area = a.suburb || a.neighbourhood || a.city_district || a.city || '';
      const address = [road, area].filter(Boolean).join(', ') || data?.display_name?.split(',').slice(0, 2).join(',') || '';
      geocodeCache.set(gridKey, { address, ts: Date.now() });
      if (geocodeCache.size > 300) geocodeCache.clear();
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ address }));
    } catch {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ address: '' }));
    }
    return;
  }

  // Private PIN-protected OwnTracks HTTP endpoint (POST /api/owntracks?pin=1234)
  if (urlPath === '/api/owntracks' && req.method === 'POST') {
    const fullUrl = new URL(req.url || '/', 'http://localhost');
    const pin = (fullUrl.searchParams.get('pin') || '').trim();
    const body = await readJsonBody(req);
    if (pin.length >= 4 && typeof body.lat === 'number' && typeof body.lon === 'number') {
      trackedTaxis.set(pin.slice(0, 24), {
        lat: body.lat,
        lng: body.lon,
        speedKmh: typeof body.vel === 'number' ? Math.round(body.vel) : 0,
        battery: typeof body.batt === 'number' ? Math.round(body.batt) : null,
        ts: Date.now(),
      });
    }
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end('[]');
    return;
  }

  // Fetch live tracked taxi by secret PIN (GET /api/driver-live?pin=1234)
  if (urlPath === '/api/driver-live') {
    const fullUrl = new URL(req.url || '/', 'http://localhost');
    const pin = (fullUrl.searchParams.get('pin') || '').trim();
    const entry = pin.length >= 4 ? trackedTaxis.get(pin.slice(0, 24)) : null;
    const isFresh = entry && Date.now() - entry.ts < 15 * 60 * 1000;
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(isFresh ? { active: true, ...entry } : { active: false }));
    return;
  }

  if (urlPath === '/api/network/ping' && req.method === 'POST') {
    const body = await readJsonBody(req);
    const { anonId, lat, lng, status } = body || {};
    if (
      typeof anonId === 'string' &&
      anonId.length >= 6 &&
      typeof lat === 'number' &&
      typeof lng === 'number' &&
      lat >= 59.9 &&
      lat <= 60.6 &&
      lng >= 24.2 &&
      lng <= 25.6
    ) {
      anonDrivers.set(anonId.slice(0, 32), {
        lat,
        lng,
        status: status === 'busy' ? 'busy' : 'free',
        ts: Date.now(),
      });
    }
    pruneAnonDrivers();
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ ok: true, online: anonDrivers.size }));
    return;
  }

  if (urlPath === '/api/network/density') {
    pruneAnonDrivers();
    const drivers = Array.from(anonDrivers.values()).map(({ lat, lng, status }) => ({
      lat: Math.round(lat * 100) / 100, // ~1 km grid anonymization
      lng: Math.round(lng * 100) / 100,
      status,
    }));
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    });
    res.end(JSON.stringify({ totalOnline: drivers.length, drivers }));
    return;
  }

  if (urlPath === '/api/finavia-flights') {
    const appId = req.headers['x-finavia-app-id'] || process.env.FINAVIA_APP_ID || '';
    const appKey = req.headers['x-finavia-app-key'] || process.env.FINAVIA_APP_KEY || '';
    if (!appId || !appKey) {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ configured: false, flights: [] }));
      return;
    }
    try {
      const upstream = await fetch('https://api.finavia.fi/flights/public/v0/flights/arr/HEL', {
        headers: {
          app_id: String(appId),
          app_key: String(appKey),
          Accept: 'application/xml',
        },
      });
      if (!upstream.ok) {
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ configured: true, error: `Finavia HTTP ${upstream.status}`, flights: [] }));
        return;
      }
      const xml = await upstream.text();
      const flights = parseFinaviaXml(xml);
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ configured: true, flights }));
    } catch (err) {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ configured: true, error: String(err), flights: [] }));
    }
    return;
  }

  if (urlPath === '/api/version') {
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    });
    res.end(JSON.stringify({ version: SERVER_VERSION }));
    return;
  }

  // Persistent Shift Event Log (30-day profitability & prediction calibration study)
  if (urlPath === '/api/shift-log') {
    if (req.method === 'POST') {
      let body = '';
      req.on('data', (c) => {
        if (body.length < 16384) body += c;
      });
      req.on('end', () => {
        try {
          const entry = JSON.parse(body || '{}');
          if (entry && entry.eventType) {
            shiftLogs.push({
              ts: entry.ts || new Date().toISOString(),
              eventType: String(entry.eventType).slice(0, 32),
              zoneId: String(entry.zoneId || '').slice(0, 48),
              zoneName: String(entry.zoneName || '').slice(0, 64),
              waitedMin: entry.waitedMin ?? '',
              platform: String(entry.platform || 'all').slice(0, 24),
              vehicleType: String(entry.vehicleType || 'xl').slice(0, 16),
              predictedEurPerHour: entry.predictedEurPerHour ?? '',
            });
            if (shiftLogs.length > 2000) shiftLogs.shift();
          }
        } catch {
          // ignore malformed payload
        }
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ ok: true, count: shiftLogs.length }));
      });
      return;
    }
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify({ count: shiftLogs.length, logs: shiftLogs }));
    return;
  }

  if (urlPath === '/api/shift-log.csv') {
    const header = 'timestamp,event_type,zone_id,zone_name,waited_min,platform,vehicle_type,predicted_eur_per_hour';
    const rows = shiftLogs.map((r) =>
      [r.ts, r.eventType, r.zoneId, `"${String(r.zoneName).replace(/"/g, '""')}"`, r.waitedMin, r.platform, r.vehicleType, r.predictedEurPerHour].join(',')
    );
    res.writeHead(200, {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': 'attachment; filename="taksitutka-shift-log.csv"',
      'Cache-Control': 'no-store',
    });
    res.end([header, ...rows].join('\n'));
    return;
  }

  const filePath = path.join(__dirname, urlPath === '/' ? 'index.html' : urlPath);
  if (!filePath.startsWith(__dirname)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }
  fs.readFile(filePath, (err, content) => {
    if (err) {
      res.writeHead(404);
      res.end('Not found');
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    const isCode = ext === '.html' || ext === '.js' || ext === '.css' || ext === '.json';
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      ...(isCode ? { 'Cache-Control': 'no-store, no-cache, must-revalidate' } : {}),
    });
    res.end(content);
  });
});

const SERVER_VERSION = String(Date.now());
const shiftLogs = [];
const dispatchQueue = new Map();
let spaceWeatherCache = { ts: 0, data: null };
let roadIncidentsCache = { ts: 0, data: null };
const geocodeCache = new Map();

server.listen(PORT, HOST, () => {
  console.log(`Taksitutka PKS running at http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT}`);
  if (process.env.AVAILABILITY_FEED_URL) {
    void readTaxiAvailability();
    setInterval(() => { void readTaxiAvailability(); }, 60_000).unref();
  }
});
