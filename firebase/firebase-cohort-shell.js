// AI Safety India admin v2 (release 2.11, task G2): the live data behind the admin shell (src/astro/admin-v2/shell.js,
// "THE SOURCE") and the one helper the admin v2 pages use to call the cohort callables.
//
// Reuses the app, auth and db that firebase-auth.js initialises, the same SDK version from gstatic, and the one access
// check every admin page uses (firebase-team.js whoAmI). Firebase loads only when shellSource() or call() first needs
// it, so node --test imports this file with fakes and nothing talks to Firebase.
//
//   shellSource()            -> { load(), badges(cohortId), signOut() }   what src/astro/layouts/AdminV2.astro imports
//     load()   { org: { homeZone, name }, me: { uid, name, email, role, allCohorts?, cohortIds?, powers?, tz, facilitates },
//               cohorts: [cohorts/{id} with id, anchors as milliseconds, counts: { applications?, people? }] }
//               me.role is 'admin' | 'operator' | null (null: the shell shows "You need team access")
//     badges(cohortId)  { today?, people?, groups?, sessions?: { n, urgent? } }   counts only, never names
//     signOut()         AUTH.signOut (clears the form drafts too)
//   call(name, data, { timeout })  -> the callable's data, in asia-south1; errors carry a plain message and a code:
//                                    not-deployed | offline | signed-out | no-power | the server's own code
//   whenShell(doc, win)      -> Promise of window.aisinShell once the shell is ready
//
// Who is who (firestore.rules is the source of truth, COHORT SYSTEM v2 block):
//   admin     claims, the owners, or staff/{uid} role 'admin' (whoAmI). Sees every cohort. The owners (whoAmI source
//             'owner') hold allCohorts and read as "Owner"; other admins get cohortIds = every cohort (the rules give
//             them all of it today; roleGrants with cohortIds come later, LOGIC 1.1 object 3).
//   operator  staff/{uid} {role 'operator', powers: {<cohortId or '*'>: [power, ...]}, tz?}, written only by the server
//             (T10). A cohort shows only while its accessEndsAt has not passed (rules teamOpen), and only when a power
//             names it or '*' holds one. Powers outside OPERATOR.powers are dropped.
//   Needs a verified email, as the rules read it.
// Every read is one the rules allow for that person; a read that fails leaves its count out, it never breaks the page.
//
// Home zone (LOGIC 1.1 object 1): settings/org.homeZone (admins can read it), else a cohort's homeZone, else
// DEFAULT_HOME_ZONE. Times are shown through shared/time.js by the shell and the pages, never here.

import { OPERATOR } from '../shared/schemas/cohort-limits.js';

export const REGION = 'asia-south1';
// AISIN's home zone (LOGIC 1.1 "Home zone"), used only while no org record is readable (operators cannot read settings/)
export const DEFAULT_HOME_ZONE = 'Asia/Kolkata';
export const CALL_TIMEOUT = 60000;

const CLOSED_STATUSES = ['Closed', 'Archived'];
// a request of these states waits for the team (LOGIC 2.9); a session 'Unconfirmed' has no check-in (LOGIC 2.7)
const WAITING_REQUEST = ['Submitted', 'WaitingForTeam'];
const NO_CHECKIN = 'Unconfirmed';
// the cohort statuses whose line counts applications, and those that count people (shell.js cohortLine)
const COUNT_APPS = ['Applications open', 'Reviewing'];
const COUNT_PEOPLE = ['Onboarding', 'Running', 'Closing'];

const err = (code, message, cause) => { const e = new Error(message || code); e.code = code; if (cause) e.cause = cause; return e; };
const isZone = z => { if (typeof z !== 'string' || !z) return false; try { new Intl.DateTimeFormat('en-US', { timeZone: z }); return true; } catch { return false; } };
const browserZone = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || null; } catch { return null; } };

// ---------- pure parts (tested in test/cohort-shell-live.test.mjs) ----------

// A Firestore Timestamp (or its plain {seconds, nanoseconds} form) as milliseconds; anything else unchanged.
export function toMs(v) {
  if (v && typeof v.toMillis === 'function') return v.toMillis();
  if (v && typeof v === 'object' && Number.isFinite(v.seconds) && Number.isFinite(v.nanoseconds)
      && Object.keys(v).length === 2) return v.seconds * 1000 + Math.floor(v.nanoseconds / 1e6);
  return v;
}

// cohorts/{id} as the shell reads it: the id, and every top-level Timestamp (openAt, firstWeekStart ...) as milliseconds,
// so shared/time.js toInstant() takes it. The record's own counts are never trusted; load() fills them.
export function plainCohort(id, data) {
  const out = {};
  for (const [k, v] of Object.entries(data || {})) if (k !== 'counts') out[k] = toMs(v);
  out.id = id;
  out.counts = {};
  return out;
}

// The operator's powers, cleaned: only known powers, only cohort ids or '*', no empty lists.
export function cleanPowers(powers) {
  const out = {};
  if (!powers || typeof powers !== 'object') return out;
  for (const [scope, list] of Object.entries(powers)) {
    if (!Array.isArray(list)) continue;
    const kept = [...new Set(list.filter(p => OPERATOR.powers.includes(p)))];
    if (kept.length) out[scope] = kept;
  }
  return out;
}

// The rules' teamOpen(c): no accessEndsAt, or now before it.
export const accessOpen = (c, now) => { const end = toMs(c?.accessEndsAt); return end == null || !Number.isFinite(end) || now < end; };

// The signed-in person as the shell reads it.
//   who    whoAmI() from firebase-team.js { uid, name, email, verified, role, source } (or null)
//   staff  staff/{uid} data (or null); cohorts: plainCohort records
export function buildMe(who, staff, cohorts, { tz } = {}) {
  if (!who) return null;
  const s = staff || {};
  const base = { uid: who.uid, name: who.name || s.name || String(who.email || '').split('@')[0] || '', email: who.email || '',
                 tz: isZone(s.tz) ? s.tz : isZone(tz) ? tz : null, facilitates: false };
  if (!who.verified) return { ...base, role: null };
  if (who.role === 'admin') {
    return who.source === 'owner' ? { ...base, role: 'admin', allCohorts: true }
      : { ...base, role: 'admin', allCohorts: false, cohortIds: (cohorts || []).map(c => c.id) };
  }
  if (s.role === OPERATOR.role) return { ...base, role: 'operator', powers: cleanPowers(s.powers) };
  return { ...base, role: null };
}

// The powers a person holds in a cohort: the same answer as shell.js powersFor() (the test checks both agree).
export function powersIn(me, cohortId) {
  if (!me) return [];
  if (me.role === 'admin') return me.allCohorts || (me.cohortIds || []).includes(cohortId) ? [...OPERATOR.powers] : [];
  if (me.role !== OPERATOR.role) return [];
  const p = me.powers || {};
  return [...new Set([...(cohortId ? p[cohortId] || [] : []), ...(p[OPERATOR.allCohorts] || [])])];
}

// The cohorts a person may see in the switcher: an admin every one; an operator those a grant reaches, while open.
export function visibleCohorts(me, cohorts, now) {
  const list = cohorts || [];
  if (!me || !me.role) return [];
  if (me.role === 'admin') return me.allCohorts ? [...list] : list.filter(c => (me.cohortIds || []).includes(c.id));
  const p = me.powers || {};
  const everywhere = (p[OPERATOR.allCohorts] || []).length > 0;
  return list.filter(c => (everywhere || (p[c.id] || []).length > 0) && accessOpen(c, now));
}

// The counts one cohort's line needs, and the reads that give them: [{ key, coll, where: [[field, op, value]] }].
// Applications: staff only (rules isStaff), so admins. People: members, with people or groups.
export function countPlan(me, cohort) {
  const held = powersIn(me, cohort.id);
  const plan = [];
  if (COUNT_APPS.includes(cohort.status) && me.role === 'admin') {
    plan.push({ key: 'applications', coll: 'applications', where: [['cohortId', '==', cohort.id]] });
  }
  if (COUNT_PEOPLE.includes(cohort.status) && held.some(p => p === 'people' || p === 'groups')) {
    plan.push({ key: 'people', coll: 'members', where: [['cohortId', '==', cohort.id], ['role', '==', 'participant']] });
  }
  return plan;
}

// The sidebar counts for one cohort, as reads: only work that waits, and only what the person may read.
export function badgePlan(me, cohortId) {
  const held = powersIn(me, cohortId);
  const may = (...ps) => ps.some(p => held.includes(p));
  const plan = [];
  if (may('people', 'groups')) plan.push({ key: 'people', coll: 'members', where: [['cohortId', '==', cohortId], ['role', '==', 'participant']] });
  if (may('groups')) plan.push({ key: 'groups', coll: 'requests', where: [['cohortId', '==', cohortId], ['status', 'in', WAITING_REQUEST]] });
  if (may('sessions', 'attendance')) plan.push({ key: 'sessions', coll: 'sessions', where: [['cohortId', '==', cohortId], ['status', '==', NO_CHECKIN]] });
  // not a direct read: the rules let only admins list approvals, so the count comes through the listApprovals callable
  if (may('approve')) plan.push({ key: 'approvals', call: 'listApprovals', data: { cohortId, states: ['Waiting'] } });
  return plan;
}

// counts { people, groups, sessions, approvals } (a missing one could not be read) -> the shell's badges.
// Today counts what needs you: the Waiting approvals when readable, else the urgent counts below it added up.
export function badgesFrom(counts) {
  const n = k => (Number.isFinite(counts[k]) ? counts[k] : null);
  const out = {};
  if (n('people')) out.people = { n: n('people') };
  if (n('groups')) out.groups = { n: n('groups'), urgent: true };
  if (n('sessions')) out.sessions = { n: n('sessions'), urgent: true };
  const today = n('approvals') != null ? n('approvals') : (n('groups') || 0) + (n('sessions') || 0);
  if (today > 0) out.today = { n: today, urgent: true };
  return out;
}

// The home zone: the org record, then the first cohort that names one, then AISIN's.
export function homeZoneFrom(org, cohorts) {
  if (isZone(org?.homeZone)) return org.homeZone;
  const c = (cohorts || []).find(x => isZone(x.homeZone));
  return c ? c.homeZone : DEFAULT_HOME_ZONE;
}

// A callable's error, in plain words, with a code the pages can branch on.
export function callError(e, name) {
  const code = String(e?.code || '').replace(/^functions\//, '');
  if (code === 'not-found') return err('not-deployed', `This needs the ${name} function on the server, which is not deployed yet.`, e);
  if (code === 'unavailable' || code === 'deadline-exceeded') return err('offline', 'The server did not answer. Check the connection and try again.', e);
  if (code === 'unauthenticated') return err('signed-out', 'Sign in again to do this.', e);
  if (code === 'permission-denied') return err('no-power', e?.message && !/^permission/i.test(e.message) ? e.message : 'Your team access does not cover this.', e);
  return err(code || 'unknown', e?.message || 'Something went wrong. Try again in a minute.', e);
}

// call(name, data, opts) over a loader that resolves to { app, Fn } (the SDK's functions module). One functions
// instance per page; on localhost with ?emulator=1 it talks to the functions emulator, as firebase-auth.js does.
export function makeCall(loadFirebase, { region = REGION, timeout = CALL_TIMEOUT } = {}) {
  let fns = null;
  return async (name, data = {}, opts = {}) => {
    const fb = await loadFirebase();
    if (!fns) {
      fns = fb.Fn.getFunctions(fb.app, region || 'asia-south1');
      if (fb.EMULATOR && fb.Fn.connectFunctionsEmulator) fb.Fn.connectFunctionsEmulator(fns, '127.0.0.1', 5001);
    }
    try { return (await fb.Fn.httpsCallable(fns, name, { timeout: opts.timeout ?? timeout })(data)).data; }
    catch (e) { throw callError(e, name); }
  };
}

// The shell's source over a store (the Firestore one below, or a fake in the tests):
//   store.user()          the signed-in user, once auth has settled, or null
//   store.whoAmI()        firebase-team.js whoAmI()
//   store.staff(uid)      staff/{uid} data or null
//   store.org()           settings/org data or null (admins only)
//   store.cohorts()       [{ id, data }]
//   store.count(coll, where)  a number (a count query)
//   store.waiting({ cohortId, states })  the Waiting approvals this person may decide (the listApprovals callable)
//   store.facilitates(uid)    true when a member record with role facilitator is mine
//   store.signOut()
//   now()                 milliseconds
export function createShellSource(store, { now = () => Date.now(), tz = browserZone() } = {}) {
  let me = null;
  const quiet = async (fn, fallback) => { try { const v = await fn(); return v ?? fallback; } catch (e) { console.warn('[SHELL]', e?.code || e?.message || e); return fallback; } };
  const counts = async plan => {
    const out = {};
    await Promise.all(plan.map(async r => { const v = await quiet(() => (r.call ? store.waiting(r.data) : store.count(r.coll, r.where)), null); if (Number.isFinite(v)) out[r.key] = v; }));
    return out;
  };
  return {
    async load() {
      const user = await store.user();
      if (!user) { me = null; return { org: { homeZone: DEFAULT_HOME_ZONE }, me: null, cohorts: [] }; }
      const who = await store.whoAmI();
      const staff = who?.verified && who.role !== 'admin' ? await quiet(() => store.staff(who.uid), null) : null;
      const team = who?.verified && (who.role === 'admin' || staff?.role === OPERATOR.role);
      // the cohort list is the one read that must work for the team; for anyone else nothing more is read
      const all = team ? (await store.cohorts()).map(({ id, data }) => plainCohort(id, data)) : [];
      me = buildMe(who, staff, all, { tz });
      if (!me?.role) return { org: { homeZone: homeZoneFrom(null, all) }, me, cohorts: [] };
      const t = now();
      const cohorts = visibleCohorts(me, all, t);
      // 2.12 (load speed): the org record, the facilitator check and every cohort's counts are read at the same time
      const [org, facilitates] = await Promise.all([
        me.role === 'admin' ? quiet(() => store.org(), null) : null,
        quiet(() => store.facilitates(me.uid), false),
        ...cohorts.filter(c => !CLOSED_STATUSES.includes(c.status)).map(async c => { c.counts = await counts(countPlan(me, c)); }),
      ]);
      me.facilitates = facilitates === true;
      return { org: { homeZone: homeZoneFrom(org, cohorts), name: org?.name || '' }, me, cohorts };
    },
    // 2.12: the shell painted from the tab cache (shellSource below): badges() answers for that person until the
    // fresh load() replaces it. Only a team member's own record from this tab's cache, for the signed-in uid.
    prime(data) { if (!me && data?.me?.role) me = data.me; },
    async badges(cohortId) {
      if (!me?.role || !cohortId) return {};
      return badgesFrom(await counts(badgePlan(me, cohortId)));
    },
    async signOut() { me = null; return store.signOut(); },
  };
}

// ---------- Firebase (browser only) ----------

let fbPromise = null;
// firebase-auth.js and firebase-team.js beside this file, and the Firestore and Functions SDKs at the version they name
export function loadFirebase() {
  if (!fbPromise) {
    fbPromise = (async () => {
      // auth and team are asked for together (team imports auth too), so team.js is not a second step after the SDK;
      // the layouts modulepreload all of these, so most are in the browser before this runs (2.12, load speed)
      const [A, team] = await Promise.all([import('./firebase-auth.js'), import('./firebase-team.js')]);
      const [F, Fn] = await Promise.all([import(`${A.SDK}/firebase-firestore.js`), import(`${A.SDK}/firebase-functions.js`)]);
      return { app: A.app, auth: A.auth, db: A.db, SDK: A.SDK, EMULATOR: A.EMULATOR, AUTH: A.AUTH, team, F, Fn };
    })();
    fbPromise.catch(() => { fbPromise = null; });   // a failed load (offline) is tried again next time
  }
  return fbPromise;
}

// The store over the Firestore web SDK. fb: { auth, db, AUTH, team, F } (loadFirebase(), or a fake). Reads only.
export function firestoreShellStore(fb) {
  const callFor = f => (f.call || makeCall(async () => f));
  const { collection, doc, getDoc, getDocs, getCountFromServer, query, where, limit } = fb.F;
  return {
    async user() { await fb.auth.authStateReady?.(); return fb.auth.currentUser || null; },
    whoAmI: () => fb.team.whoAmI(),
    async staff(uid) { const d = await getDoc(doc(fb.db, 'staff', uid)); return d.exists() ? d.data() : null; },
    async org() { const d = await getDoc(doc(fb.db, 'settings', 'org')); return d.exists() ? d.data() : null; },
    async cohorts() { return (await getDocs(collection(fb.db, 'cohorts'))).docs.map(d => ({ id: d.id, data: d.data({ serverTimestamps: 'estimate' }) })); },
    async count(coll, filters) {
      const q = query(collection(fb.db, coll), ...filters.map(([f, op, v]) => where(f, op, v)));
      return (await getCountFromServer(q)).data().count;
    },
    // the Waiting items this person may decide, counted from the listApprovals callable (an operator never lists approvals)
    async waiting(data) {
      const r = await callFor(fb)('listApprovals', data);
      return (r?.items || []).filter(i => i.state === 'Waiting').length;
    },
    async facilitates(uid) {
      const q = query(collection(fb.db, 'members'), where('uid', '==', uid), where('role', '==', 'facilitator'), limit(1));
      return !(await getDocs(q)).empty;
    },
    signOut: () => fb.AUTH.signOut(),
  };
}

// The shell's answer kept in the tab cache (/cohort/cache.js) between admin pages, so the sidebar, switcher and top
// bar paint at once on the next page while the fresh answer loads. Only a team member's answer, for the signed-in uid.
export const SHELL_CACHE_KEY = 'admin-v2:shell';
// A fresh answer that a later load() may reuse instead of reading everything again (the refresh below)
const FRESH_REUSE_MS = 10000;
const same = (a, b) => { try { return JSON.stringify(a) === JSON.stringify(b); } catch { return false; } };

// shellSource over an inner source with the tab cache in front (tested with fakes in test/load-speed.test.mjs).
//   inner   createShellSource(...)            uidOf()  the signed-in uid once auth has settled, or null
//   cache   /cohort/cache.js (or null)        win      for the events and the reload
// The first load() paints the cached answer when there is one for this uid, and reads the fresh one in the
// background: kept for the next page; when it differs, the shell is told to read again ('admin:cohort-created', which
// the shell answers with a load(), served from that fresh answer); when the person lost team access or is someone
// else, the page reloads (the cache was already replaced, so it opens on the fresh answer).
export function cachedShellSource(getInner, { uidOf, cache, win = globalThis.window, now = () => Date.now() } = {}) {
  let first = true;
  let fresh = null; // { at, data } from the background read
  const keep = (uid, d) => { if (cache && uid && d?.me?.uid === uid && d.me.role) cache.write(SHELL_CACHE_KEY, uid, d); };
  return {
    async load() {
      const inner = await getInner();
      const uid = await (uidOf ? uidOf().catch(() => null) : null);
      if (first) {
        first = false;
        const hit = cache && uid ? cache.read(SHELL_CACHE_KEY, uid) : null;
        if (hit && hit.data?.me?.uid === uid && hit.data.me.role) {
          inner.prime?.(hit.data);
          inner.load().then((d) => {
            if (d?.me?.uid === uid && d.me.role) keep(uid, d); else cache.forget?.();
            if (same(d, hit.data)) return;
            fresh = { at: now(), data: d };
            if (d?.me?.uid !== uid || d?.me?.role !== hit.data.me.role) { win?.location?.reload?.(); return; }
            win?.dispatchEvent?.(new win.CustomEvent('admin:cohort-created', { detail: { refresh: true } }));
          }).catch(() => { /* the cached answer stays; the next page reads again */ });
          return hit.data;
        }
      }
      if (fresh && now() - fresh.at < FRESH_REUSE_MS) { const d = fresh.data; fresh = null; return d; }
      const d = await inner.load();
      keep(uid, d);
      return d;
    },
    async badges(cohortId) { return (await getInner()).badges(cohortId); },
    async signOut() { cache?.forget?.(); return (await getInner()).signOut(); },
  };
}

// What AdminV2.astro calls. Firebase loads on the first load(); a store that cannot load makes load() reject, and the
// shell shows "Something went wrong" with Try again.
export function shellSource() {
  let inner = null;
  const ready = async () => inner || (inner = createShellSource(firestoreShellStore(await loadFirebase())));
  const uidOf = async () => { const fb = await loadFirebase(); await fb.auth.authStateReady?.(); return fb.auth.currentUser?.uid || null; };
  let wrapped = null;
  const get = () => wrapped || (wrapped = import(new URL('../cohort/cache.js', import.meta.url).href).catch(() => null)
    .then((cache) => cachedShellSource(ready, { uidOf, cache })));
  return {
    async load() { return (await get()).load(); },
    async badges(cohortId) { return (await get()).badges(cohortId); },
    async signOut() { return (await get()).signOut(); },
  };
}

// The callable helper every admin v2 page uses:  import { call } from '/firebase/firebase-cohort-shell.js';
//   const board = await call('cohortGroupsBoard', { cohortId });
export const call = makeCall(loadFirebase);

// window.aisinShell once the shell has loaded (the page may run before or after v2:ready)
export function whenShell(d = globalThis.document, w = globalThis.window) {
  if (w?.aisinShell) return Promise.resolve(w.aisinShell);
  return new Promise(resolve => d.addEventListener('v2:ready', () => resolve(w.aisinShell), { once: true }));
}
