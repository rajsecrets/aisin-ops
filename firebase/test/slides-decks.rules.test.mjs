// Slides decks (R4-5, R4-6; docs/build/NIGHT-SECURITY.md round 4): who reads, renames and deletes a deck. LOCAL rules
// only, not deployed. Emulator only (demo- project). From the repo root: npm run test:rules
import { test, before, after, beforeEach, describe } from 'node:test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { initializeTestEnvironment, assertSucceeds as ok, assertFails as no } from '@firebase/rules-unit-testing';
import { collection, deleteDoc, doc, getDoc, getDocs, limit, query, serverTimestamp, setDoc, Timestamp, updateDoc, where } from 'firebase/firestore';

const here = dirname(fileURLToPath(import.meta.url));
const PROJECT = process.env.GCLOUD_PROJECT && process.env.GCLOUD_PROJECT.startsWith('demo-') ? process.env.GCLOUD_PROJECT : 'demo-aisin';
if (!PROJECT.startsWith('demo-')) throw new Error('Rules tests run against a demo- project only.');

let env;
before(async () => {
  const [host, port] = (process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080').split(':');
  env = await initializeTestEnvironment({ projectId: PROJECT, firestore: { host, port: Number(port), rules: readFileSync(join(here, '..', 'firestore.rules'), 'utf8') } });
});
after(async () => { await env?.cleanup(); });

const deck = (extra = {}) => ({ ownerUid: 'kavya', editorUids: ['dev'], shareUids: ['kavya', 'dev', 'mira'], title: 'Open evening', theme: 'stage', code: '482913', live: false, deletedAt: null, first: { type: 'poll', title: 'Who controls AI?' }, count: 3, updatedAt: Timestamp.now(), ...extra });
beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (c) => {
    const db = c.firestore();
    await setDoc(doc(db, 'decks', 'd1'), deck());
    await setDoc(doc(db, 'decks', 'live'), deck({ live: true }));
  });
});
const as = (uid) => env.authenticatedContext(uid, { email: `${uid}@example.com`, email_verified: true }).firestore();
const D = (db, id) => doc(db, 'decks', id);
const soft = (uid) => ({ deletedAt: serverTimestamp(), deletedBy: uid });

describe('slides decks: delete (R4-5)', () => {
  test('the owner soft deletes and undoes; nobody hard deletes', async () => {
    await ok(updateDoc(D(as('kavya'), 'd1'), soft('kavya')));
    await ok(updateDoc(D(as('kavya'), 'd1'), { deletedAt: null, deletedBy: null }), 'Undo');
    await no(deleteDoc(D(as('kavya'), 'd1')), 'no hard delete, not even the owner');
  });
  test('refused: a non owner, an editor, a live deck, a back dated delete, other fields with it', async () => {
    await no(updateDoc(D(as('mira'), 'd1'), soft('mira')), 'shared with, not the owner');
    await no(updateDoc(D(as('dev'), 'd1'), soft('dev')), 'an editor renames, never deletes');
    await no(updateDoc(D(as('stranger'), 'd1'), soft('stranger')));
    await no(updateDoc(D(as('kavya'), 'live'), soft('kavya')), 'the live deck: end the room first');
    await no(updateDoc(D(as('kavya'), 'd1'), { deletedAt: Timestamp.fromMillis(1), deletedBy: 'kavya' }));
    await no(updateDoc(D(as('kavya'), 'd1'), { ...soft('kavya'), live: true }));
    await no(updateDoc(D(as('kavya'), 'd1'), { ...soft('kavya'), deletedBy: 'mira' }), 'in another name');
    await no(deleteDoc(D(as('dev'), 'd1')));
  });
  test('reads: the owner and the people it is shared with', async () => {
    await ok(getDoc(D(as('kavya'), 'd1')));
    await ok(getDoc(D(as('mira'), 'd1')));
    await no(getDoc(D(as('stranger'), 'd1')));
  });
});

describe('slides decks: the wall (R4-6)', () => {
  const C = (db) => collection(db, 'decks');
  test('one bounded query of the decks shared with me that are not deleted', async () => {
    await ok(getDocs(query(C(as('mira')), where('shareUids', 'array-contains', 'mira'), where('deletedAt', '==', null), limit(48))));
  });
  test('refused: no limit, more than 48, someone else\'s decks, deleted ones, the whole collection', async () => {
    await no(getDocs(query(C(as('mira')), where('shareUids', 'array-contains', 'mira'), where('deletedAt', '==', null))));
    await no(getDocs(query(C(as('mira')), where('shareUids', 'array-contains', 'mira'), where('deletedAt', '==', null), limit(49))));
    await no(getDocs(query(C(as('stranger')), where('shareUids', 'array-contains', 'kavya'), where('deletedAt', '==', null), limit(48))));
    await no(getDocs(query(C(as('mira')), where('shareUids', 'array-contains', 'mira'), limit(48))), 'a list that could return deleted decks');
    await no(getDocs(query(C(as('mira')), limit(48))));
  });
});
