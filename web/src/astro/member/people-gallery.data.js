// People gallery: where the live page's records come from. fs is the Firestore SDK module, passed in so this file never
// imports Firebase (tests run on a fake). Every read and write is one firestore.rules (PEOPLE GALLERY section) allows:
//
//   galleryProfiles/{uid}      only opted in profiles exist. Read: visibility 'everyone', or 'group' and the viewer is in
//                              that group. Lists at most 24 a page (rules check the limit). Written by the owner only.
//   galleryLinks/{uid}         the link people use. Never read by other members from a browser: revealLink (a server
//                              function, App Check, counted against the daily cap and logged) hands it out.
//   galleryViews/{uid}/by/{v}  open views: the viewer writes their own row; the person viewed reads their rows.
//   galleryHidden/{uid}        the values of fields the member switched off (R4-1): the owner only, so a switched off
//                              role or city is never in the profile other members can get, and comes back when switched on.
//   galleryConsent/{uid}       the choice at cohort start, end, or in settings; the owner and admins read it.
//   galleryReports/{id}        a report about a member; admins read them.
//   galleryAppeals/{uid}       the appeal to Maithili after a pause.
//   galleryAccess/{uid}        { member, paused, name }, set by the server; the owner reads it. A profile must carry
//                              exactly this name (rules, S9), and a view row the viewer's own profile name (S11).
// The cap, the signals log and revealLink are server work in docs/build/ADMIN-V3-BACKEND-PLAN.md (not deployed).
import { PAGE, safeLink } from './people-gallery.model.js';

const STR = (v, n) => (typeof v === 'string' ? v.slice(0, n) : '');
const LIST = (v, n = 8) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string').slice(0, n).map((x) => x.slice(0, 80)) : []);

/** A profile document into the shape the view draws; anything off shape is dropped. Never carries the link. */
export function fromDoc(uid, d = {}) {
  const fields = {};
  for (const k of ['role', 'city', 'bio', 'open', 'cohort']) if (d.fields?.[k] === false) fields[k] = false;
  return {
    uid,
    name: STR(d.name, 100) || 'A member',
    visibility: d.visibility === 'everyone' || d.visibility === 'group' ? d.visibility : 'nobody',
    groupId: STR(d.groupId, 128),
    groupName: STR(d.groupName, 80),
    paused: d.paused === true || d.visibility === 'held',
    fields,
    role: STR(d.role, 120), city: STR(d.city, 60), bio: STR(d.bio, 400), type: STR(d.type, 80), aff: STR(d.aff, 120),
    cohort: STR(d.cohort, 80), hub: STR(d.hub, 60),
    tracks: LIST(d.tracks, 3), open: LIST(d.open, 3), exp: LIST(d.exp), foc: LIST(d.foc),
    views: Number.isInteger(d.views) ? d.views : 0,
    photo: STR(d.photo, 300),
    link: '',
    hasLink: d.hasLink === true,
  };
}

export function firestoreStore({ db, fs, uid, call = null }) {
  const { collection, doc, getDoc, getDocs, limit, query, where, setDoc, deleteDoc, serverTimestamp } = fs;
  const profiles = collection(db, 'galleryProfiles');
  return {
    /** The viewer's group (their participant record), for the 'Only my group' profiles. */
    async group() {
      const s = await getDocs(query(collection(db, 'members'), where('uid', '==', uid), limit(10)));
      const m = s.docs.map((x) => x.data()).find((x) => typeof x.groupId === 'string');
      return m ? { groupId: m.groupId, cohortId: STR(m.cohortId, 128) } : { groupId: '', cohortId: STR(s.docs[0]?.data()?.cohortId, 128) };
    },
    /** Opted in profiles only: everyone, plus my group's; one page each, never more (no list endpoint beyond it). */
    async people(groupId) {
      const reads = [getDocs(query(profiles, where('visibility', '==', 'everyone'), where('paused', '==', false), limit(PAGE)))];
      if (groupId) reads.push(getDocs(query(profiles, where('visibility', '==', 'group'), where('groupId', '==', groupId), where('paused', '==', false), limit(PAGE))));
      const own = getDoc(doc(profiles, uid)).catch(() => null);
      const seen = new Map();
      for (const s of await Promise.all(reads)) for (const d of s.docs) seen.set(d.id, fromDoc(d.id, d.data()));
      const mine = await own;
      if (mine?.exists?.()) seen.set(uid, fromDoc(uid, mine.data()));
      return [...seen.values()].filter((p) => p.visibility !== 'nobody' && !p.paused);
    },
    async mine() {
      const [p, l, c, g, h] = await Promise.all([
        getDoc(doc(profiles, uid)).catch(() => null),
        getDoc(doc(db, 'galleryLinks', uid)).catch(() => null),
        getDoc(doc(db, 'galleryConsent', uid)).catch(() => null),
        getDoc(doc(db, 'galleryAccess', uid)).catch(() => null),
        getDoc(doc(db, 'galleryHidden', uid)).catch(() => null),
      ]);
      // the switched off values live only in my own galleryHidden doc; they fill in what the profile leaves out
      const kept = h?.exists?.() ? h.data() : {};
      return {
        profile: p?.exists?.() ? fromDoc(uid, { ...kept, ...p.data() }) : null,
        link: l?.exists?.() ? safeLink(l.data().link) : '',
        consent: c?.exists?.() ? c.data() : null,
        member: g?.exists?.() ? g.data().member === true : false,
        paused: g?.exists?.() ? g.data().paused === true : false,
        name: g?.exists?.() ? STR(g.data().name, 100) : '',
      };
    },
    async viewers() {
      const s = await getDocs(query(collection(db, 'galleryViews', uid, 'by'), limit(50)));
      return s.docs.map((d) => [d.id, STR(d.data().name, 100) || 'A member', '']);
    },
    /** Open views: my row on their profile (the rules check it is me and the time is now). */
    view(p, name) {
      return setDoc(doc(db, 'galleryViews', p.uid, 'by', uid), { viewerUid: uid, name: STR(name, 100) || 'A member', at: serverTimestamp() });
    },
    /** The link, through the server: App Check, the daily cap and the log live there. */
    async reveal(p) {
      if (!call) throw { code: 'unavailable' };
      const r = await call('revealLink', { uid: p.uid });
      return safeLink(r?.link);
    },
    async choose(who, moment, cohortId, base) {
      await setDoc(doc(db, 'galleryConsent', uid), { choice: who, moment, cohortId: STR(cohortId, 128), name: STR(base?.name, 100) || 'A member', at: serverTimestamp() });
      if (who === 'nobody') return deleteDoc(doc(profiles, uid));
      return this.saveProfile(base, who);
    },
    async saveProfile(base, who) {
      if (who === 'nobody') return null;
      const kept = hiddenDoc(base);
      await (Object.keys(kept).length ? setDoc(doc(db, 'galleryHidden', uid), { ...kept, updatedAt: serverTimestamp() }) : deleteDoc(doc(db, 'galleryHidden', uid)).catch(() => {}));
      return setDoc(doc(profiles, uid), { ...profileDoc(base), visibility: who, updatedAt: serverTimestamp() });
    },
    saveLink(link) {
      const l = safeLink(link);
      return l ? setDoc(doc(db, 'galleryLinks', uid), { link: l, updatedAt: serverTimestamp() }) : deleteDoc(doc(db, 'galleryLinks', uid));
    },
    report(p, why) {
      return setDoc(doc(collection(db, 'galleryReports')), { reporterUid: uid, about: p.uid, why, at: serverTimestamp() });
    },
    appeal(text) {
      return setDoc(doc(db, 'galleryAppeals', uid), { text: STR(text, 1000), at: serverTimestamp() });
    },
  };
}

// Each switch and the stored keys it covers: the cohort switch also covers the group's name and the hub (R4-1)
export const SWITCHED = Object.freeze({ role: ['role'], city: ['city'], bio: ['bio'], open: ['open'], cohort: ['cohort', 'groupName', 'hub'] });
const LIMITS = { role: 120, city: 60, bio: 400, type: 80, aff: 120, cohort: 80, hub: 60, groupId: 128, groupName: 80 };
const LISTS = { tracks: 3, open: 3, exp: 8, foc: 8 };
const offKeys = (p) => new Set(Object.entries(SWITCHED).filter(([s]) => p.fields?.[s] === false).flatMap(([, ks]) => ks));
const put = (out, p, k) => {
  if (k in LISTS) out[k] = LIST(p[k], LISTS[k]);
  else if (STR(p[k], LIMITS[k])) out[k] = STR(p[k], LIMITS[k]);
};

/** The fields the owner writes on their own profile (firestore.rules galleryProfileOk checks the same list).
 *  A field the member switched off is left out of the document, never only hidden on the page (R4-1). */
export function profileDoc(p = {}) {
  // paused is always written, so a list can ask for paused == false and never return a paused profile (rules, S21)
  const out = { name: STR(p.name, 100) || 'A member', paused: p.paused === true, fields: {} };
  for (const k of Object.keys(SWITCHED)) out.fields[k] = p.fields?.[k] !== false;
  const off = offKeys(p);
  for (const k of [...Object.keys(LIMITS), ...Object.keys(LISTS)]) if (!off.has(k)) put(out, p, k);
  out.hasLink = !!safeLink(p.link);
  return out;
}

/** The switched off values, kept in the owner only galleryHidden doc so switching a field back on brings it back. */
export function hiddenDoc(p = {}) {
  const out = {};
  for (const k of offKeys(p)) put(out, p, k);
  for (const k of Object.keys(out)) if (Array.isArray(out[k]) && !out[k].length) delete out[k];
  return out;
}
