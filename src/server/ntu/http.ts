import { hash, NtuError, safeError } from './core';

export function reply(data: unknown, status = 200) {
  return Response.json(data, {
    status,
    headers: {
      'Cache-Control': 'private, no-store',
      'CDN-Cache-Control': 'no-store',
      'Cloudflare-CDN-Cache-Control': 'no-store',
    },
  });
}

class BodyTooLargeError extends NtuError {
  constructor() { super('提交内容过长。'); }
}

export function failure(error: unknown) {
  return reply({ error: safeError(error) }, error instanceof BodyTooLargeError ? 413 : 400);
}

// Stop reading oversized chunked requests as well as requests with Content-Length.
export async function readBody(request: Request, maxLength: number): Promise<Record<string, unknown>> {
  if (Number(request.headers.get('content-length')) > maxLength * 3) throw new BodyTooLargeError();
  const reader = request.body?.pipeThrough(new TextDecoderStream()).getReader();
  const invalid = new NtuError('请求格式不正确。');
  if (!reader) throw invalid;
  let raw = '';
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    raw += value;
    if (raw.length > maxLength) {
      await reader.cancel();
      throw new BodyTooLargeError();
    }
  }
  let body: unknown;
  try { body = JSON.parse(raw); } catch { throw invalid; }
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw invalid;
  return body as Record<string, unknown>;
}

export async function authorized(request: Request, configured?: string) {
  const header = request.headers.get('authorization');
  if (!configured || configured.length < 32 || !header || header.length > 300) return false;
  const [actual, expected] = await Promise.all([hash(header), hash(`Bearer ${configured}`)]);
  let diff = 0;
  for (let i = 0; i < actual.length; i++) diff |= actual.charCodeAt(i) ^ expected.charCodeAt(i);
  return diff === 0;
}
