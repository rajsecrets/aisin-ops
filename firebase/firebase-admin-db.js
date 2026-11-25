// AI Safety India admin: every Firestore read and write admin.html makes (built from pages/admin.py).
//
// Reuses the app, auth and db that firebase-auth.js initialises, and the same SDK version from gstatic.
// firestore.rules is the source of truth for what may be written; the shapes below follow it line by line:
//   - a staff status change touches only status, statusChangedAt, statusChangedBy, lastAuditId, and is written
//     in the SAME batch as a new auditLog entry {actor, action:'status', appId, from, to, at} whose id is lastAuditId.
//     'from' is the status exactly as stored (old words like 'applied' included), because the rule compares it raw.
//   - reviews live in applications/{appId}/reviews/{reviewerUid}; one per reviewer, createdAt only on create.
//   - emailTemplates are admin-write; every save is logged.
// Bulk work goes in batches of 10 applications (rules allow 20 document lookups per batch; see pages/ADMIN.md).

import { auth, db, SDK } from './firebase-auth.js';
import { whoAmI } from './firebase-team.js';
import { assign as assignApps } from './firebase-team.js';
// 2.1.1: the team for the Assign to menu and the Reviewer column (admins; staff and invites, firebase-team.js)
export { listTeam } from './firebase-team.js';

const [A, F] = await Promise.all([import(`${SDK}/firebase-auth.js`), import(`${SDK}/firebase-firestore.js`)]);
const { onAuthStateChanged, signOut: fbSignOut } = A;
const { collection, collectionGroup, doc, query, where, orderBy, limit, onSnapshot, getDoc, getDocs,
        writeBatch, setDoc, updateDoc, deleteDoc, serverTimestamp, deleteField, getCountFromServer, documentId, Timestamp } = F;

// TEST MODE. While false, nothing is ever written to the mail collection: decisions change the status only.
// Turn on only after the Trigger Email extension is installed and the TODO(email) block below is checked in the emulator.
export const EMAIL_ENABLED = false;
export const BATCH_APPS = 10;

// Who you are comes from firebase-team.js whoAmI, the one check every admin page uses (custom claims, the staff
// document, or the owner email, and a verified email, exactly as firestore.rules isAdmin and isReviewer).
// me: { uid, name, email, verified, role: 'admin' | 'reviewer' | null, canShortlist, source }.
// The page lets nobody in without a verified email.

// cb(me | null). me.role is 'admin', 'reviewer' or null (signed in, not on the team).
export function onUser(cb) {
  return onAuthStateChanged(auth, async u => {
    if (!u) return cb(null);
    let me = null;
    try { me = await whoAmI(); }
    catch (e) { console.warn('[ADMIN] role', e?.code); me = { uid: u.uid, name: u.displayName || '', email: u.email || '', verified: u.emailVerified === true, role: null, canShortlist: false, source: null }; }
    cb(me);
  });
}
// Fetches a fresh ID token, so a claim or staff document granted a moment ago shows up without signing out.
export async function recheck() {
  const u = auth.currentUser; if (!u) return null;
  await u.reload();   // picks up a verification done in another tab
  return whoAmI({ refresh: true });
}
export const signOut = () => fbSignOut(auth);

// ---------- live reads ----------
const rows = (snap, extra) => snap.docChanges().map(c => ({ type: c.type, id: c.doc.id, data: c.doc.data({ serverTimestamps: 'estimate' }), ...(extra ? extra(c.doc) : {}) }));

// All applications (200 to 2,000 a cycle). onSnapshot(collection(db,'applications')). No orderBy on purpose:
// it would hide documents without submittedAt. The page sorts newest first.
export function watchApplications(cb, onError) {
  return onSnapshot(query(collection(db, 'applications'), limit(5000)), s => cb(rows(s), s.metadata), onError);
}
// onSnapshot(collection(db,'cohorts'))
export function watchCohorts(cb, onError) {
  return onSnapshot(collection(db, 'cohorts'), s => cb(rows(s)), onError);
}
// onSnapshot(collection(db,'emailTemplates'))
export function watchTemplates(cb, onError) {
  return onSnapshot(collection(db, 'emailTemplates'), s => cb(rows(s)), onError);
}
// Admin: every review, onSnapshot(collectionGroup(db,'reviews')). Reviewer: their own,
// query(collectionGroup(db,'reviews'), where('reviewerUid','==',uid)).
// Needs the collection-group rule in firestore.rules (and the reviewerUid index override). If it is not deployed
// yet, onError fires with permission-denied and the page falls back to appReviews() per application.
export function watchReviews(me, cb, onError) {
  const q = me.role === 'admin' ? collectionGroup(db, 'reviews') : query(collectionGroup(db, 'reviews'), where('reviewerUid', '==', me.uid));
  return onSnapshot(q, s => { s.docChanges().forEach(c => { if (c.doc.ref.parent.parent && c.doc.id === me.uid) mine.set(c.doc.ref.parent.parent.id, c.type !== 'removed'); });
    cb(rows(s, d => ({ appId: d.ref.parent.parent ? d.ref.parent.parent.id : '' }))); }, onError);
}
// One application's reviews. Admin: getDocs(collection(db,'applications',id,'reviews')).
// Reviewer (blind review): getDoc(doc(db,'applications',id,'reviews',uid)), the only one they may read.
export async function appReviews(appId, me) {
  if (me.role === 'admin') {
    const s = await getDocs(collection(db, 'applications', appId, 'reviews'));
    mine.set(appId, s.docs.some(d => d.id === me.uid));
    return s.docs.map(d => ({ id: d.id, ...d.data({ serverTimestamps: 'estimate' }) }));
  }
  // A reviewer who gave their verdict may read every read of this application (firestore.rules verdictGiven);
  // before that the list is refused, and only their own review is read.
  try {
    const s = await getDocs(collection(db, 'applications', appId, 'reviews'));
    mine.set(appId, s.docs.some(d => d.id === me.uid));
    return s.docs.map(d => ({ id: d.id, ...d.data({ serverTimestamps: 'estimate' }) }));
  } catch (e) { if (e?.code !== 'permission-denied') throw e; }
  const d = await getDoc(doc(db, 'applications', appId, 'reviews', me.uid));
  mine.set(appId, d.exists());
  return d.exists() ? [{ id: d.id, ...d.data({ serverTimestamps: 'estimate' }) }] : [];
}
// Admin only (auditLog is admin-read): getDocs(query(collection(db,'auditLog'), where('appId','==',id), orderBy('at','desc'), limit(50)))
export async function activity(appId) {
  const s = await getDocs(query(collection(db, 'auditLog'), where('appId', '==', appId), orderBy('at', 'desc'), limit(50)));
  return s.docs.map(d => ({ id: d.id, ...d.data({ serverTimestamps: 'estimate' }) }));
}

// ---------- reviews: your own rubric scores, recommendation and notes ----------
// The v4 shape in firestore.rules reviewShapeOk: scores {motivation, background, fit, clarity} (ints 1 to 5, any may be
// absent), recommendation 'yes' | 'maybe' | 'no', notes <= 5000. patch: { scores?, recommendation?, notes? }.
// setDoc on create (with createdAt), updateDoc after (createdAt and reviewerUid never change). The v3 fields 'score'
// and 'strong_yes' are refused by the rules, so every update deletes them. Saves for one application run one after
// another, so a fast score + note cannot both try to create the document.
const CRIT_KEYS = ['motivation', 'background', 'fit', 'clarity'], RECS = ['yes', 'maybe', 'no'];
// The Verdict read (Admin v3 Decisions): set once, never changed or removed (the rules lock it once given).
const VERDICTS = ['strong_no', 'no', 'yes', 'strong_yes'];
const mine = new Map(), chain = new Map();
export function saveReview(appId, me, patch) {
  const run = async () => {
    const ref = doc(db, 'applications', appId, 'reviews', me.uid);
    let exists = mine.get(appId);
    if (exists === undefined) exists = (await getDoc(ref)).exists();
    const d = { reviewerUid: me.uid, updatedAt: serverTimestamp() };
    if (me.name) d.reviewerName = me.name.slice(0, 100);
    if ('scores' in patch) { const sc = {}, src = patch.scores || {};
      for (const k of CRIT_KEYS) if (Number.isInteger(src[k]) && src[k] >= 1 && src[k] <= 5) sc[k] = src[k];
      d.scores = sc; }
    if ('recommendation' in patch) { if (RECS.includes(patch.recommendation)) d.recommendation = patch.recommendation; else if (exists) d.recommendation = deleteField(); }
    if ('notes' in patch) d.notes = String(patch.notes ?? '').slice(0, 4000);
    if ('verdict' in patch && VERDICTS.includes(patch.verdict)) d.verdict = patch.verdict;
    if (exists) await updateDoc(ref, { ...d, score: deleteField(), strong_yes: deleteField() });
    else await setDoc(ref, { ...d, createdAt: serverTimestamp() });
    mine.set(appId, true);
  };
  const p = (chain.get(appId) || Promise.resolve()).catch(() => {}).then(run);
  chain.set(appId, p);
  return p;
}

// ---------- status changes ----------
// steps: [{ id, from, to, note? }], from = the status as stored now. One step per application per call.
// writeBatch per 10 applications: for each, set(auditLog/new) + update(applications/id). If a batch is refused
// (for example someone else moved one of them a moment ago), its steps are retried one by one so the rest still land.
// Resolves to { ok: [ids], failed: [{ id, code }] }. onProgress(done, total) after each batch.
export async function moveSteps(steps, me, onProgress) {
  const ok = [], failed = [], total = steps.length;
  const commit = async chunk => {
    const b = writeBatch(db);
    for (const s of chunk) {
      const logRef = doc(collection(db, 'auditLog'));
      const entry = { actor: me.uid, action: 'status', appId: s.id, from: s.from, to: s.to, at: serverTimestamp() };
      if (s.note) entry.note = String(s.note).slice(0, 500);
      b.set(logRef, entry);
      const patch = { status: s.to, statusChangedAt: serverTimestamp(), statusChangedBy: me.uid, lastAuditId: logRef.id };
      b.update(doc(db, 'applications', s.id), patch);
    }
    await b.commit();
  };
  for (let i = 0; i < steps.length; i += BATCH_APPS) {
    const chunk = steps.slice(i, i + BATCH_APPS);
    try { await commit(chunk); ok.push(...chunk.map(s => s.id)); }
    catch (e) {
      if (chunk.length === 1) failed.push({ id: chunk[0].id, code: e?.code || 'unknown' });
      else for (const s of chunk) { try { await commit([s]); ok.push(s.id); } catch (e2) { failed.push({ id: s.id, code: e2?.code || 'unknown' }); } }
      console.warn('[ADMIN] move', e?.code, e?.message);
    }
    if (onProgress) onProgress(Math.min(total, i + chunk.length), total);
  }
  return { ok, failed };
}

// ---------- assigning reviewers (v2.1 F1: bulk "Assign to me") ----------
// plan: [{ id, to: [uid, uid?] }], each application's whole new list. Written through the existing assign path,
// firebase-team.js assign(): per application an auditLog {action:'assign', appId, to} plus update(assignedTo,
// lastAuditId) in one batch, 10 applications a batch (firestore.rules assignOk, admins only). Applications that end
// with the same list go in one call. Resolves to { ok: [ids], failed: [{ id, code }] }.
export async function setAssignees(plan) {
  const groups = new Map();
  for (const p of plan) { const k = JSON.stringify(p.to); if (!groups.has(k)) groups.set(k, { to: p.to, ids: [] }); groups.get(k).ids.push(p.id); }
  const ok = [], failed = [];
  for (const g of groups.values()) { const r = await assignApps(g.ids, g.to); ok.push(...r.ok); failed.push(...r.failed); }
  return { ok, failed };
}

// ---------- email (its own step, never part of a decision) ----------
// items: [{ id, to, template, data }]. Per application, in batches of 10: set(mail/{appId}__{template}),
// update(applications/id, { lastEmailAt }), set(auditLog/new, { action: 'email' }).
// Rules: mailShapeOk (exactly one of message/template; template.name must exist in emailTemplates), staffUpdateOk
// (lastEmailAt == request.time, admin only), auditShapeOk (action 'email'). Lookups: 1 exists() per mail doc = 10 per batch.
// The fixed mail id means the same email can never be queued twice (mail docs can be created, never updated).
export async function queueEmails(items, me) {
  // TODO(email): TEST MODE. Remove this guard only after the Trigger Email extension is installed (pages/ADMIN.md
  // section 3), the templates are saved in emailTemplates, and this function has been checked in the emulator.
  if (!EMAIL_ENABLED) throw { code: 'email/test-mode' };
  if (me.role !== 'admin') throw { code: 'permission-denied' };
  for (let i = 0; i < items.length; i += BATCH_APPS) {
    const b = writeBatch(db);
    for (const m of items.slice(i, i + BATCH_APPS)) {
      b.set(doc(db, 'mail', `${m.id}__${m.template}`), { to: m.to, template: { name: m.template, data: m.data || {} }, appId: m.id, kind: 'decision', createdBy: me.uid, createdAt: serverTimestamp() });
      b.update(doc(db, 'applications', m.id), { lastEmailAt: serverTimestamp() });
      b.set(doc(collection(db, 'auditLog')), { actor: me.uid, action: 'email', appId: m.id, note: m.template, at: serverTimestamp() });
    }
    await b.commit();
  }
}

// ---------- templates ----------
// Admin: batch of set(emailTemplates/{id}) and an auditLog 'template' entry. The extension reads subject, text and
// html as Handlebars; the page edits the text, and html is made from it here so the two never disagree.
const escH = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const toHtml = t => '<p>' + escH(t).split(/\n{2,}/).map(p => p.replace(/\n/g, '<br>')).join('</p>\n<p>') + '</p>';
export async function saveTemplate(id, t, me) {
  const d = { subject: String(t.subject).slice(0, 200), text: String(t.text).slice(0, 20000), html: toHtml(String(t.text).slice(0, 20000)).slice(0, 50000),
              label: String(t.label || id).slice(0, 100), updatedAt: serverTimestamp(), updatedBy: me.uid };
  if (t.statusFor) d.statusFor = t.statusFor;
  const b = writeBatch(db);
  b.set(doc(db, 'emailTemplates', id), d);
  b.set(doc(collection(db, 'auditLog')), { actor: me.uid, action: 'template', note: id.slice(0, 500), at: serverTimestamp() });
  await b.commit();
}

// ---------- export ----------
// Admin: setDoc(auditLog/new, { action:'export', count }). The CSV itself is built in the page from loaded rows.
export async function logExport(count, me) {
  await setDoc(doc(collection(db, 'auditLog')), { actor: me.uid, action: 'export', count: Math.floor(count), note: 'admin.html CSV', at: serverTimestamp() });
}

// ---------- insights (#9 analytics, #11 status) ----------
// Admin: getDocs(analyticsDaily where documentId between two India days). One read per day shown; the documents
// hold counters only (functions/src/analytics.js). Returns [{ id: 'YYYY-MM-DD', ...counters }].
export async function loadAnalytics(fromDay, toDay) {
  const snap = await getDocs(query(collection(db, 'analyticsDaily'), where(documentId(), '>=', fromDay), where(documentId(), '<=', toDay)));
  return snap.docs.map(d => ({ id: d.id, ...d.data() }));
}
// Admin: count of users/{uid} created in [from, to): the apply funnel's "started" step (everyone makes an account
// first). getCountFromServer costs one read per 1,000 documents and loads no profile.
export async function countAccounts(from, to) {
  const q = query(collection(db, 'users'), where('createdAt', '>=', Timestamp.fromDate(from)), where('createdAt', '<', Timestamp.fromDate(to)));
  return (await getCountFromServer(q)).data().count;
}
// Staff: onSnapshot(status/current), written every 5 minutes by uptimeCheck.
export function watchStatus(cb, onError) {
  return onSnapshot(doc(db, 'status', 'current'), s => cb(s.exists() ? s.data({ serverTimestamps: 'estimate' }) : null), onError);
}
// Staff: the five most recent incidents, newest first.
export function watchIncidents(cb, onError) {
  return onSnapshot(query(collection(db, 'incidents'), orderBy('startedAt', 'desc'), limit(5)), s => cb(s.docs.map(d => ({ id: d.id, ...d.data() }))), onError);
}

// ---------- Inbox v2 (#8): the public forms, submissions/{id} (firestore.rules match /submissions) ----------
// Staff read every submission and change only status, assignee and updatedAt. Notes are append-only, staff only.
// A reply is a mail document (admins, rules mailShapeOk) and only while EMAIL_ENABLED; otherwise the page offers
// the person's address to answer from the team mailbox.
// v2.10 (red team B3, A1): newest first by createdAt (server time, required by the rules on every submission), in pages of
// INBOX_PAGE. Before, the query had no order, so documents came in id order and spam with ids that sort first ('-00001')
// pushed every real message out of the 5,000. The rules now also accept only auto ids. A later page: moreSubmissions().
// The rules have required createdAt on every submission since the Inbox began, but a query ordered by createdAt leaves out
// any document without it (one written by an Admin SDK script, say). So on the first snapshot, legacySubmissions() compares
// two server counts (cheap: one read per 1,000 entries) and, only when they differ, finds those documents by id and hands
// them to cb once as 'added' rows. The third argument says whether the page is full: { full, legacy }.
export const INBOX_PAGE = 1000;
export function watchSubmissions(cb, onError, n = INBOX_PAGE) {
  let first = true;
  return onSnapshot(query(collection(db, 'submissions'), orderBy('createdAt', 'desc'), limit(n)), s => {
    const ch = rows(s);
    if (s.docs.length) liveLast = s.docs[s.docs.length - 1];
    cb(ch, s.metadata, { full: s.docs.length >= n });
    if (first) {
      first = false;
      legacySubmissions().then(r => { if (r.length) cb(r, s.metadata, { full: s.docs.length >= n, legacy: r.length }); })
        .catch(e => console.warn('[ADMIN] submissions without createdAt', e?.code));
    }
  }, onError);
}
// Submissions without createdAt -> rows ('added'). getCountFromServer(all) minus getCountFromServer(ordered by createdAt) says
// how many there are; none (the usual case) costs two count reads and nothing else. Otherwise a scan in id order, 500 at a
// time, at most LEGACY_SCAN pages, stops as soon as all of them are found.
const LEGACY_SCAN = 20;
export async function legacySubmissions() {
  const all = collection(db, 'submissions');
  const [a, t] = await Promise.all([getCountFromServer(all), getCountFromServer(query(all, orderBy('createdAt')))]);
  const missing = a.data().count - t.data().count;
  const out = [];
  if (missing <= 0) return out;
  let last = null;
  for (let i = 0; i < LEGACY_SCAN && out.length < missing; i++) {
    const s = await getDocs(last ? query(all, orderBy(documentId()), F.startAfter(last), limit(500)) : query(all, orderBy(documentId()), limit(500)));
    for (const d of s.docs) { const x = d.data({ serverTimestamps: 'estimate' }); if (!('createdAt' in x)) out.push({ type: 'added', id: d.id, data: x }); }
    if (s.docs.length < 500) break;
    last = s.docs[s.docs.length - 1];
  }
  return out;
}
// The next page after the oldest one loaded: getDocs(query(submissions, orderBy('createdAt','desc'), startAfter(last), limit(n))).
// -> { rows (in the rows() shape, type 'added'), more: true when a further page may exist }
let liveLast = null, pageLast = null;
export async function moreSubmissions(n = INBOX_PAGE) {
  const after = pageLast || liveLast;
  if (!after) return { rows: [], more: false };
  const s = await getDocs(query(collection(db, 'submissions'), orderBy('createdAt', 'desc'), F.startAfter(after), limit(n)));
  if (s.docs.length) pageLast = s.docs[s.docs.length - 1];
  return { rows: s.docs.map(d => ({ type: 'added', id: d.id, data: d.data({ serverTimestamps: 'estimate' }) })), more: s.docs.length >= n };
}
// Every staff write on a submission goes in one batch with its auditLog entry (auditShapeOk, H4): action 'submission'
// with subId (appId stays an application id, so an application's Activity never shows them):
//   status    {action: 'submission', subId, from, to}
//   assignee  {action: 'submission', subId, note: 'assignee <was> > <now>'}
//   delete    {action: 'submission', subId, note: 'delete (<form>)'}               (admins)
//   reply     {action: 'submission', subId, note: 'reply'}                         (admins)
// Reviewers log their own Inbox moves too: the rules accept a reviewer's 'submission' entry only in the batch that changes
// that submission (its updatedAt is the request time). Until those rules are deployed, a refused batch falls back to the
// older shape (admins: 'status' or 'note' with submissions/{id} in the note; reviewers: a plain update), so the Inbox keeps working.
// -> the new entry's reference (setSubmission stores its id in lastAuditId)
const subAudit = (b, me, entry) => {
  const r = doc(collection(db, 'auditLog'));
  b.set(r, { actor: me.uid, ...entry, ...(entry.note ? { note: String(entry.note).slice(0, 500) } : {}), at: serverTimestamp() });
  return r;
};
const who0 = v => (typeof v === 'string' && v ? v : 'none');
const refused = e => e?.code === 'permission-denied';
// update(doc(db,'submissions',id), { status?, assignee?, updatedAt }); prev: { status?, assignee? } as they were
// v2.10 (red team B7): the rules now REQUIRE the audit entry: the submission's lastAuditId names a new auditLog entry of this
// batch {actor: me, action 'submission', subId, to: the new status (when it changes), note, at: server time}. One entry per
// write: a status and an assignee change together share it (to + note).
export async function setSubmission(id, patch, me, prev = {}) {
  const p = { updatedAt: serverTimestamp() };
  if ('status' in patch) p.status = patch.status;
  if ('assignee' in patch) p.assignee = patch.assignee || null;
  const from = typeof prev.status === 'string' && prev.status ? { from: prev.status.slice(0, 40) } : {};
  const e = {
    ...('status' in p ? { ...from, to: String(p.status).slice(0, 40) } : {}),
    ...('assignee' in p ? { note: `assignee ${who0(prev.assignee)} > ${who0(p.assignee)}` } : {}),
  };
  // the same batch for admins and reviewers: the entry, and the submission pointing at it (a batch is applied as one)
  const b = writeBatch(db);
  const aref = subAudit(b, me, { action: 'submission', subId: id, ...e });
  b.update(doc(db, 'submissions', id), { ...p, lastAuditId: aref.id });
  try { return await b.commit(); }
  catch (e) {
    if (!refused(e) || !me) throw e;
    // older rules (before H4): the earlier shapes
    if (me.role !== 'admin') return updateDoc(doc(db, 'submissions', id), p);
    const o = writeBatch(db);
    o.update(doc(db, 'submissions', id), p);
    if ('status' in p) subAudit(o, me, { action: 'status', ...from, to: String(p.status).slice(0, 40), note: `submissions/${id}` });
    if ('assignee' in p) subAudit(o, me, { action: 'note', note: `submissions/${id}: assignee ${who0(prev.assignee)} > ${who0(p.assignee)}` });
    return o.commit();
  }
}
// getDocs(collection(db,'submissions',id,'notes'))  ->  [{ id, text, by, byName, at }]
export async function subNotes(id) {
  const s = await getDocs(collection(db, 'submissions', id, 'notes'));
  return s.docs.map(d => ({ id: d.id, ...d.data({ serverTimestamps: 'estimate' }) }));
}
// setDoc(doc(collection(db,'submissions',id,'notes')), { text, by, byName, at })
export function addSubNote(id, text, me) {
  return setDoc(doc(collection(db, 'submissions', id, 'notes')), { text: String(text).slice(0, 2000), by: me.uid, byName: String(me.name || me.email || '').slice(0, 100), at: serverTimestamp() });
}
// the two instant emails of a submission (functions/src/instant.js ids), with the extension's delivery state. Admins only.
export async function subMails(id) {
  const out = {};
  for (const k of ['received', 'team']) {
    try { const s = await getDoc(doc(db, 'mail', `sub-${id}-${k}`)); out[k] = s.exists() ? (s.data().delivery || { state: 'PENDING' }) : null; } catch (e) { out[k] = { error: e?.code || 'error' }; }
  }
  return out;
}
// a reply from the team: mail/{sub-<id>-reply-<time>} with a plain message. Never written while EMAIL_ENABLED is false.
// Admins only; logged in the same batch.
export async function sendSubReply(id, to, subject, text, me) {
  if (!EMAIL_ENABLED) return { sent: false, testMode: true };
  const b = writeBatch(db);
  b.set(doc(db, 'mail', `sub-${id}-reply-${Date.now()}`), { to, message: { subject: String(subject).slice(0, 200), text: String(text).slice(0, 20000) },
    appId: id, kind: 'sub-reply', createdBy: me.uid, createdAt: serverTimestamp() });
  subAudit(b, me, { action: 'submission', subId: id, note: 'reply' });
  try { await b.commit(); }
  catch (e) {
    if (!refused(e)) throw e;
    const o = writeBatch(db);
    o.set(doc(db, 'mail', `sub-${id}-reply-${Date.now()}`), { to, message: { subject: String(subject).slice(0, 200), text: String(text).slice(0, 20000) },
      appId: id, kind: 'sub-reply', createdBy: me.uid, createdAt: serverTimestamp() });
    subAudit(o, me, { action: 'email', note: `submissions/${id}: reply` });
    await o.commit();
  }
  return { sent: true };
}
// delete(doc(db,'submissions',id)) and its auditLog 'delete' entry, in one batch. Admins only. type: the form, for the note.
export async function deleteSubmission(id, me, type) {
  const b = writeBatch(db);
  b.delete(doc(db, 'submissions', id));
  subAudit(b, me, { action: 'submission', subId: id, note: `delete${type ? ` (${type})` : ''}` });
  try { return await b.commit(); }
  catch (e) {
    if (!refused(e)) throw e;
    const o = writeBatch(db);
    o.delete(doc(db, 'submissions', id));
    subAudit(o, me, { action: 'delete', note: `submissions/${id}${type ? ` (${type})` : ''}` });
    return o.commit();
  }
}

// ---------- presence: "who is reviewing" (v2.1 F2) ----------
// presence/{uid} {name, appId, at, expiresAt} (firestore.rules PRESENCE block): staff only, each person writes only their own
// document, and an entry lives at most 2 minutes. The page writes when it opens (appId null) and when an application opens
// or closes, then refreshes every 45 seconds while the tab is visible; expiresAt is 90 seconds ahead of this clock, so a
// closed tab drops out within 2 minutes and a clock up to 30 seconds fast is still inside the rule. Readers drop expired
// entries themselves; the TTL policy on expiresAt (docs/migration/QUESTIONS.md, Q-W5-1) deletes them for good.
// OFF until the owner deploys the rules and turns this on: while false, nothing is read or written here.
export const PRESENCE_ENABLED = false;
const PRESENCE_AHEAD_MS = 90e3, PRESENCE_BEAT_MS = 45e3, APP_ID = /^[A-Za-z0-9_-]{1,200}$/;
let beat = null, pres = null;   // pres: { uid, name, appId } as last written
export const presenceDoc = (name, appId) => ({ name: String(name || '').trim().slice(0, 100) || 'Someone', appId: appId && APP_ID.test(appId) ? appId : null,
  at: serverTimestamp(), expiresAt: Timestamp.fromMillis(Date.now() + PRESENCE_AHEAD_MS) });
const writePresence = () => pres && setDoc(doc(db, 'presence', pres.uid), presenceDoc(pres.name, pres.appId)).catch(e => console.warn('[ADMIN] presence', e?.code));
// setDoc(presence/{my uid}) now, then every 45 seconds while the page is visible. appId: the open application, or null.
export function setPresence(me, appId) {
  if (!PRESENCE_ENABLED || !me || !me.uid) return;
  pres = { uid: me.uid, name: me.name || me.email || '', appId: appId || null };
  writePresence();
  clearInterval(beat); beat = setInterval(() => { if (document.visibilityState === 'visible') writePresence(); }, PRESENCE_BEAT_MS);
}
// deleteDoc(presence/{my uid}): on sign-out, on leaving the page
export function clearPresence() {
  if (!PRESENCE_ENABLED || !pres) return;
  clearInterval(beat); beat = null; const uid = pres.uid; pres = null;
  return deleteDoc(doc(db, 'presence', uid)).catch(() => {});
}
// onSnapshot(collection(db,'presence')): cb([{ uid, name, appId, expiresAt: Date }]), expired entries left out
export function watchPresence(cb, onError) {
  if (!PRESENCE_ENABLED) return () => {};
  return onSnapshot(collection(db, 'presence'), s => cb(s.docs.map(d => { const x = d.data({ serverTimestamps: 'estimate' });
    return { uid: d.id, name: typeof x.name === 'string' ? x.name.slice(0, 100) : '', appId: typeof x.appId === 'string' && APP_ID.test(x.appId) ? x.appId : null,
      expiresAt: x.expiresAt && typeof x.expiresAt.toDate === 'function' ? x.expiresAt.toDate() : null }; })
    .filter(p => p.expiresAt && +p.expiresAt > Date.now())), onError);
}
