// Run after npm run build. This Worker uses disposable D1 and R2 with outbound requests blocked.
import { testFeatures } from './test-features.mjs';
import { testLinks } from './test-links.mjs';
import { testFlightForm } from './test-flight-form.mjs';
import { testPublishing } from './test-publishing.mjs';
import { testTripImport } from './test-trip-import.mjs';
import { importPlaces } from '../src/server/import-places.ts';
import assert from 'node:assert/strict';
import { pbkdf2Sync, randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { Miniflare, Response } from 'miniflare';

const config = JSON.parse(await readFile('dist/server/wrangler.json', 'utf8'));
assert.equal(config.name, 'wzt-hk-preview', 'Run the main site build before the navigation tests');
assert.ok(config.assets.run_worker_first.includes('/kb-media/*'));
assert.ok(config.assets.run_worker_first.includes('/recovered-media/*'));
const origin = 'https://example.test';
const password = randomBytes(24).toString('base64url');
const salt = randomBytes(16);
const mf = new Miniflare({
  modules: true, modulesRoot: 'dist/server', scriptPath: 'dist/server/' + config.main,
  compatibilityDate: config.compatibility_date, compatibilityFlags: config.compatibility_flags,
  cf: false, d1Databases: ['DB'], r2Buckets: ['MEDIA'], kvNamespaces: ['SESSION'],
  bindings: {
    APP_TIME_ZONE: 'Asia/Hong_Kong',
    ADMIN_PASSWORD_HASH: ['pbkdf2-sha256', 100_000, salt.toString('base64url'),
      pbkdf2Sync(password, salt, 100_000, 32, 'sha256').toString('base64url')].join('$'),
  },
  outboundService: () => new Response(null, { status: 502 }),
  serviceBindings: { ASSETS: request => ['/kb-media/test.png','/recovered-media/old-320.webp'].includes(new URL(request.url).pathname)
    ? new Response('test') : new Response(null, { status: 404 }) },
});

try {
  const db = await mf.getD1Database('DB');
  for (const name of ['0001_initial', '0007_enrich_city_places', '0014_memes', '0015_deliverables', '0016_ntu', '0017_study']) {
    const schema = await readFile('migrations/' + name + '.sql', 'utf8');
    const statements = schema.replace(/^--.*$/gm, '').split(';').map(s => s.trim()).filter(Boolean);
    await db.batch(statements.map(sql => db.prepare(sql)));
  }
  await db.batch([
    db.prepare(`INSERT INTO airports (code,name,city,country,lat,lng) VALUES
      ('CKG','江北','重庆','中国',29.72,106.64), ('HKG','香港','香港','中国',22.31,113.91)`),
    db.prepare(`INSERT INTO flights (id,date,flight_number,from_airport,to_airport,created_at,updated_at)
      VALUES ('sample-flight','2024-03-15','HK123','CKG','HKG','2024-03-15','2024-03-15')`),
    db.prepare(`INSERT INTO kb_notes (id,title,summary,category,created_at,updated_at,draft) VALUES
      ('test-note','视频测试笔记','镜头','ai-video','2024-03-15','2024-03-15',0),
      ('test-code','开发测试笔记','代码','development','2024-03-16','2024-03-16',0),
      ('draft','未发布笔记','草稿','ai-video','2024-03-17','2024-03-17',1)`),
    db.prepare(`INSERT INTO trips (id,title,destination,status,start_date,end_date,summary,updated_at,draft)
      VALUES ('test-trip','过去的行程','重庆','upcoming','2024-01-01','2024-01-02','','2024-01-01',0),
             ('draft','未发布行程','香港','upcoming','2099-01-01','2099-01-02','','2024-01-01',1)`),
    db.prepare(`INSERT INTO deliverables (id,title,category,executor,status,summary,created_at,updated_at)
      VALUES ('record','测试记录','课程','Muse','进行中','内容','2024-01-01','2024-01-01')`),
    db.prepare("INSERT INTO ntu_courses(id,name,code,updated_at) VALUES ('local:test','测试课程','','2024-01-01')"),
    db.prepare("INSERT INTO study_folders(id,course_id,name,created_at) VALUES ('week','local:test','第一周','2024-01-01')"),
    db.prepare(`INSERT INTO study_sources(id,course_id,folder_id,kind,title,updated_at)
      VALUES ('exercise','local:test','week','assignment','作业','2024-01-01')`),
  ]);

  const visit = async (path, status = 200, init = {}) => {
    const response = await mf.dispatchFetch(new URL(path, origin).href, { redirect: 'manual', ...init });
    assert.equal(response.status, status, path);
    assert.match(response.headers.get('cache-control') ?? '', /no-store/, path);
    return response;
  };
  const html = async (path, init) => (await visit(path, 200, init)).text();
  const redirect = async (path, target, init) => {
    assert.equal((await visit(path, 302, init)).headers.get('location'), target, path);
  };
  await redirect('https://wzt.hk/memes/?test=1', 'https://meme.wzt.hk/');
  await visit('https://wzt.hk/memes', 405, { method: 'POST', headers: { origin: 'https://wzt.hk' } });
  assert.match(await html('https://meme.wzt.hk/'), /https:\/\/wzt.hk\/admin\/memes/);
  assert.match(await html('https://paste.wzt.hk/'), /https:\/\/paste.wzt.hk\//);
  assert.match(await html('https://wzt.hk/pasteboard'), /记录各自独立/);
  for (const host of ['meme', 'paste']) {
    for (const path of ['/admin', '/api/v1/trips', '/kb/']) await visit('https://' + host + '.wzt.hk' + path, 404);
  }
  await visit('https://paste.wzt.hk/api/pasteboard', 400);
  await visit('https://meme.wzt.hk/api/pasteboard', 404);
  const study = '/admin/study?course=local%3Atest&folder=week&page=1';
  await redirect(study + '&bad=1', '/admin/login?next=' + encodeURIComponent(study));
  const login = await mf.dispatchFetch(origin + '/api/admin/login', {
    method: 'POST', headers: { origin, 'content-type': 'application/json' },
    body: JSON.stringify({ username: 'admin', password }),
  });
  assert.equal(login.status, 200);
  const admin = { headers: { cookie: login.headers.get('set-cookie').split(';')[0] } };
  const csrf = (await login.json()).csrfToken;
  const write = (path, body, method = 'POST') => mf.dispatchFetch(origin + path, {
    method, redirect: 'manual', body: JSON.stringify(body),
    headers: { ...admin.headers, origin, 'content-type': 'application/json', 'x-csrf-token': csrf },
  });
  await redirect('/admin/', '/admin', admin);
  assert.match(await html('/admin', admin), /href="\/admin\/memes"/);
  assert.match(await html('/admin/flights', admin), /\/api\/admin\/flights\/search/);
  assert.match(await html(study, admin), /第一周/);
  assert.doesNotMatch(await html('/'), /未发布行程|未发布笔记|测试记录/);
  for (const suffix of ['', '/']) {
    await redirect('/travel/flights' + suffix, '/flights/');
    await redirect('/travel/flights/sample-flight' + suffix + '?ref=test', '/flights/sample-flight/?ref=test');
    await redirect('/kb/category/ai-video' + suffix + '?cat=editing', '/kb/?cat=ai-video');
    for (const [old, target] of [
      ['/admin/travel/generate', '/admin/travel?new=ai'],
      ['/admin/ledger/record/edit', '/admin/ledger/record#edit'],
      ['/admin/house', '/admin/ledger'],
    ]) {
      await redirect(old + suffix, '/admin/login?next=' + encodeURIComponent(old));
      await redirect(old + suffix, target, admin);
      await redirect(old + suffix, target, { ...admin, method: 'HEAD' });
    }
  }
  await redirect('/admin/house?category=课程&bad=1', '/admin/ledger?category=' + encodeURIComponent('课程'), admin);
  await redirect('/admin/travel?new=ai', '/admin/login?next=' + encodeURIComponent('/admin/travel?new=ai'));
  assert.match(await html('/admin/travel?new=ai', admin), /data-gen-preview/);
  assert.match(await html('/admin/travel?new=manual', admin), /data-trip-form/);
  assert.match(await html('/admin/ledger', admin), /record#edit/);
  assert.match(await html('/admin/ledger/record', admin), /data-ledger-form/);
  await visit('/admin/ledger/unknown', 404, admin);
  await visit('/kb/category/bogus', 404);
  await visit('/kb/?cat=bogus', 404);
  const notes = await html('/kb/?cat=ai-video&q=ignored');
  assert.match(notes, /rel="canonical" href="https:\/\/wzt.hk\/kb\/\?cat=ai-video"/);
  assert.match(notes, /视频测试笔记/);
  assert.doesNotMatch(notes, /开发测试笔记|未发布笔记/);
  await html('/flights/');
  await html('/flights/sample-flight/');
  await db.batch([
    db.prepare(`INSERT INTO trip_days(id,trip_id,date,city,sort_order) VALUES
      ('trip/26','test-trip','2024-03-26','台北',0),('trip/27','test-trip','2024-03-27','台北',1),
      ('draft/day','draft','2099-01-01','另一城市',0)`),
    db.prepare(`INSERT INTO travel_events(id,public_id,day_id,type,title,location_lat,location_lng,sort_order) VALUES
      ('stop/26','stop','trip/26','place','西门町',25.0421,121.5076,0),
      ('stop/27','stop','trip/27','place','西门町',25.0421,121.5076,0),
      ('draft-stop','stop','draft/day','place','西门町',22.3,114.1,0)`),
  ]);
  await redirect('/admin/places', '/admin/login?next=%2Fadmin%2Fplaces');
  const places = await html('/admin/places?q=西门町', admin);
  assert.equal(places.match(/<strong[^>]*>西门町/g)?.length, 2);
  assert.match(places, /event-stop%2F26/);
  assert.match(places, /event-stop%2F27/);
  assert.match(places, /admin\/travel\/draft#event-draft-stop/);
  assert.match(await html('/admin/places?q=HK123', admin), /江北/);
  const schema = await readFile('migrations/0018_entities.sql', 'utf8');
  for (let i=0;i<2;i++) {
    await db.batch(schema.split(';').map(sql=>sql.trim()).filter(Boolean).map(sql => db.prepare(sql)));
  }
  await html('/admin/places', admin);
  assert.equal(await db.prepare('SELECT count(*) n FROM entities').first('n'), 0);
  const imported = await importPlaces(db);
  assert.ok(imported.entities > 0 && imported.sources > imported.entities && imported.links > 0);
  assert.equal(await db.prepare("SELECT count(*) n FROM entities WHERE kind='place' AND name='西门町'").first('n'), 2);
  assert.equal(await db.prepare("SELECT count(*) n FROM entity_links WHERE relation='visit'").first('n'), 3);
  assert.equal(await db.prepare("SELECT count(*) n FROM entity_links WHERE visibility!='private' OR status!='pending'").first('n'), 0);
  await db.prepare("UPDATE entity_links SET status='rejected' WHERE from_id='event:stop/27'").run();
  assert.deepEqual(await importPlaces(db), {entities:0,sources:0,links:0});
  assert.equal(await db.prepare("SELECT count(*) n FROM entity_links WHERE status='rejected'").first('n'), 1);
  const search = async (q, init) => (await (await visit('/api/search?q=' + encodeURIComponent(q), 200, init)).json()).items;
  await db.batch([
    db.prepare("UPDATE kb_notes SET body='正文专有词' WHERE id='test-note'"),
    db.prepare("UPDATE flights SET seat='座位机密',note='航班机密',date_precision='month'"),
    db.prepare("UPDATE deliverables SET content_md='仅后台可查' WHERE id='record'"),
  ]);
  assert.match(await html('/search/?q=正文专有词'), /href="\/kb\/test-note\/"/);
  assert.match(await html('/search/?q=西门町'), /#event-stop%2F26/);
  assert.equal((await search('西门町')).length, 2);
  assert.equal((await search('台北')).filter(x=>x.type==='行程日').length, 2);
  assert.equal((await search('ckg'))[0].href, '/flights/sample-flight/');
  assert.match((await search('ＨＫ 123'))[0].detail, /2024-03$/);
  assert.equal((await search('表情包'))[0].href, 'https://meme.wzt.hk/');
  for (const q of ['座位机密','航班机密','未发布','仅后台可查','测试课程','另一城市','%']) {
    assert.deepEqual(await search(q, admin), [], q);
  }
  await redirect('/admin/search', '/admin/login?next=%2Fadmin%2Fsearch');
  assert.match(await html('/admin/search?q=仅后台可查', admin), /href="\/admin\/ledger\/record"/);
  assert.match(await html('/admin/search?q=未发布', admin), /href="\/admin\/travel\/draft"/);
  assert.match(await html('/admin/search?q=未发布', admin), /href="\/admin\/kb\/draft"/);
  assert.match(await html('/topics/'), /还没有标签/);
  await db.prepare(`UPDATE kb_notes SET tags='["AI","ai","C++","剪辑"]' WHERE id='test-note'`).run();
  await db.prepare(`UPDATE kb_notes SET tags='["私有主题","AI"]' WHERE id='draft'`).run();
  await testLinks({origin, html, admin});
  if (process.env.WZT_PLAYWRIGHT) await (await import('./test-browser.mjs')).testBrowser({mf,origin,admin});
  await testPublishing({mf,db,visit,html,admin,write});
  await testTripImport({db,write});
  await testFlightForm({db,write});
  await testFeatures({html,visit,admin,write,redirect,search});
  await db.prepare("UPDATE kb_notes SET body='第二版正文' WHERE id='test-note'").run();
  assert.deepEqual(await search('正文专有词'), []);
  assert.equal((await search('第二版正文')).length, 1);
  await db.prepare("UPDATE kb_notes SET draft=1 WHERE id='test-note'").run();
  await db.prepare("UPDATE trips SET draft=1 WHERE id='test-trip'").run();
  await visit('/topics/?tag=ai',404);
  assert.deepEqual(await search('第二版正文'), []);
  assert.deepEqual(await search('西门町'), []);
  assert.match(await html('/admin/search?q=第二版正文', admin), /test-note/);
  console.log('Navigation, places, search, publishing, trip import, flights, topics, tasks and stats checks passed');
} finally {
  await mf.dispose();
}
