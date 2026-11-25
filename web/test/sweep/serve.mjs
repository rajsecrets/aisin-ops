// Serves web/dist on a free local port and starts Chromium, the same way the browser guards do
// (admin-v3/walk.test.mjs, guards/*.test.mjs): files only, no-store, 404 for anything missing, no internet.
import { cpSync, existsSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { createServer } from 'node:http';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

export const DIST = fileURLToPath(new URL('../../dist/', import.meta.url));
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.woff': 'font/woff', '.ico': 'image/x-icon', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.avif': 'image/avif', '.txt': 'text/plain', '.webmanifest': 'application/manifest+json' };

export const fileFor = (pathname, root = DIST) => {
  const path = normalize(decodeURIComponent(pathname)).replace(/^([/\\])+/, '');
  return [path, `${path}.html`, join(path, 'index.html')].map((p) => join(root, p)).find((f) => f.startsWith(root) && existsSync(f) && !/[/\\]$/.test(f) && extname(f));
};

/**
 * A private copy of web/dist, so a build another agent starts during the sweep (it empties dist first) cannot turn
 * pages into 404s halfway through. Retries while a build is still writing. Returns the copy's folder.
 */
export async function snapshot(need) {
  const to = join(tmpdir(), `aisin-sweep-dist-${process.pid}`);
  for (let i = 0; i < 12; i++) {
    rmSync(to, { recursive: true, force: true });
    try { cpSync(DIST, to, { recursive: true }); } catch {}
    const missing = need.filter((p) => !fileFor(p, `${to}${sep}`));
    if (!missing.length) return `${to}${sep}`;
    await new Promise((r) => setTimeout(r, 10000));
  }
  throw new Error('web/dist stayed incomplete for two minutes (a build running?)');
}

export function serve(root = DIST) {
  const server = createServer((req, res) => {
    const hit = fileFor(new URL(req.url, 'http://x').pathname, root);
    if (!hit) return void res.writeHead(404).end();
    res.writeHead(200, { 'content-type': TYPES[extname(hit)] || 'application/octet-stream', 'cache-control': 'no-store' });
    res.end(readFileSync(hit));
  });
  return new Promise((done) => server.listen(0, '127.0.0.1', () => done(server)));
}

/** Chromium, or a reason it cannot start (the caller prints it and stops). */
export async function launch() {
  if (!existsSync(join(DIST, 'admin-v3', 'today.html'))) return { why: 'web/dist is not built (npm run build)' };
  let chromium;
  try {
    ({ chromium } = await import('playwright'));
  } catch {
    return { why: 'playwright is not installed' };
  }
  try {
    return { browser: await chromium.launch() };
  } catch (e) {
    return { why: `no browser can start here (${String(e.message || e).split('\n')[0]})` };
  }
}

/** A fresh context: no service worker, no internet (fonts and Firebase are not needed), still motion. */
export async function context(browser, width) {
  const height = width < 600 ? 844 : 900;
  const ctx = await browser.newContext({ serviceWorkers: 'block', viewport: { width, height }, reducedMotion: 'reduce', permissions: ['clipboard-read', 'clipboard-write'] });
  await ctx.route(/^https?:\/\/(?!127\.0\.0\.1)/, (r) => r.abort());
  return ctx;
}

/** Opens a page and waits the way the guards do: the Admin frame leaves "loading", then a short settle. */
export async function openPage(ctx, url, log) {
  const p = await ctx.newPage();
  if (log) watch(p, log);
  const res = await p.goto(url, { waitUntil: 'load', timeout: 20000 }).catch((e) => ({ status: () => 0, err: e }));
  await p.waitForFunction(() => document.getElementById('v2')?.dataset.state !== 'loading', null, { timeout: 8000 }).catch(() => {});
  await p.waitForTimeout(700);
  // then until the page stops redrawing (no change to the page for 400 ms, at most 4 s): a page that draws again after
  // its data arrives (Email draws per mailbox and per message) would otherwise swap the controls the sweep marked
  await p.evaluate(() => new Promise((done) => {
    let t = setTimeout(fin, 400);
    const mo = new MutationObserver(() => { clearTimeout(t); t = setTimeout(fin, 400); });
    const cap = setTimeout(fin, 4000);
    function fin() { mo.disconnect(); clearTimeout(cap); clearTimeout(t); done(); }
    mo.observe(document.body, { childList: true, subtree: true, attributes: true, characterData: true });
  })).catch(() => {});
  return { p, status: res?.status?.() ?? 0 };
}

/** Console errors, page errors and failed local requests, collected into log. */
export function watch(p, log) {
  p.on('console', (m) => {
    if (m.type() !== 'error') return;
    const t = m.text();
    // a blocked internet request or a 404 already reported below by its response
    if (/Failed to load resource|net::ERR_FAILED|ERR_INTERNET_DISCONNECTED|ERR_BLOCKED/.test(t)) return;
    log.console.push(t.slice(0, 200));
  });
  p.on('pageerror', (e) => log.errors.push(String(e.message || e).split('\n')[0].slice(0, 200)));
  p.on('response', (r) => {
    const u = r.url();
    if (r.status() >= 400 && u.startsWith('http://127.0.0.1')) log.bad.push(`${r.status()} ${new URL(u).pathname}`);
  });
}
