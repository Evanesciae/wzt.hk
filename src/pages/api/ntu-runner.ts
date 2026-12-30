import type { APIRoute } from 'astro';
import { authorized, failure, readBody, reply } from '../../server/ntu/http';
import { bindings } from '../../server/ntu/service';
import { fileResponse } from '../../server/study/service';
import {
  beginRun, claim, complete, finishRun, liveRun, manifest, runnerConfig, upload, upsertSource,
} from '../../server/study/runner';

// The external runner uses its own identity. An admin browser session alone
// must never authorize a read of the private runner configuration.
const handle: APIRoute = async ({ request, url }) => {
  const env = bindings();
  if (!await authorized(request, env.NTU_RUNNER_TOKEN)) return reply({ error: 'UNAUTHORIZED' }, 401);
  try {
    if (request.method === 'GET') {
      const file = url.searchParams.get('file');
      if (file !== null) return await fileResponse(env, file, 'runner');
      if (url.searchParams.has('offset')) {
        const offset = Number(url.searchParams.get('offset'));
        if (!Number.isInteger(offset) || offset < 0 || offset > 100_000) {
          return reply({ error: 'BAD_OFFSET' }, 400);
        }
        return reply(await manifest(env, offset));
      }
      return reply(await runnerConfig(env));
    }
    if (request.headers.get('content-type') === 'application/octet-stream') return reply(await upload(env, request));
    if (Number(request.headers.get('content-length')) > 2_000_000) return reply({ error: 'TOO_LARGE' }, 413);
    const body = await readBody(request, 700_000);
    switch (body.action) {
      case 'begin': return reply(await beginRun(env));
      case 'ping': await liveRun(env, body.runId); break;
      case 'finish': await finishRun(env, body); break;
      case 'source': return reply(await upsertSource(env, body));
      case 'claim': return reply(await claim(env));
      case 'heartbeat':
      case 'complete': await complete(env, body); break;
      default: return reply({ error: 'UNKNOWN_ACTION' }, 400);
    }
    return reply({ ok: true });
  } catch (error) {
    const response = failure(error);
    return response.status === 413 ? reply({ error: 'TOO_LARGE' }, 413) : response;
  }
};

export const GET = handle;
export const POST = handle;
