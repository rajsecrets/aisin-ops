// firebase/scripts/restore-to-test.mjs in dry-run mode (Phase 7, item 3). No Firebase, no network, no gcloud: the
// refusals and the request it would send. Part of npm run test:rules (it needs no emulator).
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const SCRIPT = join(here, '..', 'scripts', 'restore-to-test.mjs');
const { plan, PRODUCTION } = await import('../scripts/restore-to-test.mjs');
const FROM = 'gs://aisafetyindia-backups-firestore/firestore/2026-10-21T21-00Z';

// Runs the script as a person would. PATH is emptied, so even a slip into --run could not reach gcloud.
function run(args) {
  try {
    return { code: 0, out: execFileSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8', stdio: 'pipe', env: { PATH: '' } }) };
  } catch (e) { return { code: e.status, out: String(e.stdout) + String(e.stderr) }; }
}

describe('restore-to-test.mjs refuses', () => {
  test('the production project, always, in any spelling and even with --run', () => {
    assert.equal(PRODUCTION, 'aisafetyindia-nov2026');
    for (const to of ['aisafetyindia-nov2026', 'AISAFETYINDIA-NOV2026']) {
      for (const extra of [[], ['--run'], ['--run', '--yes']]) {
        const r = run(['--from', FROM, '--to', to, ...extra]);
        assert.equal(r.code, 1, `${to} ${extra}`); assert.match(r.out, /Refused: .* production project/);
      }
    }
  });
  test('a target that is not clearly a test project', () => {
    for (const to of ['aisafetyindia-backups', 'my-project-123', 'aisafetyindia-staging']) {
      const p = plan(['--from', FROM, '--to', to]);
      assert.equal(p.ok, false, to); assert.match(p.error, /neither "test" nor "restore"/);
    }
  });
  test('bad project ids, sources and collection lists', () => {
    for (const [args, re] of [
      [['--from', FROM], /target project/],
      [['--from', FROM, '--to', 'Restore Test'], /not a Google Cloud project id/],
      [['--from', FROM, '--to', 'tst'], /not a Google Cloud project id/],
      [['--to', 'aisafetyindia-restore-test'], /backup folder/],
      [['--from', 'https://storage.googleapis.com/x/y', '--to', 'aisafetyindia-restore-test'], /backup folder/],
      [['--from', 'gs://bucket-only', '--to', 'aisafetyindia-restore-test'], /backup folder/],
      [['--from', 'gs://b-backups/firestore/../other', '--to', 'aisafetyindia-restore-test'], /backup folder/],
      [['--from', FROM, '--to', 'aisafetyindia-restore-test', '--collections', 'users,../x'], /comma separated/],
      [['--from', FROM, '--to', 'aisafetyindia-restore-test', 'stray'], /Unexpected argument/],
    ]) {
      const p = plan(args);
      assert.equal(p.ok, false, args.join(' ')); assert.match(p.error, re, args.join(' '));
    }
  });
});

describe('restore-to-test.mjs dry run', () => {
  test('prints the import request and sends nothing', () => {
    const r = run(['--from', FROM + '/', '--to', 'aisafetyindia-restore-test']);
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /POST https:\/\/firestore\.googleapis\.com\/v1\/projects\/aisafetyindia-restore-test\/databases\/\(default\):importDocuments/);
    assert.match(r.out, /"inputUriPrefix": "gs:\/\/aisafetyindia-backups-firestore\/firestore\/2026-10-21T21-00Z"/);
    assert.match(r.out, /every collection/);
    assert.match(r.out, /Dry run: nothing was sent/);
  });
  test('only some collections, and --run is what switches the dry run off', () => {
    const p = plan(['--from', FROM, '--to', 'aisin-test-1', '--collections', 'applications, users']);
    assert.equal(p.ok, true); assert.equal(p.run, false);
    assert.deepEqual(p.body, { inputUriPrefix: FROM, collectionIds: ['applications', 'users'] });
    assert.equal(plan(['--from', FROM, '--to', 'aisin-test-1', '--run']).run, true);
  });
});
