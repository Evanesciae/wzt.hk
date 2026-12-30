import type { APIRoute } from 'astro';
import { browserStatus, control, getFrame } from '../../../../server/ntu/browser';
import { failure, readBody, reply } from '../../../../server/ntu/http';
import { bindings } from '../../../../server/ntu/service';

export const GET: APIRoute = async ({ locals, url }) => {
  if (!locals.adminSession) return reply({ error: 'UNAUTHORIZED' }, 401);
  try {
    const frame = url.searchParams.get('frame');
    if (frame !== null) return await getFrame(bindings(), frame);
    return reply(await browserStatus(bindings()));
  } catch (error) {
    return failure(error);
  }
};

export const POST: APIRoute = async ({ locals, request }) => {
  if (!locals.adminSession) return reply({ error: 'UNAUTHORIZED' }, 401);
  try {
    return reply(await control(bindings(), await readBody(request, 12_000)));
  } catch (error) {
    return failure(error);
  }
};
