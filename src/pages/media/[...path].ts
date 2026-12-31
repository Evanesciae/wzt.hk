import { env } from 'cloudflare:workers';
import type { APIRoute } from 'astro';
import { getSession } from '../../server/auth';
import { imageResponse, lookupPhoto, notFound } from '../../server/photo-access';

async function stored(key: string, request: Request) {
  const object = await env.MEDIA.get(key);
  if (!object) return;
  const headers = new Headers();
  object.writeHttpMetadata(headers);
  if (!headers.has('content-type')) {
    const ext = key.split('.').pop()?.toLowerCase();
    headers.set('content-type', ext && ['webp','gif','png'].includes(ext) ? 'image/' + ext : 'image/jpeg');
  }
  headers.set('ETag', object.httpEtag);
  return imageResponse(request.headers.get('if-none-match') === object.httpEtag
    ? new Response(null, { status: 304, headers })
    : new Response(object.body, { headers }));
}

async function resizeLegacy(original: string, width: number) {
  if (!Number.isInteger(width) || width < 1 || width > 4096) return notFound();
  const object = await env.MEDIA.get('originals/' + original);
  if (!object) return notFound();
  try {
    const result = await (env as Env & { IMAGES: ImagesBinding }).IMAGES
      .input(object.body).transform({ width, fit: 'scale-down' }).output({ format: 'image/webp', quality: 90 });
    return imageResponse(result.response());
  } catch {
    // Never return an original (including its metadata) on a failed transform.
    return notFound();
  }
}

export const GET: APIRoute = async ({ params, request, url, cookies }) => {
  const path = params.path;
  if (!path || path.includes('..') || /[\\?#\0]/.test(path) || path.startsWith('private/')) return notFound();
  if (path.startsWith('memes/')) {
    if (!await env.DB.prepare('SELECT 1 FROM memes WHERE file_path=?').bind(path).first()) return notFound();
    return await stored('public/' + path, request) ?? notFound();
  }
  if (url.hostname === 'meme.wzt.hk') return notFound();
  const width = url.searchParams.has('width') ? Number(url.searchParams.get('width')) : undefined;
  if (width !== undefined && (!Number.isInteger(width) || width < 1 || width > 4096)) return notFound();
  const photo = await lookupPhoto(env.DB, path, width);
  if (!photo || (photo.draft !== 0 && !await getSession(cookies))) return notFound();

  if (photo.original_path.startsWith('uploads-v2/')) {
    // New photos stay in private storage even after publication. Only generated
    // variants can be served, and withdrawing the parent immediately closes access.
    if (width) return notFound();
    return await stored('private/photos/variants/' + path, request) ?? notFound();
  }
  if (width) return resizeLegacy(photo.original_path, width);
  const existing = await stored('public/' + path, request);
  if (existing) return existing;
  const legacy = path.match(/-(\d+)\.(?:jpe?g|png|webp)$/i);
  return legacy ? resizeLegacy(photo.original_path, Number(legacy[1])) : notFound();
};
