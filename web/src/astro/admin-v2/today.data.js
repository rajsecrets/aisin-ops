// Admin Today (task T08): where the page's records come from. Two parts:
//
//   loadToday(store, { showIn, selectedCohortId, routes })  -> the input of buildToday (today.model.js)
//     Asks the store only for what the viewer may read (LOGIC 4.1 and the COHORT SYSTEM v2 rules), so an operator
//     never triggers a permission error: sessions with sessions | attendance | groups, members with people | groups,
//     requests per kind's power, events with auditRead, approvals with approve. A piece that fails is left empty and
//     reported in input.problems; only the cohort list is required.
//
//   firestoreStore({ db, fs, uid, me, names, serverNow })  -> a store over the Firestore web SDK
//     fs is the SDK's firestore module (collection, query, where, orderBy, limit, getDocs, getDoc, doc, Timestamp),
//     passed in so this file never imports Firebase and tests run on a fake. Reads only; every write is the server's.
//
// The store interface (all may return a value or a promise):
//   serverNow() viewer() org() cohorts() sessions(cohortId, fromMs, toMs) groups(cohortId) members(cohortId)
//   requests(cohortId, kinds) approvals(cohortId) events(cohortId, sinceMs) stats(cohortId) people(uids)

import { REQUEST } from '../../../../shared/schemas/cohort-limits.js';
import { can, toMs, visibleCohorts } from './today.model.js';

const DAY = 24 * 60 * 60 * 1000;
// how far back the page reads: the event log for 8 days (the strip counts today; "we emailed once" looks back a week)
// and sessions from 8 days back (a Not held or a missing check-in of last week) to 8 days on
export const LOOKBACK_DAYS = 8;

async function safe(problems, what, fn, fallback) {
  try {
    const v = await fn();
    return v ?? fallback;
  } catch (e) {
    problems.push({ what, code: e?.code || e?.message || String(e) });
    return fallback;
  }
}

export async function loadToday(store, { showIn = 'home', selectedCohortId, routes } = {}) {
  const problems = [];
  const now = toMs(await safe(problems, 'serverNow', () => store.serverNow?.(), null)) ?? Date.now();
  const viewer = await store.viewer();
  const org = await safe(problems, 'org', () => store.org?.(), {});
  const all = await store.cohorts();
  const cohorts = visibleCohorts(viewer, all);
  const data = {};
  const uids = new Set();

  await Promise.all(
    cohorts.map(async (c) => {
      const may = (...powers) => powers.some((p) => can(viewer, c.id, p));
      const kinds = REQUEST.kinds.filter((k) => may(REQUEST.power[k]));
      const [sessions, groups, members, requests, approvals, events, stats] = await Promise.all([
        may('sessions', 'attendance', 'groups') ? safe(problems, `sessions:${c.id}`, () => store.sessions(c.id, now - LOOKBACK_DAYS * DAY, now + LOOKBACK_DAYS * DAY), []) : [],
        may('groups', 'sessions', 'people') ? safe(problems, `groups:${c.id}`, () => store.groups(c.id), []) : [],
        may('people', 'groups') ? safe(problems, `members:${c.id}`, () => store.members(c.id), []) : [],
        kinds.length ? safe(problems, `requests:${c.id}`, () => store.requests(c.id, kinds), []) : [],
        may('approve') ? safe(problems, `approvals:${c.id}`, () => store.approvals?.(c.id), []) : [],
        may('auditRead') ? safe(problems, `events:${c.id}`, () => store.events(c.id, now - LOOKBACK_DAYS * DAY), []) : [],
        may('people', 'groups', 'reports', 'attendance') ? safe(problems, `stats:${c.id}`, () => store.stats?.(c.id), null) : null,
      ]);
      for (const g of groups) for (const u of [...(g.facilitatorUids || [])]) uids.add(u);
      for (const s of sessions) {
        if (s.checkIn?.by) uids.add(s.checkIn.by);
        for (const u of s.substituteUids || []) uids.add(u);
      }
      for (const m of members) if (m.status === 'RemovalPending' || m.status === 'OutOfReach') uids.add(m.uid);
      for (const r of requests) uids.add(r.requesterUid);
      for (const e of events) if (e.type === 'session.move' && e.actorUid !== 'system') uids.add(e.actorUid);
      for (const a of approvals) if (a.contactUid) uids.add(a.contactUid);
      data[c.id] = { sessions, groups, members, requests, approvals, events, stats: stats || undefined };
    }),
  );

  uids.delete(undefined);
  const people = uids.size ? await safe(problems, 'people', () => store.people?.([...uids]), {}) : {};
  return {
    now,
    viewer,
    org,
    showIn,
    selectedCohortId: selectedCohortId || cohorts.find((c) => c.status === 'Running')?.id,
    cohorts: all,
    data,
    people,
    eventsReadable: true,
    routes,
    problems,
  };
}

// ---------- Firestore ----------

const plain = (snap) => ({ id: snap.id, ...snap.data() });

// listApprovals and orgSettings: G1 admin-api.js callables (call(name, data) -> data). Approvals go through
// listApprovals for everyone (the rules let only admins list approvals; INTEGRATION-ALL C18, RULES-ATTACK R2); the org
// through orgSettings (settings/org, C12), with the direct read as the fallback when no callable is given.
export function firestoreStore({ db, fs, me, names, serverNow, listApprovals, orgSettings }) {
  const { collection, query, where, orderBy, limit, getDocs, getDoc, doc, Timestamp } = fs;
  const list = async (q) => (await getDocs(q)).docs.map(plain);
  const ts = (ms) => (Timestamp?.fromMillis ? Timestamp.fromMillis(ms) : new Date(ms));
  return {
    serverNow: () => (serverNow ? serverNow() : null),
    async viewer() {
      // me: firebase-team.js whoAmI() ({ uid, name, role }); an operator's powers live on staff/{uid} (server written)
      if (me.role === 'admin') return { ...me };
      const staff = await getDoc(doc(db, 'staff', me.uid));
      const d = staff.exists() ? staff.data() : {};
      return { ...me, role: d.role === 'operator' ? 'operator' : me.role, powers: d.powers || {}, zone: me.zone || d.tz };
    },
    async org() {
      if (orgSettings) return (await orgSettings()) || {};
      const snap = await getDoc(doc(db, 'settings', 'org'));
      return snap.exists() ? snap.data() : {};
    },
    cohorts: () => list(query(collection(db, 'cohorts'))),
    sessions: (cohortId, from, to) =>
      list(query(collection(db, 'sessions'), where('cohortId', '==', cohortId), where('startsAt', '>=', ts(from)), where('startsAt', '<', ts(to)), orderBy('startsAt'))),
    groups: (cohortId) => list(query(collection(db, 'groups'), where('cohortId', '==', cohortId))),
    members: (cohortId) => list(query(collection(db, 'members'), where('cohortId', '==', cohortId))),
    requests: (cohortId, kinds) => list(query(collection(db, 'requests'), where('cohortId', '==', cohortId), where('kind', 'in', kinds.slice(0, 30)))),
    // only through the listApprovals callable: the rules let admins alone list approvals, and the callable drops the
    // admin only kinds for an operator
    async approvals(cohortId) {
      if (!listApprovals) throw new Error('listApprovals is not wired');
      return ((await listApprovals({ cohortId, states: ['Waiting', 'NotNow'] }))?.items || []).map((a) => ({ ...a, cohortId, version: a.rev ?? a.version ?? null }));
    },
    events: (cohortId, since) => list(query(collection(db, 'events'), where('cohortId', '==', cohortId), where('at', '>=', ts(since)), orderBy('at', 'desc'), limit(2000))),
    async stats(cohortId) {
      const snap = await getDoc(doc(db, 'cohortStats', cohortId));
      return snap.exists() ? snap.data() : null;
    },
    people: (uids) => (names ? names(uids) : {}),
  };
}
