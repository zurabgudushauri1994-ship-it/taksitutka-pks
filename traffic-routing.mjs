const DAY = 86_400_000;
const CACHE_MS = 2 * 60_000;
const MAX_ROUTE_KM = 85;
const bounds = { minLat: 59.98, maxLat: 60.48, minLng: 24.44, maxLng: 25.40 };
export function parseRouteOrigin(params) {
  const values = ['lat', 'lng'].map((name) => {
    const raw = params.get(name);
    return raw?.trim() ? Number(raw) : NaN;
  });
  const [lat, lng] = values;
  if (!Number.isFinite(lat) || !Number.isFinite(lng) ||
      lat < bounds.minLat || lat > bounds.maxLat || lng < bounds.minLng || lng > bounds.maxLng) return null;
  // Approximate GPS before sending it to the routing provider.
  return { lat: Math.round(lat * 1000) / 1000, lng: Math.round(lng * 1000) / 1000 };
}

export function createTrafficRouter({ key, hotspots, fetcher = fetch, now = Date.now, dailyBudget = 500 }) {
  const spots = new Map(hotspots.map((spot) => [spot.id, spot]));
  const cache = new Map();
  const pending = new Map();
  let day = -1;
  let spent = 0;
  let recent = [];
  let pausedUntil = 0;

  async function one(origin, spot) {
    const at = now();
    const cacheKey = `${origin.lat},${origin.lng}:${spot.id}`;
    const saved = cache.get(cacheKey);
    if (saved && at - saved.at < CACHE_MS) return saved.route;
    if (pending.has(cacheKey)) return pending.get(cacheKey);
    const currentDay = Math.floor(at / DAY);
    if (currentDay !== day) { day = currentDay; spent = 0; }
    recent = recent.filter((stamp) => at - stamp < 1000);
    if (at < pausedUntil || spent >= dailyBudget || recent.length >= 5 || pending.size >= 8) return null;
    spent++;
    recent.push(at);

    const job = Promise.resolve().then(async () => {
      try {
        const path = `${origin.lat},${origin.lng}:${spot.lat},${spot.lng}`;
        const url = new URL(`https://api.tomtom.com/routing/1/calculateRoute/${path}/json`);
        url.search = new URLSearchParams({ key, traffic: 'true', routeType: 'fastest',
          travelMode: 'car', routeRepresentation: 'summaryOnly' });
        const response = await fetcher(url, { signal: AbortSignal.timeout(4200) });
        if (response.status === 401 || response.status === 403 || response.status === 429) {
          pausedUntil = now() + 5 * 60_000;
        }
        if (!response.ok) return null;
        const summary = (await response.json()).routes?.[0]?.summary;
        if (!summary) return null;
        const km = summary.lengthInMeters / 1000;
        const min = summary.travelTimeInSeconds / 60;
        if (!Number.isFinite(km) || km < 0 || km > MAX_ROUTE_KM ||
            !Number.isFinite(min) || min < 0 || min > 180) return null;
        const route = { id: spot.id, distanceKm: km, durationMin: min, source: 'tomtom', observedAt: now() };
        if (cache.size >= 512) cache.delete(cache.keys().next().value);
        cache.set(cacheKey, { at: route.observedAt, route });
        return route;
      } catch {
        return null; // No third-party URL or credential in error output.
      } finally {
        pending.delete(cacheKey);
      }
    });
    pending.set(cacheKey, job);
    return job;
  }

  return async function lookup(origin, ids) {
    if (!key || !origin) return [];
    const selected = [...new Set(ids.slice(0, 3))].map((id) => spots.get(id)).filter(Boolean);
    return (await Promise.all(selected.map((spot) => one(origin, spot)))).filter(Boolean);
  };
}
