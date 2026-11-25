// Email saved replies (docs/build/ADMIN-V3-BACKEND-PLAN.md 1.4): savedReplies/{id} {title 1 to 80, body 1 to 5000
// plain text with merge fields like {first name}, keywords up to 10, order 0 to 999, updatedAt, updatedBy}.
// Read: admins, reviewers, operators with the inbox power for every cohort. Write: admins and those operators
// (firestore.rules savedReplyShapeOk). Shown as text, never as HTML. Pages use:
//
//   const R = repliesStore();
//   await R.listReplies()                         -> [{ id, title, text, keywords, order }]   sorted by order, then title
//   await R.saveReply({ id?, title, text, keywords? })  -> the saved reply (a new id when none is given)
//   await R.deleteReply(id)
//
// `text` is the page name for the body, the same as settings.prefs.js uses, so pages need no mapping.
import { currentUser, firebaseLoader, plainError } from './fb.js';

export const TITLE_MAX = 80;
export const BODY_MAX = 5000;
export const KEYWORDS_MAX = 10;
export const KEYWORD_MAX = 40;
const CTRL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g;
const clean = (v, max) => String(v ?? '').replace(CTRL, '').trim().slice(0, max);

/** A reply as a page shows it, from a stored document (bad fields fall away). */
export function fromDoc(id, d) {
  const title = clean(d?.title, TITLE_MAX);
  const text = clean(d?.body, BODY_MAX);
  if (!title || !text) return null;
  const keywords = Array.isArray(d?.keywords) ? d.keywords.map((k) => clean(k, KEYWORD_MAX)).filter(Boolean).slice(0, KEYWORDS_MAX) : [];
  const order = Number.isInteger(d?.order) && d.order >= 0 && d.order <= 999 ? d.order : 999;
  return { id, title, text, keywords, order };
}

/** The fields to store, checked like the rules check them. Throws a plain message when something is wrong. */
export function toDoc(r) {
  const title = clean(r?.title, TITLE_MAX + 1);
  const body = clean(r?.text, BODY_MAX + 1);
  if (!title) throw plainError('Give the reply a short title.', 'bad-reply');
  if (title.length > TITLE_MAX) throw plainError(`Keep the title under ${TITLE_MAX} letters.`, 'bad-reply');
  if (!body) throw plainError('Write the reply.', 'bad-reply');
  if (body.length > BODY_MAX) throw plainError(`Keep the reply under ${BODY_MAX} letters.`, 'bad-reply');
  const out = { title, body };
  if (Array.isArray(r?.keywords)) out.keywords = r.keywords.map((k) => clean(k, KEYWORD_MAX)).filter(Boolean).slice(0, KEYWORDS_MAX);
  if (Number.isInteger(r?.order) && r.order >= 0 && r.order <= 999) out.order = r.order;
  return out;
}

const okId = (id) => typeof id === 'string' && /^[\w-]{1,40}$/.test(id);
export const sortReplies = (list) => [...list].sort((a, b) => a.order - b.order || a.title.localeCompare(b.title));

export function repliesStore({ firebase = null, newId = () => `r-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}` } = {}) {
  const fb = firebaseLoader(firebase);
  return {
    async listReplies() {
      const { db, F } = await fb();
      const snap = await F.getDocs(F.collection(db, 'savedReplies'));
      return sortReplies(snap.docs.map((d) => fromDoc(d.id, d.data())).filter(Boolean));
    },
    async saveReply(reply) {
      const data = toDoc(reply);
      const id = reply?.id ? reply.id : newId();
      if (!okId(id)) throw plainError('This reply cannot be saved. Reload the page.', 'bad-reply');
      const f = await fb();
      const u = await currentUser(f);
      if (!u) throw plainError('Sign in to save replies.', 'signed-out');
      await f.F.setDoc(f.F.doc(f.db, 'savedReplies', id), { ...data, updatedAt: f.F.serverTimestamp(), updatedBy: u.uid });
      return fromDoc(id, data);
    },
    async deleteReply(id) {
      if (!okId(id)) return;
      const { db, F } = await fb();
      await F.deleteDoc(F.doc(db, 'savedReplies', id));
    },
  };
}
