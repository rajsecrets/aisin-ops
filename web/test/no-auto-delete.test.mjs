// The owner's standing rule: nothing is deleted or expired automatically; an admin keeps or deletes by hand. The
// lifecycle tables (shared/logic) and the server (firebase/functions) are checked so a timer delete cannot come back.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import * as L from '../../shared/logic/index.js';
import { canMove } from '../../shared/logic/machine.js';

const REPO = join(import.meta.dirname, '..', '..');
const GONE = /^(Deleted|Erased|Purged|Destroyed)$/;
const tables = Object.values({ ...L, ...L.requestTables }).filter((t) => t && Array.isArray(t.transitions));

test('no lifecycle table deletes anything on a timer: only a person moves a record to Deleted', () => {
  assert.ok(tables.length > 10);
  for (const t of tables) {
    for (const row of t.transitions) {
      if (!GONE.test(row.to)) continue;
      assert.ok(!row.who.includes('system'), `${t.name}: ${row.from} > ${row.to} on ${row.event} is done by the system`);
      assert.ok(!row.guard, `${t.name}: ${row.from} > ${row.to} waits on a guard (${row.guard}), a timer`);
    }
  }
});

test('a doc: the system cannot delete it when retention ends; an admin still can, by hand', () => {
  const at = { now: Date.UTC(2040, 0, 1), retentionEndsAt: Date.UTC(2030, 0, 1), accessEndsAt: Date.UTC(2030, 0, 1) };
  assert.equal(canMove(L.doc, 'AccessEnded', 'Deleted', { ...at, actor: { system: true } }), false);
  assert.equal(canMove(L.doc, 'AccessEnded', 'Deleted', { ...at, actor: { system: true }, event: 'retentionEnds' }), false);
  assert.equal(canMove(L.doc, 'AccessEnded', 'Deleted', { ...at, actor: { admin: true } }), true);
  assert.ok(!('retentionEnded' in (L.doc.guards || {})), 'no retention guard');
});

const files = (d) => readdirSync(d).flatMap((n) => {
  const p = join(d, n);
  if (n === 'node_modules' || n === 'test' || n === 'testkit') return [];
  return statSync(p).isDirectory() ? files(p) : /\.m?js$/.test(n) ? [p] : [];
});

test('the server has no retention timer: no code reads a retention end to delete', () => {
  for (const f of [join(REPO, 'firebase', 'functions', 'index.js'), ...files(join(REPO, 'firebase', 'functions', 'src')), ...files(join(REPO, 'shared'))]) {
    const s = readFileSync(f, 'utf8');
    assert.doesNotMatch(s, /retentionEnds|retentionEnded/, f);
  }
});

// Owner decision, 9 Nov 2026: the 5-year retention is gone. No setting, no automation and no copy promises a timed delete.
test('no retention setting or automation: records stay until an admin deletes them', async () => {
  const { SPECS } = await import('../../shared/settings.js');
  const { COHORT_V2 } = await import('../../shared/schemas/cohort-limits.js');
  assert.ok(!Object.keys(SPECS).some((k) => /retention/i.test(k)), 'no retention key in settings');
  assert.ok(!COHORT_V2.lockedAutomations.some((k) => /retention/i.test(k)));
  const setup = readFileSync(join(REPO, 'web', 'src', 'astro', 'admin-v2', 'cohort-setup.logic.js'), 'utf8');
  assert.doesNotMatch(setup, /then removed|retention/i, 'Cohort setup lists no timed removal');
  const inbox = readFileSync(join(REPO, 'web', 'src', 'astro', 'admin-v2', 'inbox.view.js'), 'utf8');
  assert.doesNotMatch(inbox, /months after Done|days as spam/, 'the Inbox promises no timed delete');
});

// Member data on a timer: no scheduled job, trigger or task deletes or sets a TTL on a person's records. The technical
// clean-ups (mail logs, counters, incidents, job windows) are allowed; they hold no member data.
const MEMBER = ['users', 'applications', 'submissions', 'members', 'certificates', 'answers', 'attendance', 'feedbackPrivate', 'docs', 'formAnswers', 'groups', 'sessions'];
test('no member data is deleted on a timer by the server', () => {
  const src = [join(REPO, 'firebase', 'functions', 'index.js'), ...files(join(REPO, 'firebase', 'functions', 'src'))];
  for (const f of src) {
    const s = readFileSync(f, 'utf8');
    for (const c of MEMBER) {
      // a collection query whose results are deleted, or a TTL field written next to a member collection
      assert.doesNotMatch(s, new RegExp(String.raw`collection\(['"${'`'}]${c}['"${'`'}]\)[^;]*\.delete\(`), `${f}: deletes ${c} in bulk`);
      assert.doesNotMatch(s, new RegExp(String.raw`['"${'`'}]${c}/[^'"${'`'}]*['"${'`'}][^;\n]*expireAt`), `${f}: a TTL on ${c}`);
    }
  }
  const idx = readFileSync(join(REPO, 'firebase', 'firestore.indexes.json'), 'utf8');
  const ttl = JSON.parse(idx).fieldOverrides?.filter((o) => o.ttl) || [];
  for (const o of ttl) assert.ok(!MEMBER.includes(o.collectionGroup), `TTL policy on ${o.collectionGroup}`);
});
