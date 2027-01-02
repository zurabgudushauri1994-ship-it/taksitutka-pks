// Local, user-supplied availability reports. Coordinates are query-area centroids.
export const REPORT_AREAS = [
  { id: 'kamppi-keskusta', name: 'Kamppi', pickup: 'Kampin keskus, Helsinki', lat: 60.1686, lng: 24.9328 },
  { id: 'pasila-messukeskus', name: 'Pasila', pickup: 'Mall of Tripla, Helsinki', lat: 60.1995, lng: 24.9344 },
  { id: 'leppavaara', name: 'Leppävaara', pickup: 'Kauppakeskus Sello, Espoo', lat: 60.2192, lng: 24.8133 },
  { id: 'tikkurila', name: 'Tikkurila', pickup: 'Tikkurilan asema, Vantaa', lat: 60.2923, lng: 25.0442 },
  { id: 'hel-airport', name: 'Lentoasema', pickup: 'Helsinki-Vantaan lentoasema, Vantaa', lat: 60.3172, lng: 24.9633 }
];
export const REPORT_MAX_AGE = 10 * 60_000;
const LIMIT = 32_000;

export function makeReportPrompt(id) {
  const area = REPORT_AREAS.find(a => a.id === id);
  if (!area) throw new Error('Tuntematon alue');
  return `@Valopilkku Tarkista nyt saatavilla olevat taksiyhtiöt ja arvioidut saapumisajat noutopaikassa ${area.pickup}. Tämä on yksittäinen saatavuuskysely. Älä tilaa, vahvista, varaa tai lähetä henkilötietoja. Käytä vain Valopilkun todellista vastausta. Älä keksi saapumisaikoja, automääriä tai tietoja. Jos kysely epäonnistuu, palauta vain {"status":"unavailable"}. Jos saat vahvistetun vastauksen, palauta pelkkä JSON muodossa {"status":"ok","areaId":"${area.id}","observedAt":"todellinen kyselyhetki ISO 8601 -muodossa aikavyöhykkeineen","options":[{"company":"yhtiön nimi","etaMinutes":123}]} . Luku 123 on vain muotoesimerkki, käytä aina todellista saapumisaikaa. Jos tiedon ajankohtaa ei ole saatavilla, palauta status unavailable. Jos yhtiölle ei ole annettu numeerista saapumisaikaa, jätä se pois; jos yhtään numeerista arviota ei ole saatavilla, palauta status unavailable.`;
}

export function parseReport(raw, now = Date.now()) {
  if (typeof raw !== 'string' || raw.length > LIMIT) throw new Error('Raportti on liian pitkä');
  const json = raw.trim().replace(/^\x60\x60\x60(?:json)?\s*/i, '').replace(/\s*\x60\x60\x60$/, '');
  let payload;
  try { payload = JSON.parse(json); } catch { throw new Error('Kopioi vastauksesta vain JSON-raportti'); }
  if (!payload || payload.status !== 'ok') throw new Error('Raportissa ei ole vahvistettua saatavuushavaintoa');
  const area = REPORT_AREAS.find(a => a.id === payload.areaId);
  if (!area) throw new Error('Raportin alue ei ole tunnettu');
  const timestamp = typeof payload.observedAt === 'string' && /(?:Z|[+-]\d\d:\d\d)$/i.test(payload.observedAt) ? Date.parse(payload.observedAt) : NaN;
  if (!Number.isFinite(timestamp) || timestamp > now + 60_000 || now - timestamp > REPORT_MAX_AGE)
    throw new Error('Havainto on vanhentunut tai sen aikaleima puuttuu');
  if (!Array.isArray(payload.options) || !payload.options.length || payload.options.length > 50)
    throw new Error('Raportissa ei ole numeerisia saapumisaikoja');
  const companies = new Set();
  const options = payload.options.map(option => {
    const company = option?.company?.trim?.();
    if (typeof company !== 'string' || !company || company.length > 100 ||
        companies.has(company.toLowerCase()) ||
        !Number.isFinite(option?.etaMinutes) || option.etaMinutes < 0 || option.etaMinutes > 180)
      throw new Error('Virheellinen tai toistuva yhtiön saapumisaika');
    companies.add(company.toLowerCase());
    return { company, etaMinutes: option.etaMinutes };
  }).sort((a,b) => a.etaMinutes - b.etaMinutes);
  return { id: area.id, name: area.name, lat: area.lat, lng: area.lng,
    observedAt: new Date(timestamp).toISOString(), options, fastestEtaMinutes: options[0].etaMinutes,
    source: 'manual-report' };
}

export function mergeReport(previous, report, now = Date.now()) {
  const fresh = previous.filter(a => a && a.id !== report.id && now - Date.parse(a.observedAt) <= REPORT_MAX_AGE);
  const old = previous.find(a => a && a.id === report.id);
  if (old && Date.parse(old.observedAt) > Date.parse(report.observedAt)) throw new Error('Alueella on jo uudempi havainto');
  return [...fresh, report];
}
