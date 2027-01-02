import { REPORT_AREAS, REPORT_MAX_AGE, makeReportPrompt, parseReport, mergeReport } from './taxi-availability-report.js';

// Area-level availability on the map. Reports stay in the receiving browser.
export function initAvailabilityLayer(map, leaflet) {
  const toggle = document.getElementById('toggle-taxi-availability');
  const status = document.getElementById('taxi-availability-status');
  const panel = document.getElementById('taxi-report-panel');
  if (!toggle || !status || !panel) return;
  const selector = document.getElementById('taxi-report-area');
  const prompt = document.getElementById('taxi-report-prompt');
  const input = document.getElementById('taxi-report-input');
  const notice = document.getElementById('taxi-report-notice');
  const copy = document.getElementById('taxi-report-copy');
  const save = document.getElementById('taxi-report-import');
  const clear = document.getElementById('taxi-report-clear');
  const layer = leaflet.layerGroup();
  const storageKey = 'taksitutka_availability_private_reports_v1';
  let active = false, timer, controller, generation = 0, manual = [], remote = [];
  function freshReports() {
    return manual.filter(a => Date.now() - Date.parse(a.observedAt) <= REPORT_MAX_AGE);
  }
  function persist() {
    try { localStorage.setItem(storageKey, JSON.stringify(freshReports())); return true; } catch { return false; }
  }
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) || '[]');
    if (Array.isArray(saved)) for (const area of saved.slice(0, REPORT_AREAS.length)) {
      try { manual = mergeReport(manual, parseReport(JSON.stringify({status:'ok',areaId:area.id,observedAt:area.observedAt,options:area.options}))); } catch {}
    }
  } catch {}
  for (const area of REPORT_AREAS) {
    const option = document.createElement('option');
    option.value = area.id; option.textContent = area.name; selector.appendChild(option);
  }
  const updatePrompt = () => { prompt.value = makeReportPrompt(selector.value); };
  selector.addEventListener('change', updatePrompt);
  updatePrompt();
  copy.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(prompt.value); notice.textContent = 'Kysely kopioitu.'; }
    catch { prompt.focus(); prompt.select(); notice.textContent = 'Valitse ja kopioi kysely käsin.'; }
  });
  save.addEventListener('click', () => {
    try {
      const row = parseReport(input.value);
      manual = mergeReport(manual, row);
      const saved = persist();
      input.value = '';
      notice.textContent = row.name + ': ' + (saved ? 'havainto tallennettu tähän selaimeen.' : 'havainto käytössä tässä istunnossa.');
      if (!toggle.checked) { toggle.checked = true; toggle.dispatchEvent(new Event('change')); }
      render();
    } catch (error) { notice.textContent = error.message; }
  });
  clear.addEventListener('click', () => {
    manual = []; persist(); notice.textContent = 'Omat raportit poistettu.'; render();
  });
  function line(parent, message, tag = 'div') {
    const node = document.createElement(tag); node.textContent = message; parent.appendChild(node);
  }
  function render(remoteStatus = '') {
    layer.clearLayers();
    if (!active) return;
    const merged = new Map();
    for (const a of [...remote, ...freshReports()]) {
      if (Date.now() - Date.parse(a.observedAt) > REPORT_MAX_AGE) continue;
      const previous = merged.get(a.id);
      if (!previous || Date.parse(a.observedAt) >= Date.parse(previous.observedAt)) merged.set(a.id,a);
    }
    for (const area of merged.values()) {
      const eta = area.fastestEtaMinutes;
      const color = eta === null ? '#64748b' : eta <= 3 ? '#2563eb' : eta <= 10 ? '#d97706' : '#dc2626';
      const popup = document.createElement('div');
      line(popup, area.name, 'strong');
      line(popup, area.source === 'manual-report' ? 'Lähde: itse tuotu raportti (vahvistamaton)' : 'Lähde: tietosyöte');
      line(popup, 'Taksivaihtoehdot: ' + area.options.length + ' (ei autojen määrä)');
      for (const option of area.options) line(popup, option.company + ' – ' + option.etaMinutes + ' min');
      line(popup, 'Havainto: ' + new Date(area.observedAt).toLocaleTimeString('fi-FI', {timeZone:'Europe/Helsinki'}));
      line(popup, 'Merkki osoittaa kyselyalueen, ei taksin GPS-sijaintia.');
      leaflet.circleMarker([area.lat, area.lng], {radius:11,color,fillColor:color,fillOpacity:0.65,weight:3})
        .bindTooltip(eta === null ? 'Ei vaihtoehtoja' : eta + ' min' + (area.source === 'manual-report' ? ' • oma' : ''), {permanent:true,direction:'top'})
        .bindPopup(popup).addTo(layer);
    }
    status.textContent = merged.size ? merged.size + ' aluetta / nopein saapumisaika' : remoteStatus || 'Ei tuoretta raporttia';
  }
  async function refresh() {
    if (!active || controller) return;
    render();
    const currentGeneration = generation;
    const request = new AbortController();
    controller = request;
    const timeout = setTimeout(() => request.abort(), 12000);
    try {
      const response = await fetch('/api/taxi-availability', {cache:'no-store',signal:request.signal});
      if (!response.ok) throw new Error('API unavailable');
      const result = await response.json();
      if (!active || currentGeneration !== generation) return;
      remote = result.status === 'available' ? result.areas : [];
      render(result.configured ? 'Ei tuoretta saatavuustietoa' : 'Tuo oma raportti alta');
    } catch {
      if (active && currentGeneration === generation) { remote = []; render('Tuo oma raportti alta'); }
    } finally { clearTimeout(timeout); if (controller === request) controller = null; }
  }
  toggle.addEventListener('change', () => {
    generation++; active = toggle.checked;
    if (active) {
      layer.addTo(map); render(); refresh();
      timer = setInterval(refresh, 60_000);
    } else {
      clearInterval(timer); controller?.abort(); controller = null;
      layer.clearLayers(); layer.remove(); status.textContent = 'Pois käytöstä';
    }
  });
}
