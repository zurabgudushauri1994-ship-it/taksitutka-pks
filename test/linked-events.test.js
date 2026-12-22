import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeLinkedEvent, mergeLinkedEvents, fetchLinkedEventFeed } from '../linked-events.js';

const row = {
  id: 'hel:test', event_status: 'EventScheduled', name: { fi: 'Konsertti' },
  location: { name: { fi: 'Musiikkitalo' }, position: { coordinates: [24.937, 60.173] } },
  start_time: '2026-12-22T18:00:00Z', end_time: '2026-12-22T20:00:00Z',
};

test('an announced end is labeled in Helsinki time and keeps provenance', () => {
  const item = normalizeLinkedEvent(row, 'helsinki');
  assert.match(item.timeLabel, /Päättyy 22[.:]00/);
  assert.match(item.attribution, /CC BY 4.0/);
});
test('date-only, padded midnight and inverted ends do not imply exits', () => {
  for (const extra of [{ has_end_time: false }, { end_time: '2026-12-22T22:00:00Z' },
    { end_time: '2026-12-22T17:00:00Z' }]) {
    const item = normalizeLinkedEvent({ ...row, ...extra }, 'helsinki');
    assert.equal(item.endTime, null);
    assert.match(item.timeLabel, /Alkaa/);
  }
  assert.ok(normalizeLinkedEvent({ ...row, end_time: '2026-12-22T22:00:00Z', has_end_time: true }, 'helsinki').endTime);
});
test('cancellations, postponements, umbrella rows and unknown timing do not enter radar', () => {
  for (const extra of [{ event_status: 'EventCancelled' }, { event_status: 'EventPostponed' },
    { has_start_time: false }, { super_event_type: 'recurring' }, { start_time: '2026-12-22' }]) {
    assert.equal(normalizeLinkedEvent({ ...row, ...extra }, 'helsinki'), null);
  }
});
test('cross-source duplicates drop, recurring occurrences remain', () => {
  const hel = normalizeLinkedEvent(row, 'helsinki');
  const esp = normalizeLinkedEvent({ ...row, id: 'espoo:test' }, 'espoo');
  const later = { ...esp, id: 'espoo:another', startTime: new Date(+esp.startTime + 3_600_000) };
  assert.deepEqual(mergeLinkedEvents([hel], [esp, later]), [hel, later]);
});
test('Espoo request bounded, errors distinguished from empty feed', async () => {
  assert.deepEqual(await fetchLinkedEventFeed('espoo', async (url, opts) => {
    assert.equal(new URL(url).hostname, 'api.espoo.fi');
    assert.equal(new URL(url).searchParams.get('data_source'), 'espoo');
    assert.ok(opts.signal instanceof AbortSignal);
    return { ok: true, json: async () => ({ data: [] }) };
  }), []);
  await assert.rejects(() => fetchLinkedEventFeed('espoo', async () => ({ ok: false, status: 503 })), /503/);
});
