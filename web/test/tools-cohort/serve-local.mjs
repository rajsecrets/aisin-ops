// A small static server for web/dist on 127.0.0.1, for the calm and dark-mode checks (tools/checks/calm.mjs,
// targets-dark.mjs). The website started its Node server for these; the app is static, so this serves dist/ the way
// Firebase Hosting does: clean URLs (/account serves account.html) and the same headers as firebase/firebase.json,
// so a page that breaks under the policy fails here too. Local only, no outside calls, no dependency.
import { existsSync, readFileSync, statSync } from 'node:fs';
import http from 'node:http';
import { extname, join, normalize, sep } from 'node:path';

const WEB = join(import.meta.dirname, '..', '..');
const DIST = join(WEB, 'dist');
const FB = JSON.parse(readFileSync(join(WEB, '..', 'firebase', 'firebase.json'), 'utf8'));
const HEADERS = Object.fromEntries(FB.hosting.headers.find((h) => h.source === '**').headers.map((h) => [h.key, h.value]));
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.ico': 'image/x-icon', '.woff2': 'font/woff2',
};

function fileFor(pathname) {
  let p;
  try {
    p = decodeURIComponent(pathname);
  } catch {
    return null;
  }
  const rel = normalize(p).replace(/^[/\\]+/, '');
  if (rel.split(sep).some((s) => s === '..' || s.startsWith('.'))) return null;
  if (/^dev[/\\]/.test(rel)) return null; // firebase.json ignores dev/**
  const base = join(DIST, rel);
  for (const f of [base, `${base}.html`, join(base, 'index.html')]) if (existsSync(f) && statSync(f).isFile()) return f;
  return null;
}

export async function startServer({ quiet = true } = {}) {
  if (!existsSync(DIST)) throw new Error('web/dist is missing: npm run build first');
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    if (url.pathname.endsWith('.html') && url.pathname !== '/') {
      res.writeHead(301, { Location: url.pathname.slice(0, -5) + url.search });
      return res.end();
    }
    const f = fileFor(url.pathname);
    if (!quiet) console.log(req.method, url.pathname, f ? 200 : 404);
    if (!f) {
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      return res.end('Not found');
    }
    res.writeHead(200, { ...HEADERS, 'Content-Type': TYPES[extname(f)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    res.end(readFileSync(f));
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  const { port } = server.address();
  return { base: `http://127.0.0.1:${port}`, port, log: () => '', stop: () => new Promise((ok) => server.close(ok)) };
}
