const PORT = 'https://meri.digitraffic.fi/api/port-call/v1/port-calls?locode=FIHEL';
const HSL = 'https://realtime.hsl.fi/realtime/service-alerts/v2/hsl';
const MIN = 60_000;

// Supply only independently verified passenger berths, not entire port areas.
const BERTHS = { EK6: 'katajanokka', EK7: 'katajanokka', EO1: 'olympiaterminaali', EO2: 'olympiaterminaali', LJ7: 'lansisatama', LJ8: 'lansisatama' };
const EFFECTS = { 1: 'no-service', 2: 'reduced-service', 3: 'significant-delays', 9: 'stop-moved' };

export function normalizePortArrivals(payload, now = Date.now(), berths = BERTHS) {
  const observedAt = Date.parse(payload?.dataUpdatedTime);
  if (!Array.isArray(payload?.portCalls) || !(now - observedAt <= 60 * MIN && observedAt - now <= MIN)) {
    throw new Error('Digitraffic port-call feed missing or stale');
  }
  const found = new Map();
  for (const call of payload.portCalls) {
    if (call.portToVisit !== 'FIHEL' || Number(call.vesselTypeCode) !== 20 || !call.portCallId ||
        !Array.isArray(call.portAreaDetails) || typeof call.vesselName !== 'string') continue;
    // Do not infer passenger counts from cargo or manifest declarations.
    for (const port of call.portAreaDetails) {
      const terminal = Object.hasOwn(berths, port.berthCode) ? berths[port.berthCode] : null;
      const arrival = Date.parse(port.ata || port.eta);
      if (!terminal || port.atd || !(arrival >= now - 30 * MIN && arrival <= now + 90 * MIN)) continue;
      const id = String(call.portCallId);
      const old = found.get(id);
      // One call, one berth: corrections can produce multiple rows.
      if (old && (old.status === 'arrived' || !port.ata)) continue;
      found.set(id, { id, terminal, arrivalIso: new Date(arrival).toISOString(),
        observedAt, status: port.ata ? 'arrived' : 'scheduled', label: call.vesselName.trim().slice(0, 100) });
    }
  }
  return [...found.values()].sort((a, b) => a.arrivalIso.localeCompare(b.arrivalIso));
}

export async function fetchPortArrivals({ fetchImpl = fetch, now = Date.now() } = {}) {
  const res = await fetchImpl(PORT, { signal: AbortSignal.timeout(6000),
    headers: { 'Accept-Encoding': 'gzip', 'Digitraffic-User': 'taksitutka-pks' } });
  if (!res.ok) throw new Error('Digitraffic port-call HTTP ' + res.status);
  return normalizePortArrivals(await res.json(), now);
}

// Narrow GTFS-Realtime v2 wire decoder. Ignore well-formed unknown fields.
function* fields(bytes) {
  let i = 0;
  function varint() {
    let v = 0n;
    for (let shift = 0n; shift < 70n && i < bytes.length; shift += 7n) {
      const b = bytes[i++];
      v |= BigInt(b & 127) << shift;
      if (!(b & 128)) return Number(v);
    }
    throw new Error('Malformed GTFS-RT varint');
  }
  while (i < bytes.length) {
    const tag = varint();
    const id = Math.floor(tag / 8), wire = tag % 8;
    if (!id) throw new Error('Invalid GTFS-RT field');
    if (!wire) yield [id, varint()];
    else if (wire === 1 || wire === 2 || wire === 5) {
      const len = wire === 2 ? varint() : wire === 1 ? 8 : 4;
      if (!Number.isSafeInteger(len) || len > bytes.length - i) throw new Error('Truncated GTFS-RT field');
      const value = bytes.subarray(i, i + len);
      i += len;
      if (wire === 2) yield [id, value];
    } else throw new Error('Unsupported GTFS-RT wire type');
  }
}
function one(o, field) { return o.find(([id]) => id === field)?.[1]; }
function all(o, field) { return o.filter(([id, value]) => id === field && value instanceof Uint8Array).map(([, value]) => [...fields(value)]); }
const str = x => x instanceof Uint8Array ? new TextDecoder().decode(x) : '';
function labelOf(alert) {
  const texts = all(alert, 10).flatMap(x => all(x, 1));
  return str(one(texts.find(x => str(one(x, 2)) === 'fi') || texts[0] || [], 1)).trim().slice(0, 220);
}

export function parseHslDisruptions(buffer, now = Date.now()) {
  const message = [...fields(new Uint8Array(buffer))];
  const header = all(message, 1)[0] || [];
  const observedAt = Number(one(header, 3)) * 1000;
  if (str(one(header, 1)) !== '2.0' || (one(header, 2) ?? 0) !== 0 ||
      !(now - observedAt <= 15 * MIN && observedAt - now <= MIN)) {
    throw new Error('HSL alert feed missing, differential or stale');
  }
  return all(message, 2).flatMap(entity => {
    const id = str(one(entity, 1));
    const alert = all(entity, 5)[0];
    if (!id || one(entity, 2) === 1 || !alert) return [];
    const effect = EFFECTS[one(alert, 7)];
    if (!effect) return [];
    const periods = all(alert, 1);
    const period = periods.find(p => {
      const start = one(p, 1) ?? 0, end = one(p, 2) ?? Infinity;
      return start * 1000 <= now && end * 1000 > now;
    });
    if (periods.length && !period) return [];
    const entities = all(alert, 5);
    const routes = new Set(entities.map(e => str(one(e, 2))).filter(Boolean));
    const stops = new Set(entities.map(e => str(one(e, 5))).filter(Boolean));
    const networkWide = entities.some(e => str(one(e, 1)) === 'HSL' && !one(e, 2) && !one(e, 5));
    if (!networkWide && !routes.size && !stops.size) return [];
    const iso = n => Number.isSafeInteger(n) && n > 0 && n < 8640000000000 ? new Date(n * 1000).toISOString() : null;
    return [{ id, stopIds: [...stops], routeIds: [...routes], networkWide, effect,
      startIso: iso(one(period || [], 1)), endIso: iso(one(period || [], 2)),
      label: labelOf(alert), observedAt }];
  });
}

export async function fetchHslDisruptions({ fetchImpl = fetch, now = Date.now() } = {}) {
  const res = await fetchImpl(HSL, { signal: AbortSignal.timeout(6000) });
  if (!res.ok) throw new Error('HSL disruptions HTTP ' + res.status);
  return parseHslDisruptions(await res.arrayBuffer(), now);
}
