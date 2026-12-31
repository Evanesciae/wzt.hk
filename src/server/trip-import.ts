import { z } from 'astro/zod';
import { safeSlug } from './forms';

const title = z.string().trim().min(1).max(120);
const event = z.object({
  title, type: z.enum(['place', 'transit', 'meal', 'stay', 'note']),
  time: z.union([z.iso.time({ precision: -1 }), z.literal('')]).optional(),
  note: z.string().trim().max(4000).optional(),
  placeName: z.string().trim().max(300).optional(),
});
const day = z.object({
  date: z.iso.date(), city: title, title: z.string().trim().max(120).optional(),
  events: z.array(event).max(300),
});
const plan = z.object({
  id: z.string().trim().max(80).transform(value => safeSlug(value) ?? '').pipe(z.string().min(1)),
  title, destination: z.string().trim().min(1).max(200),
  startDate: z.iso.date(), endDate: z.iso.date(), summary: z.string().trim().max(4000).default(''),
  days: z.array(day).min(1).max(62),
});

export async function importTrip(db: D1Database, input: unknown) {
  const parsed = plan.safeParse(input);
  if (!parsed.success) return { error: 'INVALID_TRIP' } as const;
  const { id, title, destination, startDate, endDate, summary, days } = parsed.data;
  if (id === 'generate' || id === 'flights') return { error: 'RESERVED_TRIP_ID' } as const;
  if (days.some((day, i) => day.date < startDate || day.date > endDate || (i > 0 && day.date <= days[i - 1].date))) {
    return { error: 'INVALID_DATES' } as const;
  }
  if (days.reduce((sum, day) => sum + day.events.length, 0) > 300) return { error: 'TOO_MANY_EVENTS' } as const;

  const dates = days.map(day => ({
    id: id + '/' + day.date, date: day.date, city: day.city, title: day.title || null,
  }));
  const events = days.flatMap((day, i) => day.events.map((event, position) => {
    const eventId = crypto.randomUUID();
    const place = event.placeName ? '地点 · ' + event.placeName : '';
    return {
      id: eventId, publicId: event.type + '-' + eventId.slice(0, 8), dayId: dates[i].id,
      type: event.type, title: event.title, time: event.time || null,
      note: [event.note, place].filter(Boolean).join('\n') || null, position,
    };
  }));

  // The first INSERT claims the stable slug. D1 rolls back all three statements
  // on any conflict, including concurrent retries and failures in the last row.
  try {
    await db.batch([
      db.prepare(`INSERT INTO trips (id,title,destination,status,start_date,end_date,summary,updated_at,draft)
        VALUES (?,?,?,'planning',?,?,?,date('now'),1)`).bind(id, title, destination, startDate, endDate, summary),
      db.prepare(`INSERT INTO trip_days (id,trip_id,date,city,title,sort_order)
        SELECT json_extract(value,'$.id'),?,json_extract(value,'$.date'),json_extract(value,'$.city'),
          json_extract(value,'$.title'),key FROM json_each(?)`).bind(id, JSON.stringify(dates)),
      db.prepare(`INSERT INTO travel_events (id,public_id,day_id,type,title,time,time_source,note,sort_order)
        SELECT json_extract(value,'$.id'),json_extract(value,'$.publicId'),json_extract(value,'$.dayId'),
          json_extract(value,'$.type'),json_extract(value,'$.title'),json_extract(value,'$.time'),
          CASE WHEN json_extract(value,'$.time') IS NULL THEN 'photo' ELSE 'manual' END,
          json_extract(value,'$.note'),json_extract(value,'$.position') FROM json_each(?)`).bind(JSON.stringify(events)),
    ]);
  } catch (error) {
    if (error instanceof Error && error.message.includes('UNIQUE constraint failed: trips.id')) {
      return { error: 'TRIP_EXISTS', id } as const;
    }
    throw error;
  }
  return { ok: true, id, draft: true } as const;
}
