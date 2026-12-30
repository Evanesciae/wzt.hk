import type { APIRoute } from 'astro';
import { failure, reply } from '../../../../../server/ntu/http';
import { bindings } from '../../../../../server/ntu/service';
import { fileResponse } from '../../../../../server/study/service';

export const GET: APIRoute = async ({ locals, params }) => {
  if (!locals.adminSession) return reply({ error: 'UNAUTHORIZED' }, 401);
  try {
    return await fileResponse(bindings(), params.id ?? '', 'admin');
  } catch (error) {
    return failure(error);
  }
};
