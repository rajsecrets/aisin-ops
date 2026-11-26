// The phone guard (owner chose shell C, 25 Nov 2026: docs/build/PHONE-PLAN.md section 8). Under the phone width (760 px,
// ui/phone.js PHONE_MAX) every Admin page is drawn in the phone shell:
//   the tab bar is there with its four tabs (Today, Cohort, Calendar, Inbox) and the sidebar is not drawn
//   no element is wider than the screen, and the page never scrolls sideways
//   every tap target of the shell (top bar, tabs, Now strip, Cohort list, sheets) is 44 px or more
//   the tab bar floats as glass over the page (variation B, 25 Nov 2026): the page scrolls under it, and its last row
//   scrolls fully above the bar; scrolling down shrinks the bar to its icons with the Now strip beside it
// and at 1440 the desktop is as it was: the sidebar, no tab bar, no phone bar.
// Page content that is still the desktop drawing (tables, small controls) is phase 2: each such page is named in PHASE2
// with what it still needs, and the guard fails for any page not named there, so a page fitted once stays fitted.
//   npm run build, then: node --test web/src/astro/admin-v3/guards/phone.test.mjs
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { V3_PAGES } from '../pages.js';
import { PHONE_MAX } from '../../ui/phone.js';

const DIST = fileURLToPath(new URL('../../../../dist/', import.meta.url));
const SRC = fileURLToPath(new URL('../../../', import.meta.url)); // web/src
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.webp': 'image/webp', '.jpg': 'image/jpeg' };
const fileFor = (pathname) => {
  const path = normalize(decodeURIComponent(pathname)).replace(/^([/\\])+/, '');
  return [path, `${path}.html`, join(path, 'index.html')].map((p) => join(DIST, p)).find((f) => f.startsWith(DIST) && existsSync(f) && !/[/\\]$/.test(f) && extname(f));
};

// Pages whose own content is still the desktop drawing at 390 (phase 2, PHONE-PLAN.md section 8). What is measured here:
// 'wide' an element wider than the screen (a table, a strip); 'small' tap targets under 44 px in the page itself.
// Remove a page's entry when its phone screen is built; the guard then holds it.
export const PHASE2 = Object.freeze({
});

test('U67: the Suite lights no tab on a phone (its home, Docs, Forms and Slides, and every page below them); Back still leads to the Cohort list', async () => {
  const S = await import('../shell.views.js');
  for (const [active, path] of [['apps', '/admin-v3/apps'], ['forms', '/forms/automations'], ['forms', '/forms/build'], ['docs', '/docs/doc'], ['', '/slides/deck'], ['', '/slides/']]) {
    assert.equal(S.phoneTabOf(active, path), '', `${path} lights no tab`);
    assert.equal(S.phoneBack({ active, path, cohort: { name: 'Cohort 2' } })?.href, '#cohort', `${path}: Back to the Cohort list`);
  }
  assert.equal(S.phoneTabOf('groups', '/admin-v3/groups'), 'cohort');
  assert.equal(S.phoneTabOf('calendar', '/admin-v3/calendar'), 'calendar');
  assert.equal(S.phoneTabOf('inbox', '/admin-v3/inbox'), 'inbox');
});

test('one phone width: 760 in ui/phone.js, ui/phone.css and the frame\'s phone rules; no other phone width in them', () => {
  assert.equal(PHONE_MAX, 760);
  const css = readFileSync(join(SRC, 'styles', 'admin-v3.css'), 'utf8');
  const phone = css.slice(css.indexOf('the phone shell (owner chose shell C'));
  assert.ok(phone.length > 100, 'admin-v3.css has the phone section');
  assert.deepEqual([...phone.matchAll(/max-width: (\d+)px\)/g)].map((m) => m[1]).filter((w) => w !== '760'), []);
  assert.match(phone, /@media \(max-width: 760px\)/);
});

// runs in the page at 390: the shell's parts and what is too wide or too small
const MEASURE = () => {
  const W = innerWidth;
  // scrolls the page to its end and gives the lowest bottom of what is drawn in it (things in a box that clips or scrolls
  // up and down, and pinned things, are measured by that box), then scrolls back to the top
  const scrollEnd = (content) => {
    content.scrollTop = content.scrollHeight;
    const inFlow = (e) => {
      for (let p = e; p && p !== content; p = p.parentElement) {
        const s = getComputedStyle(p);
        if (s.position === 'fixed' || s.position === 'sticky') return false;
        if (p !== e && s.overflowY !== 'visible') return false;
      }
      return true;
    };
    let low = 0;
    for (const e of content.querySelectorAll('*')) {
      const r = e.getBoundingClientRect();
      const s = getComputedStyle(e);
      if (r.width && r.height && s.visibility !== 'hidden' && !e.closest('[hidden], .vh') && inFlow(e)) low = Math.max(low, r.bottom);
    }
    content.scrollTop = 0;
    return low;
  };
  const vis = (e) => {
    const s = getComputedStyle(e);
    const r = e.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none' && !e.closest('[hidden], [inert], [aria-hidden="true"]');
  };
  // inside a box that scrolls or clips sideways (a strip with its own scroll): that box is measured, not its children
  const clipped = (e) => {
    for (let p = e.parentElement; p && p !== document.body; p = p.parentElement) {
      const ox = getComputedStyle(p).overflowX;
      if (ox !== 'visible') return p.getBoundingClientRect().right <= W + 1 && p.getBoundingClientRect().left >= -1;
    }
    return false;
  };
  const name = (e) => `${e.tagName.toLowerCase()}${e.id ? `#${e.id}` : ''}${e.classList.length ? `.${[...e.classList].slice(0, 2).join('.')}` : ''}`;
  const side = document.querySelector('.ax-side');
  const tabs = [...document.querySelectorAll('#v2-tabs .pt-pt-tab')].filter(vis);
  const shell = [...document.querySelectorAll('.ax-bar .ax-pback, .ax-bar .ax-pme, .ax-bar .p-toolbar-circle, #v2-tabs a, #ax-now a, #ax-co a, #ax-co button')].filter(vis);
  const smallShell = shell.map((e) => [name(e), e.getBoundingClientRect()]).filter(([, r]) => r.width < 44 - 0.5 || r.height < 44 - 0.5).map(([n, r]) => `${n} ${Math.round(r.width)}x${Math.round(r.height)}`);
  const content = document.getElementById('v2-content');
  const wide = [...content.querySelectorAll('*')].filter((e) => vis(e) && !clipped(e)).filter((e) => { const r = e.getBoundingClientRect(); return r.right > W + 1 || r.left < -1; }).slice(0, 3).map(name);
  const small = [...content.querySelectorAll('a[href], button, [role="button"], [role="tab"], input, [tabindex="0"]')].filter((e) => vis(e) && !e.matches('.vh, .v2-skip'))
    .filter((e) => { const r = e.getBoundingClientRect(); return r.width < 44 - 0.5 || r.height < 44 - 0.5; }).length;
  const dock = document.getElementById('v2-tabs').getBoundingClientRect(); // at rest: nothing has scrolled yet
  const lastBottom = scrollEnd(content);
  return {
    sideDrawn: !!side && vis(side),
    tabs: tabs.map((t) => t.dataset.key),
    current: tabs.filter((t) => t.getAttribute('aria-current') === 'page').map((t) => t.dataset.key),
    smallShell,
    sideways: document.scrollingElement.scrollWidth > W + 1,
    wide,
    small,
    covered: lastBottom > dock.top + 1 ? `the last row ends at ${Math.round(lastBottom)}, the bar starts at ${Math.round(dock.top)}` : '',
    face: !!document.getElementById('v2-tabme') && vis(document.getElementById('v2-tabme')),
  };
};

async function setup(t) {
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
  return { b, server, base: `http://127.0.0.1:${server.address().port}` };
}
async function open(b, url, width, height = 844) {
  const ctx = await b.newContext({ viewport: { width, height }, serviceWorkers: 'block', reducedMotion: 'reduce', hasTouch: width <= PHONE_MAX });
  await ctx.route(/^https?:\/\/(?!127\.0\.0\.1)/, (r) => r.abort());
  const p = await ctx.newPage();
  await p.goto(url, { waitUntil: 'load' });
  await p.waitForFunction(() => document.getElementById('v2')?.dataset.state !== 'loading', null, { timeout: 8000 }).catch(() => {});
  await p.waitForTimeout(700);
  return p;
}

const TAB_OF = { today: 'today', calendar: 'calendar', inbox: 'inbox', applications: 'cohort', decisions: 'cohort', groups: 'cohort', sessions: 'cohort', people: 'cohort', feedback: 'cohort', certificates: 'cohort', alumni: 'cohort', library: 'cohort', projects: 'cohort' }; // Hackathons sits beside the cohorts in the switch sheet: no tab is lit; Projects sits under the Cohort list; the Suite (its home, Docs, Forms, Slides) lights no tab (U67)
// focus screens draw no tab bar (PHONE-PLAN rule; declutter review 25 Nov 2026)
const FOCUS = new Set(['setup']);

test('the bar\'s inline title waits for the shell: hidden on a phone until the large title has scrolled away, so it never flashes at load', () => {
  const css = readFileSync(join(SRC, 'styles', 'admin-v3.css'), 'utf8');
  assert.match(css, /html:not\(\[data-lt="compact"\]\) \.ax-bar \.ax-title \{ opacity: 0; \}/);
  assert.doesNotMatch(readFileSync(join(SRC, 'astro', 'admin-v3', 'settings.css'), 'utf8'), /data-lt="compact"\]\) body:has\(\.st-ph/, 'Settings has no copy of the shell rule');
});

test('browser at 390: every Admin page is in the phone shell; four tabs, no sidebar, nothing wider than the screen, 44 px shell targets', async (t) => {
  const s = await setup(t);
  if (!s) return;
  const bad = [];
  try {
    for (const key of V3_PAGES) {
      const p = await open(s.b, `${s.base}/admin-v3/${key}?mock=1&as=owner`, 390);
      const r = await p.evaluate(MEASURE);
      await p.context().close();
      const at = `${key} at 390`;
      if (process.env.PHONE_REPORT) console.log(`${key}	${r.wide.length ? `wide: ${r.wide.join(' ')}` : ''}	${r.small ? `small: ${r.small}` : ''}`); // PHONE_REPORT=1 lists phase 2
      if (r.sideDrawn) bad.push(`${at}: the sidebar is drawn`);
      if (FOCUS.has(key)) {
        if (r.tabs.length) bad.push(`${at}: a focus screen with the tab bar`);
      } else {
        if (r.tabs.join() !== 'today,cohort,calendar,inbox') bad.push(`${at}: tabs ${r.tabs.join(', ') || 'none'}`);
        if (r.current.join() !== (TAB_OF[key] || '')) bad.push(`${at}: the tab marked as here is "${r.current.join()}", not "${TAB_OF[key] || ''}"`);
        if (r.covered) bad.push(`${at}: the end of the page stays under the tab bar: ${r.covered}`);
      }
      if (!r.face) bad.push(`${at}: no face top right`);
      for (const x of r.smallShell) bad.push(`${at}: shell target under 44 px: ${x}`);
      if (r.sideways) bad.push(`${at}: the page scrolls sideways`);
      const known = PHASE2[key] || [];
      if (r.wide.length && !known.includes('wide')) bad.push(`${at}: wider than the screen: ${r.wide.join(', ')}`);
      if (r.small && !known.includes('small')) bad.push(`${at}: ${r.small} tap targets under 44 px in the page`);
    }
  } finally {
    await s.b.close();
    s.server.close();
  }
  assert.deepEqual(bad, []);
});

test('browser at 390: the Cohort tab opens the list, its title opens the switch sheet, the face opens Me as a sheet; Esc and Back close', async (t) => {
  const s = await setup(t);
  if (!s) return;
  try {
    const p = await open(s.b, `${s.base}/admin-v3/today?mock=1&as=owner`, 390);
    await p.click('#v2-tabs .v2-tab[data-key="cohort"]');
    await p.waitForTimeout(300);
    const list = await p.evaluate(() => ({ open: !document.getElementById('ax-co').hidden, hash: location.hash, here: document.querySelector('#v2-tabs [aria-current="page"]')?.dataset.key, rows: [...document.querySelectorAll('#ax-co .ax-co-row .ax-co-l')].map((e) => e.textContent), groups: [...document.querySelectorAll('#ax-co .ax-co-h')].map((e) => e.textContent) }));
    assert.ok(list.open, 'the Cohort list opens');
    assert.equal(list.hash, '#cohort');
    assert.equal(list.here, 'cohort');
    assert.deepEqual(list.groups, ['This week', 'After classes', 'Suite']);
    for (const w of ['Applications', 'Groups', 'Classes', 'People', 'Feedback', 'Docs', 'Forms', 'Slides']) assert.ok(list.rows.includes(w), w);
    await p.click('#v2-cob');
    await p.waitForTimeout(300);
    const sheet = await p.evaluate(() => { const e = document.getElementById('v2-cosheet'); const r = e.getBoundingClientRect(); return { open: !e.hidden, sheet: e.classList.contains('as-sheet'), grab: !!e.querySelector('.pt-grab'), bottom: innerHeight - r.bottom, words: e.innerText }; });
    assert.ok(sheet.open && sheet.sheet, 'the switch is a sheet');
    assert.ok(sheet.grab, 'with a drag handle');
    assert.ok(sheet.bottom <= 16, 'on the bottom of the screen');
    assert.match(sheet.words, /Cohort 3/);
    assert.match(sheet.words, /Hackathons/);
    await p.keyboard.press('Escape');
    await p.waitForTimeout(200);
    assert.equal(await p.evaluate(() => document.activeElement?.id), 'v2-cob', 'focus goes back to the title');
    await p.keyboard.press('Escape');
    await p.waitForTimeout(300);
    assert.equal(await p.evaluate(() => document.getElementById('ax-co').hidden), true, 'Esc closes the list');
    await p.click('#v2-tabme');
    await p.waitForTimeout(300);
    const me = await p.evaluate(() => { const e = document.getElementById('v2-mesheet'); return { open: !e.hidden, sheet: e.classList.contains('as-sheet'), words: e.innerText }; });
    assert.ok(me.open && me.sheet, 'Me is a sheet');
    for (const w of ['Settings', 'Your account', 'Sign out']) assert.ok(me.words.includes(w), w);
    await p.context().close();
    // a cohort page: Back says the cohort and opens the list
    const q = await open(s.b, `${s.base}/admin-v3/groups?mock=1&as=owner`, 390);
    assert.equal((await q.locator('.ax-pback').innerText()).trim(), 'Cohort 2');
    await q.click('.ax-pback');
    await q.waitForTimeout(300);
    assert.equal(await q.evaluate(() => document.getElementById('ax-co').hidden), false, 'Back opens the Cohort list');
    await q.context().close();
    // a page below a page: Back names it
    const d = await open(s.b, `${s.base}/admin-v3/decisions?mock=1&as=owner`, 390);
    assert.equal((await d.locator('.ax-pback').innerText()).trim(), 'Applications');
    await d.context().close();
  } finally {
    await s.b.close();
    s.server.close();
  }
});

test('browser: the Now strip shows on a page opened straight from a link while a class is on (no Today first); not for a reviewer', async (t) => {
  const s = await setup(t);
  if (!s) return;
  try {
    const ctx = await s.b.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block', reducedMotion: 'reduce' });
    await ctx.route(/^https?:\/\/(?!127\.0\.0\.1)/, (r) => r.abort());
    const p = await ctx.newPage();
    // a new tab, Today never opened: the shell asks the shared source (now.source.js) itself
    const read = (pg) => pg.evaluate(() => { const a = document.querySelector('#ax-now:not([hidden]) a.pt-now-go'); return a ? { text: a.innerText, href: a.getAttribute('href'), h: a.getBoundingClientRect().height } : null; });
    await p.goto(`${s.base}/admin-v3/people?mock=1&as=owner`, { waitUntil: 'load' });
    await p.waitForTimeout(1800);
    const strip = await read(p);
    if (!strip) {
      const q = await ctx.newPage();
      await q.goto(`${s.base}/admin-v3/today?mock=1&as=owner`, { waitUntil: 'load' });
      await q.waitForTimeout(1200);
      const live = await q.evaluate(() => /in class|Live|Started/i.test(document.querySelector('#today')?.innerText || ''));
      if (!live) return t.skip('the sample has no class in progress at this hour');
    }
    assert.ok(strip, 'the strip is on People, opened first in a new tab');
    assert.match(strip.text, /in class/);
    assert.match(strip.text, /Until/);
    assert.match(strip.href, /^\/admin-v3\//);
    assert.ok(strip.h >= 44);
    const r = await ctx.newPage();
    await r.goto(`${s.base}/admin-v3/applications?mock=1&as=reviewer`, { waitUntil: 'load' });
    await r.waitForTimeout(1500);
    assert.equal(await read(r), null, 'no strip for a reviewer (no Today for them)');
    await ctx.close();
  } finally {
    await s.b.close();
    s.server.close();
  }
});

// U52: the search sheet's field has room inside: the words never touch its edge, and no ring hugs them
test('browser at 390: the search field is a filled capsule with 12 px inside, no ring on its text', async (t) => {
  const s = await setup(t);
  if (!s) return;
  try {
    const p = await open(s.b, `${s.base}/admin-v3/people?mock=1&as=owner`, 390);
    await p.waitForTimeout(800);
    await p.click('#v2-topr button');
    await p.waitForTimeout(400);
    const f = await p.evaluate(() => { const i = document.getElementById('v2-q'); const c = getComputedStyle(i); return { pad: parseFloat(c.paddingLeft), outline: c.outlineStyle, bg: c.backgroundColor, h: i.getBoundingClientRect().height, focus: document.activeElement === i }; });
    assert.ok(f.focus, 'the field has focus');
    assert.ok(f.pad >= 12, `12 px inside (${f.pad})`);
    assert.equal(f.outline, 'none');
    assert.notEqual(f.bg, 'rgba(0, 0, 0, 0)', 'a filled capsule');
    assert.ok(f.h >= 44);
    await p.context().close();
  } finally {
    await s.b.close();
    s.server.close();
  }
});

// The Now strip's X (owner, 25 Nov 2026: "make this Group D thing a cross to remove it"): hidden for that class on every
// page of this browser until it ends; the next class shows it again; the X is a 44 px button a keyboard reaches.
test('browser: the Now strip X hides it for that class on every page, by tap, key or swipe down; the next class shows it', async (t) => {
  const s = await setup(t);
  if (!s) return;
  try {
    const ctx = await s.b.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block', reducedMotion: 'reduce', hasTouch: true });
    await ctx.route(/^https?:\/\/(?!127\.0\.0\.1)/, (r) => r.abort());
    const p = await ctx.newPage();
    const live = (group, until) => p.evaluate(([g, u]) => {
      const at = Date.now();
      sessionStorage.setItem('aisi:v3:now-asked', String(Date.now())); // the shared source is not asked: this record is the class
      sessionStorage.setItem('aisi:v3:now', JSON.stringify({ title: `${g}, in class`, until: u, href: '/admin-v3/sessions?mock=1', start: at - 3600000, end: at + 3600000 }));
    }, [group, until]);
    const strip = () => p.evaluate(() => { const c = document.querySelector('#ax-now:not([hidden]) .pt-now'); return c ? c.innerText : null; });
    await p.goto(`${s.base}/admin-v3/people?mock=1&as=owner`, { waitUntil: 'load' });
    await live('Group D', '10:00 pm');
    await p.reload({ waitUntil: 'load' });
    await p.waitForTimeout(900);
    assert.match((await strip()) || '', /Group D/, 'the strip shows');
    const x = await p.evaluate(() => { const b = document.querySelector('#ax-now .pt-now-x'); const r = b.getBoundingClientRect(); return { w: r.width, h: r.height, name: b.getAttribute('aria-label'), tag: b.tagName }; });
    assert.deepEqual({ name: x.name, tag: x.tag }, { name: 'Hide until the next class', tag: 'BUTTON' });
    assert.ok(x.w >= 44 && x.h >= 44, `the X is 44 px (${x.w} x ${x.h})`);
    await p.click('#ax-now .pt-now-x');
    await p.waitForTimeout(300);
    assert.equal(await strip(), null, 'gone after the X');
    for (const page of ['calendar', 'groups']) {
      await p.goto(`${s.base}/admin-v3/${page}?mock=1&as=owner`, { waitUntil: 'load' });
      await p.waitForTimeout(700);
      assert.equal(await strip(), null, `still hidden on ${page}`);
    }
    // the next class shows it again; a keyboard can put it away too, and focus moves to the tab bar
    await live('Group E', '11:00 pm');
    await p.reload({ waitUntil: 'load' });
    await p.waitForTimeout(900);
    assert.match((await strip()) || '', /Group E/, 'the next class shows');
    await p.focus('#ax-now .pt-now-x');
    await p.keyboard.press('Enter');
    await p.waitForTimeout(300);
    assert.equal(await strip(), null, 'Enter on the X hides it');
    assert.ok(await p.evaluate(() => !!document.activeElement?.closest('#v2-tabs .pt-pt')), 'focus is on the tab bar');
    // a swipe down puts it away too, and never opens the class
    await live('Group F', '11:30 pm');
    await p.reload({ waitUntil: 'load' });
    await p.waitForTimeout(900);
    const box = await p.evaluate(() => { const r = document.querySelector('#ax-now .pt-now-go').getBoundingClientRect(); return { x: r.left + 40, y: r.top + r.height / 2 }; });
    const url = p.url();
    await p.mouse.move(box.x, box.y);
    await p.mouse.down();
    for (let i = 1; i <= 8; i++) await p.mouse.move(box.x, box.y + i * 10);
    await p.mouse.up();
    await p.waitForTimeout(400);
    assert.equal(await strip(), null, 'a swipe down hides it');
    assert.equal(p.url(), url, 'the swipe did not open the class');
    await ctx.close();
  } finally {
    await s.b.close();
    s.server.close();
  }
});

// The floating glass tab bar (owner chose variation B, 25 Nov 2026: mockups/m26-phone/tabbar-compare.html).
const DOCK = () => {
  const t = document.getElementById('v2-tabs');
  const ul = t.querySelector('.pt-pt');
  const now = t.querySelector('.pt-now');
  const box = (e) => { const r = e.getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, b: r.bottom, w: r.width, h: r.height }; };
  const s = getComputedStyle(ul);
  return {
    mini: t.classList.contains('pt-mini'),
    bar: box(ul),
    radius: parseFloat(s.borderTopLeftRadius),
    blur: `${s.backdropFilter} ${s.webkitBackdropFilter || ''}`,
    bg: s.backgroundColor,
    anim: s.animationName,
    tabs: [...ul.querySelectorAll('.pt-pt-tab')].map((a) => ({ key: a.dataset.key, ...box(a), label: box(a.querySelector('.pt-pt-l')).w, font: getComputedStyle(a.querySelector('.pt-pt-l')).fontSize, color: getComputedStyle(a).color, here: a.getAttribute('aria-current') === 'page' })),
    now: now ? box(now) : null,
    W: innerWidth,
    H: innerHeight,
  };
};
// a live class kept for this tab, so the Now strip shows on every page whatever the hour (the sample's clock is its own
// day, so the class ends far enough ahead for any sample day)
const LIVE = () => sessionStorage.setItem('aisi:v3:now', JSON.stringify({ title: 'Group D, in class', until: '10:00 pm', href: '/admin-v3/sessions', start: Date.now() - 3600000, end: Date.now() + 60 * 86400000 }));
async function scrollTo(p, sel, ys) {
  for (const y of ys) {
    await p.evaluate(([q, v]) => { const e = document.querySelector(q); e.scrollTop = v === 'end' ? e.scrollHeight : v; }, [sel, y]);
    await p.waitForTimeout(120);
  }
  return p.evaluate(DOCK);
}

test('browser at 390: the tab bar floats as a glass capsule; scrolling down shrinks it to icons with the Now pill beside it; up brings it back', async (t) => {
  const s = await setup(t);
  if (!s) return;
  const bad = [];
  try {
    // pages that scroll well past 400 px (Applications on a phone is the short ladder since e03ab2d, 187 px of scroll)
    for (const key of ['today', 'groups', 'people']) {
      const ctx = await s.b.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block', reducedMotion: 'no-preference', hasTouch: true });
      await ctx.route(/^https?:\/\/(?!127\.0\.0\.1)/, (r) => r.abort());
      await ctx.addInitScript(LIVE);
      const p = await ctx.newPage();
      await p.goto(`${s.base}/admin-v3/${key}?mock=1&as=owner`, { waitUntil: 'load' });
      await p.waitForFunction(() => document.getElementById('v2')?.dataset.state !== 'loading', null, { timeout: 8000 }).catch(() => {});
      await p.waitForTimeout(700);
      const at = (w) => `${key} ${w}`;
      // at rest
      const r = await p.evaluate(DOCK);
      if (r.mini) bad.push(at('at rest: the bar is small'));
      if (Math.abs(r.bar.l - 12) > 1 || Math.abs(r.W - r.bar.r - 12) > 1) bad.push(at(`at rest: the bar is not 12 px from the sides (${Math.round(r.bar.l)}, ${Math.round(r.W - r.bar.r)})`));
      if (r.H - r.bar.b < 11.5) bad.push(at(`at rest: the bar is ${Math.round(r.H - r.bar.b)} px from the foot, not floating`));
      if (r.radius < 24) bad.push(at(`at rest: the bar is not a capsule (radius ${r.radius})`));
      if (!/blur\(24px\)/.test(r.blur)) bad.push(at(`at rest: no glass blur (${r.blur})`));
      if (!/rgba\(255, 255, 255, 0\.62\)/.test(r.bg)) bad.push(at(`at rest: the glass is ${r.bg}`));
      if (r.tabs.map((x) => x.key).join() !== 'today,cohort,calendar,inbox') bad.push(at('at rest: not the four tabs'));
      for (const x of r.tabs) {
        if (x.w < 44 || x.h < 44) bad.push(at(`at rest: ${x.key} is ${Math.round(x.w)}x${Math.round(x.h)}`));
        if (x.label <= 1) bad.push(at(`at rest: ${x.key} has no label`));
        if (x.font !== '11px') bad.push(at(`at rest: ${x.key} label is ${x.font}`));
        if (x.here && x.color !== 'rgb(155, 28, 46)') bad.push(at(`at rest: the tab you are in is ${x.color}`));
      }
      // Home (Today) draws the live class as its hero, so the strip hides there (owner chose Home A, 25 Nov 2026)
      if (key === 'today') {
        if (r.now) bad.push(at('the Now strip shows on Home, where the hero already says it'));
      } else if (!r.now) bad.push(at('the Now strip is not drawn'));
      else if (r.now.b > r.bar.t - 4 || Math.abs(r.now.l - r.bar.l) > 1) bad.push(at('at rest: the Now strip is not its own card just above the bar'));
      // scrolling down
      const d = await scrollTo(p, '#v2-content', [0, 120, 260, 400]);
      if (!d.mini) bad.push(at('scrolled down: the bar did not shrink'));
      for (const x of d.tabs) {
        if (x.label > 1) bad.push(at(`scrolled down: ${x.key} still shows its label`));
        if (x.w < 44 || x.h < 44) bad.push(at(`scrolled down: ${x.key} is ${Math.round(x.w)}x${Math.round(x.h)}`));
      }
      if (d.bar.w > 230) bad.push(at(`scrolled down: the small bar is ${Math.round(d.bar.w)} px wide`));
      if (d.now && (d.now.l < d.bar.r || Math.abs((d.now.t + d.now.b) / 2 - (d.bar.t + d.bar.b) / 2) > 2 || d.now.r > d.W - 11)) bad.push(at('scrolled down: the Now pill is not beside the bar on the same line'));
      if (d.H - d.bar.b < 11.5) bad.push(at('scrolled down: the small bar is not floating'));
      // a little back up, then the top
      const u = await scrollTo(p, '#v2-content', [380, 330]);
      if (u.mini) bad.push(at('scrolled up: the full bar did not come back'));
      const z = await scrollTo(p, '#v2-content', [500, 700, 0]);
      if (z.mini || z.tabs.some((x) => x.label <= 1)) bad.push(at('at the top: the full bar did not come back'));
      await ctx.close();
    }
    // the Cohort list scrolls under the same glass and shrinks it the same way
    const ctx = await s.b.newContext({ viewport: { width: 390, height: 640 }, serviceWorkers: 'block', reducedMotion: 'reduce', hasTouch: true });
    await ctx.route(/^https?:\/\/(?!127\.0\.0\.1)/, (r) => r.abort());
    const p = await ctx.newPage();
    await p.goto(`${s.base}/admin-v3/today?mock=1&as=owner`, { waitUntil: 'load' });
    await p.waitForTimeout(900);
    await p.click('#v2-tabs .v2-tab[data-key="cohort"]');
    await p.waitForTimeout(300);
    const rest = await p.evaluate(DOCK);
    const c = await scrollTo(p, '#ax-co .ax-co-in', [0, 100, 200, 'end']);
    if (!c.mini) bad.push('Cohort list: scrolling down did not shrink the bar');
    if (c.anim !== 'none') bad.push(`Cohort list: the bar moves under reduced motion (${c.anim})`);
    const last = await p.evaluate(() => [...document.querySelectorAll('#ax-co .ax-co-row')].pop().getBoundingClientRect().bottom);
    const top = rest.now ? Math.min(rest.now.t, rest.bar.t) : rest.bar.t; // the dock's top at rest
    if (last > top + 1) bad.push(`Cohort list: the last row ends at ${Math.round(last)}, under the bar`);
    await ctx.close();
  } finally {
    await s.b.close();
    s.server.close();
  }
  assert.deepEqual(bad, []);
});

// The page shows at once (25 Nov 2026: Today and Slides stayed grey 3 to 4 seconds while the frame waited for its script).
// The page has no entrance now; the main content is fully opaque 300 ms after load.
test('browser: the main content is fully opaque within 300 ms of load, at 390 and 1440, with motion on', async (t) => {
  const s = await setup(t);
  if (!s) return;
  const bad = [];
  try {
    for (const width of [390, 1440]) {
      for (const path of ['admin-v3/today', 'admin-v3/applications', 'admin-v3/groups', 'slides/']) {
        const ctx = await s.b.newContext({ viewport: { width, height: 844 }, serviceWorkers: 'block', reducedMotion: 'no-preference' });
        await ctx.route(/^https?:\/\/(?!127\.0\.0\.1)/, (r) => r.abort());
        const p = await ctx.newPage();
        await p.goto(`${s.base}/${path}?mock=1&as=owner`, { waitUntil: 'load' });
        await p.waitForTimeout(300);
        const op = await p.evaluate(() => { let o = 1; for (let e = document.getElementById('v2-content'); e; e = e.parentElement) o *= Number(getComputedStyle(e).opacity); return o; });
        await ctx.close();
        if (op < 0.999) bad.push(`${path} at ${width}: opacity ${op.toFixed(2)} 300 ms after load`);
      }
    }
  } finally {
    await s.b.close();
    s.server.close();
  }
  assert.deepEqual(bad, []);
});

test('nothing in the frame stylesheet hides the page content or holds it back for the page script', () => {
  const css = readFileSync(join(SRC, 'styles', 'admin-v3.css'), 'utf8');
  // the rules that style the content box itself (not its children, not its focus ring)
  const rules = [...css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]*)\{([^{}]*)\}/g)].filter(([, sel]) => sel.split(',').some((x) => x.trim().endsWith('.ax-content')));
  assert.ok(rules.length > 0);
  for (const [sel, body] of rules) assert.doesNotMatch(body, /opacity|visibility: hidden|animation|transition/, `${sel.trim()} holds the page back`);
  assert.doesNotMatch(css, /\.ax-in \.ax-content/);
});

test('browser at 1440: the desktop is as it was: the sidebar, no tab bar, no phone bar, no Now strip', async (t) => {
  const s = await setup(t);
  if (!s) return;
  const bad = [];
  try {
    for (const key of ['today', 'applications', 'calendar', 'inbox', 'settings']) {
      const p = await open(s.b, `${s.base}/admin-v3/${key}?mock=1&as=owner`, 1440, 900);
      const r = await p.evaluate(() => {
        const shown = (sel) => { const e = document.querySelector(sel); return !!e && getComputedStyle(e).display !== 'none' && e.getBoundingClientRect().height > 0; };
        return { side: shown('.ax-side'), tabs: shown('#v2-tabs'), appbar: shown('.ax-pme'), co: shown('#ax-co'), phone: document.documentElement.classList.contains('ax-phone') };
      });
      await p.context().close();
      if (!r.side) bad.push(`${key}: no sidebar at 1440`);
      if (r.tabs || r.appbar || r.co || r.phone) bad.push(`${key}: phone parts at 1440 ${JSON.stringify(r)}`);
    }
  } finally {
    await s.b.close();
    s.server.close();
  }
  assert.deepEqual(bad, []);
});

// Check in from the Now strip (PHONE-PLAN.md section 14, approved 25 Nov 2026): a swipe up or the handle opens the class
// in place over the page, above the floating tab bar; a tap on a face marks it and Check in goes through the same queue as
// Class now; Esc gives focus back to the strip; the X still hides it; a swipe up never opens the class page.
test('browser at 390: the Now strip opens in place on a swipe up and on its handle; marks and Check in through the queue; focus comes back; the X still hides', async (t) => {
  const s = await setup(t);
  if (!s) return;
  try {
    const ctx = await s.b.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block', reducedMotion: 'reduce', hasTouch: true });
    await ctx.route(/^https?:\/\/(?!127\.0\.0\.1)/, (r) => r.abort());
    const p = await ctx.newPage();
    // the page's clock, so the test can move it on to when Check in opens (15 min before the class ends, 9:45 pm in the
    // sample: the sample moment is 9:40 pm, Group D in class until 10:00 pm)
    await p.clock.install();
    await p.goto(`${s.base}/admin-v3/calendar?mock=1&as=owner`, { waitUntil: 'load' });
    await p.evaluate(() => {
      const at = Date.now();
      sessionStorage.setItem('aisi:v3:now-asked', String(at));
      sessionStorage.setItem('aisi:v3:now', JSON.stringify({ title: 'Group D, in class', until: '10:00 pm', href: '/admin-v3/sessions?cohort=mock-cohort-2#session-mock-cohort-2-g004-s3', start: at - 3600000, end: at + 3600000 }));
    });
    await p.reload({ waitUntil: 'load' });
    await p.waitForSelector('#ax-now .pt-now-hd', { timeout: 8000 });
    const hd = await p.evaluate(() => { const r = document.querySelector('#ax-now .pt-now-hd').getBoundingClientRect(); return { w: r.width, h: r.height, name: document.querySelector('#ax-now .pt-now-hd').getAttribute('aria-label') }; });
    assert.ok(hd.w >= 44 && hd.h >= 44, `the handle is 44 px (${hd.w} x ${hd.h})`);
    assert.equal(hd.name, 'Check in here: who is here');
    // a swipe up opens the sheet and never the class page
    const url = p.url();
    const box = await p.evaluate(() => { const r = document.querySelector('#ax-now .pt-now-go').getBoundingClientRect(); return { x: r.left + 40, y: r.top + r.height / 2 }; });
    await p.mouse.move(box.x, box.y);
    await p.mouse.down();
    for (let i = 1; i <= 6; i++) await p.mouse.move(box.x, box.y - i * 8);
    await p.mouse.up();
    await p.waitForSelector('#ax-nw [data-act="cn-tap"]', { timeout: 8000 });
    assert.equal(p.url(), url, 'the swipe up did not open the class page');
    const look = await p.evaluate(() => {
      const sh = document.getElementById('ax-nw');
      const bar = document.querySelector('#v2-tabs .pt-pt').getBoundingClientRect();
      return { bottom: sh.getBoundingClientRect().bottom, bar: bar.top, crimson: sh.querySelectorAll('.p-button-primary').length, small: [...sh.querySelectorAll('button, a')].filter((e) => e.getClientRects().length).filter((e) => { const r = e.getBoundingClientRect(); return r.width < 43.5 || r.height < 43.5; }).length, inside: !!document.activeElement.closest('#ax-nw') };
    });
    assert.ok(look.bottom <= look.bar, 'the sheet ends above the floating tab bar, which stays in view');
    assert.equal(look.crimson, 1, 'crimson once: Check in');
    assert.equal(look.small, 0, 'every target 44 px');
    assert.ok(look.inside, 'focus is in the sheet');
    // a tap on a face marks it, in the same queue as Class now
    await p.click('#ax-nw [data-act="cn-tap"] >> nth=0');
    const kept = await p.evaluate(() => {
      const k = Object.keys(localStorage).find((x) => x.startsWith('aisin:queue:v1:classes:'));
      return k ? JSON.parse(localStorage.getItem(k)).items.map((i) => i.data.kind) : [];
    });
    assert.deepEqual(kept, ['mark'], 'the mark is kept on this phone, in the classes queue');
    assert.equal(await p.getAttribute('#ax-nw [data-act="cn-tap"] >> nth=0', 'aria-pressed'), 'true');
    // Esc closes it and focus goes back to the strip
    await p.keyboard.press('Escape');
    await p.waitForTimeout(200);
    assert.equal(await p.evaluate(() => !!document.getElementById('ax-nw')), false, 'Esc closes it');
    assert.ok(await p.evaluate(() => !!document.activeElement.closest('#ax-now')), 'focus is back on the strip');
    // the handle opens it too; Check in with no signal is kept, then sent when the signal is back (at 9:46 pm, once
    // Check in is open: 15 min before the class ends)
    await p.clock.fastForward('06:00');
    await p.click('#ax-now .pt-now-hd');
    await p.waitForSelector('#ax-nw [data-act="cn-in"]', { timeout: 8000 });
    await ctx.setOffline(true);
    await p.click('#ax-nw [data-act="cn-in"]');
    await p.waitForTimeout(300);
    assert.match(await p.innerText('#ax-nw [data-act="cn-in"]'), /^Checked in at \d{1,2}:\d{2} (am|pm)$/);
    assert.match(await p.innerText('#ax-nw .ss-cn-st'), /Saved on this phone, sends when online/);
    await ctx.setOffline(false);
    await p.waitForFunction(() => { const k = Object.keys(localStorage).find((x) => x.startsWith('aisin:queue:v1:classes:')); return k && JSON.parse(localStorage.getItem(k)).items.length === 0; }, null, { timeout: 8000 });
    await p.waitForFunction(() => /Sent\. The check-in is saved\./.test(document.getElementById('ax-nw')?.innerText || ''), null, { timeout: 8000 });
    assert.equal(await p.evaluate(() => document.querySelectorAll('#ax-nw [data-act="cn-in"]').length), 0, 'sent: no second Check in');
    await p.keyboard.press('Escape');
    // Message the group opens the Write to people sheet; nothing goes before Send
    await p.click('#ax-now .pt-now-hd');
    await p.waitForSelector('#ax-nw [data-nw="mail"]', { timeout: 8000 });
    await p.click('#ax-nw [data-nw="mail"]');
    await p.waitForSelector('.ax-nw-mail form[data-form="email"]');
    assert.equal(await p.inputValue('.ax-nw-mail [name=subject]'), '', 'nothing written for the person');
    await p.click('.ax-nw-mail [data-close]');
    // the X still hides the strip
    await p.waitForSelector('#ax-now .pt-now-x');
    await p.click('#ax-now .pt-now-x');
    await p.waitForTimeout(300);
    assert.equal(await p.evaluate(() => !!document.querySelector('#ax-now:not([hidden]) .pt-now')), false, 'the X hides it');
    await ctx.close();
  } finally {
    await s.b.close();
    s.server.close();
  }
});

// Home's hero (owner chose Home A, 25 Nov 2026): Check in keeps the card's 16 px inside at every phone width
test('browser: Home hero Check in sits inside the card with its 16 px at 390, 375 and 320', async (t) => {
  const s = await setup(t);
  if (!s) return;
  try {
    for (const width of [390, 375, 320]) {
      const ctx = await s.b.newContext({ viewport: { width, height: 844 }, serviceWorkers: 'block', reducedMotion: 'reduce', hasTouch: true });
      await ctx.route(/^https?:\/\/(?!127\.0\.0\.1)/, (r) => r.abort());
      const p = await ctx.newPage();
      await p.goto(`${s.base}/admin-v3/today?mock=1&as=owner`, { waitUntil: 'load' });
      await p.waitForSelector('.td-lk-btn', { timeout: 8000 });
      const m = await p.evaluate(() => {
        const card = document.querySelector('.td-lk').getBoundingClientRect();
        const btn = document.querySelector('.td-lk-btn').getBoundingClientRect();
        const foot = document.querySelector('.td-lk-foot');
        return { inside: card.right - btn.right, h: btn.height, spill: foot.scrollWidth - foot.clientWidth };
      });
      assert.ok(m.inside >= 15.5, `${width}: Check in is ${Math.round(m.inside)} px from the card's edge`);
      assert.ok(m.h >= 44, `${width}: Check in is 44 px tall`);
      assert.equal(m.spill, 0, `${width}: nothing in the card's foot runs past it`);
      await ctx.close();
    }
  } finally {
    await s.b.close();
    s.server.close();
  }
});
