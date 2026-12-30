import type { APIRoute } from 'astro';
import { failure, readBody, reply } from '../../../../server/ntu/http';
import { bindings } from '../../../../server/ntu/service';
import { dashboard, manage } from '../../../../server/study/admin';

const handle: APIRoute = async ({ request, locals }) => {
  if (!locals.adminSession) return reply({ error: 'UNAUTHORIZED' }, 401);
  try {
    const env = bindings();
    return reply(request.method === 'POST'
      ? await manage(env, await readBody(request, 10_000)) : await dashboard(env));
  } catch (error) {
    return failure(error);
  }
};

export const GET = handle;
export const POST = handle;
