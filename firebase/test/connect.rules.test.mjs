// Firestore rules for Settings > Connected services (2.13, functions/src/cohort/connect.js): the stored connections,
// the owner's app credentials and the sign-ins in progress are server only. Emulator only (demo-aisin).
// Run from the repo root: npm run test:rules

import { test, before, after, beforeEach, describe } from 'node:test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { initializeTestEnvironment, assertFails } from '@firebase/rules-unit-testing';
import { doc, getDoc, getDocs, setDoc, updateDoc, deleteDoc, collection } from 'firebase/firestore';

const here = dirname(fileURLToPath(import.meta.url));
const PROJECT = process.env.GCLOUD_PROJECT && process.env.GCLOUD_PROJECT.startsWith('demo-') ? process.env.GCLOUD_PROJECT : 'demo-aisin';
if (!PROJECT.startsWith('demo-')) throw new Error('Rules tests run against a demo- project only.');
const OWNER = 'mail@aisafetyindia.org'; // one of owners() in firestore.rules

let env;
before(async () => {
  const [host, port] = (process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080').split(':');
  env = await initializeTestEnvironment({
    projectId: PROJECT,
    firestore: { host, port: Number(port), rules: readFileSync(join(here, '..', 'firestore.rules'), 'utf8') },
  });
});
after(async () => { await env?.cleanup(); });

const box = { v: 1, alg: 'aes-256-gcm', iv: 'x', tag: 'y', ct: 'z' };
beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'private', 'connections'), { google: { account: 'cohorts@example.org', refresh: box }, slack: { team: 'AISIN', token: box } });
    await setDoc(doc(db, 'private', 'connectApps'), { google: { clientId: '1-a.apps.googleusercontent.com', secret: box } });
    await setDoc(doc(db, 'connectStates', 'h1'), { service: 'google', uid: 'boss', verifier: 'v', expiresAt: new Date() });
    await setDoc(doc(db, 'staff', 'boss'), { role: 'admin', email: 'boss@example.com' });
  });
});

const WHO = {
  anon: () => env.unauthenticatedContext().firestore(),
  user: () => env.authenticatedContext('alice', { email: 'alice@example.com', email_verified: true }).firestore(),
  admin: () => env.authenticatedContext('boss', { email: 'boss@example.com', email_verified: true, admin: true }).firestore(),
  owner: () => env.authenticatedContext('own', { email: OWNER, email_verified: true }).firestore(),
};

describe('Connected services: server only', () => {
  for (const [who, db] of Object.entries(WHO)) {
    test(`${who} cannot read, list, write or delete them`, async () => {
      const d = db();
      for (const [c, id] of [['private', 'connections'], ['private', 'connectApps'], ['connectStates', 'h1']]) {
        await assertFails(getDoc(doc(d, c, id)));
        await assertFails(setDoc(doc(d, c, id), { x: 1 }));
        await assertFails(updateDoc(doc(d, c, id), { x: 1 }));
        await assertFails(deleteDoc(doc(d, c, id)));
      }
      await assertFails(getDocs(collection(d, 'connectStates')));
      await assertFails(setDoc(doc(d, 'connectStates', 'forged'), { service: 'google', uid: 'boss', expiresAt: new Date(Date.now() + 6e5) }));
    });
  }
});
