import { NtuError, type NtuEnv } from './core';
import { reply } from './http';
import { seal, settings, unseal } from './service';

interface BrowserState {
  id: number;
  enabled: number;
  session_id: string;
  session_expires: number;
  frame_at: number;
  heartbeat: number;
  status: string;
  host: string;
  last_connected: number;
}

const frameKey = (session: string) => `private/ntu-browser/${session}/frame.jpg`;
const active = (state: BrowserState) => !!state.enabled && state.session_expires > Date.now();
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object';

async function browserState(env: NtuEnv) {
  const state = await env.DB.prepare(`
    SELECT id, enabled, session_id, session_expires, frame_at, heartbeat, status, host, last_connected
    FROM ntu_browser WHERE id=1
  `).first<BrowserState>();
  if (!state) throw new NtuError('学校浏览器尚未初始化。');
  return state;
}

export async function browserStatus(env: NtuEnv) {
  const state = await browserState(env);
  const configured = !!env.NTU_ENCRYPTION_KEY && (env.NTU_BROWSER_TOKEN?.length ?? 0) >= 32;
  return { ...state, configured, active: active(state), online: state.heartbeat > Date.now() - 120_000 };
}

const keys = ['Tab', 'Shift+Tab', 'Enter', 'Backspace', 'Escape', 'Control+A', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'];

function validateCommand(input: unknown) {
  if (!object(input)) throw new NtuError('操作不正确。');
  const { type, x, y, text, key } = input;
  switch (type) {
    case 'click':
      if (typeof x !== 'number' || typeof y !== 'number' || !Number.isInteger(x) || !Number.isInteger(y)
        || x < 0 || x >= 1280 || y < 0 || y >= 900) throw new NtuError('点击位置不正确。');
      return { type, x, y };
    case 'text':
      if (typeof text !== 'string' || !text.length || text.length > 2000) throw new NtuError('输入长度不正确。');
      return { type, text };
    case 'key':
      if (typeof key !== 'string' || !keys.includes(key)) throw new NtuError('按键不支持。');
      return { type, key };
    case 'scroll':
      if (y !== -600 && y !== 600) throw new NtuError('滚动距离不正确。');
      return { type, y };
    case 'home':
      return { type };
    default:
      throw new NtuError('操作不正确。');
  }
}

export async function control(env: NtuEnv, body: unknown) {
  if (!object(body)) throw new NtuError('操作不正确。');
  const { DB, MEDIA } = env;
  const state = await browserState(env);
  const sid = state.session_id;
  if (body.action === 'start') {
    const sessionId = crypto.randomUUID();
    await DB.batch([
      DB.prepare(`UPDATE ntu_browser SET enabled=1, session_id=?, session_expires=?,
        frame_at=0, status='starting', host='' WHERE id=1`).bind(sessionId, Date.now() + 20 * 60_000),
      DB.prepare('DELETE FROM ntu_browser_commands'),
    ]);
    if (sid) await MEDIA.delete(frameKey(sid));
    return { sessionId };
  }
  if (body.action === 'end' || body.action === 'pause') {
    if (body.sessionId !== sid) throw new NtuError('登录窗口已变化，请刷新页面。');
    // Closing the interactive window leaves background maintenance running.
    const enabled = body.action === 'pause' ? 0 : state.enabled;
    await DB.batch([
      DB.prepare(`UPDATE ntu_browser SET session_expires=0, frame_at=0, enabled=?,
        status=CASE WHEN ?=0 THEN 'paused' ELSE status END WHERE id=1 AND session_id=?`)
        .bind(enabled, enabled, sid),
      DB.prepare('DELETE FROM ntu_browser_commands WHERE session_id=?').bind(sid),
    ]);
    if (sid) await MEDIA.delete(frameKey(sid));
    return { ok: true };
  }
  if (body.action !== 'input' || !active(state) || body.sessionId !== sid) {
    throw new NtuError('登录窗口已结束，请重新打开。');
  }
  const command = validateCommand(body.command);
  const id = crypto.randomUUID();
  const payload = await seal(env, `browser:${sid}:${id}`, JSON.stringify(command));
  const now = Date.now();
  const result = await DB.prepare(`
    INSERT INTO ntu_browser_commands(id, session_id, payload, expires, created)
    SELECT ?, ?, ?, ?, ?
    WHERE EXISTS (SELECT 1 FROM ntu_browser WHERE id=1 AND enabled=1 AND session_id=? AND session_expires>?)
      AND (SELECT count(*) FROM ntu_browser_commands WHERE expires>?)<8
  `).bind(id, sid, payload, now + 45_000, now, sid, now, now).run();
  if (!result.meta.changes) throw new NtuError('请等待前一个操作完成，或重新打开登录窗口。');
  return { ok: true };
}

export async function tick(env: NtuEnv) {
  const { DB } = env;
  const now = Date.now();
  await DB.batch([
    DB.prepare('UPDATE ntu_browser SET heartbeat=? WHERE id=1').bind(now),
    DB.prepare(`DELETE FROM ntu_browser_commands WHERE expires<=?
      OR session_id!=(SELECT session_id FROM ntu_browser WHERE id=1)`).bind(now),
  ]);
  const state = await browserState(env);
  const sid = state.session_id;
  let command = null;
  if (active(state)) {
    // Delete and return one command atomically so two polls cannot replay input.
    const next = await DB.prepare(`
      DELETE FROM ntu_browser_commands WHERE id=(
        SELECT id FROM ntu_browser_commands WHERE session_id=? AND expires>?
        ORDER BY created, id LIMIT 1
      ) RETURNING id, payload
    `).bind(sid, Date.now()).first<{ id: string; payload: string }>();
    if (next) command = JSON.parse(await unseal(env, `browser:${sid}:${next.id}`, next.payload));
  } else if (state.frame_at) {
    await env.MEDIA.delete(frameKey(sid));
    await DB.prepare('UPDATE ntu_browser SET frame_at=0 WHERE id=1 AND session_id=?').bind(sid).run();
  }
  const { revision } = await settings(env);
  return { enabled: !!state.enabled, sessionId: sid, interactive: active(state), command, revision };
}

export async function report(env: NtuEnv, body: unknown) {
  const state = await browserState(env);
  const sid = state.session_id;
  if (!object(body) || !state.enabled || sid !== body.sessionId) throw new NtuError('浏览器连接已停止或更新。');
  const { status, host, userAgent, cookie, revision } = body;
  if (typeof status !== 'string' || !['connected', 'needs_login', 'starting', 'error'].includes(status)) {
    throw new NtuError('状态不正确。');
  }
  if (cookie !== undefined) {
    if (typeof userAgent !== 'string' || userAgent.length > 512 || /[\r\n]/.test(userAgent)) {
      throw new NtuError('浏览器信息不正确。');
    }
    if (status !== 'connected' || typeof cookie !== 'string' || !cookie.startsWith('expires:')
      || cookie.length > 8000 || /[;\s]/.test(cookie) || !Number.isInteger(revision)) {
      throw new NtuError('登录凭据格式不正确。');
    }
    const current = await settings(env, true);
    if (current.revision !== revision) throw new NtuError('设置已变化，稍后重试。');
    if (current.secrets.cookie !== cookie) {
      const encrypted = await seal(env, 'cookie', cookie);
      const result = await env.DB.prepare(`
        UPDATE ntu_settings SET secrets=json_set(secrets,'$.cookie',?), revision=revision+1
        WHERE id=1 AND revision=? AND EXISTS (
          SELECT 1 FROM ntu_browser WHERE id=1 AND enabled=1 AND session_id=?
        )
      `).bind(encrypted, revision, sid).run();
      if (!result.meta.changes) throw new NtuError('设置已变化，稍后重试。');
    }
    await env.DB.prepare('UPDATE ntu_browser SET user_agent=? WHERE id=1 AND enabled=1 AND session_id=?')
      .bind(userAgent, sid).run();
  }
  const hostname = typeof host === 'string' && /^[a-z0-9.-]{0,253}$/.test(host) ? host : '';
  const now = Date.now();
  await env.DB.prepare(`UPDATE ntu_browser SET status=?, host=?, heartbeat=?,
    last_connected=CASE WHEN ?='connected' THEN ? ELSE last_connected END
    WHERE id=1 AND enabled=1 AND session_id=?`).bind(status, hostname, now, status, now, sid).run();
  return { ok: true };
}

export async function putFrame(env: NtuEnv, request: Request) {
  const state = await browserState(env);
  const sid = state.session_id;
  if (!active(state) || request.headers.get('x-browser-session') !== sid) throw new NtuError('登录窗口已结束。');
  if (request.headers.get('content-type') !== 'image/jpeg') throw new NtuError('画面格式不正确。');
  const length = request.headers.get('content-length');
  // A proxy can stream the body without a declared length. Bound the bytes we
  // actually receive even when a length was supplied.
  const size = length === null ? 600_000 : Number(length);
  if (!Number.isInteger(size) || size < 3 || size > 600_000) throw new NtuError('画面大小不正确。');
  const reader = request.body?.getReader();
  if (!reader) throw new NtuError('画面为空。');
  const data = new Uint8Array(size);
  let offset = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    if (offset + value.byteLength > size) {
      await reader.cancel();
      throw new NtuError('画面过大。');
    }
    data.set(value, offset);
    offset += value.byteLength;
  }
  if ((length !== null && offset !== size) || data[0] !== 255 || data[1] !== 216 || data[2] !== 255) {
    throw new NtuError('画面格式不正确。');
  }
  await env.MEDIA.put(frameKey(sid), offset === size ? data.buffer : data.buffer.slice(0, offset), {
    httpMetadata: { contentType: 'image/jpeg', cacheControl: 'private, no-store' },
  });
  // A pause or session change may have occurred during upload.
  const now = Date.now();
  const result = await env.DB.prepare(`
    UPDATE ntu_browser SET frame_at=? WHERE id=1 AND enabled=1 AND session_id=? AND session_expires>?
  `).bind(now, sid, now).run();
  if (!result.meta.changes) await env.MEDIA.delete(frameKey(sid));
  return { ok: true };
}

export async function getFrame(env: NtuEnv, sid: string) {
  const state = await browserState(env);
  if (!active(state) || sid !== state.session_id) return reply({ error: '窗口已结束' }, 410);
  const frame = await env.MEDIA.get(frameKey(sid));
  if (!frame) return reply({ error: '正在等待画面' }, 404);
  return new Response(frame.body, {
    headers: {
      'Content-Type': 'image/jpeg',
      'Cache-Control': 'private, no-store',
      'CDN-Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
