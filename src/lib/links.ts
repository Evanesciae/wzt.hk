import { getCollection } from 'astro:content';

export async function listPublicLinks() {
  const links = await getCollection('links', ({ data }) => !data.private);
  return links.sort((a, b) => Number(b.data.pinned) - Number(a.data.pinned) || a.data.order - b.data.order);
}
