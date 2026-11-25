// Local preview only: serves web/dist with clean URLs on 127.0.0.1. Usage: node tools/serve-dist.mjs web/dist 8784
import { existsSync, readFileSync, statSync } from 'node:fs';
import http from 'node:http';
import { extname, join, normalize, sep } from 'node:path';
const [dist, port] = [process.argv[2], Number(process.argv[3] || 8780)];
const T = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json', '.ico': 'image/x-icon' };
http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  let rel; try { rel = normalize(decodeURIComponent(u.pathname)).replace(/^[/\\]+/, ''); } catch { res.writeHead(400); return res.end(); }
  if (rel.split(sep).some((s) => s === '..')) { res.writeHead(404); return res.end(); }
  const base = join(dist, rel);
  const f = [base, base + '.html', join(base, 'index.html')].find((p) => existsSync(p) && statSync(p).isFile());
  if (!f) { res.writeHead(404); return res.end('Not found'); }
  res.writeHead(200, { 'Content-Type': T[extname(f)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
  res.end(readFileSync(f));
}).listen(port, '127.0.0.1', () => console.log('serving', dist, 'on', port));
