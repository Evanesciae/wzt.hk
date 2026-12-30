import { NtuError, type NtuEnv } from '../ntu/core';
import { config, enqueue, limitedBody, MAX_FILE, now, requestSync, saveConfig, saveVersion } from './service';

function field(value: unknown, length = 100) {
  if (typeof value !== 'string' || !value.trim() || value.length > length || /[\r\n\0]/.test(value)) {
    throw new NtuError('请检查提交的名称或编号。');
  }
  return value.trim();
}

async function location(env: NtuEnv, courseId: string, folder: unknown) {
  if (!await env.DB.prepare('SELECT id FROM ntu_courses WHERE id=?').bind(courseId).first()) {
    throw new NtuError('课程不存在。');
  }
  if (folder == null || folder === '') return null;
  const id = field(folder);
  if (!await env.DB.prepare('SELECT id FROM study_folders WHERE course_id=? AND id=?').bind(courseId, id).first()) {
    throw new NtuError('当前课程中没有这个文件夹。');
  }
  return id;
}

interface StudyRun {
  id: string;
  status: string;
  started_at: string;
  finished_at: string | null;
  summary: string | null;
  error: string | null;
}

export async function dashboard(env: NtuEnv) {
  const [study, runs] = await Promise.all([
    config(env),
    env.DB.prepare(`SELECT id,status,started_at,finished_at,summary,error FROM automation_runs
      WHERE workflow='ntu-sync' ORDER BY started_at DESC LIMIT 10`).all<StudyRun>(),
  ]);
  return { config: study, runs: runs.results ?? [] };
}

export async function manage(env: NtuEnv, body: Record<string, unknown>) {
  switch (body.action) {
    case 'save': return saveConfig(env, body);
    case 'sync': return requestSync(env);
    case 'analyze': return enqueue(env, field(body.id));
    case 'course': {
      const id = 'local:' + crypto.randomUUID();
      await env.DB.prepare("INSERT INTO ntu_courses(id,name,code,updated_at) VALUES(?,?,'',?)")
        .bind(id, field(body.name), now()).run();
      return { id, message: '已创建课程。' };
    }
    case 'folder': {
      const course = field(body.courseId);
      const parent = await location(env, course, body.parentId);
      const id = crypto.randomUUID();
      await env.DB.prepare('INSERT INTO study_folders(id,course_id,parent_id,name,created_at) VALUES(?,?,?,?,?)')
        .bind(id, course, parent, field(body.name), now()).run();
      return { id, message: '已创建文件夹。' };
    }
    case 'move': {
      const id = field(body.id);
      const source = await env.DB.prepare('SELECT course_id FROM study_sources WHERE id=?')
        .bind(id).first<{ course_id: string }>();
      if (!source) throw new NtuError('资料不存在。');
      const folder = await location(env, source.course_id, body.folderId);
      await env.DB.prepare('UPDATE study_sources SET folder_id=?,updated_at=? WHERE id=?')
        .bind(folder, now(), id).run();
      return { id, message: '已移动资料。' };
    }
    default: throw new NtuError('未知操作。');
  }
}

export async function uploadFile(env: NtuEnv, request: Request) {
  const type = request.headers.get('content-type');
  if (!type?.startsWith('multipart/form-data;')) throw new NtuError('请选择文件。');
  const form = await new Response(limitedBody(request, MAX_FILE + 64 * 1024), {
    headers: { 'Content-Type': type },
  }).formData();
  const file = form.get('file');
  if (!file || typeof file === 'string' || !file.size || file.size > MAX_FILE) {
    throw new NtuError('请选择非空文件，大小不能超过 25 MiB。');
  }
  const name = field(file.name, 255);
  if (/[\\/]/.test(name)) throw new NtuError('文件名无效。');
  const course = field(form.get('courseId'));
  const folder = await location(env, course, form.get('folderId'));
  const id = crypto.randomUUID();
  await env.DB.prepare(`INSERT INTO study_sources(id,course_id,folder_id,kind,title,filename,updated_at)
    VALUES(?,?,?,'upload',?,?,?)`).bind(id, course, folder, name, name, now()).run();
  try {
    const versionId = await saveVersion(env, id, name, await file.arrayBuffer());
    return { id, versionId, message: '文件已保存。' };
  } catch (error) {
    await env.DB.prepare('DELETE FROM study_sources WHERE id=? AND version_id IS NULL').bind(id).run();
    throw error;
  }
}
