import assert from 'node:assert/strict';

// Crawl only same-origin page links in the disposable Worker. Do not contact
// external services, follow downloads or submit actions.
export async function testLinks({ origin, html, admin }) {
  const pages = new Map();
  const queue = new Set(['/', '/admin', '/admin/travel?new=ai', '/admin/ledger/record', '/admin/places',
    '/search/?q=西门町', '/admin/search?q=未发布', '/admin/study/exercise', '/admin/ntu/browser']);
  const fragments = [];
  for (const path of queue) {
    assert.ok(queue.size < 150, 'unexpected navigation cycle');
    const body = await html(path,admin);
    assert.ok(body.includes('</html>'), 'incomplete SSR page ' + path);
    pages.set(path, body);
    for (const [, href] of body.matchAll(/<a\b[^>]*?\shref="([^"]+)"/g)) {
      const url = new URL(href.replaceAll('&amp;', '&'), origin + path);
      if (url.origin !== origin || url.pathname.startsWith('/api/')) continue;
      const target = url.pathname + url.search;
      if (url.hash) fragments.push([path, target, decodeURIComponent(url.hash.slice(1))]);
      queue.add(target);
    }
  }
  for (const [path, target, fragment] of fragments) {
    assert.ok(pages.get(target)?.includes('id="' + fragment + '"'), path + ' → ' + target + '#' + fragment);
  }
  console.log('Checked internal links on', pages.size, 'local pages and', fragments.length, 'anchors');
}
