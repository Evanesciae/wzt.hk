// Called by test-study.mjs with disposable local D1, R2 and generated credentials.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

export async function testRunner({ db, call, key, courseId }) {
  const path = '/api/ntu-runner';
  const headers = { authorization: 'Bearer ' + key };
  const get = (query = '') => call(path + query, { headers });
  const post = async (action, data = {}, status = 200) => {
    const r = await call(path, {
      method: 'POST', headers: { ...headers, 'content-type': 'application/json' },
      body: JSON.stringify({ action, ...data }),
    });
    assert.equal(r.status, status, action);
    assert.ok(r.headers.get('cache-control')?.includes('no-store'));
    return r.json();
  };

  for (const query of ['', '?offset=0', '?file=unknown']) {
    const r = await call(path + query);
    assert.equal(r.status, 401);
    assert.ok(r.headers.get('cache-control')?.includes('no-store'));
  }
  assert.equal((await call(path, { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + randomUUID() } })).status, 401);
  assert.equal((await get('?offset=-1')).status, 400);
  assert.equal((await get('?offset=100001')).status, 400);
  await post('unknown', {}, 400);
  await post('source', { payload: 'x'.repeat(700_000) }, 413);

  const config = async () => {
    const r = await get();
    assert.equal(r.status, 200);
    assert.ok(r.headers.get('cache-control').includes('no-store'));
    return r.json();
  };
  const idle = await config();
  assert.ok(idle.ready && !idle.enabled && !idle.cookie && !idle.glmKey);
  await db.prepare('UPDATE study_settings SET sync_requested=1 WHERE id=1').run();
  const requested = await config();
  assert.ok(requested.enabled && requested.syncRequested && requested.cookie && !requested.glmKey);

  const { runId } = await post('begin');
  assert.ok(runId);
  assert.ok(!(await post('begin')).runId);
  await post('ping', { runId });
  await post('ping', { runId: randomUUID() }, 400);
  const source = {
    course_id: courseId, kind: 'file', title: '讲义', filename: 'lecture.txt',
    remote_id: randomUUID(), remote_modified: new Date().toISOString(),
  };
  await post('source', { runId, source: { ...source, course_id: 'unselected' } }, 400);
  const { id } = await post('source', { runId, source });
  assert.ok(id);
  const upload = async (run, text, status = 200) => {
    const r = await call(path, {
      method: 'POST', body: text,
      headers: { ...headers, 'content-type': 'application/octet-stream', 'x-source-id': id, 'x-run-id': run },
    });
    assert.equal(r.status, status, 'runner upload');
    return r.json();
  };
  await db.prepare('UPDATE study_settings SET enabled=1,auto_analyze=1 WHERE id=1').run();
  const active = await config();
  assert.ok(active.enabled && active.autoAnalyze && active.cookie && active.glmKey);
  const first = await upload(runId, 'study baseline');
  assert.ok(first.versionId);
  assert.ok(!(await post('claim')).job);
  const manifest = await (await get('?offset=0')).json();
  assert.ok(manifest.sources.some(s => s.id === id && s.version_id === first.versionId));
  await post('finish', { runId, completedCourses: [courseId, 'unselected'] });
  assert.ok((await config()).baselineCourses.includes(courseId));
  await post('finish', { runId, error: true }, 400);
  assert.equal(await db.prepare("SELECT 1 FROM ntu_delivery WHERE id LIKE 'study-health:%'").first(), null);
  await post('ping', { runId }, 400);
  await upload(runId, 'late', 400);

  const next = await post('begin');
  const saved = await upload(next.runId, 'new content');
  assert.ok(saved.versionId && saved.versionId !== first.versionId);
  await post('finish', { runId: next.runId, completedCourses: [courseId] });
  const file = await get('?file=' + saved.versionId);
  assert.equal(file.status, 200);
  assert.ok(file.headers.get('cache-control')?.includes('no-store'));
  assert.equal(await file.text(), 'new content');

  const { job } = await post('claim');
  assert.ok(job && job.source_id === id && job.version_id === saved.versionId);
  assert.ok(!(await post('claim')).job);
  const lease = { jobId: job.id, leaseToken: job.lease_token };
  await post('heartbeat', lease);
  await post('heartbeat', { ...lease, leaseToken: randomUUID() }, 400);
  await db.prepare('UPDATE automation_jobs SET lease_until=0 WHERE id=?').bind(job.id).run();
  const renewed = (await post('claim')).job;
  assert.ok(renewed?.id === job.id && renewed.lease_token !== lease.leaseToken);
  await post('complete', { ...lease, note: 'late' }, 400);
  const result = { jobId: job.id, leaseToken: renewed.lease_token, note: 'analysis result' };
  await post('complete', result);
  await post('complete', result, 400);
  assert.equal(await db.prepare('SELECT content FROM study_notes WHERE source_id=?').bind(id).first('content'), result.note);
  assert.equal(await db.prepare('SELECT count(*) FROM study_attempts WHERE source_id=?').bind(id).first('count(*)'), 1);

  const expired = await post('begin');
  await db.prepare('UPDATE automation_runs SET lease_until=0 WHERE id=?').bind(expired.runId).run();
  await post('finish', { runId: expired.runId }, 400);
  const retry = await post('begin');
  assert.ok(retry.runId);
  await post('finish', { runId: retry.runId, error: true });
  assert.equal(await db.prepare('SELECT status FROM automation_runs WHERE id=?').bind(expired.runId).first('status'), 'interrupted');
  assert.ok(await db.prepare("SELECT 1 FROM ntu_delivery WHERE id LIKE 'study-health:%'").first());
}
