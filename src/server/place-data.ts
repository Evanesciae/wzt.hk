// Read the source tables even before the optional relation tables exist.
export interface PlaceRef {
  kind: 'trip' | 'flight' | 'event' | 'saved';
  id: string;
  title: string;
  tripId?: string;
  tripTitle?: string;
  role: 'destination' | 'from' | 'to' | 'visit' | 'saved';
  date?: string;
  draft?: boolean;
  photos?: number;
}
export interface Place {
  key: string;
  kind: 'destination' | 'airport' | 'event' | 'saved';
  name: string;
  city: string;
  detail: string;
  refs: PlaceRef[];
}

export async function loadPlaces(db: D1Database): Promise<Place[]> {
  type Trip = { id: string; title: string; destination: string; draft: number; start_date: string; dates_tbd: number };
  type Stop = { id: string; title: string; type: string; trip_id: string; date: string; city: string;
    lat: number | null; lng: number | null; address: string | null; origin: string | null; arrival: string | null; photos: number };
  type Airport = { code: string; name: string; city: string; country: string };
  type Flight = { id: string; date: string; date_precision: string; flight_number: string; trip_id: string | null;
    from_airport: string; to_airport: string };
  type Saved = { id: string; name: string; city: string; district: string | null; type: string; draft: number };
  const [trips, stops, airports, flights, saved] = await db.batch([
    db.prepare('SELECT id,title,destination,draft,start_date,dates_tbd FROM trips ORDER BY start_date DESC'),
    db.prepare(`SELECT e.id,e.title,e.type,d.trip_id,d.date,d.city,e.location_lat lat,e.location_lng lng,
      e.location_address address,
      CASE WHEN json_valid(e.data) THEN json_extract(e.data,'$.from') END origin,
      CASE WHEN json_valid(e.data) THEN json_extract(e.data,'$.to') END arrival,
      (SELECT count(*) FROM travel_photos p WHERE p.event_id=e.id) photos
      FROM travel_events e JOIN trip_days d ON d.id=e.day_id
      WHERE e.type IN ('place','stay','meal','transit') OR e.location_address IS NOT NULL
      ORDER BY d.date DESC,d.sort_order,e.sort_order`),
    db.prepare('SELECT code,name,city,country FROM airports'),
    db.prepare('SELECT id,date,date_precision,flight_number,trip_id,from_airport,to_airport FROM flights ORDER BY date DESC'),
    db.prepare('SELECT id,name,city,district,type,draft FROM city_places'),
  ]) as [D1Result<Trip>, D1Result<Stop>, D1Result<Airport>, D1Result<Flight>, D1Result<Saved>];
  const places = new Map<string, Place>();
  const byTrip = new Map((trips.results ?? []).map(t => [t.id, t]));
  function add(key: string, kind: Place['kind'], name: string, city = '', detail = '', ref?: PlaceRef) {
    if (!name.trim()) return;
    const place = places.get(key) ?? { key, kind, name: name.trim(), city, detail, refs: [] as PlaceRef[] };
    if (ref) place.refs.push(ref);
    places.set(key, place);
  }
  for (const t of trips.results ?? []) {
    add('destination:' + t.destination.trim(), 'destination', t.destination, '', '', {
      kind: 'trip', role: 'destination', id: t.id, title: t.title, draft: !!t.draft,
      date: t.dates_tbd ? '' : t.start_date,
    });
  }
  for (const e of stops.results ?? []) {
    const t = byTrip.get(e.trip_id);
    if (!t) continue;
    const point = e.lat != null && e.lng != null && (e.lat || e.lng) ? [e.lat, e.lng] : null;
    function stop(name: string | null, role: PlaceRef['role']) {
      if (typeof name !== 'string' || !name.trim() || !t) return;
      // Only group exact matches. Never infer an arrival city from the departure point.
      const city = role === 'to' ? '' : e.city || t.destination;
      const address = role === 'to' ? '' : e.address?.trim() || '';
      const coordinates = role === 'to' ? null : point;
      const identity = [city, name.trim(), coordinates, address, city || coordinates || address ? '' : e.id];
      add('event:' + JSON.stringify(identity), 'event', name, city, address || coordinates?.join(', ') || '', {
        kind: 'event', id: e.id, title: e.title, tripId: t.id, tripTitle: t.title, role,
        draft: !!t.draft, date: t.dates_tbd ? '' : e.date, photos: e.photos,
      });
    }
    if (e.type === 'transit') {
      stop(e.origin || e.address, 'from');
      stop(e.arrival, 'to');
    } else stop(e.type === 'note' ? e.address : e.title, 'visit');
  }
  for (const a of airports.results ?? []) add('airport:' + a.code, 'airport', a.code + ' · ' + a.name, a.city, a.country);
  for (const f of flights.results ?? []) {
    const t = f.trip_id ? byTrip.get(f.trip_id) : undefined;
    for (const role of ['from', 'to'] as const) {
      const code = role === 'from' ? f.from_airport : f.to_airport;
      places.get('airport:' + code)?.refs.push({
        kind: 'flight', id: f.id, role, tripId: t?.id, tripTitle: t?.title,
        title: [f.flight_number, f.from_airport + ' → ' + f.to_airport].filter(Boolean).join(' · '),
        date: f.date_precision === 'unknown' ? '日期不详' : f.date.slice(0, f.date_precision === 'month' ? 7 : 10),
      });
    }
  }
  for (const p of saved.results ?? []) {
    add('saved:' + p.id, 'saved', p.name, p.city, p.district || '', {
      kind: 'saved', id: p.id, role: 'saved', title: p.type, draft: !!p.draft,
    });
  }
  const collator = new Intl.Collator('zh-CN');
  return [...places.values()].sort((a,b) => b.refs.length - a.refs.length || collator.compare(a.name, b.name));
}
