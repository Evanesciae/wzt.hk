// Run against the built Worker with no persistent bindings or external requests.
import assert from 'node:assert/strict';
import { pbkdf2Sync, randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { FormData, Miniflare, Response } from 'miniflare';
import { testRunner } from './test-runner.mjs';
import { testStudyUi } from './test-study-ui.mjs';
import { testTravelApi } from './test-travel-api.mjs';

const origin = 'https://example.test';
const path = '/api/admin/study';
const random = () => randomBytes(32).toString('base64url');
const password = random(), salt = randomBytes(16), key = random();
const config = JSON.parse(await readFile('dist/server/wrangler.json', 'utf8'));
let outbound = 0;
const mf = new Miniflare({
  modules: true, modulesRoot: 'dist/server', scriptPath: 'dist/server/' + config.main,
  compatibilityDate: config.compatibility_date, compatibilityFlags: config.compatibility_flags,
  cf: false, d1Databases: ['DB'], r2Buckets: ['MEDIA'], kvNamespaces: ['SESSION'],
  bindings: {
    DISABLE_ADMIN_AUTH: 'true',
    ADMIN_PASSWORD_HASH: ['pbkdf2-sha256', 100_000, salt.toString('base64url'),
      pbkdf2Sync(password, salt, 100_000, 32, 'sha256').toString('base64url')].join('$'),
    NTU_ENCRYPTION_KEY: randomBytes(32).toString('base64'),
    NTU_RUNNER_TOKEN: key,
  },
  outboundService: () => { outbound++; return new Response(null, { status: 502 }); },
  serviceBindings: { ASSETS: () => new Response(null, { status: 404 }) },
});

try {
  const db = await mf.getD1Database('DB');
  async function migrate(name) {
    const sql = await readFile('migrations/' + name + '.sql', 'utf8');
    const statements = sql.replace(/^--.*$/gm, '').split(';').map(s => s.trim()).filter(Boolean);
    await db.batch(statements.map(s => db.prepare(s)));
  }
  for (const name of ['0001_initial', '0016_ntu', '0017_study']) await migrate(name);

  const call = (url, options = {}) => mf.dispatchFetch(origin + url, { redirect: 'manual', ...options });
  const json = (body, auth = {}) => ({
    method: 'POST', headers: { origin, 'Content-Type': 'application/json', ...auth }, body: JSON.stringify(body),
  });
  for (const url of ['/admin/places', '/admin/search', '/admin/tasks', '/admin/stats', '/api/admin/tasks', '/api/admin/trip-import', '/admin/study', '/admin/study/settings', '/admin/study/example', path, path + '/upload',
    path + '/files/example', path + '/calendar/example']) {
    const response = await call(url);
    assert.equal(response.status, url.startsWith('/admin/') ? 302 : 401, url);
    assert.ok(response.headers.get('cache-control')?.includes('no-store'));
    if (response.status === 302) assert.equal((await call(response.headers.get('location'))).status, 200);
  }
  const login = await call('/api/admin/login', json({ username: 'admin', password }));
  assert.equal(login.status, 200);
  const session = { cookie: login.headers.get('set-cookie').split(';')[0] };
  const headers = { ...session, 'x-csrf-token': (await login.json()).csrfToken };
  const get = async (url, status = 200) => {
    const r = await call(url, { headers: session });
    assert.equal(r.status, status, url);
    assert.ok(r.headers.get('cache-control')?.includes('no-store'), url);
    return r;
  };
  const post = async (action, params = {}, status = 200) => {
    const r = await call(path, json({ action, ...params }, headers));
    assert.equal(r.status, status, action);
    return r.json();
  };
  assert.equal((await call(path, json({ action: 'sync' }, session))).status, 403);
  assert.equal((await call(path, json({ action: 'sync' }, { ...headers, origin: 'https://other.test' }))).status, 403);
  assert.equal((await call(path + '/upload', { method: 'POST', headers: session })).status, 403);
  await get('/api/ntu-runner', 401);
  await get('/admin/study');
  await get('/admin/study/settings');
  await get('/admin/study/unknown', 404);
  await get('/admin/study?course=unknown', 404);
  await get(path + '/files/unknown', 404);
  await post('sync', {}, 400);
  await post('save', { enabled: true, intervalMinutes: 30, model: '', autoAnalyze: false }, 400);
  const { id: local } = await post('course', { name: '本地课' });
  const { id: folderId } = await post('folder', { courseId: local, name: '第一周' });
  const { id: other } = await post('course', { name: '第二门课' });
  await post('folder', { courseId: other, parentId: folderId, name: '跨课程' }, 400);
  const courseURL = '/admin/study?course=' + encodeURIComponent(local) + '&folder=' + folderId;
  await get('/admin/study?course=' + encodeURIComponent(other) + '&folder=' + folderId, 404);
  const form = new FormData();
  form.append('courseId', local);
  form.append('folderId', folderId);
  form.append('file', new File(['study sample'], '测试.txt'));
  const upload = await call(path + '/upload', { method: 'POST', headers: { ...headers, origin }, body: form });
  const { id, versionId, error } = await upload.json();
  assert.equal(upload.status, 200, error || 'admin upload');
  assert.ok((await (await get(courseURL)).text()).includes('测试.txt'));
  assert.ok((await (await get('/admin/study/' + id)).text()).includes(versionId));
  const file = await get(path + '/files/' + versionId);
  assert.match(file.headers.get('content-disposition'), /^attachment/);
  assert.equal(await file.text(), 'study sample');
  const runnerFile = await call('/api/ntu-runner?file=' + versionId, {
    headers: { authorization: 'Bearer ' + key },
  });
  assert.equal(runnerFile.status, 404, 'Local-only files are not available to the school runner');
  const bucket = await mf.getR2Bucket('MEDIA');
  assert.equal((await bucket.list({ prefix: 'private/study/' })).objects.length, 1);
  await get(path + '/calendar/' + id, 404);
  await post('move', { id, folderId: null });
  assert.ok(!(await (await get(courseURL)).text()).includes('测试.txt'));
  await post('analyze', { id }, 400);

  const courseId = '_42_1';
  await db.prepare('INSERT INTO ntu_courses(id,name,code,updated_at) VALUES(?,?,?,?)')
    .bind(courseId, '学校课程', 'A101', new Date().toISOString()).run();
  const ntu = await (await get('/api/admin/ntu')).json();
  assert.deepEqual(ntu.courses.map(c => c.id), [courseId]);
  const school = random(), glm = random();
  const save = await call('/api/admin/ntu', json({ action: 'save', revision: ntu.revision,
    config: { ...ntu.config, courseIds: [courseId] }, secrets: { cookie: school, glmKey: glm } }, headers));
  assert.equal(save.status, 200);
  await testRunner({ db, call, key, courseId });
  await testStudyUi({ db, get, courseId });
  await post('save', { enabled: true, intervalMinutes: 120, model: '', autoAnalyze: true });
  await post('sync');
  await migrate('0017_study');
  const dashboard = await (await get(path)).json();
  assert.equal(dashboard.config.interval_minutes, 120);
  assert.ok(dashboard.config.sync_requested && dashboard.runs.length);
  for (const url of [path, '/admin/study', '/admin/study/settings']) {
    const text = await (await get(url)).text();
    assert.ok(![key, school, glm].some(v => text.includes(v)));
  }
  const source = await db.prepare('SELECT source_id FROM study_notes LIMIT 1').first('source_id');
  assert.ok((await (await get('/admin/study/' + source)).text()).includes('analysis result'));
  await db.prepare('UPDATE study_sources SET title=?,due_at=? WHERE id=?')
    .bind('作业,一\nX-EXTRA:abc', '2027-02-03T12:00:00+08:00', source).run();
  const calendar = await get(path + '/calendar/' + source);
  const ics = await calendar.text();
  assert.ok(ics.includes('DTSTART:20270203T040000Z') && !ics.includes('\nX-EXTRA:'));
  await testTravelApi({ db, call, headers });
  assert.equal(outbound, 0);
  console.log('Study, runner and travel API checks passed with temporary D1 and R2.');
} finally {
  await mf.dispose();
}
