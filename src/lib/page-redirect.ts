export const privateHeaders = {
  'Cache-Control': 'private, no-store, max-age=0',
  'CDN-Cache-Control': 'no-store',
  'Cloudflare-CDN-Cache-Control': 'no-store',
};

/** Only redirect page visits. Never forward form submissions. */
function redirect(request: Request, location: string, headers: Headers) {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    headers.set('Allow', 'GET, HEAD');
    return new Response(null, { status: 405, headers });
  }
  headers.set('Location', location);
  return new Response(null, { status: 302, headers });
}

export function pageRedirect(request: Request, pathname: string, params: Record<string, string> = {}) {
  const url = new URL(request.url);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  const headers = new Headers(privateHeaders);
  headers.set('Cache-Control', 'no-store, max-age=0');
  return redirect(request, pathname + url.search, headers);
}

// Admin redirects only carry explicitly allowed parameters.
export function adminRedirect(request: Request, location: string) {
  return redirect(request, location, new Headers(privateHeaders));
}
