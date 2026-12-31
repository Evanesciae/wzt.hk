// Optional local pass for scripts/test-navigation.mjs using the same disposable D1.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { isAbsolute } from 'node:path';
import { pathToFileURL } from 'node:url';

export async function testBrowser({ mf, origin, admin }) {
  const { WZT_PLAYWRIGHT, WZT_CHROMIUM } = process.env;
  if (!WZT_PLAYWRIGHT && !WZT_CHROMIUM) return;
  assert.equal(origin, 'https://example.test');
  assert.ok(isAbsolute(WZT_PLAYWRIGHT || '') && isAbsolute(WZT_CHROMIUM || ''), 'Set both WZT_PLAYWRIGHT and WZT_CHROMIUM to absolute paths');
  const playwright = await import(pathToFileURL(WZT_PLAYWRIGHT).href);
  const browser = await (playwright.chromium ?? playwright.default.chromium).launch({
    executablePath: WZT_CHROMIUM, headless: true,
    args: ['--disable-background-networking', '--host-resolver-rules=MAP * ~NOTFOUND'],
  });
  const errors = [];
  try {
    for (const width of [1280, 768, 360, 320]) {
      const context = await browser.newContext({
        viewport: { width, height: 860 }, serviceWorkers: 'block', reducedMotion: 'reduce',
      });
      const [name, ...value] = admin.headers.cookie.split('=');
      await context.addCookies([{ name, value: value.join('='), url: origin, httpOnly: true, secure: true }]);
      if (context.routeWebSocket) await context.routeWebSocket('**/*', socket => socket.close());
      await context.route('**/*', async route => {
        const request = route.request();
        const url = new URL(request.url());
        if (url.origin !== origin) return route.abort('blockedbyclient');
        const path = url.pathname;
        try {
          if (/^\/_astro\/[\w.-]+\.(js|css)$/.test(path)) {
            // Ignore the map bootstrap modules that require a GPU and remote tiles.
            const body = /^\/_astro\/(FlightMap|TravelMap)\.astro.*\.js$/.test(path)
              ? '' : await readFile('dist/client' + path);
            return await route.fulfill({ body, contentType: path.endsWith('.css') ? 'text/css' : 'application/javascript' });
          }
          const headers = await request.allHeaders();
          for (const key of ['accept-encoding', 'connection', 'host', 'content-length']) delete headers[key];
          const result = await mf.dispatchFetch(url.href, {
            method: request.method(), headers, body: request.postDataBuffer() ?? undefined, redirect: 'manual',
          });
          const responseHeaders = Object.fromEntries(result.headers);
          for (const key of ['content-encoding', 'content-length', 'transfer-encoding']) delete responseHeaders[key];
          if (result.status >= 400 && path !== '/favicon.svg') errors.push(`${width}px ${path} HTTP ${result.status}`);
          await route.fulfill({ status: result.status, headers: responseHeaders, body: Buffer.from(await result.arrayBuffer()) });
        } catch (error) {
          errors.push(`${width}px ${path} ${error.message}`);
          await route.abort().catch(() => {});
        }
      });

      const page = await context.newPage();
      page.setDefaultTimeout(6000);
      page.on('pageerror', error => errors.push(`${width}px ${page.url()} ${error.stack || error.message}`));
      const layout = async () => {
        const detail = await page.evaluate(async () => {
          await document.fonts.ready;
          const root = document.documentElement;
          const target = [root, ...document.querySelectorAll('dialog[open]')].find(el => el.scrollWidth > el.clientWidth + 1);
          if (!target) return;
          const edge = target.getBoundingClientRect().right;
          const samples = [...target.querySelectorAll('*')].filter(el => el.getBoundingClientRect().right > edge + 1)
            .slice(0, 6).map(el => el.tagName + '.' + el.className);
          return target.tagName + ' ' + target.scrollWidth + ' > ' + target.clientWidth + ' ' + samples.join(' ');
        });
        if (detail) errors.push(`${width}px ${page.url()} overflow ${detail}`);
      };
      const go = async path => {
        const response = await page.goto(origin + path);
        assert.equal(response.status(), 200, path);
        assert.equal(new URL(page.url()).pathname, new URL(path, origin).pathname, path);
        await layout();
      };
      try {
        await go('/');
        await page.keyboard.press('Control+k');
        await page.locator('[data-search-dialog] input').fill('西门町');
        await page.locator('[data-search-results] a[href*="#event-stop%2F26"]').waitFor();
        await layout();
        if (width === 1280) await page.keyboard.press('Escape');
        else await page.locator('[data-search-close]').click();
        await page.locator('[data-search-dialog]').waitFor({ state: 'hidden' });
        for (const path of [
          '/kb/', '/kb/?cat=ai-video', '/kb/test-note/', '/travel/', '/travel/test-trip/',
          '/flights/', '/flights/sample-flight/', '/links/', '/search/?q=西门町',
          '/topics/', '/topics/?tag=ai', '/admin/stats', '/admin/stats?year=2024',
          '/admin', '/admin/flights', '/admin/airports', '/admin/study', '/admin/ledger',
          '/admin/travel?new=ai', '/admin/travel/test-trip', '/admin/places?q=西门町',
        ]) await go(path);
        assert.equal(await page.locator('details a[href*="#event-stop"]').count(), 2);
        await page.keyboard.press('Control+k');
        await page.waitForURL(origin + '/admin/search');
        await go('/admin/search?q=未发布');
        await page.locator('a[href="/admin/kb/draft"]').waitFor();
        await go('/admin/ledger/record#edit');
        await page.locator('[data-ledger-form]').waitFor();
        await page.locator('[data-ledger-form] a').click();
        await page.locator('[data-ledger-form]').waitFor({ state: 'hidden' });

        await page.locator('a[href="#edit"]').click();
        const edit = page.locator('[data-ledger-form]');
        await edit.locator('input[name=title]').fill('本地账本' + width);
        await edit.locator('[type=submit]').click();
        await page.getByRole('heading', {name: '本地账本' + width}).waitFor();
        assert.equal(new URL(page.url()).hash,'');
        await go('/admin/tasks');
        const task = page.locator('[data-task-form]');
        await task.locator('[name=title]').fill('小屋登记' + width);
        await task.locator('[name=goal]').fill('检查预期交付');
        await task.locator('[type=submit]').click();
        await page.getByRole('heading', {name:'小屋登记' + width}).waitFor();
        assert.match(new URL(page.url()).pathname, /^\/admin\/ledger\/[a-f0-9-]+$/);
        await layout();
        for (const [module, type] of [['kb', 'note'], ['travel', 'trip']]) {
          await go('/admin/' + module + '?new=manual');
          const form = page.locator(`[data-${type}-dialog][open] form`);
          await form.waitFor();
          await layout();
          assert.ok(await form.locator('[name=draft]').isChecked(), module + ' draft');
          const id = 'browser-' + type + '-' + width;
          await form.locator('[name=id]').fill(id);
          await form.locator('[name=title]').fill('浏览器草稿');
          await form.locator('[name=summary]').fill('本地验证');
          await form.locator('[name=featured]').check();
          if (module === 'kb') await form.locator('[name=strict]').check();
          else {
            await form.locator('[name=destination]').fill('台北');
            await form.locator('[name=datesTbd]').check();
          }
          await form.locator('[type=submit]').click();
          await page.waitForURL(origin + '/admin/' + module + '/' + id);
          assert.equal(await page.getByText('查看公开页面', { exact: false }).count(), 0);
          if (module === 'travel') await page.locator('[data-edit-trip]').click();
          const editor = page.locator(`[data-${type}-form]`);
          for (const key of ['featured', 'draft', module === 'travel' ? 'datesTbd' : 'strict']) {
            assert.ok(await editor.locator(`[name=${key}]`).isChecked(), module + ' ' + key);
          }
          await layout();
        }
      } catch (error) {
        throw new Error([`${width}px ${page.url()} ${error.message}`, ...errors].join('\n'), { cause: error });
      } finally {
        await context.close();
      }
    }
    assert.equal(errors.length, 0, errors.join('\n'));
    console.log('Offline Chromium desktop and mobile checks passed');
  } finally {
    await browser.close();
  }
}
