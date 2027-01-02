// Read-only adapter for an authorized, normalized taxi availability feed.
// This is an application-owned contract, NOT a documented Valopilkku API.
export const MAX_AGE_MS = 10 * 60_000;
const CACHE_MS = 60_000;
const MAX_BODY_BYTES = 256_000;

export function normalizeAvailability(payload, now = Date.now()) {
  if (!payload || !Array.isArray(payload.areas) || payload.areas.length > 100) {
    throw new Error('Invalid availability feed');
  }
  const seen = new Set();
  return payload.areas.map(area => {
    const { id, name, lat, lng, observedAt, options } = area;
    const observed = Date.parse(observedAt);
    if (typeof id !== 'string' || !/^[a-z0-9_-]{1,48}$/i.test(id) || seen.has(id)
      || typeof name !== 'string' || !name.trim() || name.length > 100
      || !Number.isFinite(lat) || lat < 59.9 || lat > 60.6
      || !Number.isFinite(lng) || lng < 24.2 || lng > 25.6
      || !Number.isFinite(observed) || observed > now + 60_000
      || !Array.isArray(options) || options.length > 50) throw new Error('Invalid area');
    seen.add(id);
    const valid = options.map(option => {
      if (typeof option.company !== 'string' || !option.company.trim()
        || option.company.length > 100 || !Number.isFinite(option.etaMinutes)
        || option.etaMinutes < 0 || option.etaMinutes > 180) throw new Error('Invalid taxi option');
      return { company: option.company.trim(), etaMinutes: option.etaMinutes };
    }).sort((a,b) => a.etaMinutes - b.etaMinutes);
    return { id, name: name.trim(), lat, lng, observedAt: new Date(observed).toISOString(),
      options: valid, fastestEtaMinutes: valid[0]?.etaMinutes ?? null };
  }).filter(a => now - Date.parse(a.observedAt) <= MAX_AGE_MS);
}

export function createAvailabilityReader({ url, token, fetchImpl = fetch, now = Date.now } = {}) {
  let endpoint = null;
  try {
    const parsed = new URL(url);
    if (parsed.protocol === 'https:' && !parsed.username && !parsed.password) endpoint = parsed.href;
  } catch {}
  let snapshot = null, lastAttempt = -Infinity, failed = false, inFlight;
  const report = () => {
    const areas = (snapshot?.areas ?? []).filter(a => now() - Date.parse(a.observedAt) <= MAX_AGE_MS);
    return { configured: Boolean(endpoint), status: !endpoint ? 'disabled' : failed ? 'unavailable' : areas.length ? 'available' : 'no-fresh-data',
      areas: failed ? [] : areas, fetchedAt: snapshot?.fetchedAt ?? null };
  };
  async function refresh() {
    try {
      const headers = { Accept: 'application/json' };
      if (token) headers.Authorization = 'Bearer ' + token;
      const response = await fetchImpl(endpoint, { headers, redirect: 'error', signal: AbortSignal.timeout(8000) });
      if (!response.ok) throw new Error('Feed unavailable');
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let bytes = 0, raw = '';
      try {
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          bytes += value.byteLength;
          if (bytes > MAX_BODY_BYTES) throw new Error('Feed too large');
          raw += decoder.decode(value, { stream: true });
        }
        raw += decoder.decode();
      } finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
      const fetchedAt = now();
      snapshot = { fetchedAt: new Date(fetchedAt).toISOString(), areas: normalizeAvailability(JSON.parse(raw), fetchedAt) };
      failed = false;
    } catch { failed = true; }
  }
  return async function readAvailability() {
    if (!endpoint) return report();
    if (inFlight) await inFlight;
    else if (now() - lastAttempt >= CACHE_MS) {
      lastAttempt = now();
      inFlight = refresh();
      try { await inFlight; } finally { inFlight = null; }
    }
    return report();
  };
}
