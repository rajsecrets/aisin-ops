// AISIN Docs: the live data source, over Firestore and the docs callables (docs/build/DOCS-DATA.md and the AISIN DOCS
// block of firebase/firestore.rules). The mock source (docs.mock.js) has the same shape.
//
// Each part is its own Y.Doc with its own update log (security review Y1):
//   main     docs/{id}/parts/main      + /updates
//   row      docs/{id}/rows/{uid}      + /updates
//   private  docPrivate/{id}           + /updates      (asked for only when the page may show it)
// An update is written as {u, by, at, v: 1} in one batch with docs/{id}/rate/{me} = {last} (review Y4: the rules keep
// 200 ms between my batches in one doc). All parts of a doc share one write gate, so the next batch waits for the last
// one to be acknowledged plus a margin, and the server never sees two of my batches closer than the rule allows.
// The snapshot (snap, upTo) is written by the server only (review Y3); the browser reads it.

import { makeGate, makePartLog, partRef as refOf, readRows } from './part-log.js';
import { plainDocError } from './docs.plain.js';

/**
 * The queries for the newest n docs this person may open (R4-7): every one ordered by updatedAt, newest first, and cut
 * to n, so the Suite home never reads the whole organisation. The full list stays with the Docs page (listDocs).
 * who: { admin, uid, leads: [groupId], memberOf: [groupId] }. Indexes: firebase/firestore.indexes.json (docs).
 */
export function recentQueries(F, col, who, n) {
  const take = Math.max(1, Math.min(Number(n) || 1, 24));
  const tail = [F.orderBy('updatedAt', 'desc'), F.limit(take)];
  const qs = [];
  if (who.admin) qs.push(F.query(col, F.where('trashed', '==', false), ...tail));
  else {
    for (const g of who.leads || []) qs.push(F.query(col, F.where('groupId', '==', g), F.where('trashed', '==', false), ...tail));
    for (const g of who.memberOf || []) qs.push(F.query(col, F.where('groupId', '==', g), F.where('trashed', '==', false), F.where('accessOpen', '==', true), ...tail));
    qs.push(F.query(col, F.where('shareUids', 'array-contains', who.uid), F.where('trashed', '==', false), ...tail));
  }
  return { qs, take };
}

export async function liveApi() {
  const fb = await import(/* @vite-ignore */ '/firebase/firebase-auth.js');
  const F = await import(/* @vite-ignore */ `${fb.SDK}/firebase-firestore.js`);
  const db = fb.db;
  let fns = null;
  const call = async (name, data) => {
    if (!fns) {
      const Fn = await import(/* @vite-ignore */ `${fb.SDK}/firebase-functions.js`);
      const f = Fn.getFunctions(fb.app, 'asia-south1');
      fns = (n, d) => Fn.httpsCallable(f, n, { timeout: 30000 })(d).then((r) => r.data);
    }
    try {
      return await fns(name, data);
    } catch (e) {
      const code = String(e?.code || '').replace(/^functions\//, '');
      throw Object.assign(new Error(plainDocError(code)), { code }); // plain words by code, never the server's text
    }
  };
  const ms = (t) => (t?.toMillis ? t.toMillis() : t ?? null);

  const user = await new Promise((res) => {
    const off = fb.auth.onAuthStateChanged((u) => {
      off();
      res(u);
    });
  });
  if (!user) return { signedOut: true };
  const claims = (await user.getIdTokenResult().catch(() => null))?.claims || {};
  const uid = user.uid;

  // the groups I belong to or lead (the rules accept these two queries)
  const groupsOf = async (field) => (await F.getDocs(F.query(F.collection(db, 'groups'), F.where(field, 'array-contains', uid)))).docs.map((d) => ({ id: d.id, ...d.data() }));
  const [memberOf, leads] = await Promise.all([groupsOf('memberUids').catch(() => []), groupsOf('facilitatorUids').catch(() => [])]);
  const groups = new Map([...memberOf, ...leads].map((g) => [g.id, g]));
  const me = { uid, name: user.displayName || '', admin: !!claims.admin, leads: leads.map((g) => g.id), docsPower: [] };

  const shapeDoc = (snap) => {
    const d = snap.data();
    return {
      id: snap.id,
      ...d,
      sessionStartsAt: ms(d.sessionStartsAt),
      membersFrom: ms(d.membersFrom),
      membersEditUntil: ms(d.membersEditUntil),
      updatedAt: ms(d.updatedAt),
      createdAt: ms(d.createdAt),
      links: Object.fromEntries(Object.entries(d.links || {}).map(([k, v]) => [k, { ...v, expiresAt: ms(v.expiresAt) }])),
      access: Object.fromEntries(Object.entries(d.access || {}).map(([k, v]) => [k, { ...v, until: ms(v.until) }])),
      groupName: groups.get(d.groupId)?.name || '',
    };
  };

  const partRef = (docId, part, rowUid) => refOf(F, db, docId, part, rowUid);
  const gates = new Map();
  const partLog = (docId, part, rowUid) => {
    if (!gates.has(docId)) gates.set(docId, makeGate());
    return makePartLog({ F, db, uid, docId, part, rowUid, gate: gates.get(docId) });
  };

  return {
    me,
    groups,
    async listDocs() {
      const col = F.collection(db, 'docs');
      const qs = [];
      if (me.admin) qs.push(F.query(col, F.where('trashed', '==', false)));
      else {
        for (const g of leads) qs.push(F.query(col, F.where('groupId', '==', g.id), F.where('trashed', '==', false)));
        for (const g of memberOf) qs.push(F.query(col, F.where('groupId', '==', g.id), F.where('trashed', '==', false), F.where('accessOpen', '==', true)));
        qs.push(F.query(col, F.where('shareUids', 'array-contains', uid), F.where('trashed', '==', false)));
      }
      const seen = new Map();
      for (const res of await Promise.allSettled(qs.map((q) => F.getDocs(q)))) if (res.status === 'fulfilled') for (const s of res.value.docs) seen.set(s.id, shapeDoc(s));
      return [...seen.values()];
    },
    /** The newest n docs this person may open, for the Suite home: bounded queries only (R4-7). */
    async recentDocs(n = 6) {
      const { qs, take } = recentQueries(F, F.collection(db, 'docs'), { admin: me.admin, uid, leads: leads.map((g) => g.id), memberOf: memberOf.map((g) => g.id) }, n);
      const seen = new Map();
      for (const res of await Promise.allSettled(qs.map((q) => F.getDocs(q)))) if (res.status === 'fulfilled') for (const s of res.value.docs) seen.set(s.id, shapeDoc(s));
      return [...seen.values()].sort((a, b) => (Number(b.updatedAt) || 0) - (Number(a.updatedAt) || 0)).slice(0, take);
    },
    async preview(doc, { rows = false } = {}) {
      // the plain text the server writes with each snapshot (parts' `text`); no Yjs decoding on the list
      const out = { main: '', rows: [] };
      try {
        out.main = (await F.getDoc(partRef(doc.id, 'main'))).data()?.text || '';
        if (rows) out.rows = (await readRows(F, db, doc.id)).map(({ uid, text }) => ({ uid, text }));
      } catch {
        // before membersFrom the parts are refused: the thumbnail says when it opens
      }
      return out;
    },
    async getDoc(id) {
      const s = await F.getDoc(F.doc(db, 'docs', id));
      if (!s.exists()) return null;
      return shapeDoc(s);
    },
    part: (docId, part, rowUid) => partLog(docId, part, rowUid),
    watchPresence(docId, cb) {
      return F.onSnapshot(F.query(F.collection(db, 'docPresence'), F.where('docId', '==', docId)), (qs) => cb(qs.docs.map((d) => ({ ...d.data(), expiresAt: ms(d.data().expiresAt) }))), () => {});
    },
    setPresence(docId, { part, rowUid, typing }) {
      const data = { docId, uid, part, typing: !!typing, at: F.serverTimestamp(), expiresAt: F.Timestamp.fromMillis(Date.now() + 110000) };
      if (part === 'row' && rowUid) data.rowUid = rowUid;
      return F.setDoc(F.doc(db, 'docPresence', `${docId}_${uid}`), data).catch(() => {});
    },
    watchComments(docId, cb) {
      return F.onSnapshot(F.collection(db, 'docs', docId, 'comments'), (qs) => cb(qs.docs.map((d) => ({ id: d.id, ...d.data(), createdAt: ms(d.data().createdAt) || Date.now() }))), () => cb(null));
    },
    addComment(docId, c) {
      const data = { part: c.part, body: c.body, authorUid: uid, createdAt: F.serverTimestamp(), resolved: false, parentId: c.parentId || null };
      if (c.part === 'row') data.rowUid = c.rowUid;
      if (c.quote) data.quote = c.quote.slice(0, 300);
      if (Number.isInteger(c.at)) data.at = c.at;
      return F.addDoc(F.collection(db, 'docs', docId, 'comments'), data);
    },
    resolveComment(docId, id, resolved) {
      return F.updateDoc(F.doc(db, 'docs', docId, 'comments', id), { resolved, resolvedBy: uid, resolvedAt: F.serverTimestamp() });
    },
    async history(docId, { priv = false } = {}) {
      const col = priv ? F.collection(db, 'docPrivate', docId, 'history') : F.collection(db, 'docs', docId, 'history');
      const qs = await F.getDocs(F.query(col, F.orderBy('at', 'desc'), F.limit(50)));
      return qs.docs.map((d) => {
        const h = d.data();
        return { id: d.id, kind: h.kind, part: priv ? 'private' : h.part, rowUid: h.rowUid || null, name: h.name || '', by: h.by, at: ms(h.at), state: h.state ? h.state.toUint8Array() : null };
      });
    },
    linkCreate: (docId, role, days = 7) => call('docLinkCreate', { docId, role, days }),
    linkRevoke: (docId, linkId) => call('docLinkRevoke', linkId ? { docId, linkId } : { docId }),
    compact: (docId, part, rowUid) => call('docCompact', part === 'row' ? { docId, part, rowUid } : { docId, part }),
    linkOpen: (token) => call('docLinkOpen', { token }),
    trash: (docId) => call('docTrash', { docId }),
    restore: (docId) => call('docRestore', { docId }),
    ensureRow: (docId) => call('docEnsureRow', { docId }),
    async cohorts() {
      const qs = await F.getDocs(F.collection(db, 'cohorts'));
      return qs.docs.map((d) => ({ id: d.id, name: d.data().name || d.id, sessionCount: d.data().sessionCount || 8 }));
    },
    createWeekly: (req) => call('docsCreateWeekly', req),
    createTemplate: (req) => call('docTemplateCreate', req),
    canChangeRoles: false, // no callable for person shares or the group's role yet (DOCS-DATA.md)
  };
}
