// ONE test: every page that is gated by a power is opened as each sample role (?mock=1&as=owner|operator|reviewer|outsider)
// in a real browser, and each shows either its page or the one plain line "You need the X power for this. Ask an admin."
// (ROLES.md 16). The outsider never has the page built at all (ROLES.md 9).
//   npm run build, then: node --test --test-concurrency=1 web/src/astro/admin-v3/roles.pages.test.mjs
// Serves web/dist itself on a free port. Skipped (not failed) when dist is not built or no browser can start.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const DIST = fileURLToPath(new URL('../../../dist/', import.meta.url));
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.ico': 'image/x-icon' };
// "Ask an admin." becomes the admins' names with links under the line when the page knows them (gate.next.js, lesson 10)
const GATE_LINE = /^You need the .{2,60} power for this\.( Ask an admin\.)?$/;
const PAGES = ['today', 'decisions', 'groups', 'feedback', 'settings', 'team', 'people'];
// [as, cohort query, label]
const ROLES = [
  ['owner', '', 'owner'],
  ['operator', '&cohort=mock-cohort-2', 'operator in Cohort 2'],
  ['operator', '&cohort=mock-cohort-3', 'operator in Cohort 3'],
  ['reviewer', '&cohort=mock-cohort-2', 'reviewer in Cohort 2'],
  ['outsider', '', 'outsider'],
];
// What each role must get, from the powers in admin-v2/shell.mock.js: 'page' or 'gate'
const WANT = {
  owner: { today: 'page', decisions: 'page', groups: 'page', feedback: 'page', settings: 'page', team: 'page', people: 'page' },
  'operator in Cohort 2': { today: 'page', decisions: 'page', groups: 'page', feedback: 'page', settings: 'gate', team: 'gate', people: 'gate' },
  'operator in Cohort 3': { today: 'page', decisions: 'gate', groups: 'gate', feedback: 'page', settings: 'gate', team: 'gate', people: 'gate' },
  'reviewer in Cohort 2': { today: 'page', decisions: 'gate', groups: 'gate', feedback: 'gate', settings: 'gate', team: 'gate', people: 'gate' },
  outsider: Object.fromEntries(PAGES.map((p) => [p, 'none'])),
};

function serve() {
  const server = createServer((req, res) => {
    const path = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^([/\\])+/, '');
    const hit = [path, `${path}.html`, join(path, 'index.html')].map((p) => join(DIST, p)).find((f) => f.startsWith(DIST) && existsSync(f) && !/[/\\]$/.test(f) && extname(f));
    if (!hit) return void res.writeHead(404).end();
    res.writeHead(200, { 'content-type': TYPES[extname(hit)] || 'application/octet-stream', 'cache-control': 'no-store' });
    res.end(readFileSync(hit));
  });
  return new Promise((done) => server.listen(0, '127.0.0.1', () => done(server)));
}

test('every gated page, as every sample role: its page or the one plain line (the outsider gets nothing built)', async (t) => {
  if (!existsSync(join(DIST, 'admin-v3', 'groups.html'))) return t.skip('web/dist is not built');
  let chromium;
  try {
    ({ chromium } = await import('playwright'));
  } catch {
    return t.skip('playwright is not installed');
  }
  let browser;
  try {
    browser = await chromium.launch();
  } catch {
    return t.skip('no browser can start here');
  }
  const server = await serve();
  const base = `http://127.0.0.1:${server.address().port}`;
  const failures = [];
  try {
    for (const [as, cohort, label] of ROLES) {
      const ctx = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 1280, height: 900 } });
      await ctx.route(/^https?:\/\/(?!127\.0\.0\.1)/, (r) => r.abort()); // no internet: fonts and Firebase are not needed
      const results = await Promise.all(
        PAGES.map(async (pg) => {
          const p = await ctx.newPage();
          // Decisions: Cohort 2 is running, so its default sample is "every letter sent" (sample.story.js); the Send button is tested on the step that has letters
          const step = pg === 'decisions' ? '&state=ready' : '';
          await p.goto(`${base}/admin-v3/${pg}?mock=1&as=${as}${cohort}${step}`, { waitUntil: 'load' });
          await p.waitForTimeout(as === 'outsider' ? 900 : 1700);
          const r = await p.evaluate(() => {
            const c = document.querySelector('.ax-content');
            const line = c?.querySelector('[role="alert"] p, [role="status"].pv-locked')?.textContent.trim() || '';
            const h1s = [...(c?.querySelectorAll('h1') || [])].map((x) => x.textContent.trim());
            return { line, h1s, text: (c?.innerText || '').replace(/\s+/g, ' '), gateUp: document.getElementById('v2-gate') ? !document.getElementById('v2-gate').hidden : false, sendOff: document.querySelector('[data-act="send-open"]')?.disabled ?? null };
          });
          await p.close();
          return [pg, r];
        }),
      );
      for (const [pg, r] of results) {
        const want = WANT[label][pg];
        const gated = GATE_LINE.test(r.line);
        const where = `${label} / ${pg}`;
        if (want === 'none') {
          // the frame's own gate is up and the page holds no data (no names, no numbers, only its loading line)
          if (!r.gateUp) failures.push(`${where}: the frame's gate should be up`);
          if (/Kavya|Arjun|Group [A-F]|Cohort [123]|Accepted|Average/.test(r.text)) failures.push(`${where}: data was built under the gate: ${r.text.slice(0, 80)}`);
          continue;
        }
        if (want === 'gate' && !gated) failures.push(`${where}: should show the plain line, shows: ${r.line || r.text.slice(0, 80)}`);
        if (want === 'page' && (gated || !r.h1s.length)) failures.push(`${where}: should show its page, shows: ${r.line || r.text.slice(0, 80)}`);
        if (want === 'gate' && /Try again/.test(r.text)) failures.push(`${where}: the power line must have no Try again`);
        if (want === 'gate' && !r.h1s.length) failures.push(`${where}: the gate has no page title`);
        // Decisions in the sample follows the person: an operator without Decide and Approve in the cohort may look, not send
        if (pg === 'decisions' && label === 'operator in Cohort 2' && r.sendOff !== true) failures.push(`${where}: Send should be off`);
        if (pg === 'decisions' && label === 'owner' && r.sendOff !== false) failures.push(`${where}: Send should be on`);
      }
      await ctx.close();
    }
  } finally {
    await browser.close();
    server.close();
  }
  assert.deepEqual(failures, []);
});
