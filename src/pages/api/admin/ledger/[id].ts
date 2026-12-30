import type { APIRoute } from 'astro';
import { deleteDeliverable, getDeliverable, updateDeliverable, validateDeliverable } from '../../../../server/ledger';

const notFound = () => Response.json({ error: 'NOT_FOUND' }, { status: 404 });
export const GET: APIRoute = async ({ params }) => {
  const item = params.id && await getDeliverable(params.id);
  return item ? Response.json({ deliverable: item }) : notFound();
};
export const PATCH: APIRoute = async ({ params, request }) => {
  if (!params.id) return notFound();
  let body: unknown;
  try { body = await request.json(); } catch { return Response.json({ error: 'BAD_REQUEST' }, { status: 400 }); }
  const input = validateDeliverable(body);
  if (!input) return Response.json({ error: 'INVALID_DELIVERABLE' }, { status: 422 });
  return await updateDeliverable(params.id, input) ? Response.json({ ok: true }) : notFound();
};
export const DELETE: APIRoute = async ({ params }) =>
  params.id && await deleteDeliverable(params.id) ? Response.json({ ok: true }) : notFound();
