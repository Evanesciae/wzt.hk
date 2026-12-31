import { defineMiddleware } from 'astro:middleware';
import { adminRedirect, privateHeaders } from './lib/page-redirect';
import { adminDestination, isPrivateAdminPage } from './server/admin-navigation';
import { adminAuthDisabled, getSession, validCsrf, validOrigin } from './server/auth';

export const onRequest = defineMiddleware(async (context, next) => {
  const path = context.url.pathname;
  // Astro's transformer reads ASSETS directly and caches the result for a year.
  // Only compiled assets can bypass the publication checks on site media.
  if (/^\/_image\/?$/.test(path)) {
    const href = context.url.searchParams.get('href') ?? '';
    if (!/^\/_astro\/[\w.-]+$/.test(href) || href.includes('..')) {
      return new Response('Not found', { status: 404, headers: privateHeaders });
    }
  }
  const isBrowserAgent = /^\/api\/ntu-browser\/?$/.test(path);
  // The original travel handlers' access policies are unverified. Fail closed.
  const isTravelApi = /^\/api\/(?:live\/[^/]+|v1\/trips)\/?$/.test(path);
  const isPrivateApi = isBrowserAgent || isTravelApi || /^\/api\/admin\/(?:ledger|ntu|study|tasks|trip-import)(?:\/|$)/.test(path);
  const nextWithPageCachePolicy = async () => {
    const response = await next();
    // Every page is SSR'd from D1, so no HTML may be edge-cached
    // The zone caches HTML by default. Private API and media responses also opt out.
    if (!response.headers.get('content-type')?.includes('text/html') && !isAdminApi) return response;
    const headers = new Headers(response.headers);
    for (const [name, value] of Object.entries(privateHeaders)) headers.set(name, value);
    if (!isAdminApi && !path.startsWith('/admin')) headers.set('Cache-Control', 'no-store, max-age=0');
    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers,
    });
  };
  const host = context.url.hostname;
  const asset = path.startsWith('/_astro/') || path === '/favicon.svg';
  if (host === 'paste.wzt.hk' || host === 'meme.wzt.hk') {
    const paste = host === 'paste.wzt.hk';
    if (path === '/') return context.rewrite(paste ? '/pasteboard' : '/memes');
    const allowed = paste
      ? /^\/pasteboard\/?$/.test(path) || /^\/api\/pasteboard(?:\/|$)/.test(path)
      : /^\/memes\/?$/.test(path) || path.startsWith('/media/');
    if (!asset && !allowed) return new Response('Not found', { status: 404, headers: privateHeaders });
  }
  if (host === 'wzt.hk' && /^\/memes\/?$/.test(path)) {
    // Cross-origin: never carry query strings or cookies to the gallery.
    return adminRedirect(context.request, 'https://meme.wzt.hk/');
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
