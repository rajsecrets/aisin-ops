// The basics guard (owner, 25 Nov 2026: "these are the basics", "there are a lot of inconsistencies everywhere, settings
// to calendar"). Each test is one lesson in docs/build/BASICS-LESSONS.md, so a kind of mistake found once is caught
// every time after. The first part reads the source (fast, no browser); the second opens the built app in the sample
// as several roles in a real browser (skipped, not failed, when web/dist is not built or no browser can start).
//   npm run build, then: node --test --test-concurrency=1 web/src/astro/admin-v3/guards/basics.test.mjs
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { V3_PAGES } from '../pages.js';
import { H0, H1 } from '../calendar.view.js';
import { clock, hourLabel, spanWords } from '../../meet/time.js';
import { timeWords } from '../../ui/datepick.js';
import { PAGES } from '../../admin-v2/shell.js';

const ASTRO = fileURLToPath(new URL('../../', import.meta.url)); // web/src/astro
const DIST = fileURLToPath(new URL('../../../../dist/', import.meta.url));
const files = (dir) =>
  readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (name === 'node_modules' || name.startsWith('.')) return [];
    return statSync(p).isDirectory() ? files(p) : [p];
  });
// the new app only: admin-v2 is the old Admin (never opened by the new one), kept as it is
const APP = files(ASTRO)
  .map((f) => ({ f, rel: relative(ASTRO, f).split(sep).join('/') }))
  .filter(({ rel }) => /\.(js|astro|html)$/.test(rel) && !/\.test\.mjs$|\.mock\.|mock\.js$/.test(rel) && !rel.startsWith('admin-v2/'));

// ---------- 1. every number with minus and plus can be typed (lesson 1) ----------
test('lesson 1: no hand-made minus, number, plus; no browser number field (the kit stepper, ui/stepper.js)', () => {
  // a number field that may stay empty ("No limit") is not a stepper: named here with the reason
  const ALLOW = new Map([['forms/builder.view.js', 'Most words or characters: empty means no limit, so it is a plain field']]);
  const bad = [];
  for (const { f, rel } of APP) {
    if (rel === 'ui/stepper.js' || ALLOW.has(rel)) continue;
    const src = readFileSync(f, 'utf8');
    if (/type="number"/.test(src)) bad.push(`${rel}: a browser number field`);
    // minus, a read-only <output>, plus: the old hand-made stepper
    if (/(minus|&#8722;|−)[\s\S]{0,400}<output[\s\S]{0,400}(plus|>\+<)/.test(src)) bad.push(`${rel}: minus, <output>, plus`);
  }
  assert.deepEqual(bad, [], 'use stepperHtml from ui/stepper.js');
});

// ---------- 2. one way to write a time (lesson 2) ----------
test('lesson 2: one time format, 7:00 pm and 7:00 to 9:00 pm; only a grid hour label says 7 pm; never 22:00', () => {
  assert.equal(clock(22 * 60), '10:00 pm');
  assert.equal(clock(0), '12:00 am');
  assert.equal(clock(9 * 60 + 30), '9:30 am');
  assert.equal(spanWords(19 * 60, 21 * 60), '7:00 to 9:00 pm');
  assert.equal(hourLabel(19 * 60), '7 pm');
  assert.equal(timeWords('22:00'), '10:00 pm', 'the kit time menu says it the same way');
  // no formatter writes a 24 hour clock for people to read: "${pad(h)}:00" as a label
  const bad = [];
  for (const { f, rel } of APP) {
    const lines = readFileSync(f, 'utf8').split(/\r?\n/);
    lines.forEach((l, i) => {
      if (/=>\s*`\$\{String\([a-z]+\)\.padStart\(2, '0'\)\}:00`/.test(l)) bad.push(`${rel}:${i + 1}`);
    });
  }
  assert.deepEqual(bad, [], 'a 24 hour label (22:00): write 10:00 pm');
});

// ---------- 3. every time grid is the whole day (lesson 3) ----------
test('lesson 3: the calendar grid covers 24 hours (whose day starts at 7 am?)', () => {
  assert.equal(H0, 0);
  assert.equal(H1, 24 * 60);
  const cal = readFileSync(join(ASTRO, 'admin-v3/calendar.client.js'), 'utf8');
  assert.doesNotMatch(cal, /for \(let h = 7; h <= 22;/, 'the Find a time hours menu covers the whole day');
});

// one separator in a line of facts: commas, as the Admin writes them ("Sat 28 Nov, 4:00 pm, Indiranagar"), never middle dots (U56)
test('lesson 2: member pages separate a line with commas, never middle dots; only a page title keeps its dot', () => {
  // the facilitator page's lines are built by cohort-facilitator.server.js, which is bundled into the functions (tools/bundle-shared.mjs): left for a functions change
  const OPEN = new Set(['member/cohort-facilitator.server.js', 'member/cohort-facilitator.main.html']);
  const bad = APP.filter(({ rel }) => rel.startsWith('member/') && !OPEN.has(rel)).flatMap(({ f, rel }) => readFileSync(f, 'utf8').split('\n').filter((l) => l.includes(' · ') && !/· AI Safety India/.test(l)).map((l) => `${rel}: ${l.trim().slice(0, 80)}`));
  assert.deepEqual(bad, []);
});

// ---------- 4. the sidebar never offers a page that only says Ask an admin (lesson 6) ----------
test('lesson 6: a page with its own power gate has the same powers in the sidebar list (PAGES)', () => {
  const gate = (key) => PAGES.find((p) => p.key === key)?.powers;
  // Hackathons and Impact gate on the Analytics power for all cohorts (hackathons.client.js, impact.client.js)
  assert.deepEqual(gate('hackathons'), ['analytics']);
  assert.deepEqual(gate('impact'), ['analytics']);
  for (const key of ['hackathons', 'impact']) {
    const src = readFileSync(join(ASTRO, `admin-v3/${key}.client.js`), 'utf8');
    assert.match(src, /Analytics power/, `${key}: the page's own gate is still the Analytics power`);
  }
});

// ---------- 5. one sample person, one face (lesson 7) ----------
test('lesson 7: the sample member has her cast face in the header and Community; Priya Sharma has hers on the facilitator page', async () => {
  const data = readFileSync(join(ASTRO, 'member/data.ts'), 'utf8');
  const seed = data.match(/MOCK_FACE = '([^']+)'/)[1];
  const name = data.match(/MOCK_NAME = '([^']+)'/)[1];
  const { castSeed } = await import('../sample.cast.js');
  assert.equal(castSeed(name), seed, 'the header face is the cast face of the sample member');
  const fac = readFileSync(join(ASTRO, 'member/cohort-facilitator.main.html'), 'utf8');
  assert.match(fac, new RegExp(`hello: 'Hi Priya'[^\\n]*seed: '${castSeed('Priya Sharma')}'`));
  const { SAMPLE_ME, SAMPLE_PEOPLE } = await import('../../member/people-gallery.mock.js');
  assert.equal(SAMPLE_ME.seed, seed);
  assert.equal(SAMPLE_PEOPLE.find((p) => p.name === name).seed, seed);
});

// ---------- in a real browser ----------
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.ico': 'image/x-icon', '.webp': 'image/webp', '.jpg': 'image/jpeg' };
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
async function browser(t) {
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
async function pageAt(b, base, path, as = 'owner', width = 1440) {
  const ctx = await b.newContext({ viewport: { width, height: 900 }, serviceWorkers: 'block', reducedMotion: 'reduce' });
  await ctx.route(/^https?:\/\/(?!127\.0\.0\.1)/, (r) => r.abort());
  const p = await ctx.newPage();
  await p.goto(`${base}${path}${path.includes('?') ? '&' : '?'}mock=1&as=${as}`, { waitUntil: 'load' });
  await p.waitForTimeout(900);
  return p;
}
const SUITE = ['/slides/', '/slides/deck?id=open-evening', '/forms/', '/forms/build', '/forms/results', '/docs', '/docs/doc?id=s_g4w3', '/meet/answer', '/meet/book', '/account', '/account/course', '/account/facilitator', '/account/choose-group'];

// runs in the page: times written two ways, and sentences said twice
const READ = () => {
  const vis = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== 'hidden'; };
  const out = { t24: [], bare: [], twice: [], font: [] };
  // every Puppertino button in our font: its own rule names -apple-system (U34)
  for (const e of document.querySelectorAll('.p-button')) if (vis(e) && !/^"?(Satoshi|Libre Baskerville)/.test(getComputedStyle(e).fontFamily)) out.font.push(`"${e.textContent.trim().slice(0, 30)}" in ${getComputedStyle(e).fontFamily.split(',')[0]}`);
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const el = n.parentElement;
    if (!el || !vis(el) || el.closest('script, style, [aria-hidden="true"]')) continue;
    const t = n.textContent;
    // 24 hour: 22:00, not a zone (GMT+5:30), not the first half of a 12 hour range (7:00 to 9:00 pm)
    for (const m of t.matchAll(/(?<![\d:+.])([01]?\d|2[0-3]):[0-5]\d(?![\d:])(?!\s?(am|pm))(?! to \d{1,2}:\d\d\s?(am|pm))/g)) out.t24.push(`${m[0]} in "${t.trim().slice(0, 60)}"`);
    // a bare hour (7 pm) outside a grid's hour labels (absolutely placed by top:) and the first half of a range
    if (!el.closest('[style*="top:"]') && !el.matches('.cl-pt'))
      for (const m of t.matchAll(/(?<![\d:])\b(1[0-2]|[1-9]) (am|pm)\b/g)) out.bare.push(`${m[0]} in "${t.trim().slice(0, 60)}"`);
  }
  const seen = new Map();
  // the lines that say how things stand (the line under a title, an empty or calm state): said once per page
  for (const e of document.querySelectorAll('.ax-lead, .ax-calm, .ax-empty, [class*="-lead"], [class*="empty"], [class*="calm"], h1')) {
    if (!vis(e) || e.closest('[role=dialog], [popover], [hidden]')) continue;
    const s = e.innerText.trim();
    if (s.length < 16) continue;
    if (seen.has(s) && !seen.get(s).contains(e) && !e.contains(seen.get(s))) out.twice.push(s.slice(0, 60));
    seen.set(s, e);
  }
  return out;
};

test('lessons 2 and 5 in the browser: no 22:00, no bare 7 pm outside a grid label, no sentence said twice on a page, every p-button in Satoshi', async (t) => {
  const b = await browser(t);
  if (!b) return;
  const server = await serve();
  const base = `http://127.0.0.1:${server.address().port}`;
  const bad = [];
  try {
    // the reviewer's Today too: with nothing waiting it said "Nothing needs you today" twice
    for (const [path, as] of [...[...V3_PAGES.map((k) => `/admin-v3/${k}`), ...SUITE].map((x) => [x, 'owner']), ['/admin-v3/today', 'reviewer']]) {
      const p = await pageAt(b, base, path, as);
      const r = await p.evaluate(READ);
      for (const x of r.t24) bad.push(`${path}: 24 hour ${x}`);
      for (const x of r.bare) bad.push(`${path}: bare hour ${x}`);
      for (const x of r.twice) bad.push(`${path}: said twice "${x}"`);
      for (const x of r.font) bad.push(`${path}: button ${x}`);
      await p.context().close();
    }
  } finally {
    await b.close();
    server.close();
  }
  assert.deepEqual(bad, []);
});

test('lesson 4 in the browser: a menu opens next to the button that opened it, never from the far edge', async (t) => {
  const b = await browser(t);
  if (!b) return;
  const server = await serve();
  const base = `http://127.0.0.1:${server.address().port}`;
  const bad = [];
  try {
    // and on a phone (round 3: the Analytics More menu ran past the left edge at 390 px)
    // Decisions: the "Cohort 2" title menu (U51: it opened at the far top left over the sidebar)
    const runs = [...['/admin-v3/today', '/admin-v3/settings', '/admin-v3/people', '/admin-v3/calendar', '/admin-v3/hackathons', '/admin-v3/inbox', '/admin-v3/decisions', '/admin-v3/kit', '/forms/build', '/slides/deck?id=open-evening'].map((x) => [x, 1440]), ...['/admin-v3/analytics', '/admin-v3/settings', '/admin-v3/people', '/admin-v3/hackathons', '/admin-v3/decisions'].map((x) => [x, 390])];
    for (const [path, width] of runs) {
      const p = await pageAt(b, base, path, 'owner', width);
      // the person's menu (the face at the top of the sidebar) and the kit menus on the page
      // on a phone the person's menu is the phone shell's bottom sheet (shell C, approved 25 Nov), so only page menus there
      const triggers = p.locator(`${width < 600 ? '' : '#v2-meb:visible, '}button.pt-pick:visible, [aria-haspopup="menu"]:not(#v2-meb):visible`);
      const n = Math.min(await triggers.count(), 6);
      for (let i = 0; i < n; i++) {
        const tr = triggers.nth(i);
        try {
          await tr.scrollIntoViewIfNeeded({ timeout: 1000 });
          await tr.click({ timeout: 1500 });
        } catch {
          continue;
        }
        await p.waitForTimeout(260);
        const box = await tr.boundingBox();
        const pop = await p.evaluate(() => {
          // menus and small floating layers; a side panel (taller than half the window) is not a menu
          const els = [...document.querySelectorAll('[role=menu], [role=listbox], .pt-pop, dialog[open]:not(:modal), [popover]:popover-open')].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.height < innerHeight / 2 && getComputedStyle(e).visibility !== 'hidden'; });
          const e = els.at(-1);
          if (!e) return null;
          const r = e.getBoundingClientRect();
          return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, name: e.getAttribute('aria-label') || e.className.toString().slice(0, 30) };
        });
        if (pop && box && width <= 760) {
          // under the phone width (shell C, 25 Nov 2026) a menu is a bottom sheet: the full width less its insets, low on the screen
          if (pop.left < 0 || pop.left > 16 || pop.right > width || pop.right < width - 16 || pop.bottom < 900 * 0.75) bad.push(`${path} at ${width}: "${pop.name}" is not a bottom sheet (${Math.round(pop.left)} to ${Math.round(pop.right)}, bottom ${Math.round(pop.bottom)})`);
        } else if (pop && box) {
          const dx = Math.max(0, pop.left - (box.x + box.width), box.x - pop.right);
          const dy = Math.max(0, pop.top - (box.y + box.height), box.y - pop.bottom);
          if (dx > 24 || dy > 24) bad.push(`${path}: "${pop.name}" opens ${Math.round(dx)} px across and ${Math.round(dy)} px down from its button`);
          if (pop.left < 0 || pop.right > width) bad.push(`${path} at ${width}: "${pop.name}" runs past the edge of the screen (${Math.round(pop.left)} to ${Math.round(pop.right)})`);
        }
        await p.keyboard.press('Escape');
        await p.waitForTimeout(120);
      }
      await p.context().close();
    }
  } finally {
    await b.close();
    server.close();
  }
  assert.deepEqual(bad, []);
});

test('lesson 6 in the browser: every sidebar row a reviewer or operator sees opens a page they can use', async (t) => {
  const b = await browser(t);
  if (!b) return;
  const server = await serve();
  const base = `http://127.0.0.1:${server.address().port}`;
  const bad = [];
  try {
    for (const as of ['reviewer', 'operator']) {
      const p = await pageAt(b, base, '/admin-v3/today', as);
      const links = await p.$$eval('.ax-nav a[href]', (a) => [...new Set(a.map((x) => x.getAttribute('href')))]);
      await p.context().close();
      for (const href of links) {
        const q = await pageAt(b, base, href.replace(/[?&]mock=1|[?&]as=\w+/g, ''), as);
        const txt = await q.evaluate(() => document.body.innerText);
        if (/Ask an admin|You need the .* power/.test(txt)) bad.push(`${as}: ${href} only says ${txt.match(/[^.\n]*(Ask an admin|power)[^.\n]*/)[0].trim()}`);
        await q.context().close();
      }
      // a reviewer's one job is reachable: the cohort with Applications
      if (as === 'reviewer') assert.ok(links.some((h) => h.includes('/admin-v3/applications')), 'the reviewer sees Applications in the sidebar');
    }
  } finally {
    await b.close();
    server.close();
  }
  assert.deepEqual(bad, []);
});

test('lesson 1 in the browser: every stepper on Settings can be typed into, and Enter saves', async (t) => {
  const b = await browser(t);
  if (!b) return;
  const server = await serve();
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const p = await pageAt(b, base, '/admin-v3/settings');
    for (const tile of ['emails', 'reminders', 'cohorts']) {
      await p.click(`.st-tile[data-tile="${tile}"]`);
      await p.waitForTimeout(250);
      const n = await p.locator('.pt-stp-in:visible').count();
      assert.ok(n > 0, `${tile}: a stepper`);
      const id = await p.locator('.pt-stp-in:visible').first().getAttribute('id');
      const input = p.locator(`#${id}`);
      const min = Number(await input.getAttribute('aria-valuemin'));
      const max = Number(await input.getAttribute('aria-valuemax'));
      const want = Math.min(max, min + 3); // a number in range that is not on the step (any whole number can be typed)
      await input.click();
      await p.keyboard.type(String(want));
      await p.keyboard.press('Enter');
      await p.waitForTimeout(250);
      assert.equal(await p.locator(`#${id}`).inputValue(), String(want), `${tile}: typed and saved`);
      assert.equal(await p.locator(`#${id}`).getAttribute('readonly'), null);
    }
    assert.equal(await p.locator('output:visible').count(), 0, 'no read-only number between two buttons');
    await p.context().close();
  } finally {
    await b.close();
    server.close();
  }
});

// ---------- lesson 10: a gate message names the next step ----------
test('lesson 10: every Admin page loads the gate helper; the next step names the admins with links and goes back to Today', async () => {
  const dir = join(ASTRO, 'admin-v3');
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.astro') && !['today.astro', 'kit.astro'].includes(n))) {
    assert.match(readFileSync(join(dir, f), 'utf8'), /import \{ watchGates \} from '\.\/gate\.next\.js';[^\n]*\n\s*watchGates\(document\);/, f);
  }
  const G = await import('../gate.next.js');
  const two = G.gateNextHtml({ admins: [{ name: 'Kavya Rao', email: 'kavya@example.com' }, { name: 'Rohit <b>', email: 'rohit@example.com' }], carry: '?mock=1' });
  assert.match(two, /Ask <a class="ax-gate-who" href="mailto:kavya@example\.com">Kavya Rao<\/a> or <a class="ax-gate-who" href="mailto:rohit@example\.com">Rohit &lt;b&gt;<\/a>\./);
  assert.match(two, /<a class="ax-gate-back" href="\/admin-v3\/today\?mock=1">Back to Today<\/a>/);
  assert.match(G.gateNextHtml(), /^<p class="ax-gate-next"><a class="ax-gate-back" href="\/admin-v3\/today">Back to Today<\/a><\/p>$/, 'no names known: still a way back');
  // the sample names its admins; the live site names only who the server lists, and drops anything that is not an email
  assert.deepEqual(G.adminsFor({ shell: {}, loc: { hostname: 'localhost', search: '?mock=1' } }).map((a) => a.name), ['Kavya Rao', 'Rohit Verma']);
  assert.deepEqual(G.adminsFor({ shell: {}, loc: { hostname: 'apps.aisafetyindia.org', search: '?mock=1' } }), []);
  assert.deepEqual(G.adminsFor({ shell: { admins: [{ name: 'X', email: 'javascript:alert(1)' }] }, loc: { hostname: 'apps.aisafetyindia.org', search: '' } }), []);
});

test('lesson 10 in the browser: an operator sent to a page they cannot use is told who to ask and gets Back to Today', async (t) => {
  const b = await browser(t);
  if (!b) return;
  const server = await serve();
  const base = `http://127.0.0.1:${server.address().port}`;
  const bad = [];
  let gates = 0;
  try {
    for (const path of ['/admin-v3/orgs', '/admin-v3/people', '/admin-v3/certificates', '/admin-v3/impact', '/admin-v3/inbox', '/admin-v3/alumni', '/admin-v3/advising']) {
      const p = await pageAt(b, base, path, 'operator');
      const r = await p.evaluate(() => {
        const txt = document.querySelector('.ax-content')?.innerText || '';
        const gate = /Ask an admin|You need the .* power/.test(txt);
        return { gate, back: !!document.querySelector('.ax-gate-next a.ax-gate-back[href*="/admin-v3/today"]'), who: document.querySelectorAll('.ax-gate-next a[href^="mailto:"]').length, bare: /Ask an admin/.test(txt) };
      });
      if (r.gate) {
        gates++;
        if (!r.back) bad.push(`${path}: no Back to Today`);
        if (!r.who) bad.push(`${path}: the admins are not named with a link`);
        if (r.bare) bad.push(`${path}: still says "Ask an admin" with no name`);
      }
      await p.context().close();
    }
  } finally {
    await b.close();
    server.close();
  }
  assert.ok(gates > 0, 'at least one page is gated for the sample operator');
  assert.deepEqual(bad, []);
});
