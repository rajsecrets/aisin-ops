// Tests for firebase/scripts/export-csv.mjs custom answer columns. Emulator only.
// The script is run against the Firestore emulator (FIRESTORE_EMULATOR_HOST, set by emulators:exec) with a throwaway
// service account for the demo- project, generated here and never valid anywhere. Refuses to run without the emulator.

import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import { initializeTestEnvironment } from '@firebase/rules-unit-testing';
import { doc, setDoc, Timestamp } from 'firebase/firestore';

const here = dirname(fileURLToPath(import.meta.url));
const SCRIPT = join(here, '..', 'scripts', 'export-csv.mjs');
const PROJECT = 'demo-aisin';
const HOST = process.env.FIRESTORE_EMULATOR_HOST;

let env, tmp, keyPath;

before(async () => {
  if (!HOST) throw new Error('FIRESTORE_EMULATOR_HOST is not set: run through firebase emulators:exec (emulator only).');
  tmp = mkdtempSync(join(tmpdir(), 'aisi-export-test-'));
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  keyPath = join(tmp, 'demo-key.json');
  writeFileSync(keyPath, JSON.stringify({
    type: 'service_account', project_id: PROJECT, client_email: `test@${PROJECT}.iam.gserviceaccount.com`,
    private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }),
  }));
  const [host, port] = HOST.split(':');
  env = await initializeTestEnvironment({ projectId: PROJECT, firestore: { host, port: Number(port) } });
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    const at = (m) => Timestamp.fromMillis(Date.UTC(2026, 9, m));
    await setDoc(doc(db, 'cohorts', 'cohort-2'), {
      status: 'open',
      form: {
        version: 2, sections: [{ id: 's1', title: 'About' }],
        questions: [
          { id: 'q2', label: 'Topics, pick any', type: 'multi' },
          { id: 'q1', label: 'Why AI safety?', type: 'long' },
          { id: 'q5', label: 'Unused question', type: 'short' },
        ],
      },
    });
    await setDoc(doc(db, 'cohorts', 'cohort-old'), { status: 'closed' });
    const base = { status: 'received', applyingAs: 'Participant', email: 'a@example.com' };
    await setDoc(doc(db, 'applications', 'cohort-2_alice_participant'), {
      ...base, userId: 'alice', name: 'Alice', cohortId: 'cohort-2', submittedAt: at(3), formVersion: 2,
      answers: { q1: 'Because "risk" matters', q2: ['Evals', 'Governance'], q3: '=1+1', q4: 7 },
    });
    await setDoc(doc(db, 'applications', 'cohort-2_bob_participant'), {
      ...base, userId: 'bob', name: 'Bob', cohortId: 'cohort-2', submittedAt: at(2),
    });
    await setDoc(doc(db, 'applications', 'cohort-old_carol_participant'), {
      ...base, userId: 'carol', name: 'Carol', cohortId: 'cohort-old', submittedAt: at(1), whyNow: 'old form',
    });
  });
});

after(async () => {
  await env?.cleanup();
  if (tmp) rmSync(tmp, { recursive: true, force: true });
});

function runExport(args) {
  const out = join(tmp, `out-${Math.random().toString(36).slice(2)}.csv`);
  execFileSync(process.execPath, [SCRIPT, ...args, '--out', out], {
    cwd: join(here, '..', 'scripts'),
    env: { ...process.env, AISI_SERVICE_ACCOUNT: keyPath, AISI_ALLOW_OTHER_PROJECT: '1', FIRESTORE_EMULATOR_HOST: HOST, GOOGLE_APPLICATION_CREDENTIALS: '' },
    stdio: 'pipe',
  });
  return readFileSync(out, 'utf8').replace(/^﻿/, '').split('\r\n').filter(Boolean);
}

// Minimal CSV line parser (quotes, doubled quotes). Enough for these fixtures, which have no newlines in cells.
function parse(line) {
  const out = []; let cur = '', q = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (q) { if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') q = false; else cur += ch; }
    else if (ch === '"') q = true; else if (ch === ',') { out.push(cur); cur = ''; } else cur += ch;
  }
  out.push(cur); return out;
}

const OLD_HEADER = 'id,submittedAt,cohortId,status,statusChangedAt,name,email,trackInterest,applyingAs,careerStage,role_affiliation,'
  + 'location,linkedinUrl,referralSource,nomineeName,nomineeEmail,partnerShareConsent,updatesConsent,withdrawnAt,'
  + 'backgroundMatch,whyNow,priorWork,proudOf';

describe('export-csv custom answers', () => {
  test('cohort with a form: one column per answer, form order, labels, lists joined', () => {
    const [head, ...rows] = runExport(['--cohort', 'cohort-2']);
    const h = parse(head);
    assert.ok(head.startsWith(OLD_HEADER + ','), 'existing columns unchanged and first');
    assert.deepEqual(h.slice(23), ['Topics, pick any', 'Why AI safety?', 'q3', 'q4']);
    const alice = parse(rows.find((l) => l.startsWith('cohort-2_alice')));
    const bob = parse(rows.find((l) => l.startsWith('cohort-2_bob')));
    assert.deepEqual(alice.slice(23), ['Evals; Governance', 'Because "risk" matters', "'=1+1", '7']);
    assert.deepEqual(bob.slice(23), ['', '', '', '']);
    assert.equal(h.length, alice.length);
  });

  test('no form and no answers: header exactly as before', () => {
    const [head, row] = runExport(['--cohort', 'cohort-old']);
    assert.equal(head, OLD_HEADER);
    assert.equal(parse(row)[20], 'old form');
  });

  test('--no-answers leaves custom answers out too', () => {
    const [head] = runExport(['--cohort', 'cohort-2', '--no-answers']);
    assert.ok(!head.includes('Why AI safety?'));
    assert.ok(!head.includes('whyNow'));
  });

  test('all cohorts: custom columns appear after scores when --scores is on', () => {
    const [head, ...rows] = runExport(['--scores']);
    const h = parse(head);
    assert.deepEqual(h.slice(23, 27), ['reviewCount', 'avgScore', 'recommendations', 'conflicts']);
    assert.deepEqual(h.slice(27), ['Topics, pick any', 'Why AI safety?', 'q3', 'q4']);
    assert.equal(rows.length, 3);
  });
});
