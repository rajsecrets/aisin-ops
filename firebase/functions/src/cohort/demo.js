// Demo data for the TEST site (Settings > Demo data): fill the database with the made-up test cast as a running
// "Demo cohort" in week 3, so every screen has something to show, and take it all out again.
//
//   const demo = createDemo({ db, actorFor, projectId, now })
//   demo.status(auth)       -> { available, loaded, people }
//   demo.load(auth)         -> { loaded: true, people, written, cohortId }     (idempotent: fixed document ids)
//   demo.clear(auth)        -> { deleted }
//   buildDemo({ now, adminUid }) -> { cohortId, people, docs: [{ path, data }] }   pure, for the test
//
// The cast and its documents come from firebase/scripts/cast/ (people.mjs, build.mjs: the day 0 state), copied into
// ./cast/ by tools/bundle-shared.mjs. This file moves that state to week 3, as the real-life replay
// (firebase/scripts/cast/replay.mjs) leaves it: sessions 1 and 2 held with check-ins, feedback forms and marks
// (Technical B week 2 has no check-in, Governance F week 2 was Not held, Prateek Jain missed two and waits for removal
// in Needs you), session 3 this week, the waitlist's first offer out, open requests and the outbox rows.
//
// SAFETY
//   - Status, load and clear refuse on the live Firebase project (LIVE_PROJECT, aisafetyindia-nov2026 since 11 Nov 2026),
//     when the project id is unknown, and on any project that is neither a test row of shared/sites.js nor a demo-
//     project (the emulators).
//   - Admins only, through the shared team check (wire.js teamActorOf: a verified email and an admin).
//   - Every record carries demo: true. Clear deletes those, plus what the cohort system made for the demo cohorts
//     afterwards (records whose cohortId is a demo cohort id, and only when that cohort record is itself demo: true).
//   - Nothing real is touched: no settings/org, no staff/, no Auth accounts (demo people have no password and
//     @example.test addresses), no mail/ rows. The demo cohort is in test mode with no team addresses, so any email
//     it would send is skipped, and Slack, Calendar and session docs run as dry runs (no call to Google or Slack).

import { addDaysToDate, atLocalTime, checkinDeadlineAt, localDate } from '../../shared/time.js';
import { getSetting } from '../../shared/settings.js';
import { LIVE_SITE, siteForProject } from '../../shared/sites.js';
import { buildCast, HOME_ZONE, uidOf } from './cast/build.mjs';
import { GROUPS } from './cast/people.mjs';

export const LIVE_PROJECT = LIVE_SITE.project;   // shared/sites.js: the live row's Firebase project
export const DEMO_COHORT = 'demo-cohort';
export const DEMO_NEXT = 'demo-cohort-next';
const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const BATCH = 400;

// the automations that would reach Google or Slack: always a dry run in the demo cohort
export const DEMO_DRY_RUN = Object.freeze(['auto.slack', 'auto.alumniChannel', 'auto.calendarSync']);

// the collections demo records live in (clear looks for demo: true in each)
export const DEMO_COLLECTIONS = Object.freeze([
  'cohorts', 'cohortPrivate', 'users', 'applications', 'members', 'groups', 'sessions', 'windows', 'marks', 'answers',
  'approvals', 'requests', 'offers', 'outbox', 'events',
]);
// what the cohort system writes about a cohort later (a timer, a request): removed with the demo cohort by cohortId
export const COHORT_SCOPED = Object.freeze([
  ...DEMO_COLLECTIONS.filter((c) => !['cohorts', 'cohortPrivate', 'users'].includes(c)),
  'corrections', 'checkinLog', 'digests', 'undoHolds', 'mailQueue', 'decisionBatches', 'jobs', 'jobAlias',
]);
// records keyed by the cohort id itself
const BY_COHORT_ID = Object.freeze(['cohorts', 'cohortsPublic', 'cohortPrivate', 'cohortStats']);

export class DemoError extends Error {
  constructor(code, reason) {
    super(reason);
    this.name = 'DemoError';
    this.code = code;
    this.reason = reason;
  }
}

// The Firebase project the functions run in, from the runtime (never from the caller)
export function projectIdOf(env = process.env) {
  if (env.GCLOUD_PROJECT) return String(env.GCLOUD_PROJECT);
  if (env.GOOGLE_CLOUD_PROJECT) return String(env.GOOGLE_CLOUD_PROJECT);
  try {
    const id = JSON.parse(env.FIREBASE_CONFIG || '{}').projectId;
    return id ? String(id) : null;
  } catch {
    return null;
  }
}

export function assertNotLive(projectId) {
  if (!projectId) throw new DemoError('failed-precondition', 'Demo data is refused: the Firebase project is not known.');
  if (projectId === LIVE_PROJECT) throw new DemoError('failed-precondition', 'Demo data is refused on the live site. Use the test site.');
  // allowed only where the table says test, or on the emulators; a project in no row is refused, never guessed
  if (!(siteForProject(projectId)?.live === false || /^demo-/.test(projectId)))
    throw new DemoError('failed-precondition', 'Demo data is refused: this Firebase project is not a test project.');
  return projectId;
}

// Monday of week 1, so that today (in the home zone) is in week 3
export function weekOneFor(now) {
  let d = localDate(now, HOME_ZONE);
  while (new Date(`${d}T00:00:00Z`).getUTCDay() !== 1) d = addDaysToDate(d, -1);
  return addDaysToDate(d, -14);
}

// approvals/{kind}_{subject}, as admin-api.js approvalIdFor builds it
const approvalId = (kind, ref) => `${kind}_${String(ref).replace(/[^A-Za-z0-9_-]/g, '_')}`.slice(0, 200);

const NOTES = ['Clear and well paced.', 'The case study helped a lot.', 'Good discussion, a bit rushed at the end.', 'Loved the breakout pairs.', 'More time on the readings next week, please.', ''];
// [groupRef-k]: who sends no form, a check-in that is missing or Not held, and who checked in for the facilitator
const SPECIAL = Object.freeze({
  'tech-c-1': { skip: ['p20'] },
  'tech-c-2': { skip: ['p19', 'p20'] },
  'tech-b-2': { checkIn: null },
  'gov-f-2': { checkIn: 'NotHeld', note: 'I was unwell; I will offer a new date this week.' },
  'gov-e-2': { by: 'op-kabir', note: 'Ran an hour late. Written for Rohan, who is offline.' },
});
// who left before the course started, or in week 2 (their seats free a waitlist offer)
const LEFT = Object.freeze({ p03: 0, p24: 0, p32: 2 });

/** The demo documents for `now`, the caller as the cohort's admin. Pure. */
export function buildDemo({ now = Date.now(), adminUid } = {}) {
  if (typeof adminUid !== 'string' || !adminUid) throw new TypeError('buildDemo needs adminUid');
  const firstWeekStart = weekOneFor(now);
  const cast = buildCast({ firstWeekStart, cohortId: DEMO_COHORT, otherCohortId: DEMO_NEXT });
  const at = new Date(now);
  const team = new Set(cast.people.filter((x) => x.role === 'admin' || x.role === 'operator').map((x) => x.uid));
  const byRef = new Map(cast.people.map((x) => [x.ref, x]));
  const uid = (ref) => uidOf(ref);
  const G = (ref) => `${DEMO_COHORT}-${ref}`;
  const mid = (ref) => `${DEMO_COHORT}_${uid(ref)}`;

  // the day 0 cast, without the real records (settings/org, staff/) and without the team's own people
  const docs = new Map();
  for (const { path, data } of cast.docs) {
    const [coll, id] = path.split('/');
    if (coll === 'settings' || coll === 'staff') continue;
    if (coll === 'users' && team.has(id)) continue;
    docs.set(path, structuredClone(data));
  }
  const put = (path, data) => docs.set(path, data);
  const get = (path) => docs.get(path);

  // ---------- the cohorts: named, test mode on, no team address, Google and Slack as dry runs ----------
  const cohort = get(`cohorts/${DEMO_COHORT}`);
  Object.assign(cohort, {
    name: 'Demo cohort',
    homeZone: HOME_ZONE,
    createdBy: adminUid,
    testMode: true,
    dryRun: Object.fromEntries(DEMO_DRY_RUN.map((k) => [k, true])),
    firstWeekStart: new Date(atLocalTime(firstWeekStart, '00:00', HOME_ZONE)).toISOString(),
  });
  Object.assign(get(`cohorts/${DEMO_NEXT}`), { name: 'Demo cohort (next)', homeZone: HOME_ZONE, createdBy: adminUid, testMode: true, dryRun: Object.fromEntries(DEMO_DRY_RUN.map((k) => [k, true])) });
  put(`cohortPrivate/${DEMO_COHORT}`, { testRecipients: [], testRecipientUids: [], demoAdminUid: adminUid });
  put(`cohortPrivate/${DEMO_NEXT}`, { testRecipients: [], testRecipientUids: [], demoAdminUid: adminUid });

  const L = cohort.sessionLengthMin;
  const set = (trackId, key) => getSetting(cohort, trackId, key);
  const startOf = (g, k) => atLocalTime(addDaysToDate(firstWeekStart, 7 * (k - 1) + g.weekday), g.startLocal, g.tz);

  // ---------- leavers: out of their group, their seat goes to the waitlist ----------
  for (const ref of Object.keys(LEFT)) {
    const m = get(`members/${mid(ref)}`);
    const g = get(`groups/${m.groupId}`);
    g.memberUids = g.memberUids.filter((u) => u !== uid(ref));
    Object.assign(m, { status: 'Withdrew', groupId: null, updatedAt: at });
  }

  // ---------- sessions 1 and 2 held, session 3 this week ----------
  const missed = new Map(); // uid -> misses
  const outbox = [];
  for (const g of GROUPS) {
    const group = get(`groups/${G(g.ref)}`);
    group.status = 'Running';
    const fac = g.fac;
    for (let k = 1; k <= 3; k++) {
      const sid = `${G(g.ref)}-s${k}`;
      const s = get(`sessions/${sid}`);
      const start = startOf(g, k);
      const end = start + L * MIN;
      const W = set(g.track, 'feedback.windowHours');
      const closesAt = start + W * HOUR;
      const sp = SPECIAL[`${g.ref}-${k}`] || {};
      if (k === 3) {
        // this week: still to come, on now, or just ended and waiting for its check-in
        s.status = now < start ? 'Scheduled' : now < end ? 'Live' : 'Ended';
        if (now >= start) put(`windows/${sid}`, windowOf(s, sid, start, closesAt, now < closesAt ? 'Open' : 'Closed', at));
        continue;
      }
      if (sp.checkIn === null) s.status = 'Ended';
      else {
        const result = sp.checkIn || 'Held';
        s.status = result;
        s.checkIn = { result, by: uid(sp.by || fac), at: new Date(end + 5 * MIN), ...(sp.note ? { note: sp.note } : {}) };
        if (result === 'NotHeld') s.newDateDueAt = new Date(now + 2 * DAY);
      }
      s.updatedAt = at;
      const notHeld = sp.checkIn === 'NotHeld';
      put(`windows/${sid}`, windowOf(s, sid, start, closesAt, notHeld ? 'Void' : k === 1 ? 'Final' : 'Closed', at));

      // the forms and the marks of everyone in the group that week
      // Gaurav left in week 2: he was there in week 1
      const uids = group.memberUids.concat(g.ref === 'gov-e' && k < LEFT.p32 ? [uid('p32')] : []);
      let i = 0;
      for (const u of uids) {
        const ref = u.replace(/^cast-/, '');
        const memberId = `${DEMO_COHORT}_${u}`;
        let value = 'Attended';
        if (notHeld) value = 'NotHeldForThem';
        else if ((sp.skip || []).includes(ref)) value = 'Missed';
        else {
          i++;
          const values = { value: 6 + (i % 5), facilitation: 7 + (i % 4), prep: ['Under 30 min', '30 to 60 min', '1 to 1.5 h'][i % 3] };
          if (NOTES[i % NOTES.length]) values.worked = NOTES[i % NOTES.length];
          const sent = new Date(end + 20 * MIN);
          put(`answers/${sid}_${u}`, {
            cohortId: DEMO_COHORT, sessionId: sid, groupId: G(g.ref), trackId: g.track, number: k, uid: u,
            asVisitor: false, formVersion: 1, values, hasPrivate: false, receivedAt: sent, writtenAt: sent, via: 'live',
            edits: 0, credit: true, void: false, clientId: `demo${sid.replace(/[^A-Za-z0-9]/g, '')}${ref}`.slice(0, 64),
          });
        }
        if (value === 'Missed') missed.set(u, (missed.get(u) || 0) + 1);
        put(`marks/${DEMO_COHORT}_${u}_${k}`, {
          cohortId: DEMO_COHORT, uid: u, memberId, number: k, value, final: k === 1, sessionId: sid,
          source: value === 'Attended' ? 'answer' : 'rule', ...(k === 1 ? { finalAt: new Date(closesAt) } : {}),
          version: 1, createdAt: new Date(end), updatedAt: at,
        });
      }
      if (notHeld) {
        for (const u of group.memberUids) {
          const m = get(`members/${DEMO_COHORT}_${u}`);
          m.notHeldForThem = [k];
          outbox.push({ id: `demo-notheld-${u}`, template: 'cohort-not-held', to: u, at: end + HOUR, data: { sessionNumber: k, groupName: g.name } });
        }
      }
    }
  }

  // ---------- where each person stands in week 3 ----------
  const maxMissed = set('technical', 'maxMissed');
  for (const x of cast.people) {
    const m = get(`members/${DEMO_COHORT}_${x.uid}`);
    if (!m || m.status === 'Withdrew') continue;
    if (x.role === 'facilitator') m.status = m.status === 'Assigned' ? 'Active' : m.status;
    else if (m.status === 'Placed') {
      const n = missed.get(x.uid) || 0;
      m.status = n > maxMissed ? 'OutOfReach' : n === maxMissed ? 'AtRisk' : 'OnTrack';
      if (n) outbox.push({ id: `demo-missed-${x.uid}`, template: 'cohort-missed', to: x.uid, at: now - DAY, data: { missed: n } });
    }
    m.updatedAt = at;
  }

  // ---------- the waitlist: the first seat offered, the rest waiting ----------
  const appOf = (ref) => `${DEMO_COHORT}_${uid(ref)}_participant`;
  const entry = (ref) => get(`waitlists/${DEMO_COHORT}_technical/entries/${appOf(ref)}`);
  const offerId = `wl_${appOf('p46')}_1`;
  Object.assign(entry('p46'), { state: 'Offered', offeredCount: 1, lastOfferId: offerId, updatedAt: at });
  const replyHours = set('technical', 'waitlist.replyHours');
  put(`offers/${offerId}`, {
    personId: uid('p46'), cohortId: DEMO_COHORT, trackId: 'technical', kind: 'waitlist', entryId: appOf('p46'), applicationId: appOf('p46'),
    sentAt: new Date(now - 2 * HOUR), expiresAt: new Date(now - 2 * HOUR + replyHours * HOUR), reminderAts: [], remindersSent: [],
    state: 'Sent', freedBy: mid('p03'), createdAt: new Date(now - 2 * HOUR), updatedAt: at,
  });
  outbox.push({ id: 'demo-offer-p46', template: 'cohort-offer', to: uid('p46'), at: now - 2 * HOUR, data: { offerId } });

  // ---------- requests: one booked, three waiting for the team, one substitute asked ----------
  const req = (id, ref, kind, status, payload) => {
    put(`requests/${id}`, { cohortId: DEMO_COHORT, kind, status, requesterUid: uid(ref), memberId: mid(ref), payload, version: 1, createdAt: new Date(now - DAY), updatedAt: new Date(now - DAY) });
    return `requests/${id}`;
  };
  const host = get(`sessions/${G('tech-a')}-s3`);
  host.visitorUids = [uid('p18')];
  req('demo-req-p18', 'p18', 'switchWeek', 'Booked', { fromGroupId: G('tech-c'), toGroupId: G('tech-a'), week: 3, hostSessionId: `${G('tech-a')}-s3` });
  outbox.push({ id: 'demo-booked-p18', template: 'cohort-switch-week-booked', to: uid('p18'), at: now - DAY, data: { week: 3 } });
  const r15 = req('demo-req-p15', 'p15', 'switchGroup', 'WaitingForTeam', { fromGroupId: G('tech-b'), toGroupId: G('tech-d'), fromWeek: 4, reason: 'The Saturday time suits my work week.' });
  const r21 = req('demo-req-p21', 'p21', 'switchTrack', 'WaitingForTeam', { fromTrackId: 'technical', toTrackId: 'governance', toGroupId: G('gov-e'), fromWeek: 4, reason: 'My work is moving into policy.' });
  req('demo-req-p44', 'p44', 'notPlaced', 'Submitted', { choices: [G('tech-b'), G('tech-c'), G('tech-d')] });
  req('demo-req-rohan', 'f-rohan', 'substitute', 'Open', { sessionId: `${G('gov-e')}-s4` });

  // ---------- Needs you ----------
  const item = (kind, subjectRef, extra) => {
    const id = extra.id || approvalId(kind, subjectRef);
    const { id: _, ...rest } = extra;
    put(`approvals/${id}`, { cohortId: DEMO_COHORT, kind, subjectRef, state: 'Waiting', askAgainAt: null, version: 1, lockedBy: null, lockedAt: null, createdAt: new Date(now - DAY), updatedAt: new Date(now - DAY), ...rest });
  };
  const prateek = byRef.get('p20');
  item('removal', `members/${mid('p20')}`, {
    id: approvalId('removal', mid('p20')), trackId: 'technical', subject: { memberId: mid('p20'), uid: uid('p20'), trackId: 'technical' },
    payload: { finalMisses: missed.get(uid('p20')) || 2, maxMissed, sessionsToCome: cohort.sessionCount - 2 }, powerNeeded: 'people', mode: 'askFirst',
    preview: { title: `Remove ${prateek.name}?`, text: 'Missed two sessions, more than the course allows.' },
  });
  item('noCheckin', `sessions/${G('tech-b')}-s2`, { trackId: 'technical', powerNeeded: 'sessions', preview: { title: 'Technical B week 2 has no check-in', text: 'The facilitator has not said whether it was held.' } });
  item('notHeldNoDate', `sessions/${G('gov-f')}-s2`, { trackId: 'governance', powerNeeded: 'sessions', preview: { title: 'Governance F week 2 needs a new date', text: 'Not held; no new date yet.' } });
  item('switchNeedsLook', r15, { trackId: 'technical', powerNeeded: 'groups', preview: { title: `${byRef.get('p15').name} asks to move to Technical D`, text: 'The group is full: it needs a look.' } });
  item('trackChange', r21, { trackId: 'technical', powerNeeded: 'groups', preview: { title: `${byRef.get('p21').name} asks to change track`, text: 'Technical to Governance, from week 4.' } });
  item('notPlaced', `members/${mid('p44')}`, { trackId: 'technical', powerNeeded: 'groups', subject: { memberId: mid('p44'), uid: uid('p44') }, preview: { title: `${byRef.get('p44').name} is not placed`, text: 'Their free hours fit no group.' } });

  // ---------- the outbox: what the course sent, all in test mode (nothing went out) ----------
  for (const o of outbox) {
    put(`outbox/${o.id}`, { templateKey: o.template, cohortId: DEMO_COHORT, toPersonId: o.to, zoneUsed: get(`members/${DEMO_COHORT}_${o.to}`)?.tz || HOME_ZONE, dedupeKey: o.id, scheduledAt: new Date(o.at), status: 'Sent', testMode: true, mailId: null, note: 'Demo data: no email was sent', data: o.data, updatedAt: new Date(o.at) });
  }
  put(`events/demo-loaded-${DEMO_COHORT}`, {
    cohortId: DEMO_COHORT, type: 'demo.loaded', actorUid: adminUid, actorRole: 'admin', objectRef: `cohorts/${DEMO_COHORT}`, before: null,
    after: { week: 3 }, at, reason: 'Demo data for the test site',
  });

  // every record carries demo: true
  const out = [...docs].map(([path, data]) => ({ path, data: { ...data, demo: true } }));
  const people = out.filter((d) => d.path.startsWith('users/')).length;
  return { cohortId: DEMO_COHORT, firstWeekStart, people, docs: out };
}

function windowOf(s, sid, start, closesAt, state, at) {
  return {
    cohortId: s.cohortId, sessionId: sid, groupId: s.groupId, trackId: s.trackId ?? null, number: s.number, state,
    opensAt: new Date(start), closesAt: new Date(closesAt), originalClosesAt: new Date(closesAt), version: 1,
    ...(state === 'Open' ? { openedAt: new Date(start) } : {}),
    ...(state === 'Closed' || state === 'Final' ? { openedAt: new Date(start), closedAt: new Date(closesAt) } : {}),
    ...(state === 'Final' ? { finalAt: new Date(closesAt + DAY) } : {}),
    createdAt: new Date(start), updatedAt: at,
  };
}

// ---------- the service ----------

export function createDemo({ db, actorFor, projectId = () => projectIdOf(), now = () => Date.now(), logger = console }) {
  if (!db || typeof actorFor !== 'function') throw new TypeError('createDemo needs db and actorFor');

  // the order matters: the live project is refused before anything else is read
  async function gate(auth) {
    assertNotLive(projectId());
    const actor = await actorFor(auth);
    if (actor?.admin !== true) throw new DemoError('permission-denied', 'Only an admin loads or removes demo data.');
    return actor;
  }

  const pathOf = (coll, d) => d.ref?.path ?? `${coll}/${d.id}`;
  async function paths(coll, field, op, value) {
    const q = await db.collection(coll).where(field, op, value).get();
    return q.docs.map((d) => pathOf(coll, d));
  }
  async function commit(list, write) {
    let n = 0;
    for (let i = 0; i < list.length; i += BATCH) {
      const b = db.batch();
      for (const x of list.slice(i, i + BATCH)) write(b, x);
      await b.commit();
      n += Math.min(BATCH, list.length - i);
    }
    return n;
  }
  // the demo cohort ids: only cohorts that are themselves demo records
  async function demoCohortIds() {
    const flagged = await paths('cohorts', 'demo', '==', true);
    return [...new Set(flagged.map((p) => p.split('/')[1]))];
  }

  async function status(auth) {
    try {
      await gate(auth);
    } catch (e) {
      if (e instanceof DemoError && e.code === 'failed-precondition') return { available: false, loaded: false, people: 0 };
      throw e;
    }
    const c = await db.doc(`cohorts/${DEMO_COHORT}`).get();
    const loaded = c.exists && c.data()?.demo === true;
    const people = loaded ? (await db.collection('users').where('demo', '==', true).get()).size : 0;
    return { available: true, loaded, people };
  }

  async function load(auth) {
    const actor = await gate(auth);
    const demo = buildDemo({ now: now(), adminUid: actor.uid });
    const written = await commit(demo.docs, (b, d) => b.set(db.doc(d.path), d.data));
    logger.info?.('demo data loaded', { written, people: demo.people, by: actor.uid });
    return { loaded: true, cohortId: demo.cohortId, people: demo.people, written };
  }

  async function clear(auth) {
    const actor = await gate(auth);
    const found = new Set();
    for (const coll of DEMO_COLLECTIONS) for (const p of await paths(coll, 'demo', '==', true)) found.add(p);
    const ids = await demoCohortIds();
    if (ids.length) {
      for (const coll of COHORT_SCOPED) for (const p of await paths(coll, 'cohortId', 'in', ids)) found.add(p);
      for (const id of ids) {
        for (const coll of BY_COHORT_ID) if ((await db.doc(`${coll}/${id}`).get()).exists) found.add(`${coll}/${id}`);
        const c = await db.doc(`cohorts/${id}`).get();
        for (const t of c.data()?.tracks || []) {
          const list = `waitlists/${id}_${t.id}`;
          for (const p of await paths(`${list}/entries`, 'cohortId', '==', id)) found.add(p);
          if ((await db.doc(list).get()).exists) found.add(list);
        }
      }
    }
    const deleted = await commit([...found], (b, p) => b.delete(db.doc(p)));
    logger.info?.('demo data removed', { deleted, by: actor.uid });
    return { deleted };
  }

  return { status, load, clear };
}
