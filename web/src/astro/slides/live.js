// AISIN Slides, the live room on the Realtime Database (docs/build/SLIDES-SCALE-PLAN.md; rules in
// firebase/database.rules.json, tested on the emulator only). Pure builders plus one small room object that takes the
// database functions it needs, so node tests run it against fakes and the emulator.
//
//   /live/{s}/now                 the presenter's current slide { slideId, type, n, open, reveal, signin }
//                                 signin true: the "Sign in required for quiz answers" switch (night security S6). A
//                                 guest signed in anonymously gets a new uid by clearing site data, so one person could
//                                 vote many times; with the switch on, the rules take a quiz answer only from a real
//                                 sign-in. Off unless the presenter turns it on; App Check is the go-live step
//                                 (docs/build/ADMIN-V3-BACKEND-PLAN.md, Slides go-live).
//   /live/{s}/a/{slideKey}/{uid}  one answer per person per question, written once
//   /live/{s}/t/{slideKey}/{o}    the tally of an option, +1 in the same write as a new answer
//   /live/{s}/count/{slideKey}    the answered number, +1 the same way
//   /live/{s}/w/{slideKey}/{word} and /q/{slideKey}/{id}: word counts and joined questions, written by the server
//   /live/{s}/hide/{slideKey}/{k} moderation, written by the presenter
//
// A projector listens to now, t, count and w or q of the current slide: under 5 KB however many people answer.
// The browser's policy does not yet allow the database host (plan step 3), so the pages say the live room is not
// switched on; the sample (?mock=1) runs the same summaries from a local simulator.

import { BINS, GRID, SCALE_N, blank } from './tally.js';
import { TEXT_TYPES, normCode } from './model.js';

export const MAX_OPTIONS = (GRID.x + 1) * (GRID.y + 1); // 425 map cells, the largest choice slide
export const MAX_TEXT = 140;

/** what the rules check for a slide: a choice of n, or a short text */
export function liveSpec(slide) {
  if (TEXT_TYPES.has(slide.type)) return { type: 'words' };
  if (slide.type === 'poll' || slide.type === 'quiz') return { type: 'choice', n: slide.options.length };
  if (slide.type === 'scale') return { type: 'choice', n: SCALE_N };
  if (slide.type === 'spectrum' || slide.type === 'shift') return { type: 'choice', n: BINS };
  if (slide.type === 'map') return { type: 'choice', n: MAX_OPTIONS };
  throw new Error(`No live form for ${slide.type}`);
}
/** the key answers are stored under: the shift slide asks twice, so each phase is its own question */
export const slideKey = (slide, phase = 'before') => (slide.type === 'shift' ? `${slide.id}-${phase === 'after' ? 'after' : 'before'}` : String(slide.id));

/** a phone's answer as the option the tally counts, or null when it is not a valid answer */
export function optionOf(slide, v) {
  const t = slide.type;
  const ok = (o, n) => (Number.isInteger(o) && o >= 0 && o < n ? o : null);
  if (t === 'poll' || t === 'quiz') return ok(v?.i, slide.options.length);
  if (t === 'scale') return ok(v - 1, SCALE_N);
  if (t === 'spectrum' || t === 'shift') return Number.isInteger(v) && v >= 0 && v <= 99 ? Math.floor(v / 2) : null;
  if (t === 'map') {
    if (!Array.isArray(v) || v.length !== 2 || !v.every((x) => typeof x === 'number' && x >= 0 && x <= 1)) return null;
    return Math.round(v[1] * GRID.y) * (GRID.x + 1) + Math.round(v[0] * GRID.x);
  }
  return null;
}
/** the text a phone sends for a text slide (a word, a question, a claim, a line), trimmed, or null */
export function textOf(slide, v) {
  const raw = slide.type === 'qa' ? v?.text : slide.type === 'claims' ? v?.claim : v;
  if (typeof raw !== 'string') return null;
  const s = raw.replace(/[\u0000-\u001F\u007F]/g, ' ').trim();
  const max = slide.type === 'cloud' ? 40 : MAX_TEXT;
  return s && s.length <= max ? s : null;
}

/** the presenter's now document for a slide; signin (the quiz switch) only ever marks a quiz */
export function nowDoc(slide, { open = true, reveal = false, phase = 'before', signin = false } = {}) {
  const spec = liveSpec(slide);
  return { slideId: slideKey(slide, phase), type: spec.type, ...(spec.n ? { n: spec.n } : {}), open: !!open, reveal: !!reveal, ...(signin === true && slide.type === 'quiz' ? { signin: true } : {}) };
}
/** May this phone answer the current slide: false when the quiz switch is on and the person is a guest (anonymous or signed out). */
export const mayAnswer = (now, user) => now?.signin !== true || (!!user && user.isAnonymous !== true);

/**
 * One answer as one multi-path update relative to /live/{s}: the answer, the count +1 and (for a choice) the option's
 * tally +1. inc and ts are the database's server values (increment(1), serverTimestamp()). Null when v is not valid.
 */
export function answerUpdate(slide, uid, v, { phase = 'before', inc, ts }) {
  if (!uid || typeof uid !== 'string') return null;
  const k = slideKey(slide, phase);
  const spec = liveSpec(slide);
  if (spec.type === 'choice') {
    const o = optionOf(slide, v);
    if (o == null) return null;
    return { [`a/${k}/${uid}`]: { o, at: ts }, [`count/${k}`]: inc, [`t/${k}/${o}`]: inc };
  }
  const w = textOf(slide, v);
  if (w == null) return null;
  return { [`a/${k}/${uid}`]: { w, at: ts }, [`count/${k}`]: inc };
}

/** the summary a screen draws, from what the database holds for one slide (t, count, w, q) */
export function fromTallies(slide, { t = null, count = 0, w = null, q = null, hide = null } = {}, hubs = []) {
  const sum = blank(slide, hubs);
  sum.n = Number(count) || 0;
  const tally = (o) => Number(t?.[o]) || 0;
  if (slide.type === 'poll' || slide.type === 'quiz') sum.votes = slide.options.map((_, i) => tally(i));
  else if (slide.type === 'scale') sum.scale = sum.scale.map((_, i) => tally(i));
  else if (slide.type === 'spectrum') sum.bins = sum.bins.map((_, i) => tally(i));
  else if (slide.type === 'shift') sum.before = sum.before.map((_, i) => tally(i));
  else if (slide.type === 'map') {
    for (const [o, c] of Object.entries(t || {})) {
      const n = Number(o);
      if (!Number.isInteger(n) || n < 0 || n >= MAX_OPTIONS) continue;
      sum.cells.set(`${n % (GRID.x + 1)},${Math.floor(n / (GRID.x + 1))}`, Number(c) || 0);
    }
  } else if (slide.type === 'cloud') for (const [word, c] of Object.entries(w || {})) sum.words.set(word, Number(c) || 0);
  else if (slide.type === 'qa') for (const [id, x] of Object.entries(q || {})) sum.qs.push({ id, text: String(x?.text || ''), t: [], votes: Number(x?.votes) || 0, voters: new Set(), merged: Array(Number(x?.merged) || 0).fill(''), by: '', name: '', hub: String(x?.hub || ''), done: !!x?.done, pin: !!x?.pin });
  for (const k of Object.keys(hide || {})) sum.hidden.add(k);
  return sum;
}

/** a session id the rules accept: the room code, digits only */
export const sessionOf = (code) => normCode(code);

/**
 * The live room for one session, from the database functions (firebase-database.js: ref, onValue, update, set,
 * increment, serverTimestamp) and a database. Every listener returns its own stop function.
 */
export function makeRoom(fb, db, session) {
  const s = sessionOf(session);
  if (!s) throw new Error('A room code is six digits');
  const path = (p) => fb.ref(db, `live/${s}${p ? `/${p}` : ''}`);
  return {
    session: s,
    /** presenter only: move the room to a slide (the rules check the presenter flag) */
    show: (slide, opts) => fb.set(path('now'), nowDoc(slide, opts)),
    /** a phone: one answer; the rules refuse a second one */
    send: (slide, uid, v, phase, { now = null, user = null } = {}) => {
      if (now && !mayAnswer(now, user)) return Promise.reject(Object.assign(new Error('Sign in to answer this quiz'), { code: 'signin' }));
      const u = answerUpdate(slide, uid, v, { phase, inc: fb.increment(1), ts: fb.serverTimestamp() });
      return u ? fb.update(path(''), u) : Promise.reject(Object.assign(new Error('Not a valid answer'), { code: 'invalid' }));
    },
    onNow: (cb) => fb.onValue(path('now'), (snap) => cb(snap.val())),
    /** a projector: the summary of one slide, rebuilt when any of its small parts changes */
    onSummary: (slide, phase, cb, hubs) => {
      const k = slideKey(slide, phase);
      const parts = { t: null, count: 0, w: null, q: null, hide: null };
      const want = ['t', 'count', 'hide', ...(slide.type === 'cloud' ? ['w'] : slide.type === 'qa' ? ['q'] : [])];
      const stops = want.map((p) => fb.onValue(path(`${p}/${k}`), (snap) => { parts[p] = snap.val(); cb(fromTallies(slide, parts, hubs)); }));
      return () => stops.forEach((f) => f());
    },
  };
}

/**
 * The Slides home's live hero (S1): which slide a live deck is on and that slide's summary, from the aggregate only:
 * now, then the same small paths a projector reads for that slide (t, count, hide, and w or q). Never the answers
 * themselves, so it costs the same for 5 people or 500. cb({ i, slide, sum }) or cb(null) when the room is on no slide
 * of this deck. Returns a stop function that closes every listener.
 */
export function followLive(room, deck, cb, hubs = []) {
  let stopSum = null;
  const stopNow = room.onNow((now) => {
    stopSum?.();
    stopSum = null;
    const key = String(now?.slideId ?? '');
    const i = deck.slides.findIndex((s) => slideKey(s, 'before') === key || slideKey(s, 'after') === key);
    if (i < 0) { cb(null); return; }
    const slide = deck.slides[i];
    const phase = slide.type === 'shift' && key === slideKey(slide, 'after') ? 'after' : 'before';
    stopSum = room.onSummary(slide, phase, (sum) => cb({ i, slide, sum }), hubs);
  });
  return () => { stopSum?.(); stopSum = null; stopNow?.(); };
}
