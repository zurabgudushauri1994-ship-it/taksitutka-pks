import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fetchHelsinkiEvents, fetchMajorConcerts } from '../api.js';
import { buildAlphaAlerts, HOTSPOTS, scoreHotspots } from '../data.js';
import { parseFinaviaXml } from '../finavia.js';

const targetDate = new Date();
const soon = new Date(targetDate.getTime() + 15 * 60_000);
const kamppi = HOTSPOTS.find(({ id }) => id === 'kamppi-keskusta');
const liveEvent = {
  id: 'test-event',
  name: 'Testikeikka',
  venue: 'Kamppi',
  lat: kamppi.lat,
  lng: kamppi.lng,
  endTime: soon,
};
const wireEvent = {
  id: 'test-event',
  name: { fi: liveEvent.name },
  location: { name: { fi: liveEvent.venue }, position: { coordinates: [liveEvent.lng, liveEvent.lat] } },
  start_time: new Date(soon.getTime() - 3_600_000).toISOString(),
  end_time: soon.toISOString(),
};

test('both event feeds reject cancelled/postponed records before deduplication', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => ({
    ok: true,
    json: async () => ({
      data: [
        { ...wireEvent, id: 'cancelled', event_status: 'EventCancelled' },
        { ...wireEvent, id: 'postponed', event_status: 'https://schema.org/EventPostponed' },
        { ...wireEvent, id: 'active', event_status: 'EventScheduled' },
        { ...wireEvent, id: 'rescheduled', name: { fi: 'Uusi aika' }, event_status: 'EventRescheduled' },
      ],
    }),
  });
  try {
    assert.deepEqual((await fetchHelsinkiEvents()).map(({ id }) => id), ['active', 'rescheduled']);
    assert.deepEqual((await fetchMajorConcerts()).map(({ id }) => id), ['active', 'rescheduled']);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('cancelled events do not change scores or trigger exit alerts', () => {
  const cancelled = { ...liveEvent, event_status: 'EventCancelled' };
  const score = (events) => scoreHotspots({ targetDate, events });
  assert.deepEqual(score([cancelled]), score([]));
  assert.deepEqual(buildAlphaAlerts({ events: [cancelled] }), buildAlphaAlerts({}));
  assert.ok(score([liveEvent]).find(({ id }) => id === kamppi.id).reasons.some((reason) => reason.includes(liveEvent.name)));
  assert.ok(buildAlphaAlerts({ events: [cancelled, liveEvent] }).some(({ title }) => title.includes(liveEvent.name)));
});

test('Finavia rejects cancelled rows before the list limit and retains valid delayed arrivals', () => {
  const row = (id, extra, scheduled = soon.toISOString()) =>
    '<flight><fltnr>' + id + '</fltnr><sdt>' + scheduled + '</sdt>' + extra + '</flight>';
  const late = new Date(targetDate.getTime() + 90 * 60_000);
  const xml = '<flights>' +
    Array.from({ length: 16 }, (_, i) => row('CNL' + i, '<prt_f>Arvioitu</prt_f><prt>CNL</prt>')).join('') +
    row('AY1', '<prt_f><![CDATA[Peruttu]]></prt_f>') +
    row('AY2', '<prt_e>Cancelled</prt_e>') +
    row('AY3', '<prt_f>Myöhässä</prt_f><est_d>' + late.toISOString() + '</est_d>') +
    row('AY4', '<prt_f>Arvioitu</prt_f>') +
    row('AY5', '', 'invalid') + '</flights>';
  const flights = parseFinaviaXml(xml, targetDate.getTime());
  assert.deepEqual(flights.map(({ flightNo, diffMin }) => [flightNo, diffMin]), [['AY4', 15], ['AY3', 90]]);
});

test('airport demand and confidence ignore cancelled and out-of-window arrivals', () => {
  const airport = (finaviaFlights) =>
    scoreHotspots({ targetDate, finaviaFlights }).find(({ id }) => id === 'hel-airport');
  const scheduled = { diffMin: 15, seats: 170, status: 'Arvioitu' };
  assert.deepEqual(airport([{ ...scheduled, status: 'Canceled' }]), airport([]));
  assert.deepEqual(airport([{ ...scheduled, cancelled: true }]), airport([]));
  assert.deepEqual(airport([{ ...scheduled, diffMin: 90 }]), airport([]));
  assert.ok(airport([scheduled]).reasons.some((reason) => reason.startsWith('Finavia:')));
  assert.ok(airport([scheduled]).confidence > airport([]).confidence);
});
