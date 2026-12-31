import type { APIRoute } from 'astro';
import { searchPublic } from '../../server/search';
import { privateHeaders } from '../../lib/page-redirect';

export const GET: APIRoute = async ({ url }) => {
  const { items } = await searchPublic(url.searchParams.get('q') || '');
  return Response.json({ items: items.slice(0, 8) }, { headers: privateHeaders });
};
