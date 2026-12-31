import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { flightTime, hasCoordinates } from '../src/lib/flight-data.ts';

export async function testFlightForm({ db, write }) {
  // Exercise the same calendar arithmetic used by the unbundled form.
  const source = await readFile('src/pages/admin/flights.astro', 'utf8');
  const dateTime = runInNewContext(source.match(/const dateTime = [\s\S]*?\n  };/)[0] + '\ndateTime');
  const tz = process.env.TZ;
  try {
    process.env.TZ = 'Asia/Hong_Kong';
    assert.equal(dateTime('2024-02-29', '12:45'), '2024-02-29T12:45:00');
    assert.equal(dateTime('2024-02-29', '12:45', 1), '2024-03-01T12:45:00');
    assert.equal(dateTime('2024-03-01', '12:45', -1), '2024-02-29T12:45:00');
    assert.equal(dateTime('2024-03-01', '12:45', 0, '2024-03-01T12:45:33+08:00'), '2024-03-01T12:45:33+08:00');
  } finally {
    if (tz === undefined) delete process.env.TZ;
    else process.env.TZ = tz;
  }

  const airport = { code: 'ABC', name: '机场', city: '城市', lat: 0, lng: 110, timezone: 'Asia/Shanghai' };
  const destination = { ...airport, code: 'DEF', lat: 33, lng: 140, timezone: 'Asia/Tokyo' };
  const save = data => write('/api/admin/flights', data);
  const saveAirport = data => write('/api/admin/airports', data);
  assert.equal(hasCoordinates(airport), true);
  assert.equal(hasCoordinates({ lat: 0, lng: 0 }), false);
  for (const invalid of [{ lat: 91 }, { lng: null }, { timezone: 'Invalid/Zone' }, { code: 'AB' }]) {
    assert.equal((await saveAirport({ ...airport, ...invalid })).status, 422);
  }
  for (const record of [airport, destination]) assert.equal((await saveAirport(record)).status, 201);
  const flight = {
    flightNumber: 'T 123', date: '2024-02-29', fromAirport: { code: 'abc', lat: 0, lng: 0 }, toAirport: { code: 'DEF' },
    scheduledDeparture: '2024-02-29T23:30:00', scheduledArrival: '2024-03-01T04:00:00',
  };
  assert.equal(flightTime({ ...flight, datePrecision: 'day' }, flight.scheduledArrival), '04:00 (+1天)');
  for (const invalid of [{ date: '2025-02-29' }, { datePrecision: 'invalid' }, { scheduledArrival: '2024-03-01T24:00' }]) {
    assert.equal((await save({ ...flight, ...invalid })).status, 422);
  }
  const created = await save({ ...flight, source: 'archive', raw: { saved: 1 }, distanceKm: 2500 });
  assert.equal(created.status, 201);
  const { id } = await created.json();
  const read = id => db.prepare('SELECT * FROM flights WHERE id=?').bind(id).first();
  assert.equal((await read(id)).duration_minutes, 210);
  assert.equal((await save({ ...flight, id, note: '留在后台' })).status, 201);
  const updated = await read(id);
  assert.equal(updated.source, 'archive');
  assert.equal(updated.raw, '{"saved":1}');
  assert.equal(updated.distance_km, 2500);
  assert.equal(updated.note, '留在后台');
  assert.equal(await db.prepare("SELECT name FROM airports WHERE code='ABC'").first('name'), airport.name);
  for (const [datePrecision, date, stored] of [['month', '2024-06', '2024-06-01'], ['unknown', undefined, '']]) {
    const result = await save({ ...flight, datePrecision, date, flightNumber: '' });
    assert.equal(result.status, 201);
    const row = await read((await result.json()).id);
    assert.equal(row.date_precision, datePrecision);
    assert.equal(row.date, stored);
    assert.equal(row.scheduled_departure, null);
    assert.equal(row.duration_minutes, null);
  }
}
