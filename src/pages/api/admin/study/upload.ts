import type { APIRoute } from 'astro';
import { failure, reply } from '../../../../server/ntu/http';
import { bindings } from '../../../../server/ntu/service';
import { uploadFile } from '../../../../server/study/admin';

export const POST: APIRoute = async ({ locals, request }) => {
  if (!locals.adminSession) return reply({ error: 'UNAUTHORIZED' }, 401);
  try {
    return reply(await uploadFile(bindings(), request));
  } catch (error) {
    return failure(error);
  }
};
