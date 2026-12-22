import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizePortArrivals, parseHslDisruptions } from '../mobility-signals.js';
const now = Date.parse('2026-12-22T00:00:00Z');
const iso = (m) => new Date(now + m * 60_000).toISOString();
const call = (id, fields = {}, berth = {}) => ({
  portCallId: id, vesselName: 'Ferry', vesselTypeCode: 20, portToVisit: 'FIHEL',
  portAreaDetails: [{ berthCode: 'EK6', eta: iso(12), ...berth }], ...fields
});
test('recent actual beats scheduled; departed, cargo and unmapped rows do not signal', () => {
  const values = normalizePortArrivals({ dataUpdatedTime: iso(-10), portCalls: [
    call(1), call(1, {}, { ata: iso(-3) }), call(2, { vesselTypeCode: 40 }),
    call(3, {}, { atd: iso(-1) }), call(4, {}, { berthCode: 'unknown' }),
    call(5, {}, { eta: iso(-40) }), call(6),
  ] }, now);
  assert.deepEqual(values.map(({id, terminal, arrivalIso, status}) => ({id,terminal,arrivalIso,status})), [
    { id: '1', terminal: 'katajanokka', arrivalIso: iso(-3), status: 'arrived' },
    { id: '6', terminal: 'katajanokka', arrivalIso: iso(12), status: 'scheduled' },
  ]);
  assert.throws(() => normalizePortArrivals({ dataUpdatedTime: iso(-61), portCalls: [] }, now), /stale/);
});

function v(n) {
  const out = [];
  while (n > 127) { out.push(n % 128 + 128); n = Math.floor(n / 128); }
  return [...out, n];
}
const n = (field, value) => [...v(field * 8), ...v(value)];
const m = (field, data) => [...v(field * 8 + 2), ...v(data.length), ...data];
const s = (field, value) => m(field, [...new TextEncoder().encode(value)]);
const t = now / 1000;
const header = m(1, [...s(1, '2.0'), ...n(3, t)]);
function entity(id, end, effect, scope, deleted = false) {
  return m(2, [...s(1,id), ...(deleted ? n(2,1) : []), ...m(5, [
    ...m(1,[...n(1,t-3600),...n(2,end)]), ...m(5,scope), ...n(7,effect),
    ...m(10,[...m(1,[...s(1,'Delay'),...s(2,'en')]), ...m(1,[...s(1,'Ei liikennettä'),...s(2,'fi')])]),
  ])]);
}
test('only active severe HSL disruptions, correct route and stop fields, Finnish text', () => {
  const bytes = Uint8Array.from([...header,
    ...entity('1',t+60,1,[...s(2,'1001'),...s(5,'9090')]),
    ...entity('2',t-10,1,s(1,'HSL')),
    ...entity('3',t+60,4,s(1,'HSL')),
    ...entity('4',t+60,1,s(1,'HSL'),true),
    ...entity('5',t+60,3,s(1,'HSL')),
  ]);
  const result = parseHslDisruptions(bytes,now);
  assert.deepEqual(result.map(a=>[a.id,a.label,a.stopIds,a.routeIds,a.networkWide]), [
    ['1','Ei liikennettä',['9090'],['1001'],false], ['5','Ei liikennettä',[],[],true]
  ]);
  assert.throws(() => parseHslDisruptions(bytes,now + 16 * 60_000), /stale/);
  assert.throws(() => parseHslDisruptions(bytes.slice(0,-1),now), /Truncated/);
});
