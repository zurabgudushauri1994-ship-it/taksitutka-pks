const feeds = {
  helsinki: 'https://api.hel.fi/linkedevents/v1/event/',
  espoo: 'https://api.espoo.fi/events/v1/event/',
};
export const EVENT_ATTRIBUTION = {
  helsinki: 'Helsingin kaupunki / Linked Events, CC BY 4.0',
  espoo: 'Espoon kaupunki / Linked Events, CC BY 4.0',
};
const format = new Intl.DateTimeFormat('fi-FI', { timeZone: 'Europe/Helsinki', hour: '2-digit', minute: '2-digit' });
const normalized = (s) => s.normalize('NFKC').toLocaleLowerCase('fi-FI').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

function localName(value) {
  return [value?.fi, value?.en, value?.sv].find((s) => typeof s === 'string' && s.trim())?.trim() || '';
}
function parseDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/i.test(value)) return null;
  const date = new Date(value);
  return Number.isFinite(+date) ? date : null;
}
export function normalizeLinkedEvent(raw, source) {
  if (!Object.hasOwn(feeds, source) || !raw?.id || raw.deleted || raw.super_event_type || raw.sub_events?.length) return null;
  const status = raw.event_status;
  if (status !== 'EventScheduled' && status !== 'EventRescheduled') return null;
  const loc = raw.location;
  const coords = loc?.position?.coordinates;
  if (!Array.isArray(coords)) return null;
  const [lng, lat] = coords;
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < 60.08 || lat > 60.42 || lng < 24.5 || lng > 25.35) return null;
  const name = localName(raw.name);
  if (!name) return null;
  const startTime = raw.has_start_time === false ? null : parseDate(raw.start_time);
  // Date-only listings can use midnight as a placeholder. Only a
  // published, specific end with a plausible same-session duration is useful.
  const candidateEnd = raw.has_end_time === false ? null : parseDate(raw.end_time);
  const dur = candidateEnd && startTime ? candidateEnd - startTime : 0;
  const midnight = candidateEnd && format.formatToParts(candidateEnd)
    .filter((s) => s.type === 'hour' || s.type === 'minute').every((s) => s.value === '00');
  const endTime = dur > 0 && dur <= 12 * 3_600_000 && (raw.has_end_time === true || !midnight) ? candidateEnd : null;
  if (!startTime) return null;
  return { id: raw.id, name, venue: localName(loc.name) || 'Pääkaupunkiseutu', lat, lng, startTime, endTime,
    timeLabel: endTime ? 'Päättyy ' + format.format(endTime) : 'Alkaa ' + format.format(startTime),
    source: 'linked-events-' + source, attribution: EVENT_ATTRIBUTION[source] };
}
export function mergeLinkedEvents(...lists) {
  const merged = [];
  for (const event of lists.flat()) {
    if (merged.some((other) => event.id === other.id
      || (+event.startTime === +other.startTime && normalized(event.name) === normalized(other.name)
        && Math.hypot((event.lat - other.lat) * 111, (event.lng - other.lng) * 55) <= 0.25))) continue;
    merged.push(event);
  }
  return merged;
}
export async function fetchLinkedEventFeed(source, fetchImpl = globalThis.fetch) {
  if (!Object.hasOwn(feeds, source)) throw new Error('Unknown linked event source');
  const query = new URL(feeds[source]);
  query.search = new URLSearchParams({ start: 'today', end: 'today', page_size: '100', include: 'location', sort: 'end_time' });
  if (source === 'espoo') query.searchParams.set('data_source', 'espoo');
  const response = await fetchImpl(query.href, { signal: AbortSignal.timeout(3500) });
  if (!response.ok) throw new Error('Linked Events ' + source + ': HTTP ' + response.status);
  const payload = await response.json();
  if (!Array.isArray(payload.data)) throw new Error('Invalid Linked Events response');
  return mergeLinkedEvents(payload.data.flatMap((raw) => normalizeLinkedEvent(raw, source) || []));
}
