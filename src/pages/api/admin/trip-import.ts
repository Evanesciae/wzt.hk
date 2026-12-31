import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { failure, readBody, reply } from '../../../server/ntu/http';
import { importTrip } from '../../../server/trip-import';

export const POST: APIRoute = async ({ request, locals }) => {
  if (!locals.adminSession) return reply({ error: 'UNAUTHORIZED' }, 401);
  let body: unknown;
  try { body = await readBody(request, 100_000); }
  catch (error) { return failure(error); }
  try {
    const result = await importTrip(env.DB, body);
    if ('error' in result) return reply(result, result.error === 'TRIP_EXISTS' ? 409 : 422);
    return reply(result, 201);
  } catch {
    return reply({ error: 'IMPORT_FAILED' }, 500);
  }
};
