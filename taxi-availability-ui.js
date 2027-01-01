// Area-level pickup availability. Draws query locations, never car positions.
export function initAvailabilityLayer(map, leaflet) {
  const toggle = document.getElementById('toggle-taxi-availability');
  const status = document.getElementById('taxi-availability-status');
  if (!toggle || !status) return;
  const layer = leaflet.layerGroup();
  let active = false, timer, controller, generation = 0;
  function refreshStatus(message) { status.textContent = message; }
  function line(parent, message, tag = 'div') {
    const node = document.createElement(tag); node.textContent = message; parent.appendChild(node);
  }
  async function refresh() {
    if (!active || controller) return;
    const currentGeneration = generation;
    const request = new AbortController();
    controller = request;
    const timeout = setTimeout(() => request.abort(), 12000);
    try {
      const response = await fetch('/api/taxi-availability', { cache: 'no-store', signal: request.signal });
      if (!response.ok) throw new Error('API unavailable');
      const result = await response.json();
      if (!active || currentGeneration !== generation) return;
      layer.clearLayers();
      if (!result.configured) { refreshStatus('Tietolähdettä ei ole yhdistetty'); return; }
      if (result.status !== 'available') { refreshStatus('Ei tuoretta saatavuustietoa'); return; }
      for (const area of result.areas) {
        const eta = area.fastestEtaMinutes;
        const color = eta === null ? '#64748b' : eta <= 3 ? '#2563eb' : eta <= 10 ? '#d97706' : '#dc2626';
        const popup = document.createElement('div');
        line(popup, area.name, 'strong');
        line(popup, 'Taksivaihtoehdot: ' + area.options.length + ' (ei autojen määrä)');
        for (const option of area.options) line(popup, option.company + ' – ' + option.etaMinutes + ' min');
        line(popup, 'Havainto: ' + new Date(area.observedAt).toLocaleTimeString('fi-FI', { timeZone: 'Europe/Helsinki' }));
        line(popup, 'Merkki osoittaa kyselyalueen, ei taksin GPS-sijaintia.');
        leaflet.circleMarker([area.lat, area.lng], { radius: 11, color, fillColor: color, fillOpacity: 0.65, weight: 3 })
          .bindTooltip(eta === null ? 'Ei vaihtoehtoja' : eta + ' min', { permanent: true, direction: 'top' })
          .bindPopup(popup).addTo(layer);
      }
      refreshStatus(result.areas.length + ' aluetta / nopein saapumisaika');
    } catch {
      if (active && currentGeneration === generation) { layer.clearLayers(); refreshStatus('Saatavuushaku ei onnistunut'); }
    } finally { clearTimeout(timeout); if (controller === request) controller = null; }
  }
  toggle.addEventListener('change', () => {
    generation++;
    active = toggle.checked;
    if (active) {
      layer.addTo(map);
      refreshStatus('Haetaan saatavuutta…');
      refresh();
      timer = setInterval(refresh, 60_000);
    } else {
      clearInterval(timer);
      controller?.abort(); controller = null;
      layer.clearLayers(); layer.remove();
      refreshStatus('Pois käytöstä');
    }
  });
}
