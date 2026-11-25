// The look guards (docs/build/ADMIN-V3-BUILD-PLAN.md section 4), so a mistake the owner caught cannot come back. Every
// Admin v3 page, opened in the sample as the owner, in a real browser, at 1440 and 1024 wide:
//   Balance   the page's column is centred: the space left and right of it differs by 24 px or less (M1, approved)
//   Initials  no person is drawn as letters: a face box (.v2-av, .pt-face, img.avatar, .av) holds no 1 to 2 capitals,
//             and no face image is the letters fallback (an SVG with <text>)
//   Fold      no "n more" for people: everyone is shown
//   Copy      a name copies an address only in Email: no [data-copy] on any other page (owner, 24 Nov 2026)
//   Dead      nothing looks like a link and goes nowhere: no a[href="#"] or a with an empty href
//   npm run build, then: node --test --test-concurrency=1 web/src/astro/admin-v3/guards/guards.test.mjs
// Serves web/dist itself on a free port. Skipped (not failed) when dist is not built or no browser can start.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { V3_PAGES } from '../pages.js';

const DIST = fileURLToPath(new URL('../../../../dist/', import.meta.url));
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.ico': 'image/x-icon', '.webp': 'image/webp', '.jpg': 'image/jpeg' };
const WIDTHS = [1440, 1024];
const EMAIL_PAGES = new Set(['inbox']);
// the split pages (a list beside a reading pane) and a board fill the width on purpose, so they have no column to centre
const FULL = new Set(['inbox', 'applications', 'groups']);
// the Suite Forms pages sit inside the same frame: their column (or the questions editor with its panel) is centred too
const FORMS_PAGES = [['/forms/', '.fx-col'], ['/forms/build', '.fx-build'], ['/forms/results', '.fx-col'], ['/forms/automations', '.fx-col']];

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

// runs in the page: what each guard needs, measured
const MEASURE = (sel = null) => {
  const out = { balance: null, initials: [], fold: [], copy: 0, dead: [] };
  const content = document.querySelector('.ax-content');
  if (content) {
    const c = content.getBoundingClientRect();
    const col = sel ? [...content.querySelectorAll(sel)].find((el) => el.getBoundingClientRect().width > 0) : [...content.children].find((el) => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && getComputedStyle(el).position !== 'absolute';
    });
    if (col) {
      const r = col.getBoundingClientRect();
      const cs = getComputedStyle(content);
      // space inside the page area, past the frame's own gutters
      const left = r.left - c.left;
      const right = c.right - r.right;
      out.balance = { left: Math.round(left), right: Math.round(right), fills: r.width >= c.width - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) - 1 };
    }
  }
  for (const el of document.querySelectorAll('.v2-av, .pt-face, img.avatar, .av')) {
    const txt = (el.textContent || '').trim();
    if (/^[A-Z?]{1,2}$/.test(txt)) out.initials.push(txt);
    const src = el.tagName === 'IMG' ? el.getAttribute('src') || '' : el.querySelector('img')?.getAttribute('src') || '';
    if (src.startsWith('data:image/svg+xml') && /%3Ctext|<text/.test(src)) out.initials.push('letters image');
  }
  const words = document.querySelector('.ax-content')?.innerText || '';
  for (const m of words.matchAll(/\b\d+ more\b/g)) out.fold.push(m[0]);
  out.copy = document.querySelectorAll('.ax-content [data-copy]').length;
  for (const a of document.querySelectorAll('.ax-content a')) {
    const h = a.getAttribute('href');
    if (h === '#' || h === '' || (h === null && !a.getAttribute('role'))) out.dead.push((a.textContent || '').trim().slice(0, 30));
  }
  return out;
};

test('the look guards: balance, no initials, no fold, copy only in Email, no dead links', async (t) => {
  const browser = await open(t);
  if (!browser) return;
  const server = await serve();
  const base = `http://127.0.0.1:${server.address().port}`;
  const failures = [];
  let pages = 0;
  try {
    for (const width of WIDTHS) {
      const ctx = await browser.newContext({ serviceWorkers: 'block', viewport: { width, height: 900 } });
      await ctx.route(/^https?:\/\/(?!127\.0\.0\.1)/, (r) => r.abort());
      for (const key of V3_PAGES) {
        const p = await ctx.newPage();
        await p.goto(`${base}/admin-v3/${key}?mock=1&as=owner`, { waitUntil: 'load' });
        await p.waitForFunction(() => document.getElementById('v2')?.dataset.state !== 'loading', null, { timeout: 8000 }).catch(() => {});
        await p.waitForTimeout(700);
        const r = await p.evaluate(MEASURE);
        await p.close();
        pages++;
        const where = `/admin-v3/${key} at ${width}`;
        if (r.balance && !FULL.has(key) && !r.balance.fills && Math.abs(r.balance.left - r.balance.right) > 24) failures.push(`${where}: Balance, left ${r.balance.left} px, right ${r.balance.right} px`);
        if (r.initials.length) failures.push(`${where}: Initials, ${[...new Set(r.initials)].join(', ')}`);
        if (r.fold.length) failures.push(`${where}: Fold, "${r.fold[0]}"`);
        if (r.copy && !EMAIL_PAGES.has(key)) failures.push(`${where}: Copy, ${r.copy} name(s) copy an address outside Email`);
        if (r.dead.length) failures.push(`${where}: Dead, a link to nowhere: "${r.dead[0]}"`);
      }
      for (const [path, sel] of FORMS_PAGES) {
        const p = await ctx.newPage();
        await p.goto(`${base}${path}?mock=1&as=owner`, { waitUntil: 'load' });
        await p.waitForTimeout(900);
        const r = await p.evaluate(MEASURE, sel);
        await p.close();
        const where = `${path} at ${width}`;
        if (r.balance && !r.balance.fills && Math.abs(r.balance.left - r.balance.right) > 24) failures.push(`${where}: Balance, left ${r.balance.left} px, right ${r.balance.right} px`);
        if (r.initials.length) failures.push(`${where}: Initials, ${[...new Set(r.initials)].join(', ')}`);
      }
      await ctx.close();
    }
  } finally {
    await browser.close();
    server.close();
  }
  assert.ok(pages >= V3_PAGES.length * WIDTHS.length, `opened ${pages} pages`);
  assert.deepEqual(failures, [], `opened ${pages} pages:\n${failures.join('\n')}`);
});
