import { hash, NtuError, type NtuEnv } from '../ntu/core';
import { reply } from '../ntu/http';
import { settings } from '../ntu/service';

export const PROCESSOR = 'study-v1';
export const MAX_FILE = 25 * 1024 * 1024;
export const now = () => new Date().toISOString();

interface StudySettings {
  enabled: number;
  auto_analyze: number;
  sync_requested: number;
  interval_minutes: number;
  model: string;
}

export async function config(env: NtuEnv) {
  const row = await env.DB.prepare(`SELECT enabled,auto_analyze,sync_requested,interval_minutes,model
    FROM study_settings WHERE id=1`).first<StudySettings>();
  if (!row) throw new NtuError('课程资料尚未初始化。');
  return row;
}

export async function requestSync(env: NtuEnv) {
  const ntu = await settings(env);
  if (!ntu.configured.cookie || !ntu.config.courseIds.length) {
    throw new NtuError('请先连接学校账号并选择课程。本机学校登录不会自动传给服务器。');
  }
  const running = await env.DB.prepare("SELECT id FROM automation_runs WHERE workflow='ntu-sync' AND status='running' AND lease_until>?")
    .bind(Date.now()).first();
  if (running) return { message: '已有文件同步正在执行，请稍后查看结果。' };
  await env.DB.prepare('UPDATE study_settings SET sync_requested=? WHERE id=1 AND sync_requested=0').bind(Date.now()).run();
  return { message: '已提交文件同步，等待服务器进程领取。' };
}

export async function saveConfig(env: NtuEnv, input: Record<string, unknown>) {
  const { enabled, autoAnalyze, intervalMinutes, model } = input;
  if (typeof enabled !== 'boolean' || typeof autoAnalyze !== 'boolean' || typeof intervalMinutes !== 'number'
    || ![30, 60, 120].includes(intervalMinutes) || typeof model !== 'string'
    || (model && !/^glm-[a-zA-Z0-9.-]{1,60}$/.test(model))) throw new NtuError('文件同步设置不正确。');
  const ntu = await settings(env);
  if (enabled && (!ntu.configured.cookie || !ntu.config.courseIds.length)) throw new NtuError('请先连接学校账号并选择课程。');
  if (autoAnalyze && !ntu.configured.glmKey) throw new NtuError('自动分析需要先配置智谱通用 API Key。');
  await env.DB.prepare('UPDATE study_settings SET enabled=?,auto_analyze=?,interval_minutes=?,model=? WHERE id=1')
    .bind(Number(enabled), Number(autoAnalyze), intervalMinutes, model).run();
  return { message: '文件同步设置已保存。' };
}

export async function enqueue(env: NtuEnv, sourceId: string) {
  const [study, ntu, source] = await Promise.all([
    config(env), settings(env),
    env.DB.prepare('SELECT course_id,version_id,filename FROM study_sources WHERE id=?')
      .bind(sourceId).first<{ course_id: string; version_id: string | null; filename: string }>(),
  ]);
  if (!source?.version_id) throw new NtuError('请先保存文件。');
  if (!ntu.config.courseIds.includes(source.course_id)) throw new NtuError('只能分析已选学校课程的文件。');
  if (!/\.(pdf|pptx|txt|md)$/i.test(source.filename)) throw new NtuError('仅支持 PDF、PPTX、TXT 和 Markdown。');
  if (!ntu.configured.glmKey) throw new NtuError('请先配置智谱通用 API Key。');
  const model = study.model || ntu.config.model;
  const id = await hash(`${source.version_id}:${PROCESSOR}:${model}`);
  const stamp = now();
  const result = await env.DB.prepare(`INSERT INTO automation_jobs(id,source_id,version_id,processor_version,model,created_at,updated_at)
    VALUES(?,?,?,?,?,?,?)
    ON CONFLICT(id) DO UPDATE SET status='pending',attempts=0,available_at=0,lease_until=0,
      lease_token=NULL,error=NULL,updated_at=excluded.updated_at
    WHERE automation_jobs.status='failed'`).bind(id, sourceId, source.version_id, PROCESSOR, model, stamp, stamp).run();
  return { id, message: result.meta.changes ? '已加入分析队列。' : '该版本已提交过分析。' };
}

// Limit both chunked and fixed-length bodies before buffering file data.
export function limitedBody(request: Request, limit: number) {
  if (!request.body) throw new NtuError('缺少文件。');
  const tooLarge = new NtuError('上传文件不能超过 25 MiB。');
  if (Number(request.headers.get('content-length')) > limit) throw tooLarge;
  let size = 0;
  return request.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      size += chunk.byteLength;
      if (size > limit) throw tooLarge;
      controller.enqueue(chunk);
    },
  }));
}

export async function readBytes(request: Request) {
  return new Response(limitedBody(request, MAX_FILE)).arrayBuffer();
}

export async function saveVersion(env: NtuEnv, sourceId: string, filename: string, bytes: ArrayBuffer) {
  if (!bytes.byteLength || bytes.byteLength > MAX_FILE) throw new NtuError('文件大小应在 1 字节至 25 MiB 之间。');
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  const sha256 = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
  const id = await hash(`${sourceId}:${sha256}`);
  const key = `private/study/${id}`;
  const stamp = now();
  await env.MEDIA.put(key, bytes, { sha256: digest });
  await env.DB.batch([
    env.DB.prepare(`INSERT OR IGNORE INTO study_versions(id,source_id,filename,size,sha256,r2_key,created_at)
      VALUES(?,?,?,?,?,?,?)`).bind(id, sourceId, filename, bytes.byteLength, sha256, key, stamp),
    env.DB.prepare("UPDATE study_sources SET version_id=?,filename=?,status='saved',updated_at=? WHERE id=?")
      .bind(id, filename, stamp, sourceId),
  ]);
  return id;
}

export async function fileResponse(env: NtuEnv, versionId: string, caller: 'admin' | 'runner') {
  const file = await env.DB.prepare(`SELECT v.filename,v.r2_key,s.course_id FROM study_versions v
    JOIN study_sources s ON s.id=v.source_id WHERE v.id=?`)
    .bind(versionId).first<{ filename: string; r2_key: string; course_id: string }>();
  // The exact production scope is unknown. Match the runner's course manifest.
  if (file && caller === 'runner' && !(await settings(env)).config.courseIds.includes(file.course_id)) {
    return reply({ error: '文件不存在。' }, 404);
  }
  const object = file?.r2_key.startsWith('private/study/') ? await env.MEDIA.get(file.r2_key) : null;
  if (!file || !object) return reply({ error: '文件不存在。' }, 404);
  return new Response(object.body, { headers: {
    'Content-Type': 'application/octet-stream',
    'Content-Disposition': "attachment; filename*=UTF-8''" + encodeURIComponent(file.filename).replace(/'/g, '%27'),
    'Content-Length': String(object.size),
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'private, no-store',
    'CDN-Cache-Control': 'no-store',
    'Cloudflare-CDN-Cache-Control': 'no-store',
  } });
}
