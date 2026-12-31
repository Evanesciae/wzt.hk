import type { Airport, Flight } from '../server/types';

export function hasCoordinates({ lat, lng }: Pick<Airport, 'lat' | 'lng'>) {
  return Number.isFinite(lat) && Number.isFinite(lng)
    && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && (lat !== 0 || lng !== 0);
}

export function validCalendarDate(value: string) {
  if (!/^\d{4}-\d\d-\d\d$/.test(value)) return false;
  const date = new Date(value + 'T00:00:00Z');
  return Number.isFinite(date.getTime()) && date.toISOString().startsWith(value);
}

export function flightTime(flight: Flight, value?: string) {
  if (flight.datePrecision !== 'day' || !value) return '—';
  const days = (Date.parse(value.slice(0, 10)) - Date.parse(flight.date)) / 86400000;
  const suffix = days && Number.isInteger(days) ? ` (${days > 0 ? '+' : ''}${days}天)` : '';
  return value.slice(11, 16) + suffix;
}

export function flightDuration(minutes?: number) {
  if (!minutes) return '—';
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}
