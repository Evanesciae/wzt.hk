import type { APIRoute } from 'astro';
import { registerTask, validateDeliverable } from '../../../server/ledger';
import { failure, readBody, reply } from '../../../server/ntu/http';

export const POST: APIRoute = async ({ request, locals }) => {
  if (!locals.adminSession) return reply({ error: 'UNAUTHORIZED' }, 401);
  let body: Record<string, unknown>;
  try { body = await readBody(request, 24_000); }
  catch (error) { return failure(error); }

  const id = body.requestId;
  const input = validateDeliverable({
    title: body.title, category: body.category, executor: body.executor,
    status: '进行中', summary: body.goal, content_md: body.instructions ?? '', external_url: '',
  });
  if (typeof id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id)
    || !input || input.content_md.length > 10000) return reply({ error: 'INVALID_TASK' }, 422);

  const outcome = await registerTask(id, input);
  if (outcome === 'conflict') return reply({ error: 'TASK_EXISTS' }, 409);
  return reply({ id, status: input.status }, outcome === 'created' ? 201 : 200);
};
