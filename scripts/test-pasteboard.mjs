// Run immediately after WZT_DEPLOY_TARGET=pasteboard npm run build.
// No main-site tables, persistent files, credentials or network access.
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { FormData, Miniflare, Response } from 'miniflare';

const config = JSON.parse(await readFile('dist/server/wrangler.json', 'utf8'));
assert.equal(config.name, 'wzt-hk-pasteboard');
const assets = await readdir('dist/client');
assert.ok(!assets.includes('kb-media') && !assets.includes('recovered-media') && assets.includes('favicon.svg'));
const mf = new Miniflare({
  modules: true, modulesRoot: 'dist/server', scriptPath: 'dist/server/' + config.main,
  compatibilityDate: config.compatibility_date, compatibilityFlags: config.compatibility_flags,
  cf: false, d1Databases: ['DB'], r2Buckets: ['MEDIA'], kvNamespaces: ['SESSION'],
  outboundService: () => new Response(null, {status:502}),
  serviceBindings: { ASSETS: () => new Response(null, {status:404}) },
});
try {
  const db = await mf.getD1Database('DB');
  for (const name of ['0008_pasteboard','0009_pasteboard_files']) {
    const schema = await readFile('migrations/' + name + '.sql','utf8');
    await db.batch(schema.split(';').map(s=>s.trim()).filter(Boolean).map(s=>db.prepare(s)));
  }
  const origin = 'https://paste.wzt.hk';
  const call = async (path, status, init) => {
    const response = await mf.dispatchFetch(origin + path, {redirect:'manual', ...init});
    assert.equal(response.status,status,path);
    return response;
  };
  for (const path of ['/admin','/api/admin/login','/kb/','/api/search','/media/old.jpg','/topics/']) {
    await call(path,404);
  }
  for (const path of ['/','/pasteboard']) {
    const response = await call(path,200);
    assert.match(response.headers.get('cache-control'),/no-store/);
    assert.match(await response.text(),/rel="canonical" href="https:\/\/paste.wzt.hk\/"/);
  }
  const channel = 'b'.repeat(64);
  await call('/api/pasteboard',400,{method:'POST',headers:{origin,'content-type':'application/json'},body:'null'});
  const form = new FormData();
  form.append('channel', channel);
  form.append('file', new Blob(['fixture'],{type:'text/plain'}),'说明.txt');
  const { item } = await (await call('/api/pasteboard/files',201,{method:'POST',headers:{origin},body:form})).json();
  const url = '/api/pasteboard/files/' + item.id + '?channel=';
  const download = await call(url + channel,200);
  assert.match(download.headers.get('cache-control'), /no-store/);
  assert.match(download.headers.get('content-disposition'), /^attachment/);
  assert.equal(await download.text(),'fixture');
  await call(url + 'c'.repeat(64),404);
  const items = async () => (await (await call('/api/pasteboard?channel=' + channel,200)).json()).items;
  assert.equal((await items()).length,1);
  await db.prepare("UPDATE pasteboard_items SET created_at=datetime('now','-25 hours')").run();
  await call(url + channel,404);
  assert.deepEqual(await items(),[]);
  console.log('Pasteboard build, channel isolation, attachment and expiry checks passed');
} finally {
  await mf.dispose();
}
