import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createTrafficRouter, parseRouteOrigin } from '../traffic-routing.mjs';
import { HOTSPOTS, scoreHotspots } from '../data.js';
import { parseFinaviaXml } from '../finavia.js';

const origin = { lat: 60.17, lng: 24.94 };
const spot = HOTSPOTS.find((s) => s.id === 'hel-airport');
test('routing accepts only approximate local GPS and known destinations', async () => {
  assert.deepEqual(parseRouteOrigin(new URLSearchParams('lat=60.17045&lng=24.93998')), origin);
  assert.equal(parseRouteOrigin(new URLSearchParams('lat=0&lng=0')), null);
  const lookup = createTrafficRouter({ key: '', hotspots: [spot], fetcher: () => assert.fail() });
  assert.deepEqual(await lookup(origin, [spot.id]), []);
});
test('TomTom budget and cache bound requests and do not expose credentials in results', async () => {
  let calls = 0;
  let time = 1700000000000;
  const lookup = createTrafficRouter({ key: 'secret', dailyBudget: 1, now: () => time, hotspots: [spot],
    fetcher: async (url) => {
      calls++;
      assert.equal(url.searchParams.get('traffic'), 'true');
      return { ok:true, json:async () => ({ routes:[{summary:{lengthInMeters:12600,travelTimeInSeconds:1200}}] }) };
    } });
  assert.deepEqual(await lookup(origin, ['unknown']), []);
  const [route] = await lookup(origin, [spot.id, spot.id]);
  assert.equal(route.durationMin, 20);
  assert.equal(route.distanceKm, 12.6);
  assert.equal(route.source, 'tomtom');
  assert.ok(!JSON.stringify(route).includes('secret'));
  assert.deepEqual(await lookup(origin, [spot.id]), [route]);
  time += 130_000;
  assert.deepEqual(await lookup(origin, [spot.id]), []);
  assert.equal(calls, 1);
});
test('real route minutes and distance change the ranking inputs and time of arrival', () => {
  const targetDate = new Date('2026-12-22T13:00:00+02:00');
  const get = trafficRoutes => scoreHotspots({ targetDate, userPos: origin, trafficRoutes }).find(s => s.id === spot.id);
  const estimate = get({});
  const routed = get({[spot.id]: { source:'tomtom', durationMin:65, distanceKm:50 }});
  assert.equal(routed.driveMin, 65);
  assert.equal(routed.routeSource, 'tomtom');
  assert.ok(routed.estEurPerHourRaw < estimate.estEurPerHourRaw);
});
test('Finavia uses actual time ahead of estimates and falls back from invalid fields', () => {
  const now = Date.parse('2026-12-22T09:00:00Z');
  const got = parseFinaviaXml('<flight><fltnr>AY123</fltnr><sdt>2026-12-22T08:30:00Z</sdt><est_d>2026-12-22T08:45:00Z</est_d><act_d>2026-12-22T08:35:00Z</act_d><b_belt>5</b_belt></flight>', now);
  assert.equal(got[0].diffMin, -25);
  assert.equal(got[0].arrivalSource, 'actual');
  assert.equal(got[0].belt, '5');
  const fallback = parseFinaviaXml('<flight><fltnr>AY124</fltnr><sdt>2026-12-22T09:15:00Z</sdt><est_d>?</est_d></flight>', now);
  assert.equal(fallback[0].arrivalSource, 'scheduled');
});
