import { defineMiddleware } from 'astro:middleware';
import { adminRedirect, privateHeaders } from './lib/page-redirect';
import { adminDestination, isPrivateAdminPage } from './server/admin-navigation';
import { adminAuthDisabled, getSession, validCsrf, validOrigin } from './server/auth';

export const onRequest = defineMiddleware(async (context, next) => {
  const path = context.url.pathname;
  const isBrowserAgent = /^\/api\/ntu-browser\/?$/.test(path);
  // The original travel handlers' access policies are unverified. Fail closed.
  const isTravelApi = /^\/api\/(?:live\/[^/]+|v1\/trips)\/?$/.test(path);
  const isPrivateApi = isBrowserAgent || isTravelApi || /^\/api\/admin\/(?:ledger|ntu|study)(?:\/|$)/.test(path);
  const nextWithPageCachePolicy = async () => {
    const response = await next();
    // Every page is SSR'd from D1, so no HTML may be edge-cached
    // (the zone caches HTML by default; /media/* keeps its immutable headers).
    if (!response.headers.get('content-type')?.includes('text/html') && !isPrivateApi) return response;
    const headers = new Headers(response.headers);
    for (const [name, value] of Object.entries(privateHeaders)) headers.set(name, value);
    if (!isPrivateApi && !path.startsWith('/admin')) headers.set('Cache-Control', 'no-store, max-age=0');
    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers,
    });
  };
  if (context.url.hostname === 'paste.wzt.hk' && path === '/') {
    return context.rewrite('/pasteboard');
  }
  if (context.url.hostname === 'meme.wzt.hk') {
    // meme.wzt.hk is gallery-only: expose the memes page, its media and
    // bundled assets; everything else on the main site is not served here.
    const allowed = path === '/' || path.startsWith('/memes') || path.startsWith('/media/')
      || path.startsWith('/_astro/') || path === '/favicon.svg';
    // no-store because this zone's edge cache shares entries across hostnames,
    // and a cacheable 404 here would leak onto the main site's paths.
    if (!allowed) return new Response('Not found', {
      status: 404,
      headers: { 'Cache-Control': 'no-store, max-age=0', 'CDN-Cache-Control': 'no-store' },
    });
    if (path === '/') return context.rewrite('/memes');
  }
  if (path === '/admin/login/') {
    const target = context.url.searchParams.get('next');
    const query = target ? `?next=${encodeURIComponent(adminDestination(target))}` : '';
    return adminRedirect(context.request, '/admin/login' + query);
  }
  const isAdminPage = /^\/admin(?:\/|$)/.test(path) && path !== '/admin/login';
  const isAdminApi = path.startsWith('/api/admin') || isBrowserAgent || isTravelApi;
  const isLoginApi = path === '/api/admin/login';
  if (!isAdminPage && !isAdminApi) return nextWithPageCachePolicy();
  // These pages and APIs always require a real admin session, even in development.
  const isPrivate = isPrivateApi || isPrivateAdminPage(path);
  const serveAdmin = () => path === '/admin/'
    ? adminRedirect(context.request, '/admin')
    : nextWithPageCachePolicy();
  if (adminAuthDisabled() && !isPrivate) return serveAdmin();

  const session = await getSession(context.cookies);
  if (session) context.locals.adminSession = session;
  if (!session && !isLoginApi) {
    if (isAdminApi) return Response.json({ error: 'UNAUTHORIZED' }, { status: 401, headers: privateHeaders });
    const target = adminDestination(path + context.url.search);
    return adminRedirect(context.request, `/admin/login?next=${encodeURIComponent(target)}`);
  }

  if (isAdminApi && !isLoginApi && !['GET', 'HEAD', 'OPTIONS'].includes(context.request.method)) {
    if (!session || !validOrigin(context.request) || !validCsrf(session, context.request.headers.get('x-csrf-token'))) {
      return Response.json({ error: 'INVALID_CSRF' }, { status: 403, headers: privateHeaders });
    }
  }
  return serveAdmin();
});
