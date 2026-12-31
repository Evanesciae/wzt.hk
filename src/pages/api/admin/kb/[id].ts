import type { APIRoute } from 'astro';
import { getKbNote, deleteKbNote, updateKbNote } from '../../../../server/database';
import { contentFields, noteInput } from '../../../../server/content-input';

export const PATCH: APIRoute = async ({ params, request }) => {
  const fields = await contentFields(request);
  if (!fields) return Response.json({ error: 'BAD_REQUEST' }, { status: 400 });
  const id = params.id;
  const current = id && await getKbNote(id, true);
  if (!id || !current) return Response.json({ error: 'NOT_FOUND' }, { status: 404 });
  const input = noteInput(fields, current);
  if (!input) return Response.json({ error: 'INVALID_NOTE' }, { status: 422 });
  try {
    await updateKbNote(id, input);
    return Response.json({ ok: true });
  } catch (error) {
    console.error(error);
    return Response.json({ error: 'UPDATE_FAILED' }, { status: 500 });
  }
};

export const DELETE: APIRoute = async ({ params }) => {
  if (!params.id) return Response.json({ error: 'NOT_FOUND' }, { status: 404 });
  await deleteKbNote(params.id);
  return Response.json({ ok: true });
};
