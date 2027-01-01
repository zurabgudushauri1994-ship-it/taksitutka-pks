import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeAvailability, createAvailabilityReader } from './taxi-availability.mjs';

const now = Date.parse('2027-01-02T00:00:00Z');
const sample = { areas: [{id:'test-area', name:'Testialue', lat:60.2, lng:24.9,
  observedAt:new Date(now).toISOString(), options:[{company:'Testi A',etaMinutes:8},{company:'Testi B',etaMinutes:2}]}] };
test('validates, sorts and computes fastest ETA', () => {
  const [area] = normalizeAvailability(sample, now);
  assert.equal(area.fastestEtaMinutes, 2);
  assert.deepEqual(area.options.map(v => v.etaMinutes), [2,8]);
  assert.equal(normalizeAvailability(sample, now + 600001).length, 0);
});
test('rejects invalid coordinates, negative arrival times, and duplicate areas', () => {
  assert.throws(() => normalizeAvailability({areas:[{...sample.areas[0],lat:0}]}, now));
  assert.throws(() => normalizeAvailability({areas:[{...sample.areas[0],options:[{company:'x',etaMinutes:-1}]}]}, now));
  assert.throws(() => normalizeAvailability({areas:[...sample.areas,...sample.areas]}, now));
});
test('does not make requests without a configured HTTPS endpoint', async () => {
  const read = createAvailabilityReader({url:'http://example.test',fetchImpl:()=>{throw new Error('unexpected')}});
  assert.equal((await read()).status,'disabled');
});
test('coalesces requests, expires stale data and fails closed on upstream error', async () => {
  let clock=now, calls=0, fail=false;
  const read=createAvailabilityReader({url:'https://example.test/feed',token:'test-secret',now:()=>clock,fetchImpl:async (url,opts)=>{
    calls++; assert.equal(opts.headers.Authorization,'Bearer test-secret');
    return fail ? new Response('unavailable',{status:503}) : Response.json(sample);
  }});
  const results=await Promise.all([read(),read(),read()]);
  assert.equal(calls,1);
  assert.equal(results[0].status,'available');
  clock+=30000; await read(); assert.equal(calls,1);
  clock+=30001; fail=true;
  const error=await read(); assert.equal(error.status,'unavailable'); assert.deepEqual(error.areas,[]);
  clock+=600001; fail=false;
  assert.equal((await read()).status,'no-fresh-data');
});
