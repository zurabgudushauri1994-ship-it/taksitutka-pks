// Pick a single action; the map/list sort order must not dictate it.
export function chooseDriverAction(candidates, current, {
  hasLocation = false,
  live = true,
  minGain = 4,
  dataFresh = true,
} = {}) {
  const best = candidates.filter((spot) => Number.isFinite(spot.estEurPerHourRaw))
    .reduce((a, b) => !a || b.estEurPerHourRaw > a.estEurPerHourRaw ? b : a, null);
  if (!best) return { action: 'none', spot: null };
  if (!live) return { action: 'forecast', spot: best };
  if (!hasLocation) return { action: 'location', spot: best };
  if (!dataFresh) return {action:'hold',spot:current?.distanceKm<0.6?current:best};

  // Do not call a zone several kilometres away "where you already are".
  const nearby = current && current.distanceKm < 0.6 && Number.isFinite(current.stayEurPerHourRaw);
  if (!nearby) {
    return { action: best.driveMin > 0 ? 'move' : 'stay', spot: best, gain: null };
  }
  const gain = best.estEurPerHourRaw - current.stayEurPerHourRaw;
  return best.id === current.id || best.driveMin <= 0 || gain < minGain
    ? { action: 'stay', spot: current, gain }
    : { action: 'move', spot: best, gain };
}
