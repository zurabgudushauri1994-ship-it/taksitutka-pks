import test from 'node:test';
import assert from 'node:assert/strict';
import { helsinkiParts, localHslAlerts, transitImpact, localTrafficFactor, usableDriverLocation, weatherForArrival } from '../decision-quality.js';
import { HOTSPOTS, scoreHotspots, runQuantitativeForecast, haversineKm } from '../data.js';
import { chooseDriverAction } from '../guidance.js';
const now=Date.parse('2026-12-22T12:00:00Z'), minute=60_000, spot=HOTSPOTS.find(s=>s.id==='kamppi-keskusta');
const distance=(a,b)=>haversineKm(a.lat,a.lng,b.lat,b.lng);
const index={feedStart:'20261221',feedEnd:'20270218',stopZones:{'123':spot.id}};
const alert={id:'a',stopIds:['123','123','missing'],effect:'no-service',observedAt:now,endIso:new Date(now+10*minute).toISOString()};
test('HSL stop map joins unique valid stops and expires at end of feed',()=>{
 assert.deepEqual(localHslAlerts([alert],index,now)[0].zoneIds,[spot.id]);
 assert.deepEqual(localHslAlerts([alert],index,Date.parse('2027-02-20T12:00:00Z')),[]);
 assert.deepEqual(localHslAlerts([{...alert,stopIds:['invalid']}],index,now),[]);
});
test('local disruption is not counted twice with multiple delayed vehicles or extended past alert end',()=>{
 const alerts=localHslAlerts([alert],index,now), delays=[1,2,3].map(id=>({...spot,id,mode:'bus',lateMin:9,updatedAt:now}));
 assert.equal(transitImpact(spot,now,now,alerts,delays,[],distance).boost,12);
 assert.equal(transitImpact(spot,now+11*minute,now,alerts,[],[],distance).boost,0);
 assert.equal(transitImpact(HOTSPOTS[0],now,now,alerts,delays,[],distance).boost,0);
});
test('airport cancellation is not a blanket citywide demand boost',()=>{
 const events=[{cancelled:true,timeIso:new Date(now+5*minute).toISOString()}];
 assert.equal(transitImpact(spot,now,now,[],[],events,distance).boost,0);
 assert.equal(transitImpact(HOTSPOTS.find(s=>s.id==='hel-airport'),now,now,[],[],events,distance).boost,8);
});
test('local traffic needs two fresh independent sensors and penalizes travel',()=>{
 const sensors=[{...spot,id:1,minFlow:45,observedAt:now},{...spot,id:2,minFlow:48,observedAt:now}];
 assert.equal(localTrafficFactor(spot,sensors,now,distance),.8);
 assert.equal(localTrafficFactor(spot,[sensors[0],sensors[0]],now,distance),1);
 assert.equal(localTrafficFactor(spot,sensors,now+11*minute,distance),1);
 const input={targetDate:new Date(now),asOfMs:now,userPos:{lat:60.205,lng:24.955}};
 const without=scoreHotspots(input).find(s=>s.id===spot.id), withTraffic=scoreHotspots({...input,trafficSensors:sensors}).find(s=>s.id===spot.id);
 assert.ok(withTraffic.driveMin>=without.driveMin);
 assert.ok(withTraffic.estEurPerHourRaw<without.estEurPerHourRaw);
});
test('weather uses arrival interval, normalizes hourly rain and rejects old forecasts',()=>{
 const hourlyMap=new Map([[now,{precipitation:4,snowfall:0,temp:2,wind:0}]]);
 const weather={receivedAt:now,current:{precipitation:0,observedAt:now},hourlyMap,minutely15:[{timeMs:now+15*minute,precip:.3,snow:0}]};
 assert.equal(weatherForArrival(weather,new Date(now),now).precipitation,0);
 assert.equal(weatherForArrival(weather,new Date(now+12*minute),now).precipitation,.3);
 assert.equal(weatherForArrival(weather,new Date(now+40*minute),now).precipitation,1);
 assert.equal(weatherForArrival(weather,new Date(now+50*minute),now+50*minute),null);
});
test('time zone Helsinki independent of device and midnight rollover',()=>{
 assert.deepEqual(helsinkiParts(new Date('2026-12-25T22:30:00Z')).dateKey,'20261226');
 assert.equal(helsinkiParts(new Date('2026-07-01T10:00:00Z')).hour,13);
});
test('GPS is unusable if stale, inaccurate, tracked or outside PKS; manual selection retained',()=>{
 assert.ok(usableDriverLocation(spot,'gps',40,now,now));
 for(const args of [['gps',300,now],['gps',40,now-91_000],['tracked',1,now]]) assert.equal(usableDriverLocation(spot,...args,now),null);
 assert.ok(usableDriverLocation(spot,'manual',null,0,now));
});
test('no move recommendation without fresh demand data',()=>{
 const candidate={id:'a',estEurPerHourRaw:40,driveMin:15};
 assert.equal(chooseDriverAction([candidate],null,{hasLocation:true,dataFresh:false}).action,'hold');
});
test('90-minute model charges relocation and does not invent a chain without location',()=>{
 const input={nowDate:new Date(now),asOfMs:now};
 assert.equal(runQuantitativeForecast(input).bestChain,null);
 const q=runQuantitativeForecast({...input,userPos:spot});
 assert.ok(q.bestChain && Number.isFinite(q.bestChain.rawProfit));
 assert.ok(q.bestChain.leg1.driveMin<45);
 assert.ok(q.bestChain.moveMin<45);
});
test('legacy location sharing and driver account defaults are not active',async()=>{
 const {readFileSync}=await import('node:fs');
 const app=readFileSync(new URL('../app.js',import.meta.url),'utf8');
 const server=readFileSync(new URL('../server.mjs',import.meta.url),'utf8');
 assert.doesNotMatch(app,/DRIVER_REQUIRED_PIN|urlSharePin|urlTrackPin/);
 assert.match(app,/trackPin: '',/);assert.match(app,/sharePin: '',/);
 assert.match(server,/Private tracking disabled/);
 assert.match(app,/anonToggle.disabled=true/);
});
