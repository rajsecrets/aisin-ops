// The no live calls guard (security round 5, R5-5, docs/build/NIGHT-SECURITY.md). On this computer a page talks to no
// real Firebase project: a sample page (?mock=1) makes no request at all to Google's Firebase hosts, and a page opened
// without mock and without ?live=1 or ?emulator=1 does not either (firebase-auth.js refuses the demo project).
// The built pages come from web/dist; the Firebase modules and shared/ are served from the source (they are plain
// copies, web/tools/sync-public.mjs), so the check is of the code in this checkout. Every request that is not to
// 127.0.0.1 is counted and then aborted, so nothing ever leaves the computer. Skipped, not failed, when web/dist is not
// built or no browser can start.
//   npm run build, then: node --test web/src/astro/admin-v3/guards/norequests.test.mjs
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const REPO = fileURLToPath(new URL('../../../../../', import.meta.url));
const DIST = join(REPO, 'web', 'dist');
// the hosts a page must never reach from here: Firestore, Auth, Identity Toolkit, Realtime Database, callables, Cloud Run
// (the font host, fonts.googleapis.com, is the type and no Firebase; it is aborted here like every outside request)
const FIREBASE_HOST = /^https?:\/\/(?!fonts\.googleapis\.com[:/])([a-z0-9-]+\.)*(googleapis\.com|firebaseio\.com|firebasedatabase\.app|cloudfunctions\.net|run\.app)(:\d+)?\//i;
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.ico': 'image/x-icon', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.webmanifest': 'application/manifest+json' };

const fileFor = (pathname) => {
  const path = normalize(decodeURIComponent(pathname)).replace(/^([/\\])+/, '');
  // the source of the Firebase modules and the shared tables, never a stale built copy
  const src = path.split(/[/\\]/);
  if (src[0] === 'firebase' && /^firebase-[a-z-]+\.js$/.test(src[1] || '') && src.length === 2) return join(REPO, 'firebase', src[1]);
  if (src[0] === 'shared' && src.length === 2 && /^[a-z-]+\.js$/.test(src[1])) return join(REPO, 'shared', src[1]);
  return [path, `${path}.html`, join(path, 'index.html')].map((p) => join(DIST, p)).find((f) => f.startsWith(DIST) && existsSync(f) && !/[/\\]$/.test(f) && extname(f));
};
function serve() {
  const server = createServer((req, res) => {
    const hit = fileFor(new URL(req.url, 'http://x').pathname);
    if (!hit || !existsSync(hit)) return void res.writeHead(404).end();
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
async function calls(b, url) {
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' });
  const hits = [];
  await ctx.route(/^https?:\/\/(?!127\.0\.0\.1[:/])/, (r) => {
    if (FIREBASE_HOST.test(r.request().url())) hits.push(r.request().url().split('?')[0]);
    return r.abort();
  });
  const p = await ctx.newPage();
  const errors = [];
  p.on('pageerror', (e) => errors.push(String(e.message || e)));
  const said = [];
  p.on('console', (m) => said.push(m.text()));
  await p.goto(url, { waitUntil: 'load' }).catch(() => {});
  await p.waitForTimeout(1500);
  const banner = await p.locator('#aisin-live-banner').count();
  await ctx.close();
  return { hits, errors, banner, refused: said.some((t) => t.includes('[AUTH] Firebase is off on 127.0.0.1')) };
}

const SAMPLES = ['/admin-v3/today', '/admin-v3/sessions', '/admin-v3/team', '/join', '/signin', '/signup', '/account', '/account/course', '/forms/', '/docs', '/slides/'];

test('R5-5: sample pages (?mock=1) make zero requests to googleapis, firebaseio, cloudfunctions or run.app', async (t) => {
  const b = await browser(t);
  if (!b) return;
  const server = await serve();
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const bad = [];
    for (const path of SAMPLES) {
      if (!fileFor(path)) continue;
      const { hits, errors } = await calls(b, `${base}${path}?mock=1&as=owner`);
      for (const h of hits) bad.push(`${path}: ${h}`);
      // a sample never needs Firebase, so the refusal never breaks one
      for (const e of errors) if (e.includes('Firebase is off')) bad.push(`${path}: ${e}`);
    }
    assert.deepEqual(bad, []);
  } finally {
    await b.close();
    server.close();
  }
});

test('R5-5: a page on this computer without mock, ?live=1 or ?emulator=1 reaches no Firebase host and shows no banner', async (t) => {
  const b = await browser(t);
  if (!b) return;
  const server = await serve();
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const bad = [];
    for (const path of ['/admin-v3/today', '/admin-v3/sessions', '/join', '/signin', '/account']) {
      if (!fileFor(path)) continue;
      const { hits, banner, refused } = await calls(b, `${base}${path}`);
      for (const h of hits) bad.push(`${path}: ${h}`);
      if (banner) bad.push(`${path}: a LIVE DATA banner without ?live=1`);
      // the pages that start Firebase at once say plainly that it is off here (firebase-auth.js refused the demo project)
      if (['/signin', '/admin-v3/today'].includes(path) && !refused) bad.push(`${path}: firebase-auth.js did not refuse`);
    }
    assert.deepEqual(bad, []);
  } finally {
    await b.close();
    server.close();
  }
});

test('R5-5: ?live=1 on this computer shows the red LIVE DATA banner (every outside request still aborted here)', async (t) => {
  const b = await browser(t);
  if (!b) return;
  const server = await serve();
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    for (const path of ['/signin', '/admin-v3/today']) assert.equal((await calls(b, `${base}${path}?live=1`)).banner, 1, path);
  } finally {
    await b.close();
    server.close();
  }
});
