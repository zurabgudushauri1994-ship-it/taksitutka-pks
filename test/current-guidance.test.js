import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chooseDriverAction } from '../guidance.js';
import { HOTSPOTS, scoreHotspots } from '../data.js';

const current = { id: 'local', distanceKm: 0.2, driveMin: 0, stayEurPerHourRaw: 22, estEurPerHourRaw: 22 };
const remote = (rate) => ({ id: 'other', distanceKm: 5, driveMin: 12, estEurPerHourRaw: rate });

test('staying wins unless relocating covers its cost with a clear advantage', () => {
  const hasLocation = true;
  assert.equal(chooseDriverAction([remote(25.99), current], current, { hasLocation }).action, 'stay');
  const move = chooseDriverAction([current, remote(26)], current, { hasLocation });
  assert.equal(move.action, 'move');
  assert.equal(move.gain, 4);
  assert.equal(chooseDriverAction([remote(25)], current, { hasLocation }).spot.id, 'local');
});

test('no GPS gives a general estimate, and future mode is not a drive instruction', () => {
  assert.equal(chooseDriverAction([remote(30)], null).action, 'location');
  assert.equal(chooseDriverAction([remote(30)], null, { live: false }).action, 'forecast');
  assert.equal(chooseDriverAction([], current, { hasLocation: true }).action, 'none');
  const tooFar = { ...current, distanceKm: 1.8, driveMin: 4 };
  assert.equal(chooseDriverAction([remote(25)], tooFar, { hasLocation: true }).action, 'move');
});

test('a dispersal wave is evaluated on arrival, not while the driver is still away', () => {
  const targetDate = new Date('2026-12-22T13:00:00+02:00');
  const area = HOTSPOTS.find(({ id }) => id === 'kamppi-keskusta');
  const event = { name: 'Testikeikka', lat: area.lat, lng: area.lng, endTime: new Date(targetDate.getTime() - 15 * 60_000) };
  const rate = (userPos, events) => scoreHotspots({ targetDate, userPos, events }).find(({ id }) => id === area.id);
  assert.ok(rate(area, [event]).reasons.some((reason) => reason.includes('Testikeikka')));
  const far = { lat: 60.29, lng: 25.12 };
  assert.deepEqual(rate(far, [event]), rate(far, []));
  assert.ok(rate(far, []).totalCycleMin > rate(far, []).stayCycleMin);
  assert.ok(rate(far, []).netContributionMove < rate(far, []).netContributionStay);
});

test('an old queue report does not increase confidence or change demand', () => {
  const targetDate = new Date('2026-12-22T13:00:00+02:00');
  assert.deepEqual(
    scoreHotspots({ targetDate, queueReports: { 'hel-airport': { level: 'long', ts: targetDate.getTime() - 60 * 60_000 } } }),
    scoreHotspots({ targetDate })
  );
});
