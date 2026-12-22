const FMI_URL = 'https://opendata.fmi.fi/wfs';
export const RAIN_MAX_AGE_MS = 15 * 60_000;
const LOCAL_RADIUS_KM = 5;

export function parseFmiPrecipitation(xml, nowMs = Date.now()) {
  if (!/<wfs:FeatureCollection\b/.test(xml) || /<\w+:ExceptionReport\b/.test(xml)) {
    throw new Error('Invalid FMI observation feed');
  }
  const observations = [];
  for (const [, member] of xml.matchAll(/<wfs:member>([\s\S]*?)<\/wfs:member>/g)) {
    if (!/param=ri_10min(?:&|")/.test(member)) continue;
    const pos = member.match(/<gml:pos\b[^>]*>\s*([\d.]+)\s+([\d.]+)\s*<\/gml:pos>/);
    if (!pos) continue;
    const lat = Number(pos[1]), lng = Number(pos[2]);
    if (lat < 59.98 || lat > 60.48 || lng < 24.44 || lng > 25.40) continue;
    let latest = null;
    for (const [, pair] of member.matchAll(/<wml2:MeasurementTVP>([\s\S]*?)<\/wml2:MeasurementTVP>/g)) {
      const observedAt = Date.parse(pair.match(/<wml2:time>([^<]+)<\/wml2:time>/)?.[1]);
      const raw = pair.match(/<wml2:value\b[^>]*>\s*([+-]?\d+(?:\.\d+)?)\s*<\/wml2:value>/)?.[1];
      const intensityMmH = Number(raw);
      if (!(observedAt <= nowMs && nowMs - observedAt <= RAIN_MAX_AGE_MS) ||
          !(intensityMmH >= 0 && intensityMmH <= 200)) continue;
      if (!latest || observedAt > latest.observedAt) latest = { lat, lng, observedAt, intensityMmH };
    }
    if (latest) observations.push(latest);
  }
  return observations.slice(0, 30);
}

export async function fetchFmiPrecipitation({ nowMs = Date.now(), fetcher = fetch } = {}) {
  const url = new URL(FMI_URL);
  url.search = new URLSearchParams({
    service: 'WFS', version: '2.0.0', request: 'getFeature',
    storedquery_id: 'fmi::observations::weather::timevaluepair',
    bbox: '24.44,59.98,25.40,60.48', parameters: 'ri_10min',
    starttime: new Date(nowMs - 25 * 60_000).toISOString(),
  });
  const result = await fetcher(url, { signal: AbortSignal.timeout(6000) });
  if (!result.ok) throw new Error('FMI observations unavailable');
  return parseFmiPrecipitation(await result.text(), nowMs);
}

export function nearbyRain(spot, arrivalMs, observations, nowMs, distanceKm) {
  // A station measures recent precipitation, not rain still falling after a long drive.
  if (!Number.isFinite(arrivalMs) || arrivalMs < nowMs - 60_000 || arrivalMs > nowMs + 12 * 60_000) return null;
  let best = null;
  for (const obs of observations) {
    if (!(obs.observedAt <= nowMs && arrivalMs - obs.observedAt <= RAIN_MAX_AGE_MS) ||
        !(obs.intensityMmH >= 0 && obs.intensityMmH <= 200)) continue;
    const km = distanceKm(spot, obs);
    if (km <= LOCAL_RADIUS_KM && (!best || km < best.km)) best = { ...obs, km };
  }
  return best;
}
