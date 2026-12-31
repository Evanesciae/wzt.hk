import { privateHeaders } from '../lib/page-redirect';

export const notFound = () => new Response('Not found', { status: 404, headers: privateHeaders });

export function imageResponse(response: Response) {
  if (!response.ok && response.status !== 304) return notFound();
  const headers = new Headers(response.headers);
  for (const [key, value] of Object.entries(privateHeaders)) headers.set(key, value);
  headers.set('X-Content-Type-Options', 'nosniff');
  return new Response(response.body, { status: response.status, headers });
}

// Only recorded variants and old resized images are addressable. An R2 key by
// itself is never authorization. Match the full path, not a caller-supplied ID.
export function lookupPhoto(db: D1Database, path: string, width?: number) {
  const match = width
    ? 'p.original_path=?1'
    : `instr(p.variants,?1)>0 AND EXISTS (
        SELECT 1 FROM json_each(CASE WHEN json_valid(p.variants) THEN p.variants ELSE '[]' END) v
        WHERE json_extract(v.value,'$.path')=?1
      )`;
  return db.prepare(`
    SELECT p.original_path, t.draft FROM travel_photos p
      JOIN travel_events e ON e.id=p.event_id JOIN trip_days d ON d.id=e.day_id
      JOIN trips t ON t.id=d.trip_id WHERE ${match}
    UNION ALL
    SELECT p.original_path, 1 FROM city_photos p JOIN city_places c ON c.id=p.place_id WHERE ${match}
    ORDER BY draft DESC LIMIT 1
  `).bind(path).first<{ original_path: string; draft: number }>();
}

// The adapter can return ASSETS before Astro middleware, so guard the two
// legacy directories at the Worker entry point with run_worker_first.
export async function legacyAsset(request: Request, env: Env) {
  const url = new URL(request.url);
  let path: string;
  try { path = decodeURIComponent(url.pathname).replace(/\/{2,}/g, '/'); }
  catch { return notFound(); }
  if (!/^\/(kb-media|recovered-media)\//.test(path)) return;
  if (url.hostname === 'meme.wzt.hk' || url.hostname === 'paste.wzt.hk' ||
      !['GET', 'HEAD'].includes(request.method) || path.includes('..')) return notFound();
  const allowed = path.startsWith('/kb-media/')
    ? await env.DB.prepare('SELECT 1 FROM kb_notes WHERE draft=0 AND instr(body,?)>0 LIMIT 1').bind(path).first()
    : (await lookupPhoto(env.DB, path.slice('/recovered-media/'.length)))?.draft === 0;
  if (!allowed) return notFound();
  return imageResponse(await env.ASSETS.fetch(request));
}
