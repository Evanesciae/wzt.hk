import { categories } from './ledger';

export function isPrivateAdminPage(path: string) {
  return /^\/admin\/(?:ntu|house|ledger|study|places|search|stats|tasks)(?:[/?]|$)/.test(path);
}

// Both the challenge and the login page use this list. Never return a login
// path, a different origin, or unrelated query data in a "next" link.
const adminPage = /^\/admin(?:\/(?:stats|tasks|search|places|airports|flights|memes|house|ntu(?:\/browser)?|(?:kb|travel|study)(?:\/[\w-]+)?|ledger(?:\/[\w-]+(?:\/edit)?)?))?$/;

export function adminDestination(target: string | null) {
  if (!target?.startsWith('/admin')) return '/admin';
  const { pathname, searchParams } = new URL(target, 'https://wzt.hk');
  const path = pathname.replace(/\/$/, '');
  if (!adminPage.test(path)) return '/admin';

  const params = new URLSearchParams();
  if (path === '/admin/study') {
    for (const key of ['course', 'folder']) {
      const value = searchParams.get(key);
      if (value && /^[\w.:-]+$/.test(value)) params.set(key, value);
    }
  }
  if (path === '/admin/stats') {
    const year = searchParams.get('year');
    if (year && /^(?:\d{4}|unknown)$/.test(year)) params.set('year', year);
  }
  const searchable = path === '/admin/search' || path === '/admin/places';
  if (searchable) {
    const query = searchParams.get('q')?.trim().slice(0, 100);
    if (query) params.set('q', query);
  }
  if (searchable || path === '/admin/study' || (path.startsWith('/admin/study/') && path !== '/admin/study/settings')) {
    const page = searchParams.get('page');
    if (page && /^\d+$/.test(page) && Number(page) <= 10_000) params.set('page', page);
  }
  if (path === '/admin/ledger' || path === '/admin/house') {
    const category = searchParams.get('category');
    if (category && categories.some((item) => item === category)) params.set('category', category);
  }
  if (path === '/admin/kb' && searchParams.get('draft') === '1') params.set('draft', '1');
  if (path === '/admin/kb' || path === '/admin/travel') {
    const mode = searchParams.get('new');
    if (mode === 'manual' || (mode === 'ai' && path === '/admin/travel')) params.set('new', mode);
  }
  return params.size ? `${path}?${params}` : path;
}
