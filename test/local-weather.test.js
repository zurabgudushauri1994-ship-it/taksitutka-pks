import test from 'node:test';
import assert from 'node:assert/strict';
import { nearbyRain, parseFmiPrecipitation } from '../local-weather.js';
import { HOTSPOTS, scoreHotspots } from '../data.js';
const now = Date.parse('2026-12-22T00:34:11Z');
const iso = (min) => new Date(now + min * 60_000).toISOString();
const pair = (min, intensity) => `<wml2:MeasurementTVP><wml2:time>${iso(min)}</wml2:time><wml2:value>${intensity}</wml2:value></wml2:MeasurementTVP>`;
test('FMI accepts latest valid local observations, not missing/stale/future/sentinel values', () => {
  const block = (lat, series) => `<wfs:member><om:observedProperty xlink:href="?param=ri_10min&amp;language=eng"/><gml:pos>${lat} 24.94</gml:pos>${series}</wfs:member>`;
  const xml = `<wfs:FeatureCollection>${block(60.17, pair(-5, 4)+pair(1, 120)+pair(-2, 'NaN')+pair(-3,-1))}${block(60.2,pair(-20,110))}${block(62.9,pair(-1,15))}</wfs:FeatureCollection>`;
  assert.deepEqual(parseFmiPrecipitation(xml, now), [{ lat: 60.17, lng: 24.94, observedAt: Date.parse(iso(-5)), intensityMmH: 4 }]);
  assert.throws(() => parseFmiPrecipitation('<ows:ExceptionReport/>', now));
});
test('nearest station wins and observations expire by arrival, not departure', () => {
  const points = [{lat:60.17,lng:24.94,observedAt:Date.parse(iso(-9)),intensityMmH:0},
    {lat:60.18,lng:24.95,observedAt:Date.parse(iso(-2)),intensityMmH:8}];
  const distance = (a,b) => Math.abs(a.lat-b.lat)*111;
  assert.equal(nearbyRain(points[0],now,points,now,distance).intensityMmH,0);
  assert.equal(nearbyRain(points[0],Date.parse(iso(8)),points,now,distance).intensityMmH,8);
  assert.equal(nearbyRain(points[0],Date.parse(iso(13)),points,now,distance),null);
  assert.equal(nearbyRain({lat:60.34},now,points,now,distance),null);
});
test('observed precipitation is not added a second time to an already wet forecast', () => {
  const {lat,lng,id} = HOTSPOTS.find(s=>s.id==='pasila-messukeskus');
  const weatherSlice = { precipitation:2, snow:0, temp:5, wind:0 };
  const options = { targetDate:new Date(now), asOfMs:now, weatherSlice };
  const sample = [{ lat, lng, observedAt:now, intensityMmH:8 }];
  const rank = (opts) => scoreHotspots(opts).find(s=>s.id===id);
  assert.equal(rank({...options,rainObservations:sample}).estEurPerHourRaw, rank(options).estEurPerHourRaw);
  const local = rank({...options,weatherSlice:null,rainObservations:sample});
  assert.ok(local.reasons.some(reason=>reason.includes('Lähiasema')));
});
