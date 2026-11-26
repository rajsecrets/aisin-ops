// The profile menu (sidebar 6c, owner 25 Nov 2026): the face sits at the TOP of the sidebar and its menu (Settings, Your
// account, Show the guide again, Report a problem, Sign out) drops down from it, anchored under the face and inside the
// sidebar, at 1440 and 1024 wide. Never the old pop-up from the foot of the sidebar. Under the phone width (760 px, shell C,
// approved 25 Nov 2026) there is no sidebar: the face sits top right in the bar and the menu is the Me bottom sheet.
//   npm run build, then: node --test web/src/astro/admin-v3/guards/profile.menu.test.mjs
// Serves web/dist itself on a free port. Skipped (not failed) when dist is not built or no browser can start.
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

test('the shell anchors the Me menu under the face in the new sidebar', () => {
  const shell = readFileSync(fileURLToPath(new URL('../../admin-v2/shell.js', import.meta.url)), 'utf8');
  assert.match(shell, /closest\?\.\('\.ax-side'\)/, 'the Me menu knows it opened from the sidebar face');
  assert.match(shell, /p\.style\.top = `\$\{Math\.round\(f\.bottom - o\.top/, 'its top is under the face');
});

test('browser: the profile menu drops down from the face, inside the sidebar, at 1440 and 1024; a bottom sheet at 390', async (t) => {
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
  try {
    for (const width of [1440, 1024, 390]) {
      const ctx = await b.newContext({ serviceWorkers: 'block', viewport: { width, height: 860 } });
      await ctx.route(/^https?:\/\/(?!127\.0\.0\.1)/, (r) => r.abort());
      const p = await ctx.newPage();
      await p.goto(`${base}/admin-v3/today?mock=1&as=owner`, { waitUntil: 'load' });
      await p.waitForFunction(() => document.getElementById('v2')?.dataset.state !== 'loading', null, { timeout: 8000 }).catch(() => {});
      await p.waitForTimeout(500);
      if (width <= 760) {
        // the phone shell: the face top right opens the Me menu as a bottom sheet
        await p.locator('#v2-tabme').click();
        await p.waitForTimeout(400);
        const s = await p.evaluate(() => { const e = document.getElementById('v2-mesheet'); const r = e.getBoundingClientRect(); return { open: !e.hidden, sheet: e.classList.contains('as-sheet'), left: r.left, right: r.right, gap: innerHeight - r.bottom, words: e.innerText }; });
        await ctx.close();
        assert.ok(s.open && s.sheet, `at ${width}: the Me menu is a bottom sheet`);
        assert.ok(s.left >= 0 && s.right <= width && s.gap <= 16, `at ${width}: on the bottom of the screen, inside it`);
        for (const w of ['Settings', 'Your account', 'Sign out']) assert.ok(s.words.includes(w), `at ${width}: ${w}`);
        continue;
      }
      if (!(await p.locator('#v2-meb').isVisible())) {
        await p.locator('#ax-sidetoggle').click();
        await p.waitForTimeout(500);
      }
      await p.locator('#v2-meb').click();
      await p.waitForTimeout(400);
      const r = await p.evaluate(() => {
        const box = (el) => el.getBoundingClientRect();
        const f = box(document.getElementById('v2-meb'));
        const s = box(document.querySelector('.ax-side'));
        const pop = document.getElementById('v2-mesheet');
        const m = box(pop);
        return { open: !pop.hidden, sheet: pop.classList.contains('as-sheet'), face: { top: f.top, bottom: f.bottom }, side: { left: s.left, right: s.right, top: s.top, bottom: s.bottom }, menu: { left: m.left, right: m.right, top: m.top, bottom: m.bottom }, words: pop.innerText };
      });
      await ctx.close();
      const at = `at ${width}`;
      assert.ok(r.open, `${at}: the menu opens`);
      assert.ok(!r.sheet, `${at}: never the bottom sheet`);
      assert.ok(r.face.top < r.side.top + 80, `${at}: the face is at the top of the sidebar`);
      assert.ok(r.menu.top >= r.face.bottom, `${at}: the menu's top (${r.menu.top}) is below the face (${r.face.bottom})`);
      assert.ok(r.menu.top - r.face.bottom <= 12, `${at}: the menu hangs right under the face`);
      assert.ok(r.menu.left >= r.side.left && r.menu.right <= r.side.right && r.menu.bottom <= r.side.bottom, `${at}: the menu is inside the sidebar`);
      for (const w of ['Settings', 'Your account', 'Sign out']) assert.ok(r.words.includes(w), `${at}: ${w}`);
    }
  } finally {
    await b.close();
    server.close();
  }
});
