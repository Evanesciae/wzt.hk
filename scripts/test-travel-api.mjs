import assert from 'node:assert/strict';

// Use only the disposable test Worker and D1 database supplied by the caller.
export async function testTravelApi({ db, call, headers }) {
  const list = '/api/v1/trips';
  const live = '/api/live/';
  for (const path of [list, live + 'sample', list + '/', live + 'sample/']) {
    const response = await call(path);
    assert.equal(response.status, 401, path);
    assert.match(response.headers.get('cache-control') ?? '', /no-store/);
  }
  await db.batch([
    db.prepare(`INSERT INTO trips (id,title,destination,status,start_date,end_date,summary,updated_at,draft,body)
      VALUES ('sample','Sample','Town','upcoming','2027-02-01','2027-02-02','Weekend','2027-01-01',0,'omitted'),
             ('draft','Draft','Town','planning','','','','2027-01-01',1,'')`),
    db.prepare(`INSERT INTO trip_days (id,trip_id,date,city,sort_order)
      VALUES ('day','sample','2027-02-01','Town',1)`),
    db.prepare(`INSERT INTO travel_events (id,public_id,day_id,type,title,time,note,sort_order)
      VALUES ('event','stop','day','place','Museum','10:00','omitted',1)`),
  ]);
  const get = async (path, status = 200) => {
    const response = await call(path, { headers });
    assert.equal(response.status, status, path);
    assert.match(response.headers.get('cache-control') ?? '', /no-store/);
    return response.json();
  };
  const { trips } = await get(list + '?includeDrafts=true');
  assert.deepEqual(trips.map((trip) => trip.id), ['sample']);
  assert.ok(!('body' in trips[0]));
  const { trip } = await get(live + 'sample');
  assert.deepEqual(trip, {
    ...trips[0],
    days: [{ date: '2027-02-01', city: 'Town', events: [{ type: 'place', title: 'Museum', time: '10:00' }] }],
  });
  assert.deepEqual(await get(live + 'draft', 404), await get(live + 'missing', 404));
}
