// Cohort setup (T09): where the screens read and write. One interface, two stores:
//
//   load()                         -> { org: { homeZone, name }, actor, cohorts: [{ id, ...record, people: { [trackId]: n } }] }
//   create(id, record)             -> { id }             a new cohort (E1)
//   save(id, patch, meta)          -> { ok: true }       patch from logic.patchFor (null removes a field)
//                                     meta = { changes, reason, recomputePast }
//   preview(id, draft)             -> { onTrack, atRisk, outOfReach } | null   G-R1: who the new rules affect today
//   saveTest(id, patch, meta)      -> { ok: true }       G18: testMode, testRecipients, dryRun (cohort-setup.testmode.js)
//                                  testRecipients live in server only cohortPrivate/{id}: saved and read (op testRead)
//                                  through the cohortSetup callable, never on the cohort record
//
// The org (home zone, the team's test addresses) comes from settings/org through the orgSettings callable (G1,
// admin-api.js); orgs/{id} is the partner organisations directory, not this org.
//
// mockStore: ?mock=1 review states, in memory, nothing written anywhere.
// liveStore: Firebase, loaded from Google's CDN like every admin page (firebase/firebase-auth.js). Admins write
//   cohorts/{id} directly (firestore.rules: isAdmin and cohortConfigOk). Operators, the "also recompute the past"
//   choice and the preview go through the callable cohortSetup (LOGIC 4.3: the rules deny operators), which also writes
//   the audit event with T02's writeEvent. Until that callable is deployed, those three say so and do nothing.

import { goesLive } from './cohort-setup.testmode.js';

const REGION = 'asia-south1';
const CALLABLE = 'cohortSetup';
const ORG_CALLABLE = 'orgSettings';

// the org as the screens read it, from what orgSettings returns
export function orgFrom(data) {
  const d = data && typeof data === 'object' ? data : {};
  const team = Array.isArray(d.settings?.testTeamEmails) ? d.settings.testTeamEmails.filter((e) => typeof e === 'string') : [];
  return { homeZone: typeof d.homeZone === 'string' && d.homeZone ? d.homeZone : null, name: typeof d.name === 'string' ? d.name : '', teamEmails: team };
}

const clone = (x) => JSON.parse(JSON.stringify(x));

export function mockStore(mock, { as = 'admin', fail = false } = {}) {
  const state = clone(mock);
  const actor = as === 'operator' ? state.operator : state.admin;
  const wait = () => new Promise((r) => setTimeout(r, 150));
  return {
    mode: 'mock',
    async load() {
      await wait();
      return { org: orgFrom(state.org), actor, cohorts: clone(state.cohorts) };
    },
    async create(id, record) {
      await wait();
      if (fail) throw new Error('The save did not go through (review state fail=1).');
      if (state.cohorts.some((c) => c.id === id)) throw new Error('A cohort with that id exists.');
      state.cohorts.unshift({ ...clone(record), id, people: {} });
      return { id };
    },
    async save(id, patch) {
      await wait();
      if (fail) throw new Error('The save did not go through (review state fail=1).');
      const c = state.cohorts.find((x) => x.id === id);
      for (const [k, v] of Object.entries(patch)) {
        if (v === null) delete c[k];
        else c[k] = clone(v);
      }
      return { ok: true };
    },
    async saveTest(id, patch) {
      await wait();
      if (fail) throw new Error('The save did not go through (review state fail=1).');
      const c = state.cohorts.find((x) => x.id === id);
      const next = clone(c);
      for (const [k, v] of Object.entries(patch)) {
        if (v === null) delete next[k];
        else next[k] = clone(v);
      }
      // Go live for any one automation is admin only (REVIEW-CODE-3 M2), as the server op checks
      if (as === 'operator' && goesLive(c, next)) throw new Error('Only an admin can turn test mode off.');
      for (const k of Object.keys(c)) delete c[k];
      Object.assign(c, next);
      return { ok: true };
    },
    async preview(id, draft) {
      await wait();
      const c = state.cohorts.find((x) => x.id === id);
      const misses = c?.misses || {};
      const out = { onTrack: 0, atRisk: 0, outOfReach: 0 };
      // misses: { [trackId]: [number of final misses per person] }; maxMissed read through the draft
      for (const [trackId, list] of Object.entries(misses)) {
        const max = draft.maxMissedFor(trackId);
        for (const m of list) {
          if (m > max) out.outOfReach++;
          else if (m === max && max > 0) out.atRisk++;
          else out.onTrack++;
        }
      }
      return out;
    },
  };
}

// load: for the tests only, hands in the Firebase modules (auth, db, F, Fn) instead of loading them from the CDN
export function liveStore({ firebase: load = null } = {}) {
  let fb;
  const firebase = async () => {
    if (fb) return fb;
    if (load) return (fb = await load());
    const auth = await import(/* @vite-ignore */ `${location.origin}/firebase/firebase-auth.js`);
    const [F, Fn] = await Promise.all([import(/* @vite-ignore */ `${auth.SDK}/firebase-firestore.js`), import(/* @vite-ignore */ `${auth.SDK}/firebase-functions.js`)]);
    fb = { ...auth, F, Fn };
    return fb;
  };
  const call = async (data, name = CALLABLE) => {
    const { app, Fn } = await firebase();
    try {
      return (await Fn.httpsCallable(Fn.getFunctions(app, REGION), name)(data)).data;
    } catch (e) {
      if (e?.code === 'functions/not-found' || e?.code === 'functions/unavailable') {
        const err = new Error('This part is not switched on yet. Ask an admin.');
        err.code = 'not-deployed';
        throw err;
      }
      throw e;
    }
  };
  const user = async () => {
    const { auth } = await firebase();
    if (auth.currentUser) return auth.currentUser;
    return new Promise((resolve) => {
      const off = auth.onAuthStateChanged((u) => {
        off();
        resolve(u);
      });
    });
  };
  let actor = null;
  return {
    mode: 'live',
    async load() {
      const { db, F } = await firebase();
      const u = await user();
      if (!u) {
        const e = new Error('Sign in to see this page.');
        e.code = 'signed-out';
        throw e;
      }
      const token = await u.getIdTokenResult();
      const staff = await F.getDoc(F.doc(db, 'staff', u.uid)).catch(() => null);
      const s = staff?.exists() ? staff.data() : {};
      const admin = token.claims.admin === true || s.role === 'admin';
      const powers = s.role === 'operator' ? s.powers || {} : {};
      actor = { uid: u.uid, admin, powersByCohort: powers, allPowers: powers['*'] || [] };
      const snap = await F.getDocs(F.collection(db, 'cohorts'));
      const cohorts = snap.docs.map((d) => ({ ...d.data(), id: d.id }));
      // the team's test addresses are server only (cohortPrivate): read them through the callable, for the cohorts this
      // person may change. One that cannot be read just shows none.
      await Promise.all(cohorts.filter((c) => c.status !== 'Closed' && c.status !== 'Archived').map(async (c) => {
        try {
          const r = await call({ op: 'testRead', id: c.id });
          if (Array.isArray(r?.testRecipients) && r.testRecipients.length) c.testRecipients = r.testRecipients;
        } catch (e) {
          if (e?.code !== 'functions/permission-denied' && e?.code !== 'not-deployed') console.warn('[COHORT SETUP] testRead', c.id, e?.code || e);
        }
      }));
      // the org record settings/org holds the home zone (LOGIC 1.1 object 1), read through orgSettings (G1)
      const org = await call({}, ORG_CALLABLE).catch((e) => {
        console.warn('[COHORT SETUP] orgSettings', e?.code || e);
        return {};
      });
      return { org: orgFrom(org), actor, cohorts };
    },
    async create(id, record) {
      if (!actor?.admin) return call({ op: 'create', id, record });
      const { db, F } = await firebase();
      const ref = F.doc(db, 'cohorts', id);
      // never overwrite an existing cohort
      await F.runTransaction(db, async (tx) => {
        if ((await tx.get(ref)).exists()) throw new Error('A cohort with that id exists.');
        tx.set(ref, { ...record, createdAt: F.serverTimestamp(), updatedAt: F.serverTimestamp() });
      });
      return { id };
    },
    async save(id, patch, meta = {}) {
      if (!actor?.admin || meta.recomputePast) return call({ op: 'save', id, patch, reason: meta.reason || '', recomputePast: meta.recomputePast === true });
      const { db, F } = await firebase();
      const data = { updatedAt: F.serverTimestamp() };
      for (const [k, v] of Object.entries(patch)) data[k] = v === null ? F.deleteField() : v;
      await F.updateDoc(F.doc(db, 'cohorts', id), data);
      return { ok: true };
    },
    // G18: test mode, team addresses and dry runs. admin-api.js save takes only the config fields, so these go through
    // their own op (INTEGRATION-G18.md). Always the callable, for an admin too: it runs the checks (Go live admin only,
    // the addresses, the shapes) and writes the testMode.change event. No direct write fallback (REVIEW-CODE-3 M2):
    // until the op is deployed the save says so and nothing changes.
    async saveTest(id, patch, meta = {}) {
      return call({ op: 'testMode', id, patch, reason: meta.reason || '' });
    },
    async preview(id, draft) {
      try {
        return await call({ op: 'preview', id, record: draft.record });
      } catch (e) {
        if (e.code === 'not-deployed') return null;
        throw e;
      }
    },
  };
}

// The actor as the logic module reads it, for one cohort (powers in that cohort plus the all-cohorts grant)
export function actorFor(actor, cohortId) {
  if (!actor) return null;
  if (actor.powers && !actor.powersByCohort) return actor;
  const by = actor.powersByCohort || {};
  return { uid: actor.uid, admin: actor.admin === true, powers: [...new Set([...(by[cohortId] || []), ...(by['*'] || [])])], allPowers: actor.allPowers || by['*'] || [] };
}
