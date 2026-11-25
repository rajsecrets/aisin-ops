// AISIN Docs: the callables (docs/build/DOCS-DATA.md). Every permission is checked here on the server, with the same
// roles as the AISIN DOCS block of firestore.rules. Nothing here runs on a timer, and nothing deletes except
// docDeleteForever (an admin, a doc already in Trash, confirm: true).
//
//   const docs = createDocs({ db, isAdminCaller, teamActor, loadY, now })
//   docs.callables[name].fn(req)  -> answer, or throws DocsError {code, message}
//
//   db            Firestore (firebase-admin, or the testkit memDb)
//   isAdminCaller (auth) -> bool, src/reminders.js
//   teamActor     (auth, cohortId) -> {admin, powers} or null, src/cohort/wire.js teamActorOf
//   loadY         () -> the yjs module (only compaction and template copies need it)

import { createHash, randomBytes as cryptoRandomBytes } from 'node:crypto';
import { getSetting } from '../../shared/settings.js';
import { STATE_CAP, compactChecked, mergeChecked } from './yjs-check.js';

export class DocsError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'DocsError';
    this.code = code;
  }
}
const no = (code, message) => { throw new DocsError(code, message); };

export const DOCS = Object.freeze({
  maxShares: 50,
  maxLinks: 10,
  linkDaysDefault: 7,
  linkDaysMax: 30,
  linkOpensPerHour: 20,
  maxWeeks: 20,
  maxDocsPerRun: 400,
  compactBatch: 400,
  versionEveryMs: 30 * 60e3,
  titleMax: 200,
});
const DAY = 86400e3;
const ID = /^[A-Za-z0-9_-]{1,120}$/;
const UID = /^[A-Za-z0-9]{1,128}$/;
const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const RANK = { '': 0, view: 1, comment: 2, edit: 3 };
const LINK_GONE = 'This link does not work. Ask the person who shared it for a new one.';

// a Firestore Timestamp, a Date, a number or null, as milliseconds or null
export const ms = (v) => (v == null ? null : typeof v.toMillis === 'function' ? v.toMillis() : v instanceof Date ? v.getTime() : typeof v === 'number' ? v : null);
export const hashToken = (token) => createHash('sha256').update(String(token)).digest('hex');
const initialsOf = (name) => String(name || '').trim().split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('') || '?';
const firstName = (name) => String(name || '').trim().split(/\s+/)[0]?.slice(0, 60) || 'Someone';
const cleanTitle = (t) => String(t ?? '').replace(/[\u0000-\u001f\u007f\u2013\u2014]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, DOCS.titleMax);

export function createDocs({ db, isAdminCaller, teamActor = async () => null, loadY = () => import('yjs'), now = () => Date.now(), randomBytes = cryptoRandomBytes, logger = console }) {
  if (!db || typeof isAdminCaller !== 'function') throw new TypeError('createDocs: db and isAdminCaller are required');
  const at = () => new Date(now());
  let Ycache = null;
  const Y = async () => {
    if (!Ycache) { const m = await loadY(); Ycache = m.default && m.default.Doc ? m.default : m; }
    return Ycache;
  };

  // ---------- who is calling ----------
  function caller(req) {
    const a = req?.auth;
    if (!a?.uid) no('unauthenticated', 'Sign in first.');
    if (a.token?.email_verified !== true) no('permission-denied', 'Confirm your email address first.');
    return a;
  }
  const isAdmin = async (a) => (await isAdminCaller(a)) === true;
  async function requireAdmin(req) {
    const a = caller(req);
    if (!(await isAdmin(a))) no('permission-denied', 'Only an admin can do this.');
    return a;
  }
  async function hasDocsPower(a, cohortId) {
    if (typeof cohortId !== 'string') return false;
    const t = await teamActor(a, cohortId);
    return !!t && (t.admin === true || (Array.isArray(t.powers) && t.powers.includes('docs')));
  }
  const read = async (path) => { const s = await db.doc(path).get(); return s.exists ? s.data() : null; };
  const str = (v, re, what) => { if (typeof v !== 'string' || !re.test(v)) no('invalid-argument', `${what} is missing or not valid.`); return v; };

  // The caller's roles on a doc, as the rules see them (firestore.rules docCanEdit, docCanComment, docCanRead,
  // docRowWriteOk, docPrivCan). d is the doc's data.
  async function rolesOn(a, d) {
    const t = now();
    const admin = await isAdmin(a);
    const live = d.trashed !== true;
    const group = d.groupId ? await read(`groups/${d.groupId}`) : null;
    const session = d.sessionId ? await read(`sessions/${d.sessionId}`) : null;
    const leads = !!group && ((group.facilitatorUids || []).includes(a.uid) || (session?.substituteUids || []).includes(a.uid));
    const member = !!group && d.accessOpen === true && (group.memberUids || []).includes(a.uid);
    const memberOpen = member && (ms(d.membersFrom) == null || t >= ms(d.membersFrom));
    const sh = d.access?.[a.uid];
    const share = sh && (ms(sh.until) == null || t < ms(sh.until)) ? sh.role || '' : '';
    const team = await hasDocsPower(a, d.cohortId);
    const memberRole = d.memberRole || 'comment';
    const edit = admin || (live && (leads || (d.kind === 'template' && team) || share === 'edit' || (memberOpen && memberRole === 'edit')));
    const comment = edit || (live && ((memberOpen && memberRole === 'comment') || share === 'comment'));
    const readable = comment || (live && (memberOpen || share === 'view' || team));
    const priv = admin || (live && (leads || (d.kind === 'template' && team)));
    const editUntil = ms(d.membersEditUntil);
    const rowWrite = (rowUid) => admin || (live && (leads || (rowUid === a.uid && memberOpen && editUntil != null && t < editUntil)));
    const role = edit ? 'edit' : comment ? 'comment' : readable ? 'view' : '';
    return { admin, live, leads, member, memberOpen, group, session, edit, comment, read: readable, priv, rowWrite, role };
  }
  async function loadDoc(docId) {
    str(docId, ID, 'The doc');
    const d = await read(`docs/${docId}`);
    if (!d) no('not-found', 'This doc does not exist.');
    return d;
  }
  const historyEntry = (tx, base, kind, by) => tx.set(db.collection(`${base}/history`).doc(), { kind, by, at: at() });
  const emptyPart = (extra = {}) => ({ state: null, upTo: null, stateAt: null, versionAt: null, text: '', pending: 0, ...extra });

  // ---------- template content: a doc's shared top and private block, checked, as Yjs state ----------
  async function partState(base, part) {
    const p = await read(base);
    if (!p) return { state: null, text: '' };
    let q = db.collection(`${base}/updates`);
    const upTo = ms(p.upTo);
    if (upTo != null) q = q.where('at', '>=', new Date(upTo - 10e3));
    const snap = await q.orderBy('at').limit(DOCS.compactBatch).get();
    const ups = snap.docs.map((s) => ({ id: s.id, u: s.get('u') })).filter((x) => x.u);
    const stored = p.state ? new Uint8Array(p.state) : null;
    if (!ups.length) return { state: stored, text: p.text || '' };
    const out = mergeChecked(await Y(), stored, ups, STATE_CAP[part]);
    return { state: out.state, text: out.text };
  }

  // ---------- docsCreateWeekly ----------
  async function docsCreateWeekly(req) {
    const a = await requireAdmin(req);
    const x = req.data || {};
    const cohortId = str(x.cohortId, ID, 'The cohort');
    if (!Array.isArray(x.weeks) || !x.weeks.length || x.weeks.length > DOCS.maxWeeks) no('invalid-argument', `Choose 1 to ${DOCS.maxWeeks} weeks.`);
    const weeks = new Map();
    for (const w of x.weeks) {
      const week = typeof w === 'object' && w ? w.week : w;
      const tpl = (typeof w === 'object' && w ? w.templateId : null) ?? x.templateId ?? null;
      if (!Number.isInteger(week) || week < 1 || week > 52) no('invalid-argument', 'A week number is not valid.');
      if (tpl != null) str(tpl, ID, 'The template');
      weeks.set(week, tpl);
    }
    if (x.membersFrom != null && !['now', 'dayBefore'].includes(x.membersFrom)) no('invalid-argument', 'Choose when members see the docs: now or the day before.');
    if (x.groupIds != null && (!Array.isArray(x.groupIds) || x.groupIds.length > 100)) no('invalid-argument', 'The groups are not valid.');
    const only = x.groupIds ? new Set(x.groupIds.map((g) => str(g, ID, 'A group'))) : null;

    const cohort = await read(`cohorts/${cohortId}`);
    if (!cohort) no('not-found', 'This cohort does not exist.');
    const gs = await db.collection('groups').where('cohortId', '==', cohortId).get();
    const groups = gs.docs.map((s) => ({ id: s.id, ...s.data() }))
      .filter((g) => (only ? only.has(g.id) : !['Suggested', 'Merged', 'AccessEnded'].includes(g.status)));
    if (only && groups.length !== only.size) no('invalid-argument', 'A group is not in this cohort.');
    if (groups.length * weeks.size > DOCS.maxDocsPerRun) no('invalid-argument', `That is more than ${DOCS.maxDocsPerRun} docs at once. Choose fewer weeks or groups.`);
    const ss = await db.collection('sessions').where('cohortId', '==', cohortId).get();
    const sessionOf = new Map();
    for (const s of ss.docs) {
      const d = s.data();
      if (d.status === 'Cancelled') continue;
      const k = `${d.groupId}|${d.number}`;
      const prev = sessionOf.get(k);
      if (!prev || ms(d.startsAt) < ms(prev.startsAt)) sessionOf.set(k, { id: s.id, ...d });
    }
    // templates, each read and checked once
    const templates = new Map();
    for (const tplId of new Set([...weeks.values()].filter(Boolean))) {
      const t = await read(`docs/${tplId}`);
      if (!t || t.kind !== 'template' || t.cohortId !== cohortId || t.trashed === true) no('not-found', 'That template is not in this cohort.');
      templates.set(tplId, { title: t.title, main: await partState(`docs/${tplId}/parts/main`, 'main'), priv: await partState(`docPrivate/${tplId}`, 'private') });
    }
    // first names from users/{uid}, written by the server so no browser can fake one
    const uids = new Set(groups.flatMap((g) => [...(g.facilitatorUids || []), ...(g.memberUids || [])]));
    const names = new Map();
    for (const uid of uids) { const u = await read(`users/${uid}`); names.set(uid, u?.name || ''); }

    const made = [];
    const skipped = [];
    for (const g of groups) {
      for (const [week, tplId] of [...weeks].sort((p, q) => p[0] - q[0])) {
        const s = sessionOf.get(`${g.id}|${week}`);
        if (!s) { skipped.push({ groupId: g.id, week, reason: 'noSession' }); continue; }
        const docId = `s_${s.id}`;
        const tpl = tplId ? templates.get(tplId) : null;
        const starts = ms(s.startsAt);
        const editDays = Number(getSetting(cohort, g.trackId || s.trackId, 'docs.participantEditDays')) || 7;
        const people = {};
        for (const uid of g.facilitatorUids || []) people[uid] = { name: firstName(names.get(uid)), initials: initialsOf(names.get(uid)), role: 'facilitator' };
        for (const uid of g.memberUids || []) if (!people[uid]) people[uid] = { name: firstName(names.get(uid)), initials: initialsOf(names.get(uid)), role: 'member' };
        const ok = await db.runTransaction(async (tx) => {
          const cur = await tx.get(db.doc(`docs/${docId}`));
          if (cur.exists) return false;
          const t = at();
          tx.set(db.doc(`docs/${docId}`), {
            kind: 'session', title: cleanTitle(`${tpl ? tpl.title : `Week ${week}`}, ${g.name || 'Group'}`) || `Week ${week}`,
            cohortId, trackId: g.trackId || s.trackId || null, groupId: g.id, sessionId: s.id, week,
            sessionStartsAt: starts == null ? null : new Date(starts), templateId: tplId || null, people,
            memberRole: 'comment',
            membersFrom: x.membersFrom === 'dayBefore' && starts != null ? new Date(starts - DAY) : null,
            membersEditUntil: starts == null ? null : new Date(starts + editDays * DAY),
            access: {}, shareUids: [], links: {}, accessOpen: true,
            trashed: false, trashedAt: null, trashedBy: null,
            createdBy: a.uid, createdAt: t, updatedAt: t, version: 1,
          });
          const st = (p) => (p?.state ? Buffer.from(p.state) : null);
          tx.set(db.doc(`docs/${docId}/parts/main`), emptyPart({ state: st(tpl?.main), text: tpl?.main.text || '', stateAt: tpl?.main.state ? t : null }));
          tx.set(db.doc(`docPrivate/${docId}`), emptyPart({ kind: 'session', cohortId, groupId: g.id, sessionId: s.id, state: st(tpl?.priv), text: tpl?.priv.text || '', stateAt: tpl?.priv.state ? t : null }));
          for (const uid of Object.keys(people)) tx.set(db.doc(`docs/${docId}/rows/${uid}`), emptyPart({ uid }));
          tx.set(db.doc(`sessions/${s.id}`), { docHref: `/docs/${docId}` }, { merge: true });
          historyEntry(tx, `docs/${docId}`, 'created', a.uid);
          return true;
        });
        if (ok) made.push({ docId, groupId: g.id, week });
        else skipped.push({ groupId: g.id, week, reason: 'exists' });
      }
    }
    return { made, skipped };
  }

  // ---------- docTemplateCreate ----------
  async function docTemplateCreate(req) {
    const a = caller(req);
    const x = req.data || {};
    const cohortId = str(x.cohortId, ID, 'The cohort');
    if (x.trackId != null) str(x.trackId, ID, 'The track');
    const title = cleanTitle(x.title);
    if (!title) no('invalid-argument', 'Give the template a title.');
    if (!(await isAdmin(a)) && !(await hasDocsPower(a, cohortId))) no('permission-denied', 'You need the Docs power in this cohort.');
    if (!(await read(`cohorts/${cohortId}`))) no('not-found', 'This cohort does not exist.');
    const ref = db.collection('docs').doc();
    await db.runTransaction(async (tx) => {
      const t = at();
      tx.set(ref, {
        kind: 'template', title, cohortId, trackId: x.trackId ?? null, groupId: null, sessionId: null, week: null,
        sessionStartsAt: null, templateId: null, people: {}, memberRole: 'comment', membersFrom: null, membersEditUntil: null,
        access: {}, shareUids: [], links: {}, accessOpen: true, trashed: false, trashedAt: null, trashedBy: null,
        createdBy: a.uid, createdAt: t, updatedAt: t, version: 1,
      });
      tx.set(db.doc(`docs/${ref.id}/parts/main`), emptyPart());
      tx.set(db.doc(`docPrivate/${ref.id}`), emptyPart({ kind: 'template', cohortId, groupId: null, sessionId: null }));
      historyEntry(tx, `docs/${ref.id}`, 'created', a.uid);
    });
    return { docId: ref.id };
  }

  // ---------- docEnsureRow: a late joiner's own row ----------
  async function docEnsureRow(req) {
    const a = caller(req);
    const docId = (req.data || {}).docId;
    const d = await loadDoc(docId);
    if (d.kind !== 'session' || d.trashed === true || d.accessOpen !== true) no('failed-precondition', 'This doc has no rows to add to.');
    const g = await read(`groups/${d.groupId}`);
    const isFac = (g?.facilitatorUids || []).includes(a.uid);
    if (!g || (!isFac && !(g.memberUids || []).includes(a.uid))) no('permission-denied', 'Only people in this group have a row.');
    const u = await read(`users/${a.uid}`);
    return db.runTransaction(async (tx) => {
      const row = await tx.get(db.doc(`docs/${docId}/rows/${a.uid}`));
      const cur = await tx.get(db.doc(`docs/${docId}`));
      if (row.exists) return { made: false };
      const people = { ...(cur.data().people || {}) };
      people[a.uid] = { name: firstName(u?.name), initials: initialsOf(u?.name), role: isFac ? 'facilitator' : 'member' };
      tx.set(db.doc(`docs/${docId}/rows/${a.uid}`), emptyPart({ uid: a.uid }));
      tx.update(db.doc(`docs/${docId}`), { people, updatedAt: at(), version: (cur.data().version || 0) + 1 });
      historyEntry(tx, `docs/${docId}`, 'rowAdded', a.uid);
      return { made: true };
    });
  }

  // ---------- docCompact: the server owns the state (review Y3) ----------
  async function docCompact(req) {
    const a = caller(req);
    const x = req.data || {};
    const d = await loadDoc(x.docId);
    const part = x.part;
    if (!['main', 'row', 'private'].includes(part)) no('invalid-argument', 'The part is not valid.');
    const r = await rolesOn(a, d);
    let base;
    if (part === 'main') { if (!r.read) no('permission-denied', 'You cannot open this doc.'); base = `docs/${x.docId}/parts/main`; }
    if (part === 'row') {
      str(x.rowUid, UID, 'The row');
      if (!r.read) no('permission-denied', 'You cannot open this doc.');
      base = `docs/${x.docId}/rows/${x.rowUid}`;
    }
    if (part === 'private') { if (!r.priv) no('permission-denied', 'You cannot open this part.'); base = `docPrivate/${x.docId}`; }
    const p = await read(base);
    if (!p) no('not-found', 'This part does not exist.');
    const upTo = ms(p.upTo);
    let q = db.collection(`${base}/updates`);
    if (upTo != null) q = q.where('at', '>=', new Date(upTo - 10e3));
    const snap = await q.orderBy('at').limit(DOCS.compactBatch).get();
    const ups = snap.docs.map((s) => ({ id: s.id, path: s.ref?.path || `${base}/updates/${s.id}`, u: s.get('u'), by: s.get('by'), at: ms(s.get('at')) }))
      .filter((u) => u.at != null);
    const fresh = ups.filter((u) => upTo == null || u.at > upTo);
    const more = snap.docs.length >= DOCS.compactBatch;
    if (!fresh.length) return { applied: 0, quarantined: 0, pending: p.pending || 0, rebuilt: false, upTo: upTo == null ? null : new Date(upTo).toISOString(), more: false };
    const Ym = await Y();
    // after a rebuild (epoch > 0) the updates already in the state belong to the old part: only the fresh ones count
    const input = (p.epoch ? fresh : ups).map((u) => ({ ...u, u: u.u ? new Uint8Array(u.u) : new Uint8Array(0) }));
    // review N3: a part near its cap is rebuilt from its content (only when this run read every update there was)
    const out = compactChecked(Ym, p.state ? new Uint8Array(p.state) : null, input, STATE_CAP[part], { canRebuild: !more });
    const newUpTo = Math.max(upTo ?? 0, ...out.kept.map((u) => u.at));
    const t = now();
    const ops = [];
    // pending: updates kept in the log that could not join the state; notSavedBy: whose (the page tells them)
    const partPatch = { state: out.state ? Buffer.from(out.state) : null, upTo: newUpTo ? new Date(newUpTo) : null, stateAt: new Date(t), text: out.text,
      pending: out.waiting.length, notSavedBy: out.notSavedBy, full: out.full };
    if (out.rebuilt) partPatch.epoch = (p.epoch || 0) + 1;
    const versionDue = out.state && (ms(p.versionAt) == null || t - ms(p.versionAt) >= DOCS.versionEveryMs);
    if (versionDue) partPatch.versionAt = new Date(t);
    ops.push((b) => b.set(db.doc(base), partPatch, { merge: true }));
    const histBase = part === 'private' ? `docPrivate/${x.docId}` : `docs/${x.docId}`;
    if (versionDue) {
      ops.push((b) => b.set(db.collection(`${histBase}/history`).doc(), {
        kind: 'version', part, ...(part === 'row' ? { rowUid: x.rowUid } : {}), state: Buffer.from(out.state), by: 'server', at: new Date(t),
      }));
    }
    for (const bad of out.refused) {
      // moved, not deleted: the bytes are kept in docQuarantine for an admin to look at
      ops.push((b) => b.set(db.collection('docQuarantine').doc(), {
        docId: x.docId, part, rowUid: part === 'row' ? x.rowUid : null, from: bad.path, u: bad.u && bad.u.length ? Buffer.from(bad.u) : null,
        by: bad.by || null, at: bad.at ? new Date(bad.at) : null, reason: bad.reason, movedAt: new Date(t),
      }));
      ops.push((b) => b.delete(db.doc(bad.path)));
    }
    if (out.refused.length) ops.push((b) => b.set(db.collection(`${histBase}/history`).doc(), { kind: 'quarantined', by: 'server', at: new Date(t) }));
    if (out.rebuilt) ops.push((b) => b.set(db.collection(`${histBase}/history`).doc(), { kind: 'rebuilt', part, ...(part === 'row' ? { rowUid: x.rowUid } : {}), by: 'server', at: new Date(t) }));
    for (let i = 0; i < ops.length; i += 450) {
      const b = db.batch();
      for (const op of ops.slice(i, i + 450)) op(b);
      await b.commit();
    }
    if (out.refused.length) logger.warn?.('docs: updates quarantined', { docId: x.docId, part, count: out.refused.length });
    if (out.rebuilt || out.waiting.length) logger.info?.('docs: compacted', { docId: x.docId, part, rebuilt: out.rebuilt, pending: out.waiting.length });
    return { applied: out.kept.length, quarantined: out.refused.length, pending: out.waiting.length, rebuilt: out.rebuilt, full: out.full,
      upTo: newUpTo ? new Date(newUpTo).toISOString() : null, more };
  }

  // ---------- private links (review L1, R1) ----------
  async function docLinkCreate(req) {
    const a = caller(req);
    const x = req.data || {};
    const d = await loadDoc(x.docId);
    if (!['view', 'comment'].includes(x.role)) no('invalid-argument', 'A link can give View or Comment.');
    const days = x.days == null ? DOCS.linkDaysDefault : x.days;
    if (!Number.isInteger(days) || days < 1 || days > DOCS.linkDaysMax) no('invalid-argument', `A link lasts 1 to ${DOCS.linkDaysMax} days.`);
    const r = await rolesOn(a, d);
    if (!r.edit || !r.live) no('permission-denied', 'Only people who can edit this doc can share it.');
    const token = Buffer.from(randomBytes(32)).toString('base64url');
    const hash = hashToken(token);
    const linkId = hash.slice(0, 16);
    const t = now();
    const expiresAt = new Date(t + days * DAY);
    await db.runTransaction(async (tx) => {
      const cur = (await tx.get(db.doc(`docs/${x.docId}`))).data();
      const links = Object.fromEntries(Object.entries(cur.links || {}).filter(([, l]) => ms(l.expiresAt) > t));
      if (Object.keys(links).length >= DOCS.maxLinks) no('resource-exhausted', `This doc has ${DOCS.maxLinks} links. Turn one off first.`);
      links[linkId] = { role: x.role, expiresAt, createdBy: a.uid, createdAt: new Date(t) };
      tx.set(db.doc(`docLinks/${hash}`), { docId: x.docId, linkId, role: x.role, expiresAt, off: false, offAt: null, offBy: null, createdBy: a.uid, createdAt: new Date(t) });
      tx.update(db.doc(`docs/${x.docId}`), { links, updatedAt: new Date(t), version: (cur.version || 0) + 1 });
      historyEntry(tx, `docs/${x.docId}`, 'linkOn', a.uid);
    });
    return { token, linkId, expiresAt: expiresAt.toISOString() };
  }

  async function docLinkRevoke(req) {
    const a = caller(req);
    const x = req.data || {};
    const d = await loadDoc(x.docId);
    if (x.linkId != null) str(x.linkId, /^[0-9a-f]{16}$/, 'The link');
    const r = await rolesOn(a, d);
    if (!r.edit) no('permission-denied', 'Only people who can edit this doc can turn a link off.');
    const t = new Date(now());
    return db.runTransaction(async (tx) => {
      const cur = (await tx.get(db.doc(`docs/${x.docId}`))).data();
      const ls = await tx.get(db.collection('docLinks').where('docId', '==', x.docId));
      const hit = (id) => x.linkId == null || id === x.linkId;
      const access = {};
      let removed = 0;
      for (const [uid, e] of Object.entries(cur.access || {})) {
        if (e?.via === 'link' && hit(e.linkId)) removed += 1;
        else access[uid] = e;
      }
      const links = Object.fromEntries(Object.entries(cur.links || {}).filter(([id]) => !hit(id)));
      for (const s of ls.docs) if (hit(s.get('linkId')) && s.get('off') !== true) tx.update(s.ref, { off: true, offAt: t, offBy: a.uid });
      tx.update(db.doc(`docs/${x.docId}`), { access, links, shareUids: Object.keys(access), updatedAt: t, version: (cur.version || 0) + 1 });
      historyEntry(tx, `docs/${x.docId}`, 'linkOff', a.uid);
      return { removed };
    });
  }

  async function docLinkOpen(req) {
    const a = caller(req);
    const token = (req.data || {}).token;
    const t = now();
    // the rate limit counts every try, good or bad
    await db.runTransaction(async (tx) => {
      const ref = db.doc(`docLinkRate/${a.uid}`);
      const s = await tx.get(ref);
      const cur = s.exists ? s.data() : null;
      const fresh = !cur || t - ms(cur.windowStart) >= 3600e3;
      const count = fresh ? 1 : (cur.count || 0) + 1;
      if (count > DOCS.linkOpensPerHour) no('resource-exhausted', 'Too many tries. Wait an hour and try again.');
      tx.set(ref, { count, windowStart: fresh ? new Date(t) : cur.windowStart, last: new Date(t) });
    });
    if (typeof token !== 'string' || !TOKEN.test(token)) no('not-found', LINK_GONE);
    const hash = hashToken(token);
    const link = await read(`docLinks/${hash}`);
    if (!link || link.off === true || !(ms(link.expiresAt) > t)) no('not-found', LINK_GONE);
    const d = await read(`docs/${link.docId}`);
    if (!d || d.trashed === true || !d.links?.[link.linkId]) no('not-found', LINK_GONE);
    const r = await rolesOn(a, d);
    if (RANK[r.role] >= RANK[link.role]) return { docId: link.docId, role: r.role };
    return db.runTransaction(async (tx) => {
      const cur = (await tx.get(db.doc(`docs/${link.docId}`))).data();
      const access = { ...(cur.access || {}) };
      const mine = access[a.uid];
      if (mine?.via === 'person') return { docId: link.docId, role: mine.role };
      if (!mine && Object.keys(access).length >= DOCS.maxShares) no('resource-exhausted', 'This doc is shared with as many people as it can be.');
      access[a.uid] = { role: link.role, via: 'link', until: link.expiresAt, linkId: link.linkId };
      tx.update(db.doc(`docs/${link.docId}`), { access, shareUids: Object.keys(access), updatedAt: new Date(t), version: (cur.version || 0) + 1 });
      historyEntry(tx, `docs/${link.docId}`, 'linkJoined', a.uid);
      return { docId: link.docId, role: link.role };
    });
  }

  // ---------- Trash ----------
  async function docTrash(req) {
    const a = await requireAdmin(req);
    const docId = (req.data || {}).docId;
    await loadDoc(docId);
    return db.runTransaction(async (tx) => {
      const cur = (await tx.get(db.doc(`docs/${docId}`))).data();
      if (cur.trashed === true) return { ok: true };
      const t = at();
      tx.update(db.doc(`docs/${docId}`), { trashed: true, trashedAt: t, trashedBy: a.uid, updatedAt: t, version: (cur.version || 0) + 1 });
      historyEntry(tx, `docs/${docId}`, 'trashed', a.uid);
      return { ok: true };
    });
  }
  async function docRestore(req) {
    const a = await requireAdmin(req);
    const docId = (req.data || {}).docId;
    const d = await loadDoc(docId);
    if (d.trashed !== true) no('failed-precondition', 'This doc is not in Trash.');
    return db.runTransaction(async (tx) => {
      const cur = (await tx.get(db.doc(`docs/${docId}`))).data();
      const t = at();
      tx.update(db.doc(`docs/${docId}`), { trashed: false, trashedAt: null, trashedBy: null, updatedAt: t, version: (cur.version || 0) + 1 });
      historyEntry(tx, `docs/${docId}`, 'restored', a.uid);
      return { ok: true };
    });
  }

  // ---------- docDeleteForever: admin only, from Trash only, never by a job ----------
  async function docDeleteForever(req) {
    const a = await requireAdmin(req);
    const x = req.data || {};
    if (x.confirm !== true) no('invalid-argument', 'Confirm that this doc is deleted for good.');
    const d = await loadDoc(x.docId);
    if (d.trashed !== true) no('failed-precondition', 'Move this doc to Trash first.');
    const id = x.docId;
    const paths = [];
    const all = async (coll) => (await db.collection(coll).get()).docs.map((s) => s.ref?.path || `${coll}/${s.id}`);
    const withUpdates = async (coll) => {
      for (const p of await all(coll)) { paths.push(...(await all(`${p}/updates`))); paths.push(p); }
    };
    paths.push(...(await all(`docs/${id}/parts/main/updates`)), `docs/${id}/parts/main`);
    await withUpdates(`docs/${id}/rows`);
    for (const c of ['rate', 'comments', 'history']) paths.push(...(await all(`docs/${id}/${c}`)));
    paths.push(...(await all(`docPrivate/${id}/updates`)), ...(await all(`docPrivate/${id}/history`)), `docPrivate/${id}`);
    for (const [coll, f] of [['docLinks', 'docId'], ['docPresence', 'docId'], ['docQuarantine', 'docId']]) {
      const s = await db.collection(coll).where(f, '==', id).get();
      paths.push(...s.docs.map((x2) => x2.ref?.path || `${coll}/${x2.id}`));
    }
    paths.push(`docs/${id}`);
    for (let i = 0; i < paths.length; i += 450) {
      const b = db.batch();
      for (const p of paths.slice(i, i + 450)) b.delete(db.doc(p));
      await b.commit();
    }
    await db.collection('auditLog').doc().set({ actor: a.uid, action: 'docDeleteForever', note: `doc ${id}`, count: paths.length, at: at(), by: 'function:docs' });
    return { deleted: paths.length };
  }

  const callables = {
    docsCreateWeekly: { fn: docsCreateWeekly, timeoutSeconds: 300 },
    docTemplateCreate: { fn: docTemplateCreate },
    docEnsureRow: { fn: docEnsureRow },
    docCompact: { fn: docCompact, timeoutSeconds: 120 },
    docLinkCreate: { fn: docLinkCreate },
    docLinkRevoke: { fn: docLinkRevoke },
    docLinkOpen: { fn: docLinkOpen },
    docTrash: { fn: docTrash },
    docRestore: { fn: docRestore },
    docDeleteForever: { fn: docDeleteForever, timeoutSeconds: 300 },
  };
  return { callables, rolesOn };
}

// a DocsError becomes an HttpsError with the same code and plain message; anything else is an internal error
export function toHttps(e, HttpsError) {
  if (e instanceof DocsError || e?.name === 'DocsError') return new HttpsError(e.code, e.message);
  return new HttpsError('internal', 'Something went wrong. Try again.');
}
