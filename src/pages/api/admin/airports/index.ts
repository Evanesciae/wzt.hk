import type { APIRoute } from 'astro';
import { hasCoordinates } from '../../../../lib/flight-data';
import { upsertAirport } from '../../../../server/database';
import type { Airport } from '../../../../server/types';

export const POST: APIRoute = async ({ request }) => {
  let body: Airport;
  try { body = await request.json(); } catch { return Response.json({ error: 'BAD_REQUEST' }, { status: 400 }); }
  const airport = {
    code: String(body?.code ?? '').trim().toUpperCase(),
    icao: String(body?.icao ?? '').trim().toUpperCase() || undefined,
    name: String(body?.name ?? '').trim(),
    city: String(body?.city ?? '').trim(),
    country: String(body?.country ?? '').trim(),
    lat: String(body?.lat ?? '').trim() ? Number(body.lat) : NaN,
    lng: String(body?.lng ?? '').trim() ? Number(body.lng) : NaN,
    timezone: String(body?.timezone ?? '').trim() || undefined,
  };
  if (!/^[A-Z0-9]{3}$/.test(airport.code) || (airport.icao && !/^[A-Z0-9]{4}$/.test(airport.icao))
      || !airport.name || !airport.city || !hasCoordinates(airport)) {
    return Response.json({ error: 'INVALID_AIRPORT' }, { status: 422 });
  }
  if (airport.timezone) {
    try { new Intl.DateTimeFormat('en', { timeZone: airport.timezone }); }
    catch { return Response.json({ error: 'INVALID_TIMEZONE' }, { status: 422 }); }
  }
  try {
    const code = await upsertAirport(airport);
    return Response.json({ ok: true, code }, { status: 201 });
  } catch {
    return Response.json({ error: 'SAVE_FAILED' }, { status: 500 });
  }
};
