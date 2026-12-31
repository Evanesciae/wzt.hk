import type { APIRoute } from 'astro';
import { getTripMetadata, deleteTrip, listTripPhotoIds, updateTrip } from '../../../../server/database';
import { deletePhotoFiles } from '../../../../server/media';
import { contentFields, tripInput } from '../../../../server/content-input';

export const PATCH: APIRoute = async ({ params, request }) => {
  const fields = await contentFields(request);
  if (!fields) return Response.json({ error: 'BAD_REQUEST' }, { status: 400 });
  const id = params.id;
  const current = id && await getTripMetadata(id);
  if (!id || !current) return Response.json({ error: 'NOT_FOUND' }, { status: 404 });
  const input = tripInput(fields, current);
  if (!input) return Response.json({ error: 'INVALID_TRIP' }, { status: 422 });
  try {
    await updateTrip(id, input);
    return Response.json({ ok: true });
  } catch (error) {
    console.error(error);
    return Response.json({ error: 'UPDATE_FAILED' }, { status: 500 });
  }
};

export const DELETE: APIRoute = async ({ params }) => {
  const id = params.id;
  if (!id) return Response.json({ error: 'NOT_FOUND' }, { status: 404 });
  for (const photoId of await listTripPhotoIds(id)) await deletePhotoFiles(photoId);
  await deleteTrip(id);
  return Response.json({ ok: true });
};
