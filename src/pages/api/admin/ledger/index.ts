import type { APIRoute } from 'astro';
import { createDeliverable, listDeliverables, validateDeliverable } from '../../../../server/ledger';

export const GET: APIRoute = async () => Response.json({ deliverables: await listDeliverables() });
export const POST: APIRoute = async ({ request }) => {
  let body: unknown;
  try { body = await request.json(); } catch { return Response.json({ error: 'BAD_REQUEST' }, { status: 400 }); }
  const input = validateDeliverable(body);
  if (!input) return Response.json({ error: 'INVALID_DELIVERABLE' }, { status: 422 });
  const id = await createDeliverable(input);
  return Response.json({ id }, { status: 201 });
};
