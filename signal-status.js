// Feed statuses may be a bare value or a schema.org URI.
export function isInactiveEvent(event) {
  const status = String(event.event_status ?? event.eventStatus ?? event.status ?? '')
    .trim().toLowerCase().split(/[\/#:]/).pop();
  return event.cancelled === true || event.canceled === true ||
    ['eventcancelled', 'eventcanceled', 'eventpostponed', 'cancelled', 'canceled', 'postponed'].includes(status);
}

export function isCancelledFlightStatus(value) {
  const status = String(value ?? '')
    .trim().replace(/^<!\[CDATA\[([\s\S]*)\]\]>$/i, '$1').trim();
  return /^(?:CNL|CANCELLED|CANCELED|PERUTTU|INSTÄLLT)(?:$|[\s(/:-])/i.test(status);
}
