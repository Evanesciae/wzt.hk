import assert from 'node:assert/strict';

// Called with the disposable navigation-test database and authenticated client.
export async function testTripImport({ db, write }) {
  const post = body => write('/api/admin/trip-import', body);
  const plan = {
    id: 'Imported-Trip', title: '两日草稿', destination: '台中', summary: '周末旅行',
    startDate: '2026-01-01', endDate: '2026-01-02', draft: false, status: 'archived',
    days: [
      { date: '2026-01-01', city: '台中', title: '第一天', events: [
        { type: 'meal', title: '午饭', time: '12:30', note: '步行前往', placeName: '第二市场' },
        { type: 'place', title: '散步' },
      ] },
      { date: '2026-01-02', city: '台中', events: [{ type: 'transit', title: '返程' }] },
    ],
  };
  for (const fields of [
    { id: ' GENERATE ' }, { id: 'Flights!' }, { days: [] }, { days: [plan.days[0], plan.days[0]] },
    { startDate: '2026-02-31' }, { endDate: '2026-01-01' },
    { days: [{ ...plan.days[0], events: [{ title: '无效活动', type: 'unknown' }] }] },
    { days: [{ ...plan.days[0], events: Array(300).fill({ title: '活动', type: 'place' }) }, plan.days[1]] },
  ]) assert.equal((await post({ ...plan, ...fields })).status, 422);
  assert.equal((await post({ ...plan, summary: 'x'.repeat(100_001) })).status, 413);
  // Force a database failure in the final INSERT, after the trip and dates.
  await db.prepare(`CREATE TRIGGER fail_trip_import BEFORE INSERT ON travel_events
    WHEN NEW.day_id='rollback-trip/2026-01-02' BEGIN SELECT RAISE(ABORT,'test failure'); END`).run();
  assert.equal((await post({ ...plan, id: 'rollback-trip' })).status, 500);
  assert.equal(await db.prepare("SELECT COUNT(*) FROM trips WHERE id='rollback-trip'").first('COUNT(*)'), 0);
  assert.equal(await db.prepare("SELECT COUNT(*) FROM trip_days WHERE trip_id='rollback-trip'").first('COUNT(*)'), 0);
  const result = await post(plan);
  assert.equal(result.status, 201);
  assert.deepEqual(await result.json(), { ok: true, id: 'imported-trip', draft: true });
  const repeated = await post({ ...plan, id: 'imported-trip', title: '不覆盖初次写入' });
  assert.equal(repeated.status, 409);
  assert.equal((await repeated.json()).error, 'TRIP_EXISTS');
  assert.deepEqual(await db.prepare("SELECT draft,status,title FROM trips WHERE id='imported-trip'").first(),
    { draft: 1, status: 'planning', title: '两日草稿' });
  const { results } = await db.prepare(`SELECT d.sort_order AS day,e.sort_order AS position,e.title,
    e.note,e.time,e.time_source FROM trip_days d JOIN travel_events e ON e.day_id=d.id
    WHERE d.trip_id='imported-trip' ORDER BY d.sort_order,e.sort_order`).all();
  assert.deepEqual(results.map(e => [e.day, e.position, e.title]), [[0, 0, '午饭'], [0, 1, '散步'], [1, 0, '返程']]);
  assert.match(results[0].note, /步行前往.*第二市场/s);
  assert.equal(results[0].time, '12:30');
  assert.equal(results[0].time_source, 'manual');
  assert.equal(results[1].time_source, 'photo');
}
