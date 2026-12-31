// Run after npm run build. The Worker only sees disposable local bindings and mocked HTTP responses.
import assert from 'node:assert/strict';
import { pbkdf2Sync, randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { Miniflare, Response } from 'miniflare';

const origin = 'https://example.test';
const api = '/api/admin/ntu';
const browser = api + '/browser';
const agent = '/api/ntu-browser';
const random = () => randomBytes(32).toString('base64url');
const password = random(), salt = randomBytes(16);
const school = 'expires:' + random();
const agentKey = random();
const courseId = '_123_1';
const due = new Date(Date.now() + 3_600_000).toISOString();
let title = 'Quiz', removed = false, badPage = false;
let windows = 0, unexpected = 0;

function schoolApi(request) {
  const url = new URL(request.url);
  if (url.origin === 'https://ntulearn.ntu.edu.sg' && request.headers.get('cookie') === 'BbRouter=' + school) {
    const prefix = '/learn/api/public/v1';
    switch (url.pathname) {
      case prefix + '/users/me': return Response.json({});
      case prefix + '/users/me/courses':
        return Response.json({ results: [
          { courseId, availability: { available: 'Yes' } },
          { courseId: 'hidden', availability: { available: 'No' } },
        ] });
      case prefix + '/courses/' + courseId: return Response.json({ name: '课程 A', courseId: 'A101' });
      case prefix + '/courses/' + courseId + '/announcements':
        if (badPage) return Response.json({ results: [], paging: { nextPage: 'https://other.test/learn/api/public/v1' } });
        if (url.searchParams.has('offset')) return Response.json({ results: [{ id: 'a', title, body: '<p>Room 1</p>' }] });
        return Response.json({ results: [], paging: { nextPage: url.pathname + '?offset=1' } });
      case prefix + '/calendars/items': {
        const start = Date.parse(url.searchParams.get('since'));
        const end = Date.parse(url.searchParams.get('until'));
        if (end > start && end - start <= 28 * 86_400_000 && url.searchParams.get('courseId') === courseId) {
          windows++;
          return Response.json({ results: removed ? [] : [{ id: 'b', title: 'Deadline', start: due }] });
        }
      }
    }
  }
  unexpected++;
  return new Response(null, { status: 502 });
}

const config = JSON.parse(await readFile('dist/server/wrangler.json', 'utf8'));
const mf = new Miniflare({
  modules: true, modulesRoot: 'dist/server', scriptPath: 'dist/server/' + config.main,
  compatibilityDate: config.compatibility_date, compatibilityFlags: config.compatibility_flags,
  cf: false, d1Databases: ['DB'], r2Buckets: ['MEDIA'], kvNamespaces: ['SESSION'],
  bindings: {
    DISABLE_ADMIN_AUTH: 'true', // The NTU routes must enforce login even in this mode.
    ADMIN_PASSWORD_HASH: ['pbkdf2-sha256', 100_000, salt.toString('base64url'),
      pbkdf2Sync(password, salt, 100_000, 32, 'sha256').toString('base64url')].join('$'),
    NTU_ENCRYPTION_KEY: randomBytes(32).toString('base64'),
    NTU_BROWSER_TOKEN: agentKey,
  },
  outboundService: schoolApi,
  serviceBindings: { ASSETS: () => new Response(null, { status: 404 }) },
});

try {
  const db = await mf.getD1Database('DB');
  async function migrate(name) {
    const sql = await readFile('migrations/' + name + '.sql', 'utf8');
    const statements = sql.replace(/^--.*$/gm, '').split(';').map(s => s.trim()).filter(Boolean);
    await db.batch(statements.map(s => db.prepare(s)));
  }
  await migrate('0001_initial');
  await migrate('0015_deliverables');
  await migrate('0016_ntu');
  const call = (path, options = {}) => mf.dispatchFetch(origin + path, { redirect: 'manual', ...options });
  const json = (body, headers = {}) => ({
    method: 'POST', headers: { origin, 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body),
  });
  for (const path of ['/admin/ntu', '/admin/ntu/browser', api, browser, agent]) {
    const r = await call(path);
    assert.equal(r.status, path.startsWith('/admin/') ? 302 : 401, path);
    assert.ok(r.headers.get('cache-control')?.includes('no-store'));
    if (r.status === 302) assert.equal((await call(r.headers.get('location'))).status, 200);
  }
  const login = await call('/api/admin/login', json({ username: 'admin', password }));
  assert.equal(login.status, 200);
  const session = { cookie: login.headers.get('set-cookie').split(';')[0] };
  const headers = { ...session, 'x-csrf-token': (await login.json()).csrfToken };
  const machine = { ...headers, authorization: 'Bearer ' + agentKey };
  const get = (path) => call(path, { headers: session });
  const post = async (path, body, status = 200, auth = headers) => {
    const r = await call(path, json(body, auth));
    assert.equal(r.status, status, path + ' ' + body.action);
    return r.json();
  };
  await post(api, { action: 'sync' }, 403, session);
  await post(browser, { action: 'start' }, 403, { ...headers, origin: 'https://other.test' });
  await post(api, { action: 'x'.repeat(30_000) }, 413);
  assert.equal((await get(agent)).status, 401);
  assert.equal((await call(agent, { headers: { authorization: machine.authorization } })).status, 401);
  for (const path of ['/admin/ntu', '/admin/ntu/browser']) {
    assert.equal((await get(path)).status, 200, path);
  }
  const ledger = await (await get('/admin/ledger?category=课程')).text();
  assert.ok(ledger.includes('href="/admin/ntu#settings"') && /<option value="课程" selected/.test(ledger));

  const { sessionId } = await post(browser, { action: 'start' });
  const command = { type: 'text', text: random() };
  await post(browser, { action: 'input', sessionId, command });
  const stored = await db.prepare('SELECT payload FROM ntu_browser_commands').first('payload');
  assert.ok(stored && !stored.includes(command.text));
  const tick = async () => (await call(agent, { headers: machine })).json();
  assert.ok((await tick()).command?.text === command.text);
  assert.equal((await tick()).command, null);
  const report = { sessionId, revision: 0, status: 'connected', cookie: school, userAgent: 'test' };
  await post(agent, report, 200, machine);
  await post(agent, report, 400, machine);
  const upload = (body) => call(agent, {
    method: 'POST', body,
    headers: { ...machine, origin, 'content-type': 'image/jpeg', 'x-browser-session': sessionId },
  });
  const oversized = new Uint8Array(600_001);
  oversized.set([255, 216, 255]);
  assert.equal((await upload(oversized)).status, 400);
  const image = await upload(new Uint8Array([255, 216, 255, 217]));
  assert.equal(image.status, 200, (await image.json()).error);
  const framePath = browser + '?frame=' + sessionId;
  const frame = await get(framePath);
  assert.equal(frame.status, 200);
  assert.ok(frame.headers.get('cache-control').includes('no-store'));
  assert.equal((await frame.arrayBuffer()).byteLength, 4);
  await post(browser, { action: 'pause', sessionId });
  assert.equal((await get(framePath)).status, 410);
  assert.equal((await (await mf.getR2Bucket('MEDIA')).list()).objects.length, 0);
  await migrate('0016_ntu');
  const encrypted = await db.prepare('SELECT secrets FROM ntu_settings').first('secrets');
  assert.ok(encrypted && !encrypted.includes(school));
  const overview = async () => {
    const result = await (await get(api)).json();
    assert.ok(!JSON.stringify(result).includes(school) && !('secrets' in result));
    return result;
  };
  assert.equal((await overview()).revision, 1);
  await post(api, { action: 'courses' });
  assert.equal((await overview()).courses.length, 1);
  const save = { action: 'school-save', revision: 1, courseIds: [courseId], interval: 30, enabled: true };
  await post(api, save);
  await post(api, save, 400);
  const worker = await mf.getWorker();
  await worker.scheduled();
  let data = await overview();
  assert.equal(data.counts.total, 2);
  assert.equal(data.items.find(i => i.kind === 'announcement').body, 'Room 1');
  assert.equal(data.delivery[0].count, 1); // Baseline suppresses old announcements, keeps the upcoming reminder.
  assert.equal(windows, 5);
  await worker.scheduled();
  assert.equal(windows, 5);
  const id = data.items.find(i => i.kind === 'announcement').id;
  await post(api, { action: 'read', id });
  await post(api, { action: 'sync' });
  assert.equal((await overview()).counts.unread, 1);
  badPage = true;
  await post(api, { action: 'sync' });
  data = await overview();
  assert.ok(data.state.error?.includes('分页'));
  assert.equal(data.state.lock_until, 0);
  assert.equal(data.counts.upcoming, 1);
  badPage = false;
  title = 'Quiz rescheduled';
  removed = true;
  await post(api, { action: 'sync' });
  data = await overview();
  assert.equal(data.state.error, null);
  assert.equal(data.counts.unread, 2);
  assert.equal(data.counts.upcoming, 0);
  assert.equal(data.delivery.find(r => r.status === 'pending').count, 1);
  const html = await (await get('/admin/ntu')).text();
  assert.ok(html.includes(title) && html.includes('/admin/ledger?category=') && !html.includes(school));
  assert.equal(unexpected, 0);
  console.log('NTU local Worker checks passed');
} finally {
  await mf.dispose();
}
