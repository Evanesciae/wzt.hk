import type { APIRoute } from 'astro';
import { listTrips } from '../../../server/database';
import { tripSummary } from '../../../server/travel-api';

// Production access rules unverified. Require a real session and exclude drafts.
export const GET: APIRoute = async ({ locals }) => {
  if (!locals.adminSession) return Response.json({ error: 'UNAUTHORIZED' }, { status: 401 });
  const trips = await listTrips(false, false);
  return Response.json({ trips: trips.map(tripSummary) });
};
