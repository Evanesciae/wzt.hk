import type { APIRoute } from 'astro';
import { createCityPlace } from '../../../../server/database';
import { safeSlug } from '../../../../server/forms';
import { contentFields, cityInput } from '../../../../server/content-input';

export const POST: APIRoute = async ({ request }) => {
  const fields = await contentFields(request);
  if (!fields) return Response.json({ error: 'BAD_REQUEST' }, { status: 400 });
  const id = typeof fields.id === 'string' ? safeSlug(fields.id) : undefined;
  const input = cityInput(fields);
  if (!id || !input) return Response.json({ error: 'INVALID_PLACE' }, { status: 422 });
  try {
    await createCityPlace({ id, ...input });
    return Response.json({ ok: true, id }, { status: 201 });
  } catch (error) {
    console.error(error);
    return Response.json({ error: 'CREATE_FAILED' }, { status: 500 });
  }
};
