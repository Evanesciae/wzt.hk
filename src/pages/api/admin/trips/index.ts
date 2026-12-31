import type { APIRoute } from 'astro';
import { createTrip } from '../../../../server/database';
import { safeSlug } from '../../../../server/forms';
import { contentFields, tripInput } from '../../../../server/content-input';

export const POST: APIRoute = async ({ request }) => {
  const fields = await contentFields(request);
  if (!fields) return Response.json({ error: 'BAD_REQUEST' }, { status: 400 });
  const id = typeof fields.id === 'string' ? safeSlug(fields.id) : undefined;
  // These segments already belong to the footprint bookmark and the trip generator.
  if (id === 'flights' || id === 'generate') {
    return Response.json({ error: 'RESERVED_TRIP_ID' }, { status: 422 });
  }
  const input = tripInput(fields);
  if (!id || !input) return Response.json({ error: 'INVALID_TRIP' }, { status: 422 });
  try {
    await createTrip({ id, ...input });
    return Response.json({ ok: true, id }, { status: 201 });
  } catch (error) {
    console.error(error);
    return Response.json({ error: 'CREATE_FAILED' }, { status: 500 });
  }
};
