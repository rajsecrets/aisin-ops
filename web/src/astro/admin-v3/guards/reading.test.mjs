// The reading guard: Applications on a phone, "Your ladder" (docs/build/PHONE-PLAN.md section 13, owner approved
// 25 Nov 2026). On the built page at 390 x 844 as a reviewer (?mock=1&as=reviewer):
//   Start reading opens the focus screen over the page (the tab bar is covered); a tapped sentence is kept (one only)
//   Place shows four steps; a tap places; the next person on the same step gets the side by side (three choices)
//   with no signal the screen says "Kept on this phone until it returns" and the kit queue holds the reads; when the
//   signal is back they are sent and the queue empties
//   the ten end on the ladder; other reads show only for sent reads (the sample's second read appears after a send)
//   every control is 44 px or more (the sentences are inline text), nothing scrolls sideways, crimson at most one kind
//   of thing per screen, no em or en dashes
// and at 1440 the desktop is as it was: the table, no phone reading screen.
//   npm run build, then: node --test web/src/astro/admin-v3/guards/reading.test.mjs
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const DIST = fileURLToPath(new URL('../../../../dist/', import.meta.url));
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.webp': 'image/webp', '.jpg': 'image/jpeg' };
const fileFor = (pathname) => {
  const path = normalize(decodeURIComponent(pathname)).replace(/^([/\\])+/, '');
  return [path, `${path}.html`, join(path, 'index.html')].map((p) => join(DIST, p)).find((f) => f.startsWith(DIST) && existsSync(f) && !/[/\\]$/.test(f) && extname(f));
};
const PAGE = '/admin-v3/applications?mock=1&as=reviewer';

// runs in the page: what the open screen draws
const LOOK = () => {
  const el = document.querySelector('.apr.ldr');
  if (!el) return null;
  const shown = (x) => {
    const r = x.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && getComputedStyle(x).visibility !== 'hidden';
  };
  const small = [...el.querySelectorAll('button, [role=button], a[href]')].filter((x) => !x.classList.contains('ldr-s') && shown(x)).filter((x) => {
    const r = x.getBoundingClientRect();
    return r.width < 44 || r.height < 44;
  }).map((x) => `${x.className} ${Math.round(x.getBoundingClientRect().width)}x${Math.round(x.getBoundingClientRect().height)}`);
  const crimson = new Set();
  for (const x of el.querySelectorAll('*')) {
    if (!shown(x)) continue;
    const s = getComputedStyle(x);
    if ([s.color, s.backgroundColor, s.boxShadow, s.backgroundImage, s.borderColor].some((v) => /155, 28, 46/.test(v))) crimson.add(x.closest('.ldr-s') ? 'kept' : x.closest('.ldr-slot') ? 'slot' : x.closest('.dif') ? 'differ' : x.className || x.tagName);
  }
  const box = el.getBoundingClientRect();
  return {
    screen: el.dataset.screen,
    covers: box.top <= 0 && box.bottom >= innerHeight - 1 && Number(getComputedStyle(el).zIndex) >= 90,
    wide: document.documentElement.scrollWidth > innerWidth || [...el.querySelectorAll('*')].some((x) => shown(x) && x.getBoundingClientRect().right > innerWidth + 1),
    small,
    crimson: [...crimson],
    state: el.querySelector('.ldr-state')?.textContent || '',
    text: el.innerText,
  };
};

async function setup(t) {
  if (!existsSync(join(DIST, 'admin-v3', 'applications.html'))) return t.skip('web/dist is not built');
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
  return { b, server, base: `http://127.0.0.1:${server.address().port}` };
}
async function open(b, url, width, height = 844) {
  const ctx = await b.newContext({ viewport: { width, height }, serviceWorkers: 'block', reducedMotion: 'reduce', hasTouch: width <= 760 });
  await ctx.route(/^https?:\/\/(?!127\.0\.0\.1)/, (r) => r.abort());
  const p = await ctx.newPage();
  const errors = [];
  p.on('pageerror', (e) => errors.push(String(e)));
  await p.goto(url, { waitUntil: 'load' });
  await p.waitForSelector('.apx-ph, table.pt-table', { timeout: 10000 }).catch(() => {});
  await p.waitForTimeout(400);
  return { ctx, p, errors };
}
const screen = (p) => p.evaluate(() => document.querySelector('.apr.ldr')?.dataset.screen || '');
const queued = (p) => p.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('aisin:queue:v1:reads:')).reduce((n, k) => n + (JSON.parse(localStorage.getItem(k))?.items?.length || 0), 0));
const DASH = new RegExp(`[${String.fromCharCode(0x2013, 0x2014)}]`);

test('Your ladder on a phone: keep a line, place, side by side, no signal, the ten, the blind rule; the desktop unchanged', { timeout: 120000 }, async (t) => {
  const s = await setup(t);
  if (!s) return;
  try {
    const { ctx, p, errors } = await open(s.b, s.base + PAGE, 390);
    await p.click('[data-read-start]');
    await p.waitForSelector('.apr.ldr');
    let L = await p.evaluate(LOOK);
    assert.equal(L.screen, 'read');
    assert.ok(L.covers, 'the focus screen covers the page and its tab bar');
    assert.deepEqual(L.small, [], 'read: 44 px targets');
    assert.equal(L.wide, false, 'read: nothing wider than the screen');
    // keep a line: one kept, crimson only there
    await p.click('.ldr-s >> nth=0');
    assert.equal(await p.locator('.ldr-s.on').count(), 1);
    L = await p.evaluate(LOOK);
    assert.deepEqual(L.crimson, ['kept'], 'read: crimson is the kept line only');
    await p.click('.ldr-s >> nth=1');
    assert.equal(await p.locator('.ldr-s.on').count(), 1, 'a second line replaces the first');
    // place on Yes
    await p.click('[data-ldr-place]');
    L = await p.evaluate(LOOK);
    assert.equal(L.screen, 'place');
    assert.equal(await p.locator('[data-ldr-step]').count(), 4);
    assert.deepEqual(L.small, [], 'place: 44 px targets');
    assert.equal(L.wide, false, 'place: nothing wider than the screen (the card with a long kept line)');
    await p.click('[data-ldr-step="1"]');
    assert.equal(await screen(p), 'read', 'the first on a step goes straight to the next person');
    // the next one on Yes: side by side
    await p.click('[data-ldr-place]');
    await p.click('[data-ldr-step="1"]');
    L = await p.evaluate(LOOK);
    assert.equal(L.screen, 'compare');
    assert.match(L.text, /Higher[\s\S]*About the same[\s\S]*Lower/);
    assert.deepEqual(L.small, [], 'compare: 44 px targets');
    assert.equal(L.crimson.length, 0, 'compare: no crimson');
    await p.click('[data-ldr-cmp="higher"]');
    // no signal for the rest of the ten
    await ctx.setOffline(true);
    for (let i = 0; i < 40 && (await screen(p)) !== 'ladder'; i++) {
      const sc = await screen(p);
      if (sc === 'read') await p.click('[data-ldr-place]');
      else if (sc === 'compare') await p.click('[data-ldr-cmp="same"]');
      else if (sc === 'place') {
        L = await p.evaluate(LOOK);
        assert.equal(L.state, 'No signal. Kept on this phone until it returns.');
        await p.click(`[data-ldr-step="${i % 4}"]`);
      }
    }
    L = await p.evaluate(LOOK);
    assert.equal(L.screen, 'ladder', 'ten placed: the ladder');
    assert.match(L.text, /Not sent/, 'reads on the phone say Not sent');
    assert.ok((await queued(p)) > 0, 'the reads wait in the kit queue');
    assert.doesNotMatch(L.text, /Tara/, 'the blind rule: no other read for a read not sent');
    // the signal back: sent after the Undo time, then the other reads open
    await ctx.setOffline(false);
    await p.evaluate(() => window.dispatchEvent(new Event('online')));
    await p.waitForFunction(() => Object.keys(localStorage).filter((k) => k.startsWith('aisin:queue:v1:reads:')).every((k) => !(JSON.parse(localStorage.getItem(k))?.items?.length)), null, { timeout: 30000 });
    await p.click('[data-read-close]');
    assert.equal(await p.locator('.apr.ldr').count(), 0, 'Close goes back to Applications');
    await p.click('[data-read-start]');
    L = await p.evaluate(LOOK);
    assert.equal(L.screen, 'ladder', 'the place in the ten is kept');
    assert.match(L.text, /Your ladder, with Tara/);
    assert.doesNotMatch(L.text, /Not sent/);
    assert.ok(L.crimson.every((c) => c === 'differ'), `ladder: crimson only rings a difference (${L.crimson})`);
    assert.deepEqual(L.small, [], 'ladder: 44 px targets');
    assert.doesNotMatch(L.text, DASH);
    assert.deepEqual(errors, []);
    await ctx.close();
    // the desktop: the table and side peek, no phone reading
    const d = await open(s.b, s.base + PAGE, 1440, 900);
    assert.equal(await d.p.locator('table.pt-table').count(), 1, 'the desktop keeps its table');
    assert.equal(await d.p.locator('.apr').count(), 0);
    assert.equal(await d.p.evaluate(() => getComputedStyle(document.querySelector('.apx-ph') || document.body).display === 'none' || !document.querySelector('.apx-ph')), true);
    await d.ctx.close();
  } finally {
    await s.b.close();
    s.server.close();
  }
});
