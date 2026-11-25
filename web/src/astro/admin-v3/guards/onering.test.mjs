// One focus ring per field (owner, 24 Nov 2026: "remove this issue from everywhere", a date field showed a ring
// around the whole field and a second ring around the text inside it). Every Admin v3 page, the Suite Forms pages and
// the kit page, opened in the sample as the owner in a real browser: each visible text field is focused, and the
// field plus its three parents are compared before and after. A ring is an outline, box-shadow or border that
// appears on focus; an outline plus a shadow on the same element is two rings. More than one fails.
// The date field is also checked by keyboard: Tab from its text to its calendar button shows one ring, not two.
//   npm run build, then: node --test --test-concurrency=1 web/src/astro/admin-v3/guards/onering.test.mjs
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
// 25 Nov 2026: Docs, sign-in, sign-up and the account are covered too (their fields use the site's own ring, still one)
const EXTRA = ['/forms/', '/forms/build', '/forms/results', '/forms/automations', '/admin-v3/kit', '/docs', '/docs/doc?id=s_g4w3', '/signin', '/signup', '/account', '/account/settings'];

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

// runs in the page: every visible text field, focused, and the rings that appear around it
export const RINGS = () => {
  const props = (e) => {
    const s = getComputedStyle(e);
    return { o: s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) > 0 ? `${s.outlineWidth} ${s.outlineColor}` : 'none', b: s.boxShadow, c: `${s.borderTopColor} ${s.borderTopWidth}` };
  };
  const visible = (e) => {
    const r = e.getBoundingClientRect();
    const s = getComputedStyle(e);
    return r.width > 4 && r.height > 4 && s.visibility !== 'hidden' && s.display !== 'none' && !e.closest('[hidden], [inert]');
  };
  const sel = 'input:not([type=checkbox]):not([type=radio]):not([type=range]):not([type=color]):not([type=file]):not([type=hidden]):not([type=submit]):not([type=button]), textarea, select, [contenteditable="true"], [contenteditable=""]';
  const label = (e) => (typeof e.className === 'string' && e.className.trim() ? '.' + e.className.trim().split(/\s+/).join('.') : e.tagName.toLowerCase());
  const out = [];
  for (const el of document.querySelectorAll(sel)) {
    if (!visible(el)) continue;
    if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
    const chain = [];
    for (let n = el, i = 0; i < 4 && n && n !== document.body; i++, n = n.parentElement) chain.push(n);
    const before = chain.map(props);
    el.focus({ preventScroll: true });
    if (document.activeElement !== el) continue;
    const after = chain.map(props);
    const rings = [];
    chain.forEach((e, i) => {
      const a = after[i];
      const b = before[i];
      const o = a.o !== b.o && a.o !== 'none';
      const sh = a.b !== b.b && a.b !== 'none';
      const c = a.c !== b.c && parseFloat(a.c.split(' ').pop()) > 0;
      if (o || sh || c) rings.push(`${label(e)}${i ? ` (parent ${i})` : ''}`);
      if (o && (sh || c)) rings.push(`${label(e)} outline and shadow`);
    });
    if (rings.length > 1) out.push(`${el.id || el.name || el.getAttribute('aria-label') || el.placeholder || label(el)}: ${rings.join(', ')}`);
    el.blur();
  }
  return out;
};

test('one focus ring per field on every Admin page, the Forms pages and the kit page', async (t) => {
  const browser = await open(t);
  if (!browser) return;
  const server = await serve();
  const base = `http://127.0.0.1:${server.address().port}`;
  const failures = [];
  let pages = 0;
  let fields = 0;
  try {
    const ctx = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 1440, height: 900 } });
    await ctx.route(/^https?:\/\/(?!127\.0\.0\.1)/, (r) => r.abort());
    const paths = [...V3_PAGES.map((k) => `/admin-v3/${k}`), ...EXTRA];
    for (const path of paths) {
      const p = await ctx.newPage();
      const res = await p.goto(`${base}${path}${path.includes('?') ? '&' : '?'}mock=1&as=owner`, { waitUntil: 'load' });
      if (!res || res.status() !== 200) { await p.close(); continue; }
      await p.waitForFunction(() => document.getElementById('v2')?.dataset.state !== 'loading', null, { timeout: 8000 }).catch(() => {});
      await p.waitForTimeout(600);
      fields += await p.evaluate(() => document.querySelectorAll('input, textarea, select, [contenteditable]').length);
      for (const f of await p.evaluate(RINGS)) failures.push(`${path}: ${f}`);
      // the date field by keyboard: from its text to its calendar button, one ring at each step
      const SNAP = () => {
        const input = [...document.querySelectorAll('.pt-datef input')].find((e) => e.getClientRects().length);
        if (!input) return null;
        const wrap = input.closest('.pt-datef');
        const btn = wrap.querySelector('button');
        return [input, wrap, btn].map((e) => { const st = getComputedStyle(e); return [st.outlineStyle !== 'none' && parseFloat(st.outlineWidth) > 0 ? st.outlineWidth : 'none', st.boxShadow]; });
      };
      const rest = await p.evaluate((f) => { document.activeElement?.blur?.(); return (0, eval)(`(${f})`)(); }, SNAP.toString());
      if (rest) {
        await p.evaluate(() => [...document.querySelectorAll('.pt-datef input')].find((e) => e.getClientRects().length).focus());
        await p.keyboard.press('Tab');
        const lit = await p.evaluate((f) => (0, eval)(`(${f})`)(), SNAP.toString());
        let n = 0;
        lit.forEach(([o, sh], i) => { const [o0, sh0] = rest[i]; if (o !== o0 && o !== 'none') n++; if (sh !== sh0 && sh !== 'none') n++; });
        if (n > 1) failures.push(`${path}: the date field's calendar button shows ${n} rings when reached by Tab`);
      }
      await p.close();
      pages++;
    }
    await ctx.close();
  } finally {
    await browser.close();
    server.close();
  }
  assert.ok(pages >= V3_PAGES.length, `opened ${pages} pages`);
  assert.ok(fields > 0, 'found fields to focus');
  assert.deepEqual(failures, [], `opened ${pages} pages:\n${failures.join('\n')}`);
});
