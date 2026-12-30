import { hash, iso, NTU_ORIGIN, NtuError, type NtuEnv } from '../ntu/core';
import { settings } from '../ntu/service';
import { config, enqueue, now, PROCESSOR, readBytes, saveVersion } from './service';

type Input = Record<string, unknown>;
const LEASE_MS = 15 * 60_000;
const PAGE_SIZE = 100;

export async function runnerConfig(env: NtuEnv) {
  const [study, ntu, browser, last, baseline] = await Promise.all([
    config(env), settings(env, true),
    env.DB.prepare('SELECT user_agent FROM ntu_browser WHERE id=1 AND enabled=1').first<{ user_agent: string }>(),
    env.DB.prepare("SELECT * FROM automation_runs WHERE workflow='ntu-sync' ORDER BY started_at DESC LIMIT 1").first(),
    env.DB.prepare('SELECT course_id FROM study_course_state').all<{ course_id: string }>(),
  ]);
  const enabled = !!study.enabled || !!study.sync_requested;
  return {
    userAgent: browser?.user_agent || undefined,
    enabled,
    syncRequested: !!study.sync_requested,
    ready: !!ntu.secrets.cookie && ntu.config.courseIds.length > 0,
    autoAnalyze: !!study.enabled && !!study.auto_analyze,
    intervalMinutes: study.interval_minutes,
    model: study.model || ntu.config.model,
    courseIds: ntu.config.courseIds,
    cookie: enabled ? ntu.secrets.cookie : null,
    glmKey: study.enabled ? ntu.secrets.glmKey : null,
    last,
    baselineCourses: (baseline.results ?? []).map((r) => r.course_id),
    processorVersion: PROCESSOR,
  };
}

export async function manifest(env: NtuEnv, offset: number) {
  const ntu = await settings(env);
  const { results = [] } = await env.DB.prepare(`SELECT s.id,s.course_id,s.kind,s.remote_id,s.remote_modified,
      s.filename,s.version_id,s.status,v.size,v.sha256
    FROM study_sources s LEFT JOIN study_versions v ON v.id=s.version_id
    ORDER BY s.id LIMIT ? OFFSET ?`).bind(PAGE_SIZE, offset).all<{ course_id: string }>();
  return {
    sources: results.filter((s) => ntu.config.courseIds.includes(s.course_id)),
    nextOffset: results.length === PAGE_SIZE ? offset + PAGE_SIZE : null,
  };
}

export async function beginRun(env: NtuEnv) {
  const time = Date.now();
  const id = crypto.randomUUID();
  // Expire abandoned runs and acquire the workflow in a single transaction.
  const [, started] = await env.DB.batch([
    env.DB.prepare(`UPDATE automation_runs SET status='interrupted',finished_at=?,error='服务器任务中断，等待下一轮恢复'
      WHERE workflow='ntu-sync' AND status='running' AND lease_until<=?`).bind(now(), time),
    env.DB.prepare(`INSERT INTO automation_runs(id,workflow,status,started_at,lease_until)
      SELECT ?,'ntu-sync','running',?,? WHERE NOT EXISTS
      (SELECT 1 FROM automation_runs WHERE workflow='ntu-sync' AND status='running')`).bind(id, now(), time + LEASE_MS),
    env.DB.prepare(`UPDATE study_settings SET sync_requested=0 WHERE id=1 AND EXISTS
      (SELECT 1 FROM automation_runs WHERE id=?)`).bind(id),
  ]);
  return { runId: started.meta.changes ? id : null };
}

export async function liveRun(env: NtuEnv, id: unknown) {
  const time = Date.now();
  if (typeof id !== 'string' || !(await env.DB.prepare(`UPDATE automation_runs SET lease_until=?
    WHERE id=? AND workflow='ntu-sync' AND status='running' AND lease_until>?`)
    .bind(time + LEASE_MS, id, time).run()).meta.changes) throw new NtuError('同步任务已过期。');
}

export async function finishRun(env: NtuEnv, input: Input) {
  const { runId } = input;
  if (typeof runId !== 'string') throw new NtuError('同步任务已过期。');
  const ntu = await settings(env);
  const completed = Array.isArray(input.completedCourses) ? input.completedCourses : [];
  const courses = ntu.config.courseIds.filter((id) => completed.includes(id));
  const failed = !!input.error || input.status === 'failed' || input.ok === false;
  const error = failed ? '学校资料同步失败，请检查学校连接和文件同步进程。' : null;
  const summary = `已同步 ${courses.length} 门课程。`;
  const stamp = now();
  // Every side effect is conditional on the same live lease in one transaction.
  const time = Date.now();
  const active = "id=? AND workflow='ntu-sync' AND status='running' AND lease_until>?";
  const statements = courses.map((id) => env.DB.prepare(`
    INSERT OR IGNORE INTO study_course_state(course_id,baseline_at)
    SELECT ?,? FROM automation_runs WHERE ${active}`).bind(id, stamp, runId, time));
  if (error) {
    statements.push(env.DB.prepare(`INSERT OR IGNORE INTO ntu_delivery(id,category,text,created_at)
      SELECT ?,'health',?,? FROM automation_runs WHERE ${active}`)
      .bind(`study-health:${stamp.slice(0, 10)}`, `${error}\nhttps://wzt.hk/admin/study`, stamp, runId, time));
  }
  statements.push(env.DB.prepare(`UPDATE automation_runs SET status=?,finished_at=?,lease_until=0,summary=?,error=?
    WHERE ${active}`).bind(failed ? 'failed' : 'done', stamp, summary, error, runId, time));
  const result = await env.DB.batch(statements);
  if (!result[statements.length - 1].meta.changes) throw new NtuError('同步任务已过期。');
}

function text(input: unknown, length: number, required = false) {
  if (input == null && !required) return '';
  if (typeof input !== 'string' || input.length > length || (required && !input.trim())) {
    throw new NtuError('课件资料格式不正确。');
  }
  return input.trim();
}

function schoolURL(raw: unknown) {
  if (!raw) return '';
  const url = new URL(text(raw, 2_048), NTU_ORIGIN);
  if (url.origin !== NTU_ORIGIN || url.username || url.password) throw new NtuError('课件链接无效。');
  // Keep only the original course link, never transient download parameters.
  return url.origin + url.pathname;
}

export async function upsertSource(env: NtuEnv, input: Input) {
  await liveRun(env, input.runId);
  const source = input.source as Input;
  if (!source || typeof source !== 'object') throw new NtuError('缺少资料。');
  const course = text(source.course_id, 100, true);
  const ntu = await settings(env);
  if (!ntu.config.courseIds.includes(course)) throw new NtuError('课程已取消关注。');
  const remote = text(source.remote_id ?? source.id, 300, true);
  const kind = text(source.kind, 40, true);
  const title = text(source.title, 500, true);
  const filename = text(source.filename, 255);
  if (/[\r\n/\\]/.test(filename)) throw new NtuError('文件名不正确。');
  const id = await hash(JSON.stringify([course, kind, remote]));
  const result = await env.DB.prepare(`
    INSERT INTO study_sources(id,course_id,kind,title,source_url,description,due_at,filename,
      remote_id,remote_modified,status,updated_at)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(id) DO UPDATE SET title=excluded.title,source_url=excluded.source_url,
      description=excluded.description,due_at=excluded.due_at,filename=excluded.filename,
      remote_modified=excluded.remote_modified,updated_at=excluded.updated_at
    WHERE study_sources.course_id=excluded.course_id AND study_sources.remote_id=excluded.remote_id
    RETURNING version_id`)
    .bind(id, course, kind, title, schoolURL(source.source_url), text(source.description, 100_000),
      iso(source.due_at), filename, remote, text(source.remote_modified, 100),
      filename ? 'pending' : 'metadata', now()).first<{ version_id: string | null }>();
  if (!result) throw new NtuError('课件信息冲突。');
  return { id, versionId: result.version_id };
}

export async function upload(env: NtuEnv, request: Request) {
  const runId = request.headers.get('x-run-id');
  const id = request.headers.get('x-source-id');
  await liveRun(env, runId);
  if (!id) throw new NtuError('缺少文件编号。');
  const [source, ntu, study] = await Promise.all([
    env.DB.prepare('SELECT course_id,kind,filename FROM study_sources WHERE id=?').bind(id)
      .first<{ course_id: string; kind: string; filename: string }>(),
    settings(env), config(env),
  ]);
  if (!source || !ntu.config.courseIds.includes(source.course_id)) throw new NtuError('课件不存在或课程已取消关注。');
  const filename = text(source.filename, 255, true);
  const bytes = await readBytes(request);
  await liveRun(env, runId);
  const versionId = await saveVersion(env, id, filename, bytes);
  if (study.auto_analyze && source.kind !== 'assignment' && /\.(pdf|pptx|txt|md)$/i.test(filename) && ntu.configured.glmKey) {
    const baseline = await env.DB.prepare('SELECT 1 FROM study_course_state WHERE course_id=?').bind(source.course_id).first();
    if (baseline) await enqueue(env, id);
  }
  return { id, versionId };
}

export async function claim(env: NtuEnv) {
  const ntu = await settings(env);
  if (!ntu.configured.glmKey || !ntu.config.courseIds.length) return { job: null };
  const time = Date.now();
  await env.DB.prepare(`UPDATE automation_jobs SET status=CASE WHEN attempts>=3 THEN 'failed' ELSE 'pending' END,
      lease_token=NULL,lease_until=0,error='分析任务已过期',updated_at=?
    WHERE status='running' AND lease_until<=?`).bind(now(), time).run();
  // Claim atomically. A late heartbeat from a previous attempt cannot extend this lease.
  const job = await env.DB.prepare(`UPDATE automation_jobs SET status='running',lease_token=?,lease_until=?,
      attempts=attempts+1,updated_at=?,error=NULL
    WHERE id=(
      SELECT j.id FROM automation_jobs j JOIN study_sources s ON s.id=j.source_id
      WHERE j.status='pending' AND j.available_at<=?
        AND s.course_id IN (SELECT value FROM json_each(?))
      ORDER BY j.created_at,j.id LIMIT 1
    ) RETURNING id,source_id,version_id,model,processor_version,attempts,lease_token,lease_until`)
    .bind(crypto.randomUUID(), time + LEASE_MS, now(), time, JSON.stringify(ntu.config.courseIds)).first();
  return { job };
}

export async function complete(env: NtuEnv, input: Input) {
  const id = text(input.jobId, 100, true);
  const lease = text(input.leaseToken, 100, true);
  const time = Date.now();
  const active = "id=? AND status='running' AND lease_token=? AND lease_until>?";
  const stale = new NtuError('分析任务已过期。');
  if (input.action === 'heartbeat') {
    const renewed = await env.DB.prepare(`UPDATE automation_jobs SET lease_until=?,updated_at=? WHERE ${active}`)
      .bind(time + LEASE_MS, now(), id, lease, time).run();
    if (!renewed.meta.changes) throw stale;
    return;
  }

  const stamp = now();
  const failed = !!input.error || input.ok === false || input.status === 'failed';
  const error = failed ? '文件分析失败。' : null;
  const statements = [];
  if (!failed) {
    const note = text(input.note, 600_000, true);
    statements.push(env.DB.prepare(`INSERT INTO study_notes(id,source_id,version_id,model,processor_version,content,created_at)
      SELECT id,source_id,version_id,model,processor_version,?,? FROM automation_jobs WHERE ${active}
      ON CONFLICT(id) DO UPDATE SET content=excluded.content,created_at=excluded.created_at`)
      .bind(note, stamp, id, lease, time));
  }
  statements.push(
    env.DB.prepare(`INSERT INTO study_attempts(id,source_id,job_id,status,error,created_at)
      SELECT ?,source_id,id,?,?,? FROM automation_jobs WHERE ${active}`)
      .bind(crypto.randomUUID(), failed ? 'failed' : 'done', error, stamp, id, lease, time),
    env.DB.prepare(`UPDATE automation_jobs SET status=CASE WHEN ?=0 THEN 'done' WHEN attempts>=3 THEN 'failed' ELSE 'pending' END,
        available_at=?,lease_until=0,lease_token=NULL,error=?,updated_at=? WHERE ${active}`)
      .bind(Number(failed), failed ? time + 60_000 : 0, error, stamp, id, lease, time),
  );
  if (!(await env.DB.batch(statements))[0].meta.changes) throw stale;
}
