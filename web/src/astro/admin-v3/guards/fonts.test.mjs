// The font guard (U03, 25 Nov 2026: the Calendar's weekday labels were drawn in Arial, a button with no font: inherit).
// Our two fonts only (OWNER-PREFERENCES section 2, rule 7): every element that draws text on an Admin page, buttons,
// fields and menus included, has Satoshi or Libre Baskerville first in its computed font family. Checked at 1440 and
// at 390 on every Admin page and the Suite home pages (Docs, Forms, Slides, Email) in the sample, at rest.
//   npm run build, then: node --test web/src/astro/admin-v3/guards/fonts.test.mjs
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { V3_PAGES } from '../pages.js';

const DIST = fileURLToPath(new URL('../../../../dist/', import.meta.url));
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.webp': 'image/webp', '.jpg': 'image/jpeg' };
const fileFor = (pathname) => {
  const path = normalize(decodeURIComponent(pathname)).replace(/^([/\\])+/, '');
  return [path, `${path}.html`, join(path, 'index.html')].map((p) => join(DIST, p)).find((f) => f.startsWith(DIST) && existsSync(f) && !/[/\\]$/.test(f) && extname(f));
};
export const OUR_FONTS = ['Satoshi', 'Libre Baskerville'];
const PAGES = [...V3_PAGES.map((k) => `/admin-v3/${k}`), '/docs', '/forms', '/slides'];

// every element on the page that draws text (its own text, or a control), whose first font is not one of ours
const OFFENDERS = (ours) => {
  const out = [];
  const name = (e) => `${e.tagName.toLowerCase()}${e.id ? `#${e.id}` : ''}${e.classList.length ? `.${[...e.classList].slice(0, 2).join('.')}` : ''}`;
  for (const e of document.querySelectorAll('body *')) {
    if (e.closest('svg, script, style, noscript, template, code, pre, kbd, samp, [data-mono]')) continue;
    const control = /^(BUTTON|INPUT|SELECT|TEXTAREA)$/.test(e.tagName) && e.type !== 'hidden' && e.type !== 'checkbox' && e.type !== 'radio' && e.type !== 'range' && e.type !== 'color' && e.type !== 'file';
    const text = [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
    if (!control && !text) continue;
    const r = e.getBoundingClientRect();
    if (r.width < 1 || r.height < 1 || getComputedStyle(e).visibility === 'hidden') continue;
    const first = getComputedStyle(e).fontFamily.split(',')[0].trim().replace(/^["']|["']$/g, '');
    if (!ours.includes(first)) out.push(`${name(e)} "${(e.textContent || e.placeholder || e.value || '').trim().slice(0, 30)}" in ${first}`);
  }
  return [...new Set(out)].slice(0, 12);
};

test('browser: every text on every Admin and Suite page is in Satoshi or Libre Baskerville, at 1440 and at 390', async (t) => {
  if (!existsSync(join(DIST, 'admin-v3', 'today.html'))) return t.skip('web/dist is not built');
  let chromium;
  try {
    ({ chromium } = await import('playwright'));
  } catch {
    return t.skip('playwright is not installed');
  }
  let b;
  try {
    b = await chromium.launch();
  } catch {
    return t.skip('no browser can start here');
  }
  const server = createServer((req, res) => {
    const hit = fileFor(new URL(req.url, 'http://x').pathname);
    if (!hit) return void res.writeHead(404).end();
    res.writeHead(200, { 'content-type': TYPES[extname(hit)] || 'application/octet-stream', 'cache-control': 'no-store' });
    res.end(readFileSync(hit));
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const base = `http://127.0.0.1:${server.address().port}`;
  const bad = [];
  try {
    for (const width of [1440, 390]) {
      const ctx = await b.newContext({ viewport: { width, height: width > 760 ? 900 : 844 }, serviceWorkers: 'block', reducedMotion: 'reduce', hasTouch: width <= 760 });
      await ctx.route(/^https?:\/\/(?!127\.0\.0\.1)/, (r) => r.abort());
      const p = await ctx.newPage();
      for (const key of PAGES) {
        await p.goto(`${base}${key}?mock=1&as=owner`, { waitUntil: 'load' });
        await p.waitForFunction(() => document.getElementById('v2')?.dataset.state !== 'loading', null, { timeout: 8000 }).catch(() => {});
        await p.waitForTimeout(600);
        for (const o of await p.evaluate(OFFENDERS, OUR_FONTS)) bad.push(`${key} at ${width}: ${o}`);
      }
      await ctx.close();
    }
  } finally {
    await b.close();
    server.close();
  }
  assert.deepEqual(bad, [], 'text drawn in a font that is not ours');
});
