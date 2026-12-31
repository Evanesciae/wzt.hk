import type { APIRoute } from 'astro';
import { validCalendarDate } from '../../../../lib/flight-data';
import { upsertFlight, type FlightInput } from '../../../../server/database';

function validTime(value?: string) {
  return value == null || (typeof value === 'string'
    && /^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(?:Z|[+-]\d\d:?\d\d)?$/.test(value)
    && validCalendarDate(value.slice(0, 10)) && Number.isFinite(Date.parse(value)));
}

export const POST: APIRoute = async ({ request }) => {
  let body: FlightInput;
  try { body = await request.json(); } catch { return Response.json({ error: 'BAD_REQUEST' }, { status: 400 }); }
  const precision = body?.datePrecision ?? 'day';
  const flightNumber = String(body?.flightNumber ?? '').replace(/\s+/g, '').toUpperCase();
  const input = String(body?.date ?? '').trim();
  const date = precision === 'unknown' ? '' : precision === 'month' && /^\d{4}-\d\d$/.test(input) ? input + '-01' : input;
  if (!['day', 'month', 'unknown'].includes(precision) || (precision !== 'unknown' && !validCalendarDate(date))
    || (precision === 'day' && !flightNumber)
    || ![body?.fromAirport, body?.toAirport].every(item => typeof item?.code === 'string' && /^[a-z0-9]{3}$/i.test(item.code.trim()))
    || (body.id != null && (typeof body.id !== 'string' || !body.id.trim() || body.id.includes('/')))) {
    return Response.json({ error: 'INVALID_FLIGHT' }, { status: 422 });
  }
  if (precision !== 'day') {
    body.scheduledDeparture = body.scheduledArrival = body.actualDeparture = body.actualArrival = undefined;
  } else if (![body.scheduledDeparture, body.scheduledArrival, body.actualDeparture, body.actualArrival].every(validTime)) {
    return Response.json({ error: 'INVALID_FLIGHT_TIME' }, { status: 422 });
  }
  try {
    const id = await upsertFlight({
      ...body, flightNumber, datePrecision: precision,
      date: precision === 'month' ? date.slice(0, 7) + '-01' : date,
    });
    return Response.json({ ok: true, id }, { status: 201 });
  } catch {
    return Response.json({ error: 'CREATE_FAILED' }, { status: 500 });
  }
};
