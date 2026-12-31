import type { APIRoute } from 'astro';
import { getCityPlace, deleteCityPlace, listCityPlacePhotoIds, updateCityPlace } from '../../../../server/database';
import { deleteCityPhotoFiles } from '../../../../server/media';
import { contentFields, cityInput } from '../../../../server/content-input';

export const PATCH: APIRoute = async ({ params, request }) => {
  const fields = await contentFields(request);
  if (!fields) return Response.json({ error: 'BAD_REQUEST' }, { status: 400 });
  const id = params.id;
  const current = id && await getCityPlace(id, true);
  if (!id || !current) return Response.json({ error: 'NOT_FOUND' }, { status: 404 });
  const input = cityInput(fields, current);
  if (!input) return Response.json({ error: 'INVALID_PLACE' }, { status: 422 });
  try {
    await updateCityPlace(id, input);
    return Response.json({ ok: true });
  } catch (error) {
    console.error(error);
    return Response.json({ error: 'UPDATE_FAILED' }, { status: 500 });
  }
};

export const DELETE: APIRoute = async ({ params }) => {
  const id = params.id;
  if (!id) return Response.json({ error: 'NOT_FOUND' }, { status: 404 });
  try {
    for (const photoId of await listCityPlacePhotoIds(id)) await deleteCityPhotoFiles(photoId);
    await deleteCityPlace(id);
    return Response.json({ ok: true });
  } catch (error) {
    console.error(error);
    return Response.json({ error: 'DELETE_FAILED' }, { status: 500 });
  }
};
