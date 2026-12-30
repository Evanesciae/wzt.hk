import assert from 'node:assert/strict';

// Called with the disposable database and authenticated GET helper in test-study.mjs.
export async function testStudyUi({ db, get, courseId }) {
  const stamp = new Date().toISOString();
  const unsafe = '<script>unsupported()</script>';
  await db.batch([
    db.prepare("INSERT INTO study_folders(id,name,course_id,created_at) VALUES ('test-parent','Week 1',?,?)")
      .bind(courseId, stamp),
    db.prepare(`INSERT INTO study_folders(id,name,course_id,parent_id,created_at)
      VALUES ('test-folder','Exercises',?,'test-parent',?)`).bind(courseId, stamp),
    ...Array.from({ length: 51 }, (_, index) => db.prepare(`INSERT INTO study_sources(
      id,course_id,folder_id,kind,title,description,due_at,updated_at)
      VALUES (?,?,'test-folder','assignment',?,?,?,?)`)
      .bind('exercise-' + index, courseId, 'Assignment ' + String(index).padStart(2, '0'), unsafe, stamp, stamp)),
  ]);

  const root = '/admin/study?course=' + encodeURIComponent(courseId);
  const path = root + '&folder=test-folder';
  await get('/admin/study?folder=test-folder', 404);
  const parent = await (await get(root + '&folder=test-parent')).text();
  assert.ok(parent.includes('Exercises') && !parent.includes('Assignment 00'));
  const first = await (await get(path)).text();
  assert.ok(first.includes('Week 1') && first.includes('Exercises') && first.includes('下一页'));
  assert.ok(first.includes('Assignment 00') && first.includes('Assignment 49') && !first.includes('Assignment 50'));
  const second = await (await get(path + '&page=1')).text();
  assert.ok(!second.includes('下一页') && second.includes('上一页'));
  assert.ok(!second.includes('Assignment 49') && second.includes('Assignment 50'));
  const detail = await (await get('/admin/study/exercise-1')).text();
  assert.ok(detail.includes('Assignment 01') && detail.includes('/api/admin/study/calendar/exercise-1'));
  assert.ok(detail.includes('unsupported()') && !detail.includes(unsafe));
}
