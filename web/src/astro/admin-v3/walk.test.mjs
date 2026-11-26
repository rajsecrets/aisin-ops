// The Walk guard (docs/build/ADMIN-V3-BUILD-PLAN.md section 4; M7 navigation, approved 24 Nov 2026). Every Admin v3
// page, opened in the sample as each team role, in a real browser:
//   - the docked sidebar is there (one frame on every page: no page without it)
//   - every link to a page of this app keeps the sample (?mock=1) when it is followed, and Docs and Forms keep the
//     person (as=...), so the sample never lands on the sign-in wall or a guest page
//   - no link points to a page that does not exist (the old /orgs 404)
//   - a depth 2 page (Decisions, Alumni, Team, Organisations, Analytics) has one Back arrow, to its parent
// Then the Suite cell opens the Suite home, and Docs, opened from its sidebar row, shows the sidebar too.
//   npm run build, then: node --test --test-concurrency=1 web/src/astro/admin-v3/walk.test.mjs
// Serves web/dist itself on a free port. Skipped (not failed) when dist is not built or no browser can start.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { V3_PAGES } from './pages.js';
import { PARENT } from './shell.views.js';

const DIST = fileURLToPath(new URL('../../../dist/', import.meta.url));
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.ico': 'image/x-icon', '.webp': 'image/webp', '.jpg': 'image/jpeg' };
// the team's sample roles; the outsider never gets the Admin built (roles.pages.test.mjs)
const ROLES = [
  ['owner', ''],
  ['operator', '&cohort=mock-cohort-2'],
  ['reviewer', '&cohort=mock-cohort-2'],
];
const OWN = /^\/(?:admin-v3|admin-v2|docs|forms)(?:[/?#.]|$)/;

const fileFor = (pathname) => {
  const path = normalize(decodeURIComponent(pathname)).replace(/^([/\\])+/, '');
  return [path, `${path}.html`, join(path, 'index.html')].map((p) => join(DIST, p)).find((f) => f.startsWith(DIST) && existsSync(f) && !/[/\\]$/.test(f) && extname(f));
};
function serve() {
  const server = createServer((req, res) => {
    const hit = fileFor(new URL(req.url, 'http://x').pathname);
    if (!hit) return void res.writeHead(404).end();
    res.writeHead(200, { 'content-type': TYPES[extname(hit)] || 'application/octet-stream', 'cache-control': 'no-store' });
    res.end(readFileSync(hit));
  });
  return new Promise((done) => server.listen(0, '127.0.0.1', () => done(server)));
}

async function open(t) {
  if (!existsSync(join(DIST, 'admin-v3', 'today.html'))) return t.skip('web/dist is not built');
  let chromium;
  try {
    ({ chromium } = await import('playwright'));
  } catch {
    return t.skip('playwright is not installed');
  }
  try {
    return await chromium.launch();
  } catch {
    return t.skip('no browser can start here');
  }
}

// every link of the page as it would be followed: focusing a link is one of the moments the shell adds the sample
// words (admin-v2/shell.js keepReviewOnLinks), the same as a click, without leaving the page
const LINKS = () => {
  const out = [];
  for (const a of document.querySelectorAll('a[href]')) {
    const raw = a.getAttribute('href');
    if (!raw || raw.startsWith('#') || /^(?:mailto|tel|javascript):/i.test(raw)) continue;
    a.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    const u = new URL(a.getAttribute('href'), location.href);
    if (u.origin !== location.origin) continue;
    out.push({ path: u.pathname, search: u.search, text: (a.textContent || a.getAttribute('aria-label') || '').trim().slice(0, 40) });
  }
  return out;
};

test('the walk: every Admin page, every team role: a sidebar, links that keep the sample, no dead link, Back on depth 2', async (t) => {
  const browser = await open(t);
  if (!browser) return;
  const server = await serve();
  const base = `http://127.0.0.1:${server.address().port}`;
  const failures = [];
  let pages = 0;
  let links = 0;
  try {
    for (const [as, cohort] of ROLES) {
      const ctx = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 1440, height: 900 } });
      await ctx.route(/^https?:\/\/(?!127\.0\.0\.1)/, (r) => r.abort()); // no internet: fonts and Firebase are not needed
      for (const key of V3_PAGES) {
        const p = await ctx.newPage();
        await p.goto(`${base}/admin-v3/${key}?mock=1&as=${as}${cohort}`, { waitUntil: 'load' });
        await p.waitForFunction(() => document.getElementById('v2')?.dataset.state !== 'loading', null, { timeout: 8000 }).catch(() => {});
        await p.waitForTimeout(600);
        const r = await p.evaluate(`(() => {
          const side = document.getElementById('v2-side');
          const gate = document.getElementById('v2-gate');
          const back = document.getElementById('ax-back');
          return { side: !!side && !!side.querySelector('.ax-nav'), gated: !!gate && !gate.hidden, back: back ? back.getAttribute('href') : null, links: (${LINKS.toString()})() };
        })()`);
        await p.close();
        pages++;
        const where = `${as} /admin-v3/${key}`;
        if (!r.side) failures.push(`${where}: no sidebar`);
        const want = PARENT[key];
        if (want && r.back !== `/admin-v3/${want}`) failures.push(`${where}: Back should go to /admin-v3/${want}, is ${r.back}`);
        if (!want && r.back) failures.push(`${where}: a top page has a Back arrow`);
        for (const l of r.links) {
          links++;
          if (!fileFor(l.path)) failures.push(`${where}: "${l.text}" goes to ${l.path}, which does not exist`);
          if (!OWN.test(l.path)) continue;
          const q = new URLSearchParams(l.search);
          if (q.get('mock') !== '1') failures.push(`${where}: "${l.text}" (${l.path}${l.search}) drops the sample`);
          if (/^\/(?:docs|forms)/.test(l.path) && !q.get('as')) failures.push(`${where}: "${l.text}" opens ${l.path} with no person, so a guest page`);
        }
      }
      await ctx.close();
    }
    // Docs and Forms from the Admin: the same sidebar
    const ctx = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 1440, height: 900 } });
    await ctx.route(/^https?:\/\/(?!127\.0\.0\.1)/, (r) => r.abort());
    const p = await ctx.newPage();
    await p.goto(`${base}/admin-v3/inbox?mock=1&as=owner`, { waitUntil: 'load' });
    await p.waitForTimeout(1200);
    const cell = p.locator('#v2-side a[data-part="suite"]');
    if (await cell.count()) {
      await Promise.all([p.waitForNavigation({ waitUntil: 'load' }), cell.first().click()]);
      await p.waitForTimeout(1500);
      const r = await p.evaluate(() => ({ path: location.pathname, side: !!document.querySelector('#v2-side .ax-nav'), guest: document.getElementById('v2')?.hasAttribute('data-guest') }));
      if (r.path !== '/admin-v3/apps') failures.push(`the Suite cell opens ${r.path}, not the Suite home`);
      // then the Docs row of the open Suite part: Docs from the Admin keeps the sidebar
      const docs = p.locator('#v2-side a[data-app="docs"]');
      if (await docs.count()) {
        await Promise.all([p.waitForNavigation({ waitUntil: 'load' }), docs.first().click()]);
        await p.waitForTimeout(1500);
        const d = await p.evaluate(() => ({ path: location.pathname, side: !!document.querySelector('#v2-side .ax-nav'), guest: document.getElementById('v2')?.hasAttribute('data-guest') }));
        if (!/^\/docs/.test(d.path)) failures.push(`the Docs row opens ${d.path}, not Docs`);
        if (!d.side || d.guest) failures.push('Docs opened from the Admin has no sidebar (a guest page)');
      } else failures.push('Suite home as owner: no Docs row in the sidebar');
    } else failures.push('inbox as owner: no Suite cell in the sidebar');
    await ctx.close();
  } finally {
    await browser.close();
    server.close();
  }
  assert.ok(pages >= V3_PAGES.length * ROLES.length, `walked ${pages} pages`);
  assert.deepEqual(failures, [], `walked ${pages} pages and ${links} links:\n${failures.join('\n')}`);
});
