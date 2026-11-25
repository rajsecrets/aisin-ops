// Admin People and Attendance (task T30): the server side. Two callables, read only (every change goes through the
// callables of the tasks that own it: corrections T24, moves and next cohort T26):
//
//   listPeople(auth, { cohortId, tab, filter?, trackId?, view?, q?, cursor?, limit? })
//     one page of participants or facilitators, with the onboarding checklist, the session strip and the certificate
//     column (slides 37 and 38). Paged by document id (cursor = the last id), never the whole cohort. Counts for the
//     tabs and chips come from count() aggregations on the first page only (one read per 1,000 documents).
//     q: an email (exact) or a name prefix, searched in users/ and kept to this cohort's members.
//   personStory(auth, { cohortId, uid, cursor? })
//     one person in one cohort: every session with how it was counted (feedback sent and when, or missed, or open),
//     onboarding steps, and their timeline from the event log (slide 39), paged.
//
// No imports except the pure rules beside it, so the coordinator can move both files into firebase/functions as they
// are (INTEGRATION-T30.md). Everything else comes in deps:
//   db            the Admin SDK Firestore (or people.fakedb.js): collection/where/orderBy/startAfter/limit/count/get,
//                 doc(path).get(), getAll(...refs)
//   documentId    () => FieldPath.documentId()
//   actorFor      async (auth, cohortId) => { uid, admin: bool, powers: [power] }  (the caller's powers in that cohort,
//                 2-step and accessEndsAt already applied, LOGIC 4.2 has(); decisions.js actorFor fits). Throws when
//                 the caller is not on the team.
//   getSetting    shared/settings.js getSetting
//   personTimeline  firebase/functions/src/cohort/events.js personTimeline (T02)
//   org           { homeZone }
//   now           () => server ms
//
// Who may read (LOGIC 4.1, 4.3): the lists and the story with any of people, groups or attendance (the rules open
// members/ to people and groups; attendance holders see who sent a form and when, never the answer). Email
// addresses only with people. Answer text is never read into a response: only receivedAt and void.

import { cellFor, FILTERS, initials, instancesByGroup, isEmailQuery, nameVariants, pageSize, planFor, summarize, toMs, VIEWS } from './people.logic.js';

export const READ_POWERS = Object.freeze(['people', 'groups', 'attendance']);
// Owner answer 1 (3 Nov 2026): People and a person's timeline are off for every operator until an admin switches this
// power on for them in the cohort. An admin never needs it.
export const VIEW_POWER = 'peopleView';
const ID = /^[A-Za-z0-9_-]{1,100}$/;
const UID = /^[A-Za-z0-9_-]{1,128}$/;
const CURSOR = /^[A-Za-z0-9_-]{1,230}$/;
const IN_MAX = 30;
const SEARCH_MAX = 50;

export class PeopleError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code; // an HttpsError code
  }
}
const fail = (code, message) => {
  throw new PeopleError(code, message);
};

const chunks = (list, n) => Array.from({ length: Math.ceil(list.length / n) }, (_, i) => list.slice(i * n, i * n + n));
const uniq = (a) => [...new Set(a.filter(Boolean))];
const pick = (m, keys) => {
  if (!m || typeof m !== 'object') return null;
  const out = {};
  for (const k of keys) if (m[k] !== undefined && (typeof m[k] !== 'object' || m[k] === null)) out[k] = m[k];
  return out;
};

export function makePeopleApi(deps) {
  const { db } = deps;
  const may = (actor, ...powers) => actor.admin || powers.some((p) => actor.powers?.includes(p));

  async function open(auth, cohortId) {
    if (!auth?.uid) fail('unauthenticated', 'Sign in first.');
    if (typeof cohortId !== 'string' || !ID.test(cohortId)) fail('invalid-argument', 'Choose a cohort.');
    const actor = await deps.actorFor(auth, cohortId);
    if (!actor || !(actor.admin || actor.powers?.includes(VIEW_POWER))) fail('permission-denied', 'Ask an admin for People access.');
    const snap = await db.doc(`cohorts/${cohortId}`).get();
    if (!snap.exists) fail('not-found', 'That cohort does not exist.');
    const cohort = { id: cohortId, ...snap.data() };
    const setting = (trackId, key, fallback) => {
      try {
        return deps.getSetting(cohort, trackId, key, deps.org) ?? fallback;
      } catch {
        return fallback;
      }
    };
    const tracks = (Array.isArray(cohort.tracks) ? cohort.tracks : []).filter((t) => t && t.active !== false).map((t) => ({ id: t.id, name: t.name, sessionCount: setting(t.id, 'sessionCount', 6) }));
    return { actor, cohort, setting, tracks };
  }

  const getAll = async (paths) => (paths.length ? db.getAll(...paths.map((p) => db.doc(p))) : []);
  const byId = async (coll, ids) => {
    const out = {};
    for (const s of await getAll(uniq(ids).map((id) => `${coll}/${id}`))) if (s.exists) out[s.id] = s.data();
    return out;
  };

  // ---------- the member page ----------

  function baseQuery(cohortId, plan) {
    let q = db.collection('members').where('cohortId', '==', cohortId).where('role', '==', plan.role);
    if (plan.status) q = plan.status.length === 1 ? q.where('status', '==', plan.status[0]) : q.where('status', 'in', plan.status);
    if (plan.trackId) q = q.where('trackId', '==', plan.trackId);
    if (plan.field) q = q.where(...plan.field);
    return q;
  }

  async function search(cohortId, plan, q) {
    const uids = new Set();
    if (isEmailQuery(q)) {
      const r = await db.collection('users').where('email', '==', q.trim().toLowerCase()).limit(10).get();
      for (const d of r.docs) uids.add(d.id);
    } else {
      for (const v of nameVariants(q)) {
        const r = await db.collection('users').where('name', '>=', v).where('name', '<', `${v}\uf8ff`).orderBy('name').limit(SEARCH_MAX).get();
        for (const d of r.docs) uids.add(d.id);
      }
    }
    const snaps = await getAll([...uids].slice(0, SEARCH_MAX * 2).map((u) => `members/${cohortId}_${u}`));
    return snaps
      .filter((s) => s.exists)
      .map((s) => ({ id: s.id, ...s.data() }))
      .filter((m) => m.role === plan.role && (!plan.status || plan.status.includes(m.status)) && (!plan.trackId || m.trackId === plan.trackId))
      .filter((m) => !plan.field || (plan.field[0] === 'onboarding.slack' && m.onboarding?.slack == null))
      .sort((a, b) => (a.id < b.id ? -1 : 1));
  }

  async function counts(cohortId, trackId) {
    const n = async (plan) => (await baseQuery(cohortId, plan).count().get()).data().count;
    const keys = ['participants', 'facilitators', ...Object.keys(FILTERS)];
    const plans = [planFor({ tab: 'participants', trackId }), planFor({ tab: 'facilitators', trackId }), ...Object.keys(FILTERS).map((f) => planFor({ filter: f, trackId }))];
    const values = await Promise.all(plans.map(n));
    return Object.fromEntries(keys.map((k, i) => [k, values[i]]));
  }

  const step = (stamp) => (stamp ? 'done' : 'waiting');

  async function rows(ctx, members, { withEmail }) {
    const { cohort, setting, tracks } = ctx;
    const now = deps.now();
    const users = await byId('users', members.map((m) => m.uid));
    const parts = members.filter((m) => m.role === 'participant');
    const facs = members.filter((m) => m.role === 'facilitator');
    const groups = await byId('groups', parts.map((m) => m.groupId));
    // the groups each facilitator on the page leads (array-contains-any takes 30 values)
    const ledBy = {};
    for (const c of chunks(facs.map((m) => m.uid), IN_MAX)) {
      const r = await db.collection('groups').where('cohortId', '==', cohort.id).where('facilitatorUids', 'array-contains-any', c).get();
      for (const d of r.docs) for (const u of d.data().facilitatorUids || []) (ledBy[u] ||= []).push(d.data().name);
    }
    const sessions = [];
    for (const c of chunks(uniq(parts.map((m) => m.groupId)), IN_MAX)) {
      const r = await db.collection('sessions').where('groupId', 'in', c).get();
      for (const d of r.docs) sessions.push({ id: d.id, ...d.data() });
    }
    const inst = instancesByGroup(sessions);
    const countOf = (t) => tracks.find((x) => x.id === t)?.sessionCount ?? setting(t, 'sessionCount', 6);
    const markPaths = parts.flatMap((m) => Array.from({ length: countOf(m.trackId) }, (_, i) => `marks/${cohort.id}_${m.uid}_${i + 1}`));
    const marks = {};
    for (const s of await getAll(markPaths)) if (s.exists) marks[s.id] = s.data();
    const trackName = (t) => tracks.find((x) => x.id === t)?.name || t || '';

    return members.map((m) => {
      const u = users[m.uid] || {};
      const name = u.name || 'Name not given';
      const row = {
        uid: m.uid,
        name,
        initials: initials(name),
        city: u.city || '',
        role: m.role,
        trackId: m.trackId || null,
        trackName: trackName(m.trackId),
        status: m.status,
        tz: m.tz || null,
        checklist: {
          confirmed: m.role === 'facilitator' ? (['Invited', 'Accepted', 'DetailsComplete'].includes(m.status) ? 'waiting' : 'done') : step(m.onboarding?.confirmed ?? m.createdAt),
          slack: step(m.onboarding?.slack),
          freeHours: step(m.onboarding?.freeHours || (Array.isArray(m.availability) && m.availability.length)),
        },
      };
      if (withEmail && u.email) row.email = u.email;
      if (m.role === 'facilitator') {
        row.groups = (ledBy[m.uid] || []).sort();
        row.pool = m.status === 'Pool';
        return row;
      }
      const g = m.groupId ? groups[m.groupId] : null;
      row.groupId = m.groupId || null;
      row.groupName = g?.name || null;
      const n = countOf(m.trackId);
      const wh = setting(m.trackId, 'feedback.windowHours', 6);
      row.cells = Array.from({ length: n }, (_, i) => {
        const k = i + 1;
        const mark = marks[`${cohort.id}_${m.uid}_${k}`] || null;
        if (!m.groupId && !mark) return 'none';
        return cellFor({ mark, session: inst[m.groupId]?.[k] || null, windowHours: wh, now });
      });
      Object.assign(row, summarize(row.cells, { status: m.status, maxMissed: setting(m.trackId, 'maxMissed', 1) }));
      return row;
    });
  }

  async function listPeople(auth, data = {}) {
    const { cohortId, tab = 'participants', filter = null, trackId = null, view = 'checklist', q = '', cursor = null, limit } = data || {};
    const ctx = await open(auth, cohortId);
    if (!VIEWS.includes(view)) fail('invalid-argument', 'Unknown view.');
    let plan;
    try {
      plan = planFor({ tab, filter, trackId });
    } catch (e) {
      fail('invalid-argument', e.message);
    }
    if (view === 'attendance' && plan.role !== 'participant') fail('invalid-argument', 'The attendance grid is for participants.');
    if (typeof q !== 'string' || q.length > 80) fail('invalid-argument', 'Search with a name or an email.');
    if (cursor != null && (typeof cursor !== 'string' || !CURSOR.test(cursor))) fail('invalid-argument', 'Bad page.');
    const n = pageSize(limit);
    let members;
    let next = null;
    if (q.trim()) {
      // REVIEW-CODE-3 L3: contact details are the People power's (LOGIC 4.1), so an email search is too
      if (isEmailQuery(q) && !may(ctx.actor, 'people')) fail('permission-denied', 'Searching by email needs the People power. Search by name instead.');
      members = await search(cohortId, plan, q);
    } else {
      let query = baseQuery(cohortId, plan).orderBy(deps.documentId());
      if (cursor) query = query.startAfter(cursor);
      const r = await query.limit(n + 1).get();
      members = r.docs.map((d) => ({ id: d.id, ...d.data() }));
      if (members.length > n) {
        members = members.slice(0, n);
        next = members[members.length - 1].id;
      }
    }
    const items = await rows(ctx, members, { withEmail: may(ctx.actor, 'people') });
    return {
      cohort: { id: cohortId, name: ctx.cohort.name || '' },
      homeZone: deps.org?.homeZone || null,
      now: deps.now(),
      tracks: ctx.tracks,
      columns: Math.max(0, ...ctx.tracks.map((t) => t.sessionCount), ...items.map((i) => i.cells?.length || 0)),
      items,
      next,
      counts: cursor || q.trim() ? null : await counts(cohortId, plan.trackId),
      searched: !!q.trim(),
      can: { contact: may(ctx.actor, 'people'), correct: may(ctx.actor, 'attendance'), groups: may(ctx.actor, 'groups') },
    };
  }

  // ---------- one person ----------

  async function personStory(auth, data = {}) {
    const { cohortId, uid, cursor = null } = data || {};
    const ctx = await open(auth, cohortId);
    if (typeof uid !== 'string' || !UID.test(uid)) fail('invalid-argument', 'Choose a person.');
    if (cursor != null && (!Number.isFinite(cursor?.at) || typeof cursor?.id !== 'string')) fail('invalid-argument', 'Bad page.');
    const { cohort, setting } = ctx;
    const now = deps.now();
    const mSnap = await db.doc(`members/${cohortId}_${uid}`).get();
    if (!mSnap.exists) fail('not-found', 'This person is not in this cohort.');
    const m = mSnap.data();
    const u = (await db.doc(`users/${uid}`).get()).data() || {};
    const [row] = await rows(ctx, [{ id: mSnap.id, ...m }], { withEmail: may(ctx.actor, 'people') });
    const n = ctx.tracks.find((t) => t.id === m.trackId)?.sessionCount ?? setting(m.trackId, 'sessionCount', 6);
    const wh = setting(m.trackId, 'feedback.windowHours', 6);
    const HOUR = 3600 * 1000;

    const out = {
      cohort: { id: cohortId, name: cohort.name || '' },
      homeZone: deps.org?.homeZone || null,
      now,
      person: { ...row, email: row.email, tz: m.tz || null },
      sessions: [],
      led: [],
      onboarding: Object.entries(m.onboarding || {}).map(([step, at]) => ({ step, at: toMs(at) })),
      can: { correct: may(ctx.actor, 'attendance'), move: may(ctx.actor, 'groups'), nextCohort: may(ctx.actor, 'groups'), contact: may(ctx.actor, 'people') },
    };
    if (!u.name) out.person.name = row.name;

    let objects = [];
    if (m.role === 'participant') {
      const group = m.groupId ? (await db.doc(`groups/${m.groupId}`).get()).data() || null : null;
      if (group) {
        const facNames = await byId('users', group.facilitatorUids || []);
        out.group = { id: m.groupId, name: group.name, schedule: group.schedule || null, facilitators: (group.facilitatorUids || []).map((f) => facNames[f]?.name).filter(Boolean) };
      }
      const markPaths = Array.from({ length: n }, (_, i) => `marks/${cohortId}_${uid}_${i + 1}`);
      objects = markPaths;
      const marks = (await getAll(markPaths)).map((s) => (s.exists ? s.data() : null));
      const own = m.groupId ? (await db.collection('sessions').where('groupId', '==', m.groupId).get()).docs.map((d) => ({ id: d.id, ...d.data() })) : [];
      const inst = instancesByGroup(own)[m.groupId] || {};
      // a mark may point at another group's instance (a one-week switch, a permanent switch): read those too
      const extra = await byId('sessions', marks.map((mk) => mk?.sessionId).filter((id) => id && !own.some((s) => s.id === id)));
      const sessionOf = (k, mk) => (mk?.sessionId ? (own.find((s) => s.id === mk.sessionId) || (extra[mk.sessionId] && { id: mk.sessionId, ...extra[mk.sessionId] })) : null) || inst[k] || null;
      const picked = Array.from({ length: n }, (_, i) => sessionOf(i + 1, marks[i]));
      const answers = await getAll(picked.map((s) => (s ? `answers/${s.id}_${uid}` : null)).filter(Boolean));
      const sent = {};
      for (const a of answers) if (a.exists && a.data().void !== true) sent[a.id] = toMs(a.data().receivedAt);
      const groupNames = await byId('groups', picked.filter((s) => s && s.groupId !== m.groupId).map((s) => s.groupId));
      out.sessions = picked.map((s, i) => {
        const k = i + 1;
        const start = toMs(s?.startsAt);
        return {
          number: k,
          sessionId: s?.id || null,
          startsAt: start,
          endsAt: start == null ? null : start + (s.durationMin || 120) * 60 * 1000,
          closesAt: start == null ? null : (toMs(s.closesAt) ?? start + wh * HOUR),
          status: s?.status || null,
          otherGroup: s && s.groupId !== m.groupId ? groupNames[s.groupId]?.name || 'another group' : null,
          sentAt: s ? (sent[`${s.id}_${uid}`] ?? null) : null,
          cell: row.cells[i],
          mark: marks[i] ? { value: marks[i].value, final: marks[i].final !== false, version: marks[i].version || 1, source: marks[i].source || null } : null,
        };
      });
      out.summary = summarize(row.cells, { status: m.status, maxMissed: setting(m.trackId, 'maxMissed', 1) });
    } else {
      const led = await db.collection('groups').where('cohortId', '==', cohortId).where('facilitatorUids', 'array-contains', uid).get();
      for (const d of led.docs) {
        const ss = (await db.collection('sessions').where('groupId', '==', d.id).get()).docs.map((x) => ({ id: x.id, ...x.data() }));
        const by = instancesByGroup(ss)[d.id] || {};
        out.led.push({
          groupId: d.id,
          name: d.data().name,
          schedule: d.data().schedule || null,
          sessions: Object.keys(by)
            .map(Number)
            .sort((a, b) => a - b)
            .map((k) => ({ number: k, sessionId: by[k].id, startsAt: toMs(by[k].startsAt), status: by[k].status, checkIn: by[k].checkIn?.result || null })),
        });
      }
      out.led.sort((a, b) => String(a.name).localeCompare(String(b.name)));
    }

    const tl = await deps.personTimeline(db, { uid, cohortIds: [cohortId], objects, limit: 25, cursor });
    const actorNames = await byId('users', tl.items.map((e) => (e.actorUid && e.actorUid !== 'system' ? e.actorUid : null)));
    out.timeline = {
      items: tl.items.map((e) => ({
        id: e.id,
        at: toMs(e.at),
        type: e.type,
        actorUid: e.actorUid,
        actorName: e.actorUid === uid ? row.name : actorNames[e.actorUid]?.name || null,
        before: pick(e.before, ['status', 'value', 'number']),
        after: pick(e.after, ['status', 'value', 'template', 'result', 'number']),
        reason: typeof e.reason === 'string' ? e.reason.slice(0, 300) : '',
      })),
      next: tl.next,
    };
    return out;
  }

  return { listPeople, personStory };
}

