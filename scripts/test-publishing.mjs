import assert from 'node:assert/strict';

export async function testPublishing({ mf, db, visit, html, admin, write }) {
  for (const path of ['/admin/kb/missing', '/admin/travel/missing']) await visit(path, 404, admin);
  for (const path of ['/travel/draft/', '/kb/draft/', '/flights/missing/', '/nothing-here/']) await visit(path, 404);
  for (const path of ['/admin/travel/draft', '/admin/kb/draft']) {
    assert.doesNotMatch(await html(path, admin), /查看公开页面/);
  }

  const note = { id: 'fresh', title: '新笔记', category: 'editing', summary: '摘要',
    strict: true, featured: true, tags: ['test'], body: '正文 ![测试](/kb-media/test.png)' };
  const trip = { id: 'fresh', title: '新行程', destination: '香港', status: 'planning', datesTbd: true,
    featured: true, pendingItems: ['内部待办'], body: '行程正文' };
  for (const [type, data] of [['kb', note], ['trips', trip]]) {
    const route = '/api/admin/' + type;
    const url = (type === 'kb' ? '/kb/' : '/travel/') + data.id + '/';
    assert.equal((await write(route, data)).status, 201);
    await visit(url, 404);
    const patch = body => write(route + '/' + data.id, body, 'PATCH');
    assert.equal((await patch({ draft: 'false' })).status, 422);
    assert.equal((await patch({ title: data.title + '修订' })).status, 200);
    await visit(url, 404);
    const table = type === 'kb' ? 'kb_notes' : 'trips';
    const row = await db.prepare(`SELECT * FROM ${table} WHERE id='fresh'`).first();
    assert.equal(row.draft, 1);
    assert.equal(row.featured, 1);
    assert.equal(row.body, data.body);
    if (type === 'kb') {
      assert.equal(row.strict, 1);
      assert.equal(row.tags, '["test"]');
      await visit('/kb-media/test.png', 404);
      await visit('/_image?href=%2Fkb-media%2Ftest.png&f=webp', 404);
    } else assert.equal(row.pending_items, '["内部待办"]');
    assert.equal((await patch({ draft: false })).status, 200);
    const published = await html(url);
    assert.ok(published.includes(data.title + '修订'));
    assert.ok(!published.includes('内部待办'));
    if (type === 'kb') await visit('/kb-media/test.png');
    assert.equal((await patch({ draft: true })).status, 200);
    await visit(url, 404);
    if (type === 'kb') await visit('/kb-media/test.png', 404);
  }
  assert.equal((await write('/api/admin/trips', { ...trip, id: ' Flights!' })).status, 422);
  assert.equal((await write('/api/admin/trips', { ...trip, id: ' Generate!' })).status, 422);

  const bucket = await mf.getR2Bucket('MEDIA');
  const photo = async (id, original, variant, key) => {
    await db.prepare(`INSERT INTO travel_photos(id,event_id,original_path,variants,alt,created_at)
      VALUES (?,'draft-stop',?,?,'图','2024-03-27')`)
      .bind(id,original,JSON.stringify([{width:320,height:200,path:variant}])).run();
    await bucket.put(key + variant, 'variant');
  };
  await photo('old','old.jpeg','old-320.webp','public/');
  await photo('new','uploads-v2/new.jpeg','uploads-v2/new-320.webp','private/photos/variants/');
  await bucket.put('originals/old.jpeg','source');
  await bucket.put('private/photos/originals/uploads-v2/new.jpeg','source');
  await bucket.put('public/unregistered.jpg','unregistered');
  await bucket.put('private/study/file.jpg','study');
  const paths = ['/media/old-320.webp', '/media/uploads-v2/new-320.webp'];
  for (const path of paths) {
    await visit(path,404);
    assert.equal(await (await visit(path,200,admin)).text(),'variant');
  }
  await visit('/recovered-media/old-320.webp',404);
  const publish = draft => write('/api/admin/trips/draft', {draft}, 'PATCH');
  assert.equal((await publish(false)).status,200);
  for (const path of paths) assert.equal(await (await visit(path)).text(),'variant');
  await visit('/recovered-media/old-320.webp');
  await visit('/_image?href=%2Frecovered-media%2Fold-320.webp&f=webp',404);
  await visit('https://meme.wzt.hk/media/old-320.webp',404);
  for (const path of ['private/study/file.jpg','unregistered.jpg','old.jpeg','old.jpeg?width=120',
    'uploads-v2/new.jpeg?width=120','uploads-v2/new-320.webp?width=4097']) await visit('/media/'+path,404);
  assert.equal((await publish(true)).status,200);
  for (const path of paths) await visit(path,404);
  await visit('/recovered-media/old-320.webp',404);
  assert.doesNotMatch(await html('/flights/sample-flight/'), /座位机密|航班机密/);
  assert.doesNotMatch(await html('/flights/'), /座位机密|航班机密/);
}
