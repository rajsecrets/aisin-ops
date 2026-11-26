// AISIN Slides: the live decks in Firestore (decks/{deckId}, the SLIDES DECKS block of firebase/firestore.rules; LOCAL
// rules only, nothing deployed). F is the Firestore SDK module and db the database, passed in so this file never imports
// Firebase (the tests run on a fake). The plan: docs/build/SLIDES-SCALE-PLAN.md section 2.
//
//   decks/{deckId}  ownerUid, editorUids, shareUids (the owner is always in it), title, theme, track, klass, by, code,
//                   live, deletedAt (null, or the time of a soft delete), updatedAt, and for the wall: first (a copy of
//                   the first slide without its notes), count and kinds, written with the deck (wallFields)
//
// The wall is one bounded query (R4-6): the decks shared with me (the owner is in shareUids), not deleted, at most
// LIST_MAX; each card is drawn from the deck's own first field, so there is no read per deck.
//
// Delete is a soft delete (R4-5): deletedAt is set by the owner only and cleared again by Undo; no browser ever removes
// a deck, and a live deck cannot be deleted (the rules refuse it, the menu says "End the room first").

/** May this person change the deck (Rename, Duplicate, Delete)? Its owner or one of its editors. */
export function canEdit(d, uid) {
  if (!d || !uid) return false;
  const owner = d.ownerUid || d.by?.uid || '';
  return owner === uid || (Array.isArray(d.editorUids) && d.editorUids.includes(uid));
}
/** Delete is the owner's alone. */
export const isOwner = (d, uid) => !!uid && (d?.ownerUid || d?.by?.uid || '') === uid;

export const LIST_MAX = 48;

/** What the wall needs, written on the deck with every save, so the list never reads a deck's slides (R4-6). */
export function wallFields(deck) {
  const slides = Array.isArray(deck?.slides) ? deck.slides : [];
  const s = slides[0];
  let first = null;
  if (s && typeof s === 'object') {
    const { notes, w, ...rest } = s; // the presenter's notes and any sample weights never go on the list
    first = rest;
  }
  return { first, count: slides.length, kinds: slides.map((x) => x?.type).filter((t) => typeof t === 'string') };
}

const STR = (v, n) => (typeof v === 'string' ? v.slice(0, n) : '');
/** One deck document into the wall's card shape. */
export function cardOf(id, d = {}) {
  return {
    id,
    title: STR(d.title, 120) || 'Untitled deck',
    code: STR(d.code, 12), theme: STR(d.theme, 24), track: STR(d.track, 24), klass: STR(d.klass, 120),
    by: d.by && typeof d.by === 'object' ? { uid: STR(d.by.uid, 128), name: STR(d.by.name, 100) } : null,
    ownerUid: STR(d.ownerUid, 128),
    editorUids: Array.isArray(d.editorUids) ? d.editorUids.filter((x) => typeof x === 'string') : [],
    used: STR(d.used, 40) || 'Not used yet',
    live: d.live === true,
    kinds: Array.isArray(d.kinds) ? d.kinds.filter((x) => typeof x === 'string').slice(0, 60) : [],
    count: Number.isInteger(d.count) ? d.count : 0,
    first: d.first && typeof d.first === 'object' ? d.first : null,
  };
}

export function deckStore({ F, db, uid }) {
  const ref = (id) => F.doc(db, 'decks', id);
  return {
    /** The wall: one query, the decks shared with me that are not deleted, at most LIST_MAX; no read per deck. */
    async listDecks() {
      if (!uid) return [];
      const s = await F.getDocs(F.query(F.collection(db, 'decks'), F.where('shareUids', 'array-contains', uid), F.where('deletedAt', '==', null), F.limit(LIST_MAX)));
      return s.docs.map((x) => cardOf(x.id, x.data()));
    },
    /** Soft delete: deletedAt now; returns the Undo, which clears it. Never a hard delete. */
    async removeDeck(id) {
      await F.updateDoc(ref(id), { deletedAt: F.serverTimestamp(), deletedBy: uid });
      return () => F.updateDoc(ref(id), { deletedAt: null, deletedBy: null });
    },
  };
}
