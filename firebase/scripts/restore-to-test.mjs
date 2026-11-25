#!/usr/bin/env node
// Restore a nightly backup into a TEST project, never into production (docs/RESTORE.md has the whole drill).
//
//   node restore-to-test.mjs --from gs://aisafetyindia-backups-firestore/firestore/2026-10-21T21-00Z --to aisafetyindia-restore-test
//   node restore-to-test.mjs --from ... --to ... --collections applications,users      (only these collections)
//   node restore-to-test.mjs --from ... --to ... --run                                  (really start it)
//
// DRY RUN BY DEFAULT: without --run it only checks the arguments and prints the request it would send. Nothing is read,
// written or called.
// With --run: a token from `gcloud auth print-access-token` (your own login, no key file), one importDocuments call on the
// target project, then the operation is polled until it ends, and the document count of each collection is printed.
// Refuses, always: the production project (shared/sites.js LIVE_SITE, aisafetyindia-nov2026), any target whose id has neither "test" nor "restore" in it,
// and a source that is not a gs:// folder. No packages: Node's own fetch and child_process.
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { LIVE_SITE } from '../../shared/sites.js';

export const PRODUCTION = LIVE_SITE.project;
const API = 'https://firestore.googleapis.com/v1';
const PROJECT_RE = /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/;
const FROM_RE = /^gs:\/\/[a-z0-9][a-z0-9._-]{1,220}[a-z0-9](\/[A-Za-z0-9._-]+)+\/?$/;
const COLLECTION_RE = /^[A-Za-z0-9_-]{1,100}$/;

function args(argv) {
  const opt = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) { opt._bad = a; continue; }
    const k = a.slice(2), next = argv[i + 1];
    if (next !== undefined && !next.startsWith('--')) { opt[k] = next; i++; } else opt[k] = true;
  }
  return opt;
}

// The checks and the request, without doing anything: { ok: true, run, project, body, url } or { ok: false, error }.
export function plan(argv) {
  const o = args(argv);
  const no = (error) => ({ ok: false, error });
  if (o._bad) return no(`Unexpected argument "${o._bad}". Use --from, --to, --collections and --run.`);
  const to = typeof o.to === 'string' ? o.to.trim() : '';
  const from = typeof o.from === 'string' ? o.from.trim() : '';
  if (!to) return no('Give the target project: --to aisafetyindia-restore-test');
  if (to.toLowerCase() === PRODUCTION) {
    return no(`Refused: ${to} is the production project. This script only restores into a test project; a production import needs the owner's written yes and the steps in docs/RESTORE.md.`);
  }
  if (!PROJECT_RE.test(to)) return no(`"${to}" is not a Google Cloud project id.`);
  if (!/(test|restore)/.test(to)) return no(`Refused: "${to}" has neither "test" nor "restore" in its id, so it is not clearly a test project.`);
  if (!FROM_RE.test(from) || from.includes('..')) return no('Give the backup folder: --from gs://BUCKET/firestore/YYYY-MM-DDTHH-MMZ');
  let collectionIds;
  if (o.collections !== undefined) {
    collectionIds = String(o.collections).split(',').map((c) => c.trim()).filter(Boolean);
    if (!collectionIds.length || !collectionIds.every((c) => COLLECTION_RE.test(c))) return no('--collections is a comma separated list of collection ids.');
  }
  const body = { inputUriPrefix: from.replace(/\/+$/, ''), ...(collectionIds ? { collectionIds } : {}) };
  return { ok: true, run: o.run === true, project: to, body, url: `${API}/projects/${to}/databases/(default):importDocuments` };
}

const token = () => execFileSync(process.platform === 'win32' ? 'gcloud.cmd' : 'gcloud', ['auth', 'print-access-token'], { encoding: 'utf8' }).trim();
async function call(url, tok, body) {
  const res = await fetch(url, { method: body ? 'POST' : 'GET', headers: { Authorization: `Bearer ${tok}`, 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
  const text = await res.text();
  if (!res.ok) throw new Error(`${res.status}: ${text.slice(0, 500)}`);
  return text ? JSON.parse(text) : {};
}

async function main() {
  const p = plan(process.argv.slice(2));
  if (!p.ok) { console.error(p.error); process.exit(1); }
  console.log(`Restore ${p.body.inputUriPrefix}`);
  console.log(`   into ${p.project} (default database)${p.body.collectionIds ? `, only ${p.body.collectionIds.join(', ')}` : ', every collection'}`);
  console.log(`POST ${p.url}`);
  console.log(JSON.stringify(p.body, null, 2));
  if (!p.run) {
    console.log('\nDry run: nothing was sent. Add --run to start the import (it overwrites documents with the same ids in the target).');
    return;
  }
  const tok = token();
  let op = await call(p.url, tok, p.body);
  console.log(`Started: ${op.name}`);
  while (!op.done) {
    await new Promise((r) => setTimeout(r, 10_000));
    op = await call(`${API}/${op.name}`, tok);
    const w = op.metadata?.progressDocuments;
    console.log(`  ${op.metadata?.operationState || 'RUNNING'}${w ? `, ${w.completedWork || 0} of ${w.estimatedWork || '?'} documents` : ''}`);
  }
  if (op.error) { console.error(`The import failed: ${op.error.message || op.error.code}`); process.exit(1); }
  const root = `${API}/projects/${p.project}/databases/(default)/documents`;
  const { collectionIds = [] } = await call(`${root}:listCollectionIds`, tok, { pageSize: 300 });
  console.log('\nDocuments per collection in the target:');
  for (const c of collectionIds.sort()) {
    const [r] = await call(`${root}:runAggregationQuery`, tok, { structuredAggregationQuery: { structuredQuery: { from: [{ collectionId: c }] }, aggregations: [{ alias: 'n', count: {} }] } });
    console.log(`  ${c}\t${r?.result?.aggregateFields?.n?.integerValue ?? '?'}`);
  }
  console.log('\nDone. Check status/current and a few documents by hand, then delete the test database when the drill is over (docs/RESTORE.md).');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => { console.error(e.message || e); process.exit(1); });
}
