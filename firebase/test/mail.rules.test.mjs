// Firestore rules for the admin mailbox (functions/src/inbox/): the header cache, the list of operators who may open
// the mailbox and the call counters are closed to every browser. Only the adminMail callable (Admin SDK) touches them.
// Emulator only (demo-aisin). From the repo root: npm run test:rules
import { test, before, after, beforeEach, describe } from 'node:test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { initializeTestEnvironment, assertFails } from '@firebase/rules-unit-testing';
import { doc, getDoc, setDoc, updateDoc, deleteDoc, getDocs, collection } from 'firebase/firestore';

const here = dirname(fileURLToPath(import.meta.url));
const PROJECT = process.env.GCLOUD_PROJECT && process.env.GCLOUD_PROJECT.startsWith('demo-') ? process.env.GCLOUD_PROJECT : 'demo-aisin';
if (!PROJECT.startsWith('demo-')) throw new Error('Rules tests run against a demo- project only.');

let env;
before(async () => {
  const [host, port] = (process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080').split(':');
  env = await initializeTestEnvironment({ projectId: PROJECT, firestore: { host, port: Number(port), rules: readFileSync(join(here, '..', 'firestore.rules'), 'utf8') } });
});
after(async () => { await env?.cleanup(); });
beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'mailCache', 'inbox'), { folder: 'inbox', v: 1, total: 1, unread: 1, items: [{ uid: 1, subject: 'made up', from: { name: 'A', address: 'a@example.com' } }] });
    await setDoc(doc(db, 'private', 'mailAccess'), { operators: { op1: { read: true, send: false } } });
    await setDoc(doc(db, 'rateLimits', 'mail_u_boss'), { minute: 1, calls: 1 });
    await setDoc(doc(db, 'staff', 'op1'), { role: 'operator', email: 'op1@example.com', powers: { '*': ['inbox', 'emails'] } });
    await setDoc(doc(db, 'staff', 'adm'), { role: 'admin', email: 'adm@example.com' });
  });
});

const google = { firebase: { sign_in_provider: 'google.com' }, auth_time: Math.floor(Date.now() / 1000) };
const WHO = {
  'a visitor': () => env.unauthenticatedContext().firestore(),
  'a member': () => env.authenticatedContext('alice', { email: 'alice@example.com', email_verified: true }).firestore(),
  'a reviewer': () => env.authenticatedContext('rev', { email: 'rev@example.com', email_verified: true, reviewer: true }).firestore(),
  'an operator with the inbox power': () => env.authenticatedContext('op1', { email: 'op1@example.com', email_verified: true, ...google }).firestore(),
  'an admin (claim)': () => env.authenticatedContext('boss', { email: 'boss@example.com', email_verified: true, admin: true, ...google }).firestore(),
  'an admin (staff)': () => env.authenticatedContext('adm', { email: 'adm@example.com', email_verified: true, ...google }).firestore(),
  'the owner': () => env.authenticatedContext('own', { email: 'adityaraj.ceo@gmail.com', email_verified: true, ...google }).firestore(),
};
const DOCS = [['mailCache', 'inbox'], ['mailCache', 'sent'], ['private', 'mailAccess'], ['rateLimits', 'mail_u_boss']];

describe('the admin mailbox: server only', () => {
  for (const [who, db] of Object.entries(WHO)) {
    test(`${who} cannot read, list, create, change or delete the mail cache, the access list or the counters`, async () => {
      for (const [c, id] of DOCS) {
        await assertFails(getDoc(doc(db(), c, id)));
        await assertFails(setDoc(doc(db(), c, id), { folder: id, items: [] }));
        await assertFails(setDoc(doc(db(), c, `${id}-new`), { x: 1 }));
        await assertFails(updateDoc(doc(db(), c, id), { total: 0 }));
        await assertFails(deleteDoc(doc(db(), c, id)));
      }
      await assertFails(getDocs(collection(db(), 'mailCache')));
    });
  }
});
