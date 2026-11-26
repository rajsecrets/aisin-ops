// AISIN Slides: the browser's one door to the data. Two paths:
//   sample (?mock=1, only on this computer and the test hosts): the decks of slides.mock.js, edits kept in this tab, and
//          a room shared between this browser's tabs (BroadcastChannel), so a presenter tab, a projector window and a
//          phone tab talk to each other; Simulate 500 streams 500 phones from a local simulator
//   live:  who the person is (Firebase Auth); the decks and the room need the database switched on (plan
//          docs/build/SLIDES-SCALE-PLAN.md steps 3 to 5), so the pages say so in one plain line (OFF) and show no sample
import { mockAllowed } from '../forms/ui.js';
import { CLAIM_GROUPS, DEFAULT_THEME, newSlide, normCode } from './model.js';
import { deckStore } from './decks.data.js';
import { answer, blank } from './tally.js';

export const OFF = Object.freeze({
  team: 'Slides is not switched on yet. Decks and live rooms open here once its database is set up.',
  join: 'Live rooms are not switched on yet. Ask the person at the front for the link again soon.',
});
const AUTH_MODULE = '/firebase/firebase-auth.js';
// the decks database is not switched on yet (OFF): the live wall stays empty and reads nothing until it is
const DECKS_ON = false;

export function makeApi(loc = location) {
  const q = new URLSearchParams(loc.search);
  return q.get('mock') === '1' && mockAllowed(loc.hostname) ? mockApi(q) : liveApi();
}

/** The live path. load() gives { F, db, uid } (Firestore, the database, who is signed in); a test passes a fake. */
export function liveApi({ load = null, on = DECKS_ON } = {}) {
  let fbP = null;
  const fb = () => (fbP ||= import(/* @vite-ignore */ AUTH_MODULE));
  let storeP = null;
  const decks = () => (storeP ||= (load ? Promise.resolve(load()) : (async () => {
    const f = await fb();
    const F = await import(/* @vite-ignore */ `${f.SDK}/firebase-firestore.js`);
    return { F, db: f.db, uid: f.auth.currentUser?.uid || '' };
  })()).then((x) => deckStore(x)));
  return {
    mock: false,
    off: true,
    user: async () => {
      try {
        const f = await fb();
        return await new Promise((res) => { const off = f.auth.onAuthStateChanged((u) => { off(); res(u); }); });
      } catch { return null; }
    },
    // one bounded query, the first slide stored on the deck (decks.data.js listDecks, R4-6)
    listDecks: async () => (on ? (await decks()).listDecks() : []),
    getDeck: async () => null,
    saveDeck: async () => { throw Object.assign(new Error(OFF.team), { code: 'off' }); },
    createDeck: async () => { throw Object.assign(new Error(OFF.team), { code: 'off' }); },
    // a soft delete the rules allow only for the deck's owner, never on a live deck; it returns the Undo (R4-5)
    removeDeck: async (id) => (await decks()).removeDeck(id),
    duplicateDeck: async () => { throw Object.assign(new Error(OFF.team), { code: 'off' }); },
    findRoom: async () => null,
    room: () => null,
    // the home's live hero reads the room's aggregate through live.js followLive (now, then the current slide's t, count,
    // hide, w or q); the database is not switched on yet (OFF), so no deck is live and there is nothing to follow
    watchLive: () => null,
  };
}

const KEY = 'aisin:slides:sample:';
const store = {
  get: (k) => { try { return JSON.parse(sessionStorage.getItem(KEY + k) || 'null'); } catch { return null; } },
  set: (k, v) => { try { sessionStorage.setItem(KEY + k, JSON.stringify(v)); } catch { /* full or blocked: edits last for this page only */ } },
};

function mockApi(q) {
  const M = () => import('./slides.mock.js');
  const gone = new Set(store.get('gone') || []);
  const made = () => store.get('made') || [];
  return {
    mock: true,
    off: false,
    state: q.get('state') || '',
    user: async () => (q.get('state') === 'signIn' ? null : { uid: 'u-kavya', displayName: 'Kavya Iyer' }),
    async listDecks() {
      if (q.get('state') === 'empty') return [];
      const m = await M();
      const own = made().map((id) => store.get(`deck:${id}`)).filter(Boolean).map((d) => ({ id: d.id, title: d.title, code: d.code, theme: d.theme, track: d.track, klass: d.klass, by: d.by, used: 'Not used yet', live: false, kinds: d.slides.map((s) => s.type), count: d.slides.length, first: d.slides[0] }));
      return [...own, ...m.sampleDecks().map((d) => { const e = store.get(`deck:${d.id}`); return e ? { ...d, title: e.title, theme: e.theme, track: e.track, kinds: e.slides.map((s) => s.type), count: e.slides.length, first: e.slides[0] } : d; })].filter((d) => !gone.has(d.id));
    },
    async getDeck(id) { return store.get(`deck:${id}`) || (await M()).sampleDeck(id); },
    async saveDeck(deck) { store.set(`deck:${deck.id}`, deck); return deck; },
    async createDeck() {
      const n = made().length + 1;
      const id = `new-${n}`;
      const code = String(100000 + ((n * 7919 + 4242) % 900000));
      const deck = { id, title: 'Untitled deck', code, theme: DEFAULT_THEME, track: '', klass: '', by: { uid: 'u-kavya', name: 'Kavya Iyer' }, slides: [newSlide('poll', 1)] };
      store.set(`deck:${id}`, deck);
      store.set('made', [...made(), id]);
      return deck;
    },
    removeDeck(id) { gone.add(id); store.set('gone', [...gone]); return () => { gone.delete(id); store.set('gone', [...gone]); }; },
    async duplicateDeck(id) {
      const d = await this.getDeck(id);
      if (!d) return null;
      const n = made().length + 1;
      const copy = { ...structuredClone(d), id: `new-${n}`, title: `${d.title} (copy)`, code: String(100000 + ((n * 7919 + 4242) % 900000)) };
      store.set(`deck:${copy.id}`, copy);
      store.set('made', [...made(), copy.id]);
      return copy;
    },
    /** a code typed on a phone: the deck that is live with it, or null */
    async findRoom(code) {
      const c = normCode(code);
      if (!c) return null;
      const m = await M();
      const d = m.sampleDecks().find((x) => x.code === c && x.live);
      return d ? { deckId: d.id, title: d.title } : null;
    },
    hubs: async () => (await M()).HUBS,
    /**
     * The home's live hero in the sample: the room the sample starts from (SAMPLE_LIVE), one more answer every few
     * seconds as in the mockup, and a presenter tab of the sample (this browser) takes over when one is open.
     * cb({ i, slide, sum, here }). Returns a stop function.
     */
    watchLive(deck, cb) {
      let stopped = false, tick = 0, ch = null;
      (async () => {
        const m = await M();
        const full = await this.getDeck(deck.id);
        if (stopped || !full?.slides?.length) return;
        const L = m.SAMPLE_LIVE;
        const i = deck.id === L.deckId ? Math.min(L.at, full.slides.length - 1) : 0;
        const slide = full.slides[i];
        const r = m.seeded(11);
        const people = m.samplePeople(L.here, r);
        const sum = blank(slide, m.HUBS);
        let k = 0;
        const one = () => { while (k < people.length) { const p = people[k]; if (answer(sum, slide, p, m.sampleAnswer(slide, p, k++, sum, r))) return true; } return false; };
        while (sum.n < L.answered && one());
        cb({ i, slide, sum, here: L.here });
        tick = setInterval(() => { if (sum.n >= L.here - 1 || !one()) { clearInterval(tick); return; } cb({ i, slide, sum, here: L.here }); }, 2600);
        ch = this.room(deck.id);
        ch?.on((msg) => {
          if (msg?.kind !== 'state' || msg.deckId !== deck.id || !msg.slide || !msg.sum) return;
          clearInterval(tick);
          const j = full.slides.findIndex((s) => s.id === msg.slide.id);
          cb({ i: j >= 0 ? j : Number(msg.i) || 0, slide: msg.slide, sum: msg.sum, here: Number(msg.opts?.here) || 0 });
        });
        ch?.send({ kind: 'hello' });
      })();
      return () => { stopped = true; clearInterval(tick); ch?.stop(); };
    },
    sample: M,
    claimGroups: CLAIM_GROUPS,
    /** the room between this browser's tabs: send(msg) and on(fn); a stop function closes it */
    room(deckId) {
      if (typeof BroadcastChannel !== 'function') return null;
      const ch = new BroadcastChannel(`aisin-slides-sample-${deckId}`);
      const fns = new Set();
      ch.onmessage = (e) => { if (e.data && typeof e.data === 'object') fns.forEach((f) => f(e.data)); };
      return { send: (m) => ch.postMessage(m), on: (f) => { fns.add(f); return () => fns.delete(f); }, stop: () => ch.close() };
    },
  };
}
