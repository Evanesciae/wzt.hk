import { validCalendarDate } from '../lib/flight-data';

interface Trip {
  id: string;
  title: string;
  start_date: string;
  dates_tbd: number;
  draft: number;
  days: number;
  events: number;
}

interface Leg {
  id: string;
  date: string;
  date_precision: string;
  flight_number: string;
  from_airport: string;
  to_airport: string;
  distance_km: number | null;
  duration_minutes: number | null;
}

function tripDate(trip: Trip) {
  return !trip.dates_tbd && validCalendarDate(trip.start_date) ? trip.start_date : '';
}

function flightDate(leg: Leg) {
  if (leg.date_precision === 'month' && /^\d{4}-(0[1-9]|1[0-2])$/.test(leg.date.slice(0, 7))) return leg.date.slice(0, 7);
  return leg.date_precision === 'day' && validCalendarDate(leg.date) ? leg.date : '';
}

function totals(values: (number | null)[]) {
  const known = values.filter((n): n is number => n !== null && Number.isFinite(n) && n > 0);
  return { count: known.length, sum: known.length ? known.reduce((a, b) => a + b, 0) : null };
}

function ranking(labels: string[]) {
  const counts = new Map<string, number>();
  for (const label of labels) counts.set(label, (counts.get(label) ?? 0) + 1);
  return [...counts].sort(([a, x], [b, y]) => y - x || a.localeCompare(b)).slice(0, 5);
}

export async function travelStats(db: D1Database, year: string) {
  // Use the recorded metrics, never guess them from the current airport directory.
  const [tripRows, flightRows] = await db.batch([
    db.prepare(`SELECT t.id,t.title,t.start_date,t.dates_tbd,t.draft,
      count(DISTINCT d.id) days,count(e.id) events
      FROM trips t LEFT JOIN trip_days d ON d.trip_id=t.id LEFT JOIN travel_events e ON e.day_id=d.id
      GROUP BY t.id ORDER BY t.start_date DESC,t.id`),
    db.prepare(`SELECT id,date,date_precision,flight_number,from_airport,to_airport,distance_km,duration_minutes
      FROM flights ORDER BY date DESC,id`),
  ]) as [D1Result<Trip>, D1Result<Leg>];

  const years = new Set<string>();
  if (year && year !== 'unknown') years.add(year);
  function inRange({ date }: { date: string }) {
    const key = date.slice(0, 4) || 'unknown';
    if (date) years.add(key);
    return !year || key === year;
  }
  const trips = (tripRows.results ?? []).map(t => ({ ...t, date: tripDate(t) })).filter(inRange);
  const flights = (flightRows.results ?? []).map(f => ({ ...f, date: flightDate(f) })).filter(inRange);
  return {
    years: [...years].sort().reverse(),
    trips, flights,
    drafts: trips.filter(t => t.draft).length,
    days: trips.reduce((n, t) => n + t.days, 0),
    events: trips.reduce((n, t) => n + t.events, 0),
    monthly: flights.filter(f => f.date.length === 7).length,
    undated: flights.filter(f => !f.date).length,
    distance: totals(flights.map(f => f.distance_km)),
    duration: totals(flights.map(f => f.duration_minutes)),
    airports: ranking(flights.flatMap(f => [f.from_airport, f.to_airport])),
    routes: ranking(flights.map(f => [f.from_airport, f.to_airport].sort().join(' ↔ '))),
  };
}
