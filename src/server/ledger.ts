import { env } from 'cloudflare:workers';

export const categories = ['课程', '旅行', '投资', '创作', '其他'] as const;
export const executors = ['Muse', 'ChatGPT', 'Gemini', 'DeepSeek'] as const;
export const statuses = ['进行中', '已交付', '待拍板'] as const;

export interface DeliverableInput {
  title: string; category: string; executor: string; status: string;
  summary: string; content_md: string; external_url: string;
}
export interface Deliverable extends DeliverableInput {
  id: string; created_at: string; updated_at: string;
}
const db = () => (env as unknown as { DB: D1Database }).DB;

export function validateDeliverable(value: unknown): DeliverableInput | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return;
  const v = value as Record<string, unknown>;
  if (['title', 'category', 'executor', 'status', 'summary', 'content_md', 'external_url'].some((key) => typeof v[key] !== 'string')) return;
  const title = (v.title as string).trim();
  const summary = (v.summary as string).trim();
  const category = v.category as string, executor = v.executor as string, status = v.status as string;
  const content_md = v.content_md as string, external_url = (v.external_url as string).trim();
  if (!title || title.length > 120 || !summary || summary.length > 500 || content_md.length > 200000 || external_url.length > 2048) return;
  if (!categories.includes(category as typeof categories[number]) || !executors.includes(executor as typeof executors[number]) || !statuses.includes(status as typeof statuses[number])) return;
  if (external_url) {
    try { if (!['http:', 'https:'].includes(new URL(external_url).protocol)) return; } catch { return; }
  }
  return { title, summary, category, executor, status, content_md, external_url };
}

export async function listDeliverables() {
  const result = await db().prepare('SELECT * FROM deliverables ORDER BY updated_at DESC, id DESC').all<Deliverable>();
  return result.results ?? [];
}
export async function getDeliverable(id: string) {
  return db().prepare('SELECT * FROM deliverables WHERE id = ?').bind(id).first<Deliverable>();
}
async function insertDeliverable(id: string, input: DeliverableInput) {
  const now = new Date().toISOString();
  const result = await db().prepare(`INSERT INTO deliverables
    (id,title,category,executor,status,summary,content_md,external_url,created_at,updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING`)
    .bind(id, input.title, input.category, input.executor, input.status, input.summary, input.content_md, input.external_url, now, now).run();
  return Number(result.meta.changes) > 0;
}

export async function createDeliverable(input: DeliverableInput) {
  const id = crypto.randomUUID();
  if (!await insertDeliverable(id, input)) throw new Error('DUPLICATE_ID');
  return id;
}

// Retrying a form can acknowledge an unchanged task but cannot overwrite or reopen it.
export async function registerTask(id: string, input: DeliverableInput) {
  if (await insertDeliverable(id, input)) return 'created';
  const old = await getDeliverable(id);
  const same = old && (Object.keys(input) as (keyof DeliverableInput)[]).every(k => old[k] === input[k]);
  return same ? 'replayed' : 'conflict';
}

export async function recentOpenTasks() {
  const { results } = await db().prepare(`SELECT id,title,status,category,executor FROM deliverables
    WHERE status IN ('进行中','待拍板') ORDER BY updated_at DESC, id LIMIT 8`)
    .all<Pick<Deliverable,'id' | 'title' | 'status' | 'category' | 'executor'>>();
  return results ?? [];
}

export async function updateDeliverable(id: string, input: DeliverableInput) {
  const result = await db().prepare('UPDATE deliverables SET title=?,category=?,executor=?,status=?,summary=?,content_md=?,external_url=?,updated_at=? WHERE id=?')
    .bind(input.title, input.category, input.executor, input.status, input.summary, input.content_md, input.external_url, new Date().toISOString(), id).run();
  return Number(result.meta.changes) > 0;
}
export async function deleteDeliverable(id: string) {
  const result = await db().prepare('DELETE FROM deliverables WHERE id=?').bind(id).run();
  return Number(result.meta.changes) > 0;
}
