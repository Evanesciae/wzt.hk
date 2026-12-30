import type { APIRoute } from 'astro';
import { getTrip } from '../../../server/database';
import { tripItinerary } from '../../../server/travel-api';

// Provisional interpretation of [id] as a published trip ID. Keep session-only.
export const GET: APIRoute = async ({ locals, params }) => {
  if (!locals.adminSession) return Response.json({ error: 'UNAUTHORIZED' }, { status: 401 });
  const trip = params.id && await getTrip(params.id);
  if (!trip) return Response.json({ error: 'NOT_FOUND' }, { status: 404 });
  return Response.json({ trip: tripItinerary(trip) });
};
