import { isCancelledFlightStatus } from './signal-status.js';

function estimateSeatsFromAircraft(acType = '', flightNo = '') {
  const ac = String(acType).toUpperCase();
  if (/359|350|333|330|777|77W|787|788|789|747|380|340/.test(ac)) {
    return { seats: 300, cls: 'widebody', label: 'Laajarunko (~300 hlö)' };
  }
  if (/AT7|ATR|DH8|CRJ|E70|E75|E90/.test(ac)) {
    return { seats: 80, cls: 'regional', label: 'Aluekone (~80 hlö)' };
  }
  if (/^(QR|JL|TK|AY00|AY01|AY02|AY03|AY04|AY05|AY06|AY07|AY08|AY09)/i.test(flightNo)) {
    return { seats: 290, cls: 'widebody', label: 'Kaukoliikenne (~290 hlö)' };
  }
  return { seats: 170, cls: 'narrowbody', label: 'Eurooppa (~170 hlö)' };
}

export function parseFinaviaXml(xml, nowMs = Date.now()) {
  const flights = [];
  const matches = xml.matchAll(/<flight>([\s\S]*?)<\/flight>/gi);
  const tag = (blk, name) => (blk.match(new RegExp(`<${name}>([\\s\\S]*?)<\\/${name}>`, 'i'))?.[1] || '').trim();

  for (const m of matches) {
    const blk = m[1];
    const fltnr = tag(blk, 'fltnr');
    const route = tag(blk, 'route_n_1') || tag(blk, 'route_1');
    const sdt = tag(blk, 'sdt');
    const est = tag(blk, 'est_d') || tag(blk, 'act_d') || sdt;
    const acType = tag(blk, 'actype');
    const belt = tag(blk, 'b_belt');
    const statuses = ['prt_f', 'prt', 'prt_e', 'prt_s', 'status'].map((name) => tag(blk, name));
    if (!fltnr || !sdt || statuses.some(isCancelledFlightStatus)) continue;
    const status = statuses.find(Boolean) || '';

    const estDate = new Date(est);
    const diffMin = (estDate.getTime() - nowMs) / 60000;
    if (!Number.isFinite(diffMin) || diffMin < -35 || diffMin > 360) continue;

    const cap = estimateSeatsFromAircraft(acType, fltnr);
    flights.push({
      flightNo: fltnr,
      origin: route || 'Kansainvälinen',
      timeIso: est,
      timeStr: estDate.toLocaleTimeString('fi-FI', { hour: '2-digit', minute: '2-digit' }),
      diffMin: Math.round(diffMin),
      acType: acType || 'A320',
      belt,
      status,
      ...cap,
    });
  }
  return flights.sort((a, b) => a.diffMin - b.diffMin).slice(0, 15);
}
