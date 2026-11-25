// AI Safety India admin: every Firestore read and write admin-certificates.html makes (built from src/pages/admin_certs.py).
//
// Reuses the app, auth and db that firebase-auth.js initialises, and the same SDK version from gstatic; who you are
// comes from firebase-team.js whoAmI and myRole (claims, the staff document, or the owner email), as in firestore.rules.
// firestore.rules is the source of truth; the shapes below follow its CERTIFICATES block line by line:
//   certificates/{id}        {holderName, programme, cohort, completedOn 'YYYY-MM-DD', issuedAt: server time}, no email,
//                            admin create and delete, never edited; anyone may get one by id (the public page)
//   applications/{id}        + completed, completedAt (server time), completedBy (you), written together, accepted only
//                            + certificateId, in the same batch that creates the certificate (holderName must be the
//                              application's own name) or removes it
//   auditLog                 {actor, action: 'certificate', appId, note, at} with every change here
// Email is not sent from here yet (firebase-admin-db.js EMAIL_ENABLED is false): the page says so.

import { db, SDK, AUTH } from './firebase-auth.js';
import { whoAmI } from './firebase-team.js';

const F = await import(`${SDK}/firebase-firestore.js`);
const { collection, doc, query, where, onSnapshot, getDoc, getDocs, writeBatch, serverTimestamp, deleteField } = F;

export const BATCH = 10;   // rules allow 20 document lookups per batch: the staff document plus one per write at most
const err = (code) => { const e = new Error(code); e.code = code; return e; };
const audit = (b, me, appId, note) => b.set(doc(collection(db, 'auditLog')),
  { actor: me.uid, action: 'certificate', ...(appId ? { appId } : {}), note: String(note).slice(0, 500), at: serverTimestamp() });

export { AUTH };
export const signOut = () => AUTH.signOut();
// { uid, name, email, verified, role: 'admin' | 'reviewer' | null }
// The shared check (firebase-team.js whoAmI, the same as firestore.rules), as on every admin page.
export async function me() {
  const u = await AUTH.ready();
  if (!u) return null;
  const w = await whoAmI({ refresh: true });
  return w && { ...w, name: w.name || u.name || '' };
}

// ---------- live reads ----------
const docs = (s) => s.docs.map((d) => ({ id: d.id, data: d.data({ serverTimestamps: 'estimate' }) }));
// accepted applications only: query(applications, where status == 'accepted'). 'accepted' has no older spelling.
export function watchAccepted(cb, onError) {
  return onSnapshot(query(collection(db, 'applications'), where('status', '==', 'accepted')), (s) => cb(docs(s)), onError);
}
// admins may list certificates (everyone else may only get one by its id)
export function watchCertificates(cb, onError) {
  return onSnapshot(collection(db, 'certificates'), (s) => cb(docs(s)), onError);
}
export async function cohorts() { return docs(await getDocs(collection(db, 'cohorts'))); }
// one application's certificate history, newest first (auditLog is admin-read)
export async function history(appId) {
  const s = await getDocs(query(collection(db, 'auditLog'), where('appId', '==', appId)));
  return docs(s).map((x) => x.data).filter((d) => d.action === 'certificate')
    .sort((a, b) => (b.at?.toMillis?.() || 0) - (a.at?.toMillis?.() || 0));
}

// ---------- marking who completed ----------
// list: [{ id, completed }]. In batches of 10: update(applications/id, {completed, completedAt, completedBy}) + audit.
export async function mark(list, me) {
  if (me.role !== 'admin') throw err('permission-denied');
  for (let i = 0; i < list.length; i += BATCH) {
    const b = writeBatch(db);
    for (const x of list.slice(i, i + BATCH)) {
      b.update(doc(db, 'applications', x.id), { completed: x.completed === true, completedAt: serverTimestamp(), completedBy: me.uid });
      audit(b, me, x.id, x.completed ? 'Marked completed' : 'Unmarked completed');
    }
    await b.commit();
  }
}

// ---------- issuing: one batch per person ----------
// items: [{ appId, holderName, programme, cohort, completedOn, prefix }]; makeId(prefix) gives a fresh id.
// The id is checked first (a get, allowed to anyone) so two certificates can never share one.
// Resolves to { ok: [{ appId, id }], failed: [{ appId, code }] }. onProgress(done, total) after each.
export async function issue(items, me, makeId, onProgress) {
  if (me.role !== 'admin') throw err('permission-denied');
  const ok = [], failed = [];
  let n = 0;
  for (const it of items) {
    try {
      let id = makeId(it.prefix);
      for (let t = 0; t < 5 && (await getDoc(doc(db, 'certificates', id))).exists(); t++) id = makeId(it.prefix);
      const b = writeBatch(db);
      b.set(doc(db, 'certificates', id), { holderName: it.holderName, programme: it.programme, cohort: it.cohort, completedOn: it.completedOn, issuedAt: serverTimestamp() });
      b.update(doc(db, 'applications', it.appId), { certificateId: id });
      audit(b, me, it.appId, 'Issued ' + id);
      await b.commit();
      ok.push({ appId: it.appId, id });
    } catch (e) { failed.push({ appId: it.appId, code: e?.code || 'unknown' }); console.warn('[CERTS] issue', it.appId, e?.code, e?.message); }
    if (onProgress) onProgress(++n, items.length);
  }
  return { ok, failed };
}

// ---------- deleting: the certificate and the application's link together; its page 404s ----------
export async function remove({ id, appId }, me) {
  if (me.role !== 'admin') throw err('permission-denied');
  const b = writeBatch(db);
  b.delete(doc(db, 'certificates', id));
  if (appId) b.update(doc(db, 'applications', appId), { certificateId: deleteField() });
  audit(b, me, appId, 'Deleted ' + id);
  await b.commit();
}
