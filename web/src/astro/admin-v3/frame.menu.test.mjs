// node --test --test-concurrency=1 web/src/astro/admin-v3/frame.menu.test.mjs
// The frame's remembered menu (AdminApple.astro): never painted as raw HTML, a hostile kept value cannot run, and sign
// out or the sign-in gate removes every kept menu. The browser parts need the built copy at http://localhost:8784 and
// Playwright; they are skipped (and say so) when either is missing.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const src = readFileSync(new URL('../layouts/AdminApple.astro', import.meta.url), 'utf8');
const BASE = 'http://localhost:8784/admin-v3/today?mock=1';

test('the kept menu is cleaned on read, never set with raw innerHTML', () => {
  assert.ok(!/side\.innerHTML\s*=/.test(src), 'no raw innerHTML paint from storage');
  assert.match(src, /createElement\('template'\)/);
  assert.match(src, /TAGS\[el\.localName\]/);
});

test('sign out and the gate remove every kept menu and empty the sidebar', () => {
  assert.match(src, /startsWith\('aisi:v3:menu'\)/);
  assert.match(src, /addEventListener\('v2:signout'/);
  assert.match(src, /else if \(st !== 'loading'\) \{ forget\(\)/);
  assert.match(src, /side\.replaceChildren\(\)/);
});

test('no em or en dash in the frame', () => {
  assert.ok(!/[\u2013\u2014]/.test(src));
});

async function browser() {
  try {
    const r = await fetch(BASE, { signal: AbortSignal.timeout(2000) });
    if (!r.ok) return null;
    const { chromium } = await import('playwright');
    return await chromium.launch();
  } catch {
    return null;
  }
}

test('browser: a hostile kept menu cannot run and is cut down to the menu tags', async (t) => {
  const b = await browser();
  if (!b) return t.skip('needs localhost:8784 and playwright');
  try {
    const p = await (await b.newContext({ serviceWorkers: 'block' })).newPage();
    const bad = '<nav class="ax-nav"><img src=x onerror="window.PWNED=1"><script>window.PWNED=2<\/script><a href="javascript:window.PWNED=3" onclick="window.PWNED=4" data-key="today">E</a><a href="//evil.com/x">A</a><a href="/admin-v3/people?mock=1">F</a></nav>';
    await p.addInitScript((h) => sessionStorage.setItem('aisi:v3:menu:home:mock', h), bad);
    await p.route('**/admin-v2/shell.js', (r) => r.abort()); // the shell never redraws: what shows is what was painted
    await p.goto(BASE);
    await p.waitForTimeout(1200);
    const out = await p.evaluate(() => ({ html: document.getElementById('v2-side').innerHTML, pwned: window.PWNED ?? null }));
    assert.equal(out.pwned, null);
    assert.ok(!/onerror|onclick|<img|<script|javascript:|evil\.com/.test(out.html), out.html);
    assert.match(out.html, /href="\/admin-v3\/people\?mock=1"/);
  } finally { await b.close(); }
});

test('browser: the sign in gate and a sign out remove the kept menu', async (t) => {
  const b = await browser();
  if (!b) return t.skip('needs localhost:8784 and playwright');
  try {
    const p = await (await b.newContext({ serviceWorkers: 'block' })).newPage();
    const keys = () => p.evaluate(() => Object.keys(sessionStorage).filter((k) => k.startsWith('aisi:v3:menu')));
    await p.goto(BASE);
    await p.waitForTimeout(1800);
    assert.ok((await keys()).length > 0, 'a menu is kept after a normal load');
    await p.goto(BASE + '&state=gate');
    await p.waitForTimeout(1800);
    assert.equal(await p.evaluate(() => document.getElementById('v2').dataset.state), 'gate');
    assert.deepEqual(await keys(), []);
    assert.equal(await p.evaluate(() => document.getElementById('v2-side').children.length), 0, 'no name left in the sidebar');
    await p.goto(BASE);
    await p.waitForTimeout(1800);
    assert.ok((await keys()).length > 0);
    await p.evaluate(() => document.dispatchEvent(new CustomEvent('v2:signout')));
    assert.deepEqual(await keys(), []);
  } finally { await b.close(); }
});

// ---------- audits of 20 Nov 2026: loading, the sidebar shell, focus ----------
const css = readFileSync(new URL('../../styles/admin-v3.css', import.meta.url), 'utf8');

test('only a real loading state holds the page back, and the fallback is short (LOAD 1)', () => {
  const arrived = src.match(/const arrived = .*/)[0];
  assert.doesNotMatch(src, /\[role="status"\]'\)\s*;?\s*\n?\s*const watch/);
  assert.doesNotMatch(arrived, /role="status"/, 'a live region the page keeps for good must not block');
  assert.match(src, /const loading = .*aria-busy="true".*startsWith\('Loading'\)/);
  const ms = Number(src.match(/setTimeout\(arrive, (\d+)\)/)[1]);
  assert.ok(ms <= 400, `fallback ${ms} ms`);
});

test('the sidebar panel stays invisible until its menu is there (LOAD 3)', () => {
  assert.match(css, /\.ax\[data-state="loading"\] :is\(\.ax-side, \.ax-side > \*, \.ax-tools\) \{ visibility: hidden; \}/);
  assert.match(css, /html\.ax-cached \.ax\[data-state="loading"\] :is\(\.ax-side, \.ax-side > \*\) \{ visibility: visible; \}/);
});

test('one focus ring for every control: 2px, dark ink, never paler (A11Y 2)', () => {
  assert.match(css, /\.ax-body :focus-visible:not\(\.ax-content, \[tabindex="-1"\], \[data-ring="parent"\]\) \{ outline: 2px solid var\(--ax-ring\) !important; \}/, 'a search capsule may carry the one ring for its field');
  assert.match(css, /--ax-ring: var\(--ax-label\)/);
  assert.match(css, /\.ax-body \.ax-group :focus-visible \{ outline-offset: -2px; \}/, 'rows in a clipped group ring inside');
});

test('the overlay sidebar takes focus on open, keeps Tab inside, and Escape closes it (A11Y 4)', () => {
  assert.match(src, /opening && overlay\(\)\) \(side\.querySelector\('a\[aria-current="page"\]/);
  assert.match(src, /e\.key === 'Escape' && !e\.defaultPrevented\) \{ setOpen\(false\); tog\.focus\(\)/);
  assert.match(src, /document\.activeElement === last\) \{ e\.preventDefault\(\); first\.focus\(\)/);
});

test('browser: a page with a quiet live region shows as soon as its rows are in, not after the fallback', async (t) => {
  const b = await browser();
  if (!b) return t.skip('needs localhost:8784 and playwright');
  try {
    for (const page of ['people', 'orgs', 'analytics']) {
      const p = await (await b.newContext({ serviceWorkers: 'block' })).newPage();
      await p.addInitScript(() => {
        window.__t = {};
        const mark = () => {
          const h = document.documentElement;
          if (h.classList.contains('ax-in') && !window.__t.shown) window.__t.shown = performance.now();
          if (document.getElementById('v2')?.dataset.state === 'ready' && !window.__t.ready) window.__t.ready = performance.now();
          if (!window.__t.shown) requestAnimationFrame(mark);
        };
        requestAnimationFrame(mark);
      });
      await p.goto(`http://localhost:8784/admin-v3/${page}?mock=1`);
      await p.waitForTimeout(1800);
      const t = await p.evaluate(() => window.__t);
      assert.ok(t.shown, `${page} never showed`);
      assert.ok(t.shown - t.ready < 600, `${page}: shown ${Math.round(t.shown - t.ready)} ms after ready, the old hidden wait was about 900`);
    }
  } finally { await b.close(); }
});

test('browser: no empty grey sidebar before the menu; at 800 wide the sidebar is reachable by keyboard', async (t) => {
  const b = await browser();
  if (!b) return t.skip('needs localhost:8784 and playwright');
  try {
    const p = await (await b.newContext({ serviceWorkers: 'block', viewport: { width: 1440, height: 900 } })).newPage();
    await p.addInitScript(() => {
      window.__empty = 0;
      const look = () => {
        const s = document.getElementById('v2-side');
        if (s && document.body && getComputedStyle(s).visibility !== 'hidden' && !s.children.length) window.__empty++;
        if (performance.now() < 1500) requestAnimationFrame(look);
      };
      requestAnimationFrame(look);
    });
    await p.goto(BASE);
    await p.waitForTimeout(1800);
    assert.equal(await p.evaluate(() => window.__empty), 0, 'the panel was drawn empty');
    await p.setViewportSize({ width: 800, height: 900 });
    await p.reload();
    await p.waitForTimeout(1800);
    await p.focus('#ax-sidetoggle');
    await p.keyboard.press('Enter');
    await p.waitForTimeout(300);
    const inSide = () => p.evaluate(() => document.getElementById('v2-side').contains(document.activeElement));
    assert.equal(await inSide(), true, 'opening moves focus in');
    for (let i = 0; i < 20; i++) { await p.keyboard.press('Tab'); assert.equal(await inSide(), true, `Tab ${i + 1} left the sidebar`); }
    await p.keyboard.press('Escape');
    await p.waitForTimeout(300);
    assert.equal(await p.evaluate(() => document.activeElement.id), 'ax-sidetoggle', 'Escape gives focus back');
    assert.equal(await p.evaluate(() => document.documentElement.classList.contains('ax-side-open')), false);
  } finally { await b.close(); }
});

test('browser: every control of every page rings 2px in the dark ink', async (t) => {
  const b = await browser();
  if (!b) return t.skip('needs localhost:8784 and playwright');
  try {
    const p = await (await b.newContext({ serviceWorkers: 'block', viewport: { width: 1440, height: 800 } })).newPage();
    for (const page of ['today', 'people', 'applications', 'inbox', 'team', 'decisions', 'analytics']) {
      await p.goto(`http://localhost:8784/admin-v3/${page}?mock=1`);
      await p.waitForTimeout(1500);
      const seen = new Set();
      for (let i = 0; i < 60; i++) {
        await p.keyboard.press('Tab');
        const r = await p.evaluate(() => { const a = document.activeElement; if (a === document.body) return null; let c = getComputedStyle(a);
          // a search field rings its whole capsule (one ring, onering guard): take the nearest of it and 3 parents that rings
          for (let e = a, i = 0; e && i < 4; e = e.parentElement, i++) { const s = getComputedStyle(e); if (s.outlineStyle !== 'none' && s.outlineWidth !== '0px') { c = s; break; } }
          return { id: `${a.id}|${a.className}|${a.textContent.slice(0, 12)}`, w: c.outlineWidth, s: c.outlineStyle, c: c.outlineColor }; });
        if (!r) continue;
        if (seen.has(r.id)) break;
        seen.add(r.id);
        assert.deepEqual([r.w, r.s, r.c], ['2px', 'solid', 'rgb(29, 29, 31)'], `${page}: ${r.id}`);
      }
    }
  } finally { await b.close(); }
});

// ---------- suite step 1: the Docs and Forms rows in the kept menu ----------
test('the kept menu selects the Docs or Forms row by path, on suite pages only', () => {
  assert.match(src, /function paintAppRows\(\)/);
  assert.match(src, /who \? paintMenu \+ paintRows : paintMenu/, 'a page without who gets the old script and nothing else');
  assert.match(src, /startsWith\(base \+ '\/'\)/, 'whole path segments only');
  assert.ok(!/side\.innerHTML\s*=/.test(src), 'still no raw innerHTML from storage');
  assert.doesNotMatch(src.slice(src.indexOf('function paintAppRows'), src.indexOf('const paintRows')), /innerHTML/);
});
