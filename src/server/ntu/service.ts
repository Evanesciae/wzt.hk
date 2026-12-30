import { env } from 'cloudflare:workers';
import {
  DAY, NtuError, defaults, hash, important, iso, plain, reminderDue, safeError, singapore, validateConfig,
  type NtuConfig, type NtuEnv,
} from './core';
import { bb, calendarItems, pages, sendTelegram, sourceURL, summarize, telegram, type BlackboardItem } from './integrations';

export const bindings = () => env as unknown as NtuEnv;
const nowISO = () => new Date().toISOString();
const secretNames = ['cookie', 'telegramToken', 'glmKey'] as const;
type Secrets = Partial<Record<typeof secretNames[number], string>>;

export interface NtuCourse {
  id: string;
  name: string;
  code: string;
  baseline: number;
  updated_at: string;
}

export interface NtuItem {
  id: string;
  course_id: string;
  kind: 'announcement' | 'calendar';
  title: string;
  body: string;
  source_url: string;
  source_date: string | null;
  due_at: string | null;
  fingerprint: string;
  important: number;
  summary: string | null;
  ai_status: 'pending' | 'done' | 'failed';
  read_at: string | null;
  updated_at: string;
}

interface SyncState {
  last_attempt: string | null;
  last_success: string | null;
  error: string | null;
  warning: string | null;
  lock_until: number;
}

interface Delivery {
  id: string;
  item_id: string | null;
  fingerprint: string | null;
  category: 'important' | 'ordinary' | 'reminder' | 'health';
  text: string;
  attempts: number;
  created_at: string;
}

async function key(e: NtuEnv) {
  if (!e.NTU_ENCRYPTION_KEY) throw new NtuError('服务器尚未配置凭据加密密钥。');
  const bytes = Uint8Array.from(atob(e.NTU_ENCRYPTION_KEY), (c) => c.charCodeAt(0));
  return crypto.subtle.importKey('raw', bytes, 'AES-GCM', false, ['encrypt', 'decrypt']);
}

// Existing rows use base64(12-byte IV || ciphertext with tag), bound to the field name.
const encoder = new TextEncoder();

export async function seal(e: NtuEnv, name: string, text: string) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const bytes = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: encoder.encode(name) }, await key(e), encoder.encode(text),
  );
  return btoa(String.fromCharCode(...iv, ...new Uint8Array(bytes)));
}

export async function unseal(e: NtuEnv, name: string, text: string) {
  const bytes = Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
  const result = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: bytes.slice(0, 12), additionalData: encoder.encode(name) }, await key(e), bytes.slice(12),
  );
  return new TextDecoder().decode(result);
}

function stored(e: NtuEnv) {
  return e.DB.prepare('SELECT config,secrets,revision FROM ntu_settings WHERE id=1')
    .first<{ config: string; secrets: string; revision: number }>();
}

export async function settings(e: NtuEnv, decrypt = false) {
  const row = await stored(e);
  const encrypted: Secrets = JSON.parse(row?.secrets ?? '{}');
  const secrets: Secrets = {};
  if (decrypt) {
    for (const name of secretNames) {
      const text = encrypted[name];
      if (text) secrets[name] = await unseal(e, name, text);
    }
  }
  return {
    config: validateConfig({ ...defaults, ...JSON.parse(row?.config ?? '{}') }),
    secrets,
    configured: { cookie: !!encrypted.cookie, telegramToken: !!encrypted.telegramToken, glmKey: !!encrypted.glmKey },
    revision: row?.revision ?? 0,
  };
}

export async function saveSettings(e: NtuEnv, input: Record<string, unknown>) {
  const config = validateConfig(input.config);
  const old = await stored(e);
  const revision = old?.revision ?? 0;
  if (input.revision !== revision) throw new NtuError('设置已在另一个窗口更新，请刷新后重试。');
  const encrypted: Secrets = JSON.parse(old?.secrets ?? '{}');
  const secrets = input.secrets as Record<string, unknown> | undefined;
  for (const name of secretNames) {
    if (Array.isArray(input.clear) && input.clear.includes(name)) delete encrypted[name];
    const value = secrets?.[name];
    if (value !== undefined && typeof value !== 'string') throw new NtuError('凭据格式不正确。');
    if (!value?.trim()) continue;
    let text = value.trim();
    if (name === 'cookie') text = text.replace(/^BbRouter=/, '');
    if (!text || text.length > 8000 || /[\r\n]/.test(text) || (name === 'cookie' && /[;\s]/.test(text))) {
      throw new NtuError('请只填写 Cookie 的值，不要粘贴整段请求头。');
    }
    if (name === 'telegramToken' && !/^\d+:[A-Za-z0-9_-]{20,}$/.test(text)) throw new NtuError('Telegram Token 格式不正确。');
    encrypted[name] = await seal(e, name, text);
  }
  if (config.enabled && (!encrypted.cookie || !config.courseIds.length)) throw new NtuError('请先填写 Cookie、读取课程并选择至少一门课程。');
  if (config.telegramEnabled && (!encrypted.telegramToken || !config.chatId)) throw new NtuError('启用推送前请填写 Telegram Token 和 Chat ID。');
  if (config.aiEnabled && !encrypted.glmKey) throw new NtuError('启用摘要前请填写智谱通用 API Key。');
  const courses = (await e.DB.prepare('SELECT id FROM ntu_courses').all<{ id: string }>()).results ?? [];
  if (config.courseIds.some((id) => !courses.some((c) => c.id === id))) throw new NtuError('课程列表已变化，请重新读取课程。');

  const values = [JSON.stringify(config), JSON.stringify(encrypted)];
  const write = old
    ? e.DB.prepare('UPDATE ntu_settings SET config=?,secrets=?,revision=revision+1 WHERE id=1 AND revision=?').bind(...values, revision)
    : e.DB.prepare('INSERT OR IGNORE INTO ntu_settings(id,config,secrets,revision) VALUES(1,?,?,1)').bind(...values);
  if (!(await write.run()).meta.changes) throw new NtuError('设置保存冲突，请刷新重试。');
  return { revision: revision + 1 };
}

export async function saveSchoolConnection(e: NtuEnv, input: Record<string, unknown>) {
  const current = await settings(e);
  return saveSettings(e, {
    revision: input.revision,
    config: {
      ...current.config,
      courseIds: input.courseIds,
      enabled: input.enabled,
      interval: input.interval,
      telegramEnabled: false,
      aiEnabled: false,
    },
    secrets: { cookie: input.cookie },
  });
}

export async function overview(e: NtuEnv) {
  const [s, state, courses, items, counts, delivery] = await Promise.all([
    settings(e),
    e.DB.prepare('SELECT last_attempt,last_success,error,warning,lock_until FROM ntu_state WHERE id=1').first<SyncState>(),
    e.DB.prepare("SELECT id,name,code,baseline,updated_at FROM ntu_courses WHERE id NOT LIKE 'local:%' ORDER BY name").all<NtuCourse>(),
    e.DB.prepare(`SELECT id,course_id,kind,title,body,source_url,source_date,due_at,fingerprint,important,summary,ai_status,read_at,updated_at
      FROM ntu_items ORDER BY updated_at DESC LIMIT 200`).all<NtuItem>(),
    e.DB.prepare(`SELECT COUNT(*) total, COUNT(*) FILTER (WHERE read_at IS NULL) unread,
      COUNT(*) FILTER (WHERE due_at > ?) upcoming FROM ntu_items`)
      .bind(nowISO()).first<{ total: number; unread: number; upcoming: number }>(),
    e.DB.prepare('SELECT status,COUNT(*) count FROM ntu_delivery GROUP BY status').all<{ status: string; count: number }>(),
  ]);
  return {
    config: s.config,
    configured: s.configured,
    revision: s.revision,
    encryptionReady: !!e.NTU_ENCRYPTION_KEY,
    state,
    courses: courses.results ?? [],
    items: items.results ?? [],
    counts,
    delivery: delivery.results ?? [],
  };
}

export type NtuOverview = Awaited<ReturnType<typeof overview>>;

async function refreshCourses(e: NtuEnv, cookie?: string) {
  if (!cookie) throw new NtuError('请先保存 NTULearn Cookie。');
  await bb(cookie, '/learn/api/public/v1/users/me');
  const memberships = await pages<{ availability?: { available?: string }; courseId: string }>(cookie, '/learn/api/public/v1/users/me/courses');
  const active = memberships.filter((row) => row.availability?.available === 'Yes' && typeof row.courseId === 'string');
  if (active.length > 100) throw new NtuError('可用课程过多，请联系维护者。');
  for (const { courseId } of active) {
    const c = await bb<{ name?: string; displayName?: string; courseId?: string }>(cookie, `/learn/api/public/v1/courses/${encodeURIComponent(courseId)}`);
    await e.DB.prepare(`INSERT INTO ntu_courses(id,name,code,updated_at) VALUES(?,?,?,?)
      ON CONFLICT(id) DO UPDATE SET name=excluded.name,code=excluded.code`)
      .bind(courseId, plain(c.name || c.displayName || courseId), plain(c.courseId || courseId), nowISO()).run();
  }
  return { message: `连接成功，读取到 ${active.length} 门可用课程。` };
}

export async function testIntegration(e: NtuEnv, action: unknown) {
  const { config, secrets } = await settings(e, true);
  if (action === 'courses') return refreshCourses(e, secrets.cookie);
  if (action === 'telegram-test') {
    await sendTelegram(secrets.telegramToken ?? '', config.chatId, '✓ NTU 通知中心已连接。考试提醒与课程公告将发送到这里。\nhttps://wzt.hk/admin/ntu');
    return { message: '测试消息已发送，请查看 Telegram。' };
  }
  if (action === 'telegram-chats') {
    if (!secrets.telegramToken) throw new NtuError('请先保存 Telegram Token。');
    type Update = { message?: { chat?: { id: number; type: string; first_name?: string; username?: string } } };
    const updates = await telegram<Update[]>(secrets.telegramToken, 'getUpdates', { limit: 100, timeout: 0 });
    const chats = new Map<string, { id: string; name: string }>();
    for (const update of updates) {
      const chat = update.message?.chat;
      if (chat?.type === 'private') chats.set(String(chat.id), { id: String(chat.id), name: chat.first_name || chat.username || '私人聊天' });
    }
    return {
      chats: [...chats.values()],
      message: chats.size ? '请选择你自己的聊天并保存。' : '未找到聊天。请向机器人发送 /start 后重试，也可以手动填写 Chat ID。',
    };
  }
  if (action === 'glm-test') {
    if (!secrets.glmKey) throw new NtuError('请先保存智谱通用 API Key。');
    const test = await summarize(secrets.glmKey, config.model, {
      title: 'Connection test', body: 'This is a connection test. No course information is included.',
    });
    return { message: `智谱连接成功：${test.summary}` };
  }
  throw new NtuError('未知操作。');
}

function itemText(item: NtuItem, name: string, prefix: string) {
  const time = item.due_at ? `日历时间：${singapore(item.due_at)}（新加坡）\n` : '';
  const body = item.summary || item.body.slice(0, 850) || '请打开课程查看详情。';
  return `${prefix} · ${name}\n${item.title}\n${time}${body}\n${item.summary ? 'AI 摘要，请以原文为准。\n' : ''}${item.source_url}`;
}

async function queue(e: NtuEnv, id: string, item: NtuItem | null, category: Delivery['category'], text: string) {
  await e.DB.prepare(`INSERT INTO ntu_delivery(id,item_id,fingerprint,category,text,created_at) VALUES(?,?,?,?,?,?)
    ON CONFLICT(id) DO UPDATE SET fingerprint=excluded.fingerprint,text=excluded.text,status='pending',next_attempt=0
    WHERE ntu_delivery.status='superseded'`)
    .bind(id, item?.id ?? null, item?.fingerprint ?? null, category, text, nowISO()).run();
}

function supersede(e: NtuEnv, id: string) {
  return e.DB.prepare("UPDATE ntu_delivery SET status='superseded' WHERE item_id=? AND status='pending'").bind(id);
}

async function syncCourse(e: NtuEnv, cookie: string, course: NtuCourse) {
  const since = new Date(Date.now() - DAY).toISOString();
  const until = new Date(Date.now() + 120 * DAY).toISOString();
  const [announcements, events] = await Promise.all([
    pages<BlackboardItem>(cookie, `/learn/api/public/v1/courses/${encodeURIComponent(course.id)}/announcements`),
    calendarItems(cookie, course.id, since, until),
  ]);
  const inputs = [
    ...announcements.map((row) => ({ row, kind: 'announcement' as const })),
    ...events.map((row) => ({ row, kind: 'calendar' as const })),
  ];
  for (const { row, kind } of inputs) {
    if (!row.id) throw new NtuError('NTULearn 返回了缺少标识的数据，本轮未完成。');
    const id = `${course.id}:${kind}:${row.id}`;
    const title = plain(row.title || '未命名通知');
    const body = plain(row.body || row.description || '');
    const due = kind === 'calendar' ? iso(row.start) : null;
    // Keep the original property order. Changing the hash would mark every notice as new.
    const fingerprint = await hash(JSON.stringify({ title, body, due, end: row.end ?? null }));
    const old = await e.DB.prepare('SELECT fingerprint FROM ntu_items WHERE id=?').bind(id).first<{ fingerprint: string }>();
    if (old?.fingerprint === fingerprint) continue;
    const item: NtuItem = {
      id, course_id: course.id, kind, title, body, due_at: due,
      source_date: iso(row.modified) || iso(row.created),
      source_url: sourceURL(course.id),
      fingerprint,
      summary: null,
      important: Number(important(`${title}\n${body}`)),
      ai_status: 'pending',
      read_at: null,
      updated_at: nowISO(),
    };
    const writes = [
      e.DB.prepare(`INSERT INTO ntu_items(id,course_id,kind,title,body,source_url,source_date,due_at,fingerprint,important,updated_at)
        VALUES(?,?,?,?,?,?,?,?,?,?,?)
        ON CONFLICT(id) DO UPDATE SET title=excluded.title,body=excluded.body,source_date=excluded.source_date,
          due_at=excluded.due_at,fingerprint=excluded.fingerprint,important=excluded.important,summary=NULL,
          ai_status='pending',read_at=NULL,updated_at=excluded.updated_at`)
        .bind(id, course.id, kind, title, body, item.source_url, item.source_date, due, fingerprint, item.important, item.updated_at),
      supersede(e, id),
    ];
    // The first successful import establishes a baseline without sending old announcements.
    if (course.baseline) {
      writes.push(e.DB.prepare('INSERT OR IGNORE INTO ntu_delivery(id,item_id,fingerprint,category,text,created_at) VALUES(?,?,?,?,?,?)')
        .bind(`change:${id}:${fingerprint}`, id, fingerprint, item.important ? 'important' : 'ordinary',
          itemText(item, course.name, old ? '内容更新' : '新通知'), nowISO()));
    }
    await e.DB.batch(writes);
  }
  await e.DB.prepare('UPDATE ntu_courses SET baseline=1,updated_at=? WHERE id=?').bind(nowISO(), course.id).run();

  // Only consider events missing from a fully paginated, successfully fetched date range.
  const live = new Set(events.map((row) => `${course.id}:calendar:${row.id}`));
  const existing = await e.DB.prepare("SELECT id FROM ntu_items WHERE course_id=? AND kind='calendar' AND due_at>? AND due_at<?")
    .bind(course.id, since, until).all<{ id: string }>();
  for (const { id } of existing.results ?? []) {
    if (!live.has(id)) await e.DB.batch([
      e.DB.prepare("UPDATE ntu_items SET due_at=NULL,fingerprint='removed:' || fingerprint WHERE id=?").bind(id),
      supersede(e, id),
    ]);
  }
}

async function enrich(e: NtuEnv, config: NtuConfig, secrets: Secrets, deadline: number) {
  if (!config.aiEnabled || !secrets.glmKey) return;
  const items = await e.DB.prepare("SELECT * FROM ntu_items WHERE ai_status='pending' ORDER BY important DESC,updated_at DESC LIMIT 5")
    .all<NtuItem>();
  for (const item of items.results ?? []) {
    if (Date.now() > deadline) break;
    if (!config.courseIds.includes(item.course_id)) continue;
    try {
      const result = await summarize(secrets.glmKey, config.model, item);
      item.summary = result.summary;
      item.important = Number(!!item.important || result.important);
      await e.DB.prepare("UPDATE ntu_items SET summary=?,important=?,ai_status='done' WHERE id=? AND fingerprint=?")
        .bind(item.summary, item.important, item.id, item.fingerprint).run();
      const course = await e.DB.prepare('SELECT name FROM ntu_courses WHERE id=?').bind(item.course_id).first<{ name: string }>();
      await e.DB.prepare(`UPDATE ntu_delivery SET text=?,category=CASE WHEN category='ordinary' AND ?=1 THEN 'important' ELSE category END
        WHERE item_id=? AND fingerprint=? AND status='pending' AND category IN ('ordinary','important')`)
        .bind(itemText(item, course?.name ?? item.course_id, '课程通知'), item.important, item.id, item.fingerprint).run();
    } catch (error) {
      await e.DB.prepare("UPDATE ntu_items SET ai_status='failed' WHERE id=? AND fingerprint=?").bind(item.id, item.fingerprint).run();
      await e.DB.prepare('UPDATE ntu_state SET warning=? WHERE id=1').bind(safeError(error)).run();
      break;
    }
  }
}

async function reminders(e: NtuEnv, config: NtuConfig, courses: NtuCourse[], start: number) {
  const items = await e.DB.prepare('SELECT * FROM ntu_items WHERE due_at>? AND due_at<=? ORDER BY due_at')
    .bind(nowISO(), new Date(Date.now() + DAY).toISOString()).all<NtuItem>();
  for (const item of items.results ?? []) {
    if (!config.courseIds.includes(item.course_id) || !reminderDue(item.due_at, Date.now())) continue;
    const course = courses.find((c) => c.id === item.course_id);
    const latest = await e.DB.prepare('SELECT updated_at FROM ntu_courses WHERE id=?').bind(item.course_id).first<{ updated_at: string }>();
    if (!latest || Date.parse(latest.updated_at) < start) continue;
    await queue(e, `reminder:${item.id}:${item.due_at}`, item, 'reminder', itemText(item, course?.name ?? item.course_id, '24 小时内到期'));
  }
}

async function deliver(e: NtuEnv, config: NtuConfig, secrets: Secrets) {
  if (!config.telegramEnabled || !secrets.telegramToken || !config.chatId) return;
  // Most recent daily digest time in Singapore (UTC+8).
  const today = new Date(Date.now() + 8 * 3_600_000).toISOString().slice(0, 10);
  let cutoff = Date.parse(`${today}T${String(config.digestHour).padStart(2, '0')}:00:00+08:00`);
  if (cutoff > Date.now()) cutoff -= DAY;
  const rows = await e.DB.prepare(`SELECT * FROM ntu_delivery WHERE status='pending' AND next_attempt<=?
    ORDER BY CASE WHEN category='ordinary' THEN 1 ELSE 0 END,created_at LIMIT 100`).bind(Date.now()).all<Delivery>();
  const batches: { rows: Delivery[]; text: string }[] = [];
  for (const row of rows.results ?? []) {
    if (row.item_id) {
      const item = await e.DB.prepare('SELECT course_id,due_at,fingerprint FROM ntu_items WHERE id=?')
        .bind(row.item_id).first<Pick<NtuItem, 'course_id' | 'due_at' | 'fingerprint'>>();
      if (!item || item.fingerprint !== row.fingerprint || !config.courseIds.includes(item.course_id)
        || (row.category === 'reminder' && (!config.reminder24 || !item.due_at || Date.parse(item.due_at) <= Date.now()))) {
        await e.DB.prepare("UPDATE ntu_delivery SET status='superseded' WHERE id=?").bind(row.id).run();
        continue;
      }
      if (row.category === 'reminder') {
        const check = await e.DB.prepare('SELECT c.updated_at >= s.last_attempt AS fresh FROM ntu_courses c, ntu_state s WHERE c.id=? AND s.id=1')
          .bind(item.course_id).first<{ fresh: number }>();
        if (!check?.fresh) continue;
      }
    }
    const digest = row.category === 'ordinary' && config.mode === 'digest';
    if (digest && Date.parse(row.created_at) > cutoff) continue;
    const last = batches.at(-1);
    if (digest && last?.rows.every((r) => r.category === 'ordinary') && last.text.length + row.text.length + 8 < 3500) {
      last.rows.push(row);
      last.text += '\n\n——\n' + row.text;
    } else {
      batches.push({ rows: [row], text: (digest ? '每日公告汇总\n' : '') + row.text });
    }
  }
  for (const batch of batches.slice(0, 15)) {
    try {
      await sendTelegram(secrets.telegramToken, config.chatId, batch.text);
      await e.DB.batch(batch.rows.map((row) => e.DB.prepare("UPDATE ntu_delivery SET status='sent',sent_at=?,error=NULL WHERE id=?")
        .bind(nowISO(), row.id)));
    } catch (error) {
      await e.DB.batch(batch.rows.map((row) => e.DB.prepare('UPDATE ntu_delivery SET attempts=attempts+1,next_attempt=?,error=? WHERE id=?')
        .bind(Date.now() + Math.min(3_600_000, 60_000 * 2 ** Math.min(row.attempts, 6)), safeError(error), row.id)));
      await e.DB.prepare('UPDATE ntu_state SET warning=? WHERE id=1').bind(safeError(error)).run();
      break;
    }
  }
}

export async function runSync(e: NtuEnv, manual = false) {
  const start = Date.now();
  const { config, secrets } = await settings(e, true);
  if (!config.enabled && !manual) return { message: '自动同步已暂停。' };
  if (!secrets.cookie || !config.courseIds.length) {
    if (!manual) return { message: '等待配置。' };
    throw new NtuError('请先保存 Cookie 并选择课程。');
  }
  const state = await e.DB.prepare('SELECT last_attempt FROM ntu_state WHERE id=1').first<Pick<SyncState, 'last_attempt'>>();
  if (!manual && state?.last_attempt && Date.parse(state.last_attempt) + config.interval * 60_000 > start) {
    return { message: '尚未到同步时间。' };
  }
  const lock = crypto.randomUUID();
  const acquired = await e.DB.prepare(`UPDATE ntu_state SET lock_token=?,lock_until=?,last_attempt=?,error=NULL,warning=NULL
    WHERE id=1 AND lock_until<?`).bind(lock, start + 14 * 60_000, nowISO(), start).run();
  if (!acquired.meta.changes) throw new NtuError('已有同步任务运行中，请稍后刷新。');

  let completed = 0;
  const errors: string[] = [];
  try {
    const rows = await e.DB.prepare('SELECT * FROM ntu_courses ORDER BY updated_at').all<NtuCourse>();
    const courses = (rows.results ?? []).filter((c) => config.courseIds.includes(c.id));
    for (const course of courses) {
      if (Date.now() - start > 180_000) {
        errors.push('本轮达到时间限制，剩余课程将在下一轮继续。');
        break;
      }
      try {
        await syncCourse(e, secrets.cookie, course);
        completed++;
      } catch (error) {
        const message = safeError(error);
        errors.push(`${course.name}：${message}`);
        if (message.includes('登录')) break;
      }
    }
    await enrich(e, config, secrets, start + 240_000);
    if (config.reminder24) await reminders(e, config, courses, start);
    if (errors.length) {
      const error = errors.join('\n').slice(0, 3000);
      await e.DB.prepare('UPDATE ntu_state SET error=? WHERE id=1').bind(error).run();
      await queue(e, `health:${nowISO().slice(0, 10)}`, null, 'health', `NTU 同步需要检查\n${error.slice(0, 1500)}\nhttps://wzt.hk/admin/ntu`);
    } else {
      await e.DB.batch([
        e.DB.prepare('UPDATE ntu_state SET last_success=? WHERE id=1').bind(nowISO()),
        e.DB.prepare("UPDATE ntu_delivery SET status='superseded' WHERE category='health' AND status='pending'"),
      ]);
    }
    await deliver(e, config, secrets);
    return { message: errors.length ? `已同步 ${completed} 门课程，部分失败，请查看同步状态。` : `同步完成：${completed} 门课程。` };
  } catch (error) {
    await e.DB.prepare('UPDATE ntu_state SET error=? WHERE id=1').bind(safeError(error)).run();
    throw error;
  } finally {
    await e.DB.prepare('UPDATE ntu_state SET lock_token=NULL,lock_until=0 WHERE id=1 AND lock_token=?').bind(lock).run();
  }
}
