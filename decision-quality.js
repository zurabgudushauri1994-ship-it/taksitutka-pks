// Public aggregate signals only. None of these are live taxi order counts.
const MIN = 60_000;
const fmt = new Intl.DateTimeFormat('en-GB', {timeZone:'Europe/Helsinki',year:'numeric',month:'2-digit',day:'2-digit',weekday:'short',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
export function helsinkiParts(date) {
  const x = Object.fromEntries(fmt.formatToParts(date).map(p=>[p.type,p.value]));
  return {hour:Number(x.hour), minute:Number(x.minute), day:['Sun','Mon','Tue','Wed','Thu','Fri','Sat'].indexOf(x.weekday),
    dateKey:x.year+x.month+x.day, hourKey:`${x.year}-${x.month}-${x.day}T${x.hour}`};
}
export function localHslAlerts(alerts, index, now = Date.now()) {
  const day = helsinkiParts(new Date(now)).dateKey;
  if (!index || day < index.feedStart || day > index.feedEnd) return [];
  return alerts.flatMap(a => {
    if (!Array.isArray(a.stopIds) || !['no-service','reduced-service','significant-delays'].includes(a.effect)) return [];
    const zoneIds = [...new Set(a.stopIds.map(id=>Object.hasOwn(index.stopZones,id)?index.stopZones[id]:null).filter(Boolean))];
    return zoneIds.length ? [{...a,zoneIds}] : [];
  });
}
export function transitImpact(spot, arrivalMs, nowMs, alerts, delays, commuterAlerts, distance) {
  const official = alerts.filter(a => a.zoneIds?.includes(spot.id) && a.observedAt <= nowMs &&
    arrivalMs - a.observedAt <= 25*MIN && (!a.endIso || Date.parse(a.endIso)>arrivalMs) &&
    (!a.startIso || Date.parse(a.startIso)<=arrivalMs));
  const delayed = delays.filter(v => v.updatedAt <= nowMs && nowMs-v.updatedAt<=90_000 &&
    arrivalMs-nowMs <= 20*MIN && v.lateMin >= (['metro','train'].includes(v.mode)?4:8) &&
    distance(spot,v)<=1.2);
  // One route with many duplicate messages is not several independent events.
  const distinct = new Set(delayed.map(v=>v.id)).size;
  const airportDelay = spot.id === 'hel-airport' && commuterAlerts.some(a=>{
    const dt=Date.parse(a.timeIso);return (a.cancelled || a.lateMin>=6) && Number.isFinite(dt) && Math.abs(arrivalMs-dt)<=20*MIN;
  });
  const o = official.length ? Math.max(...official.map(a=>a.effect==='no-service'?12:a.effect==='reduced-service'?8:6)) : 0;
  const d = distinct>=2 ? Math.min(7,3+distinct) : 0;
  const boost = Math.max(o,d,airportDelay?8:0);
  return {boost, reason: o>=boost && o>0?'HSL: vahvistettu lähialueen liikennekatko (kysyntäarvio)':
    airportDelay&&boost===8?'Lentoaseman junahäiriö (kysyntäarvio)':d>0?'HSL: useita myöhästyviä vuoroja lähistöllä':''};
}
export function localTrafficFactor(spot, sensors, nowMs, distance) {
  const near = sensors.filter(s => Number.isFinite(s.observedAt) && s.observedAt<=nowMs &&
    nowMs-s.observedAt<=10*MIN && Number.isFinite(s.minFlow) && s.minFlow>0 && s.minFlow<=150 &&
    distance(spot,s)<=2.2);
  // A road sensor is not a route ETA; require two independent stations, and never boost taxi demand.
  if(new Set(near.map(s=>s.id)).size < 2) return 1;
  const values=near.map(s=>s.minFlow).sort((a,b)=>a-b);
  const median=values[Math.floor(values.length/2)];
  return median<55?0.80:median<75?0.90:1;
}
export function usableDriverLocation(pos, source, accuracy, observedAt, now = Date.now()) {
  if (!pos || !Number.isFinite(pos.lat) || !Number.isFinite(pos.lng) || pos.lat<59.98 || pos.lat>60.48 || pos.lng<24.44 || pos.lng>25.40) return null;
  if(source==='manual') return pos;
  if(source!=='gps' || !Number.isFinite(accuracy) || accuracy<0 || accuracy>250 || !Number.isFinite(observedAt) || observedAt>now+5_000 || now-observedAt>90_000) return null;
  return pos;
}
export function weatherForArrival(weather, date, nowMs = Date.now()) {
  if(!weather || !Number.isFinite(weather.receivedAt) || nowMs-weather.receivedAt>45*MIN || weather.receivedAt>nowMs+5_000) return null;
  const delta=date.getTime()-nowMs;
  if(delta<=5*MIN && delta>=-MIN && Number.isFinite(weather.current?.observedAt) && nowMs-weather.current.observedAt<=25*MIN && weather.current.observedAt<=nowMs+MIN) return weather.current;
  const key=Math.floor(date.getTime()/3_600_000)*3_600_000;
  const hourly=weather.hourlyMap?.get(key);
  if(!hourly) return null;
  // Normalize hourly accumulation to the same 15-minute unit as current weather.
  // minutely_15 values are the preceding 15 minutes; nearest future timestamp covers arrival.
  const slot=weather.minutely15?.find(s => Number.isFinite(s.timeMs)&&s.timeMs>=date.getTime()&&s.timeMs-date.getTime()<15*MIN);
  return {...hourly,precipitation:slot?.precip ?? hourly.precipitation/4,
    snowfall:slot?.snow ?? hourly.snowfall/4};
}
