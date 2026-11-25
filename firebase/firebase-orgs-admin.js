// AI Safety India admin: every Firestore read and write admin-orgs.html makes (built from src/pages/admin_orgs.py).
//
// Reuses the app, auth and db that firebase-auth.js initialises, and the same SDK version from gstatic; who you are
// comes from firebase-team.js whoAmI and myRole (claims, the staff document, or the owner email), as in firestore.rules.
// firestore.rules is the source of truth; the shapes below follow its ORGANISATIONS DIRECTORY block:
//   orgs/{slug}          {name, slug (= the id), type, city, website, description, focus[], logoUrl?, status
//                         'published' | 'hidden', submissionId?, createdAt (server time on create, then kept),
//                         updatedAt (server time on every write)}. Admins see all, create, edit and delete.
//   submissions/{id}     type 'org' (the add-organisation form). Staff may read them and move status, assignee,
//                         updatedAt; nothing the person wrote changes. Approving one sets status 'done'.
//   submissions/{id}/notes/{n}  {text, by, byName, at}: the approval leaves a note for the Inbox.
//   auditLog             {actor, action: 'note', note: 'orgs/{slug} ...', count?, at} in the same batch as every write
//                         here (auditShapeOk: admins may log 'note'), so the directory's history is in one place.

import { db, SDK, AUTH } from './firebase-auth.js';
import { whoAmI } from './firebase-team.js';

const F = await import(`${SDK}/firebase-firestore.js`);
const { collection, doc, query, where, onSnapshot, writeBatch, serverTimestamp } = F;

export const BATCH = 10;   // rules allow 20 document lookups per batch: the staff document plus one per write at most
const err = (code) => { const e = new Error(code); e.code = code; return e; };
const audit = (b, me, note, extra = {}) => b.set(doc(collection(db, 'auditLog')),
  { actor: me.uid, action: 'note', note: String(note).slice(0, 500), ...extra, at: serverTimestamp() });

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
// every org, published and hidden (admins may list the collection without a filter)
export function watchOrgs(cb, onError) {
  return onSnapshot(collection(db, 'orgs'), (s) => cb(docs(s)), onError);
}
// the add-organisation form's submissions
export function watchRequests(cb, onError) {
  return onSnapshot(query(collection(db, 'submissions'), where('type', '==', 'org')), (s) => cb(docs(s)), onError);
}

// ---------- writes ----------
// o: { name, slug, type, city, website, description, focus, logoUrl? , status, submissionId? } (checked by the page first)
const shape = (o) => {
  const d = { name: o.name, slug: o.slug, type: o.type, city: o.city, website: o.website || '', description: o.description || '',
    focus: Array.isArray(o.focus) ? o.focus : [], status: o.status === 'published' ? 'published' : 'hidden', updatedAt: serverTimestamp() };
  if (o.logoUrl) d.logoUrl = o.logoUrl;
  if (o.submissionId) d.submissionId = o.submissionId;
  return d;
};
// A new org. createdAt is server time; the slug must not be taken (the page checks its own list first).
export async function create(o, me) {
  if (me.role !== 'admin') throw err('permission-denied');
  const b = writeBatch(db);
  b.set(doc(db, 'orgs', o.slug), { ...shape(o), createdAt: serverTimestamp() });
  audit(b, me, `orgs/${o.slug}: created (${o.status === 'published' ? 'published' : 'hidden'})`);
  await b.commit();
}
// An edit, publish or hide: the whole document again, with the createdAt it had (the rules keep it).
// prevStatus: the status it had, so the log says "published" or "hidden" when that is what changed.
export async function save(o, createdAt, me, prevStatus) {
  if (me.role !== 'admin') throw err('permission-denied');
  const b = writeBatch(db);
  const d = { ...shape(o), createdAt };
  b.set(doc(db, 'orgs', o.slug), d);
  audit(b, me, `orgs/${o.slug}: ${prevStatus && prevStatus !== d.status ? (d.status === 'published' ? 'published' : 'hidden') : 'edited'}`);
  await b.commit();
}
export async function remove(slug, me) {
  if (me.role !== 'admin') throw err('permission-denied');
  const b = writeBatch(db);
  b.delete(doc(db, 'orgs', slug));
  audit(b, me, `orgs/${slug}: deleted`);
  await b.commit();
}
// The starter list (src/data/orgs.json, embedded in the page): creates each org whose slug is not in the directory yet,
// in batches of 10, as the signed-in admin. Resolves to { ok: [slug], failed: [{ slug, code }] }.
export async function importStarter(list, me, onProgress) {
  if (me.role !== 'admin') throw err('permission-denied');
  const ok = [], failed = [];
  for (let i = 0; i < list.length; i += BATCH) {
    const part = list.slice(i, i + BATCH), b = writeBatch(db);
    for (const o of part) b.set(doc(db, 'orgs', o.slug), { ...shape(o), createdAt: serverTimestamp() });
    audit(b, me, `orgs: imported from the starter list: ${part.map((o) => o.slug).join(', ')}`, { count: part.length });
    try { await b.commit(); ok.push(...part.map((o) => o.slug)); }
    catch (e) { failed.push(...part.map((o) => ({ slug: o.slug, code: e?.code || 'unknown' }))); console.warn('[ORGS] import', e?.code, e?.message); }
    if (onProgress) onProgress(ok.length + failed.length, list.length);
  }
  return { ok, failed };
}
// Approve an add-organisation request: in one batch, the org (published, submissionId = the request), the request
// marked done, and a note on it for the Inbox.
export async function approve(o, submissionId, me) {
  if (me.role !== 'admin') throw err('permission-denied');
  const b = writeBatch(db);
  b.set(doc(db, 'orgs', o.slug), { ...shape({ ...o, status: 'published', submissionId }), createdAt: serverTimestamp() });
  b.update(doc(db, 'submissions', submissionId), { status: 'done', updatedAt: serverTimestamp() });
  b.set(doc(collection(db, 'submissions', submissionId, 'notes')), { text: `Approved into the directory as /orgs (${o.slug}).`, by: me.uid,
    byName: String(me.name || me.email || '').slice(0, 100), at: serverTimestamp() });
  audit(b, me, `orgs/${o.slug}: approved into the directory (published) from submissions/${submissionId}, marked done`);
  await b.commit();
}
