import type { APIRoute } from 'astro';
import { iso } from '../../../../../server/ntu/core';
import { failure, reply } from '../../../../../server/ntu/http';
import { bindings } from '../../../../../server/ntu/service';

const timestamp = (value: string) => value.replace(/[-:]/g, '').replace(/\.\d{3}/, '');
const escapeText = (text: string) => text.replace(/[\\;,]/g, '\\$&').replace(/\r\n|\r|\n/g, '\\n');

// Fold at 75 octets without splitting UTF-8 characters.
function fold(text: string) {
  const encoder = new TextEncoder();
  let result = '', length = 0;
  for (const char of text) {
    const bytes = encoder.encode(char).length;
    if (length + bytes > 75) {
      result += '\r\n ';
      length = 1;
    }
    result += char;
    length += bytes;
  }
  return result;
}

export const GET: APIRoute = async ({ locals, params }) => {
  if (!locals.adminSession) return reply({ error: 'UNAUTHORIZED' }, 401);
  try {
    const source = await bindings().DB.prepare('SELECT id,title,due_at FROM study_sources WHERE id=?')
      .bind(params.id ?? '').first<{ id: string; title: string; due_at: string | null }>();
    const due = iso(source?.due_at);
    if (!source || !due) return reply({ error: '没有可导出的截止时间。' }, 404);
    const calendar = [
      'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//wzt.hk//Study//ZH', 'BEGIN:VEVENT',
      'UID:' + escapeText(source.id) + '@wzt.hk',
      'DTSTAMP:' + timestamp(new Date().toISOString()),
      'DTSTART:' + timestamp(due), 'SUMMARY:' + escapeText(source.title),
      'END:VEVENT', 'END:VCALENDAR', '',
    ].map(fold).join('\r\n');
    return new Response(calendar, { headers: {
      'Content-Type': 'text/calendar; charset=utf-8',
      'Content-Disposition': 'attachment; filename="deadline.ics"',
      'Cache-Control': 'private, no-store',
    } });
  } catch (error) {
    return failure(error);
  }
};
