import { cityPlaceTypeSet, citySlugs } from '../data/cities';
import { kbCategories } from '../lib/content';
import type { CityPlaceInput, KbNoteInput, TripInput } from './database';
import type { CityPlace, CityPlaceType, CitySlug } from './types';

type Fields = Record<string, unknown>;

export async function contentFields(request: Request): Promise<Fields | undefined> {
  const value = await request.json().catch(() => undefined);
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as Fields;
}

function text(value: unknown) {
  return typeof value === 'string' ? value.trim() : '';
}

function strings(value: unknown): value is string[] {
  return Array.isArray(value) && value.every(item => typeof item === 'string');
}

// PATCH overlays saved fields. Creation defaults to draft and requires JSON false to publish.
export function noteInput(fields: Fields, current?: KbNoteInput): KbNoteInput | undefined {
  const { title, summary, category, tags = [], body = '', draft = true, featured = false, strict = false } =
    { ...current, ...fields } as Fields;
  if (!text(title) || !text(summary) || typeof category !== 'string'
    || (category !== current?.category && !kbCategories.some(c => c.slug === category))
    || !strings(tags) || typeof body !== 'string' || typeof draft !== 'boolean'
    || typeof featured !== 'boolean' || typeof strict !== 'boolean') return;
  return { title: text(title), summary: text(summary), category, tags, body, draft, featured, strict };
}

function validDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function tripInput(fields: Fields, current?: TripInput): TripInput | undefined {
  const { title, destination, status, startDate, endDate, datesTbd = false, summary = '',
    pendingItems = [], body = '', draft = true, featured = false } = { ...current, ...fields } as Fields;
  if (!text(title) || !text(destination) || (status !== 'upcoming' && status !== 'planning' && status !== 'archived')
    || typeof datesTbd !== 'boolean' || typeof summary !== 'string' || !strings(pendingItems)
    || typeof body !== 'string' || typeof draft !== 'boolean' || typeof featured !== 'boolean') return;
  const input = { title: text(title), destination: text(destination), status, datesTbd, summary,
    pendingItems, body, draft, featured } satisfies TripInput;
  if (datesTbd) return input;
  // Legacy rows can lack dates. They must still be retractable without inventing a date.
  if (current && !current.datesTbd && startDate === current.startDate && endDate === current.endDate) {
    return { ...input, startDate: current.startDate, endDate: current.endDate };
  }
  if (!validDate(startDate) || !validDate(endDate) || endDate < startDate) return;
  return { ...input, startDate, endDate };
}

function numericField(value: unknown) {
  return typeof value === 'number' || text(value) ? Number(value) : NaN;
}

export function cityInput(fields: Fields, current?: CityPlace): CityPlaceInput | undefined {
  const data: Fields = { ...current, tripId: current?.relatedTrip?.id, ...fields };
  const { name, visitStatus = 'want', favorite = false, tags = [], draft = true } = data;
  const city = text(data.city) as CitySlug;
  const type = text(data.type) as CityPlaceType;
  const lat = numericField(data.lat);
  const lng = numericField(data.lng);
  const rating = data.rating === '' || data.rating == null ? undefined : numericField(data.rating);
  if (!citySlugs.has(city) || !text(name) || !cityPlaceTypeSet.has(type)
    || (visitStatus !== 'want' && visitStatus !== 'visited') || !strings(tags)
    || typeof favorite !== 'boolean' || typeof draft !== 'boolean'
    || !Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180
    || (rating !== undefined && (!Number.isFinite(rating) || rating < 1 || rating > 5))) return;
  for (const key of ['district', 'note', 'recommendation', 'address', 'lastVisitedAt', 'tripId']) {
    if (data[key] != null && typeof data[key] !== 'string') return;
  }
  return {
    city, type, name: text(name), lat, lng, rating, draft, visitStatus, favorite,
    district: text(data.district) || undefined, note: text(data.note) || undefined,
    recommendation: text(data.recommendation) || undefined, address: text(data.address) || undefined,
    lastVisitedAt: text(data.lastVisitedAt) || undefined, tripId: text(data.tripId) || undefined,
    tags: fields.tags === undefined ? tags : tags.map(tag => tag.trim()).filter(Boolean).slice(0, 20),
  };
}
