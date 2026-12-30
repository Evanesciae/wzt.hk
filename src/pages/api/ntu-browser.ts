import type { APIRoute } from 'astro';
import { putFrame, report, tick } from '../../server/ntu/browser';
import { authorized, failure, readBody, reply } from '../../server/ntu/http';
import { bindings } from '../../server/ntu/service';

// This agent endpoint can consume private input. Require the admin session
// (including origin and CSRF checks on POST) as well as the agent credential.
const handle: APIRoute = async ({ request, locals }) => {
  const env = bindings();
  if (!locals.adminSession || !await authorized(request, env.NTU_BROWSER_TOKEN)) {
    return reply({ error: 'UNAUTHORIZED' }, 401);
  }
  try {
    if (request.method === 'GET') return reply(await tick(env));
    if (request.headers.get('content-type') === 'image/jpeg') return reply(await putFrame(env, request));
    return reply(await report(env, await readBody(request, 12_000)));
  } catch (error) {
    return failure(error);
  }
};

export const GET = handle;
export const POST = handle;
