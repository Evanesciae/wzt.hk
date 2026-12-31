import assert from 'node:assert/strict';

export async function testFeatures({ html, visit, admin, write, redirect, search }) {
  const year = '/admin/stats?year=2024';
  await redirect(year, '/admin/login?next=' + encodeURIComponent(year));
  const stats = await html(year, admin);
  for (const expected of ['旅行统计', '/flights/sample-flight/', '/admin/travel/test-trip',
    '2,500 km', '3 小时 30 分', '仅知月份']) assert.ok(stats.includes(expected), expected);
  const unknown = await html('/admin/stats?year=unknown', admin);
  assert.match(unknown, /ABC → DEF/);
  assert.doesNotMatch(unknown, /sample-flight/);
  await visit('/admin/stats?year=none', 404, admin);
  assert.match(await html('/admin/stats?year=1990', admin), /这个范围没有行程或航班/);

  const topics = await html('/topics/');
  assert.match(topics, /href="\/topics\/\?tag=ai"/);
  assert.doesNotMatch(topics, /私有主题/);
  const ai = await html('/topics/?tag=ＡＩ');
  assert.match(ai, /有 1 篇笔记/);
  assert.match(ai, /相关主题/);
  assert.match(ai, /视频测试笔记/);
  assert.match(ai, /C%2B%2B/i);
  await visit('/topics/?tag=私有主题',404);

  await redirect('/admin/tasks', '/admin/login?next=%2Fadmin%2Ftasks');
  const path = '/api/admin/tasks';
  const requestId = crypto.randomUUID();
  const body = { requestId, title: '私有任务标题', category: '旅行', executor: 'Muse', goal: '确认目标',
    instructions: '整理文档', status: '已交付' };
  await visit(path,401,{ method:'POST',headers:{ origin:'https://example.test' } });
  await visit(path,403,{ method:'POST',headers:{ ...admin.headers, origin:'https://example.test' } });
  for (const patch of [{goal:''}, {requestId:'bad'}, {executor:'bad'}, {instructions:'a'.repeat(10001)}]) {
    assert.equal((await write(path,{ ...body,...patch })).status,422);
  }
  const first = await write(path,body);
  assert.equal(first.status,201);
  assert.deepEqual(await first.json(),{id:requestId,status:'进行中'});
  assert.equal((await write(path,body)).status,200);
  assert.equal((await write(path,{ ...body, goal:'不同' })).status,409);
  assert.match(await html('/admin/tasks',admin), /私有任务标题/);
  assert.match(await html('/admin/search?q=私有任务标题',admin), new RegExp(requestId));
  assert.deepEqual(await search('私有任务标题',admin),[]);
  const record = '/api/admin/ledger/' + requestId;
  const { deliverable } = await (await visit(record,200,admin)).json();
  assert.equal(deliverable.content_md, '整理文档');
  assert.equal((await write(record, { ...deliverable, status:'已交付', summary:'完成' },'PATCH')).status,200);
  assert.equal((await write(path,body)).status,409);
  assert.doesNotMatch(await html('/admin/tasks',admin), /私有任务标题/);
  assert.match(await html('/admin/ledger/' + requestId, admin), /已交付/);
}
