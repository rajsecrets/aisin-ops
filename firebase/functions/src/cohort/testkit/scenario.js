// runScenario(kit, steps): walk a cohort step by step on the kit's fast clock (task G13). Each step is either a
// function async (kit, ctx) => any, or { do: '<action>', label?, ...args } with an action below. After every step
// the outbox picks up committed emails. A failing step throws ScenarioError with the step, its index and the
// transcript so far; the transcript of a good run comes back as { transcript, ctx }.
//
// Time never jumps over a timer: `advance` and `runDue` run every task that falls due on the way, in time order.
//
// Actions (args; times are ms, ISO strings, Dates or (kit, ctx) => instant):
//   person       { uid, name, email, tz }                         users/{uid}
//   createCohort { id, name, homeZone, tracks, by, ...fields }    cohorts/{id} and a cohort.create event
//   offer        { offerId, cohortId, uid, trackId, expiresIn }   offers/{offerId} Sent (personId: uid) (a decision offer, as T12 makes)
//   confirm      { uid, offerId, slots, zone }                    the person confirms on /account/confirm (T14)
//   publishGroup { cohortId, groupId, trackId, name, facilitatorUids, memberUids, firstStartAt, count, durationMin,
//                  tz, by }                                      group, sessions, members Placed; then the calendar
//                                                                series (T20), feedback windows (T24), check-in timers
//                                                                (T25) and Slack channels (T21)
//   feedback     { uid, sessionId, answers }                      the weekly form is sent (T23), then the credit (T24)
//   checkIn      { uid, sessionId, result, note, happenedAt }     the facilitator checks in (T25)
//   advance      { days, hours, minutes } | { ms }                run everything due until now + that
//   runDue       { until | day }                                  run everything due until an instant (or day n)
//   runNext      {}                                               advance to the next job and run it
//   expect       { fn: (kit, ctx) => void }                       an assertion step (a plain function works too)

import { toMs, durationMs } from './clock.js';

export class ScenarioError extends Error {
  constructor(message, { index, step, cause, transcript }) {
    super(message, { cause });
    this.name = 'ScenarioError';
    this.index = index;
    this.step = step;
    this.transcript = transcript;
  }
}

const at = (v, kit, ctx) => toMs(typeof v === 'function' ? v(kit, ctx) : v);
const need = (kit, name) => {
  if (!kit.m?.[name]) throw new Error(`the kit was made without the ${name} module (wire: false?)`);
  return kit.m[name];
};

function localParts(ms, tz) {
  const f = new Intl.DateTimeFormat('en-GB', { timeZone: tz, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const p = Object.fromEntries(f.formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return { weekday: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday), startLocal: `${p.hour}:${p.minute}` };
}

export const ACTIONS = {
  async person(kit, { uid, name, email, tz }) {
    await kit.db.doc(`users/${uid}`).set({ uid, name, email: email ?? `${uid}@example.test`, ...(tz ? { tz } : {}), createdAt: kit.clock.stamp() });
    return { uid };
  },

  async createCohort(kit, { id, name, homeZone, tracks, by = 'admin', testRecipients, ...fields }) {
    const doc = { name, system: 'v2', homeZone: homeZone ?? kit.deps.org.homeZone, format: 'weekly', status: 'Draft', tracks, createdAt: kit.clock.stamp(), updatedAt: kit.clock.stamp(), ...fields };
    await kit.db.runTransaction(async (tx) => {
      tx.set(kit.db.doc(`cohorts/${id}`), doc);
      if (testRecipients) tx.set(kit.db.doc(`cohortPrivate/${id}`), { testRecipients });
      kit.writeEvent(tx, { cohortId: id, type: 'cohort.create', actor: { uid: by, role: 'admin' }, object: `cohorts/${id}`, before: null, after: { name, tracks: tracks.length } });
    });
    return { cohortId: id };
  },

  async offer(kit, { offerId, cohortId, uid, trackId, expiresIn = { days: 3 }, by = 'admin' }) {
    const now = kit.clock.now();
    await kit.db.runTransaction(async (tx) => {
      tx.set(kit.db.doc(`offers/${offerId}`), { cohortId, personId: uid, trackId, kind: 'decision', state: 'Sent', sentAt: new Date(now), expiresAt: new Date(now + durationMs(expiresIn)), version: 1, createdAt: new Date(now), updatedAt: new Date(now) });
      kit.writeEvent(tx, { cohortId, type: 'offer.send', actor: { uid: by, role: 'admin' }, object: `offers/${offerId}`, before: null, after: { state: 'Sent', trackId } });
    });
    return { offerId };
  },

  async confirm(kit, { uid, offerId, slots, zone }) {
    return need(kit, 'onboarding').confirmPlace(kit.deps, { uid }, { offerId, slots, zone });
  },

  async publishGroup(kit, a, ctx) {
    const { cohortId, groupId, trackId, name, facilitatorUids = [], memberUids = [], count = 6, durationMin = 120, by = 'admin', capacity = 8 } = a;
    const first = at(a.firstStartAt, kit, ctx);
    if (first == null) throw new TypeError('publishGroup needs firstStartAt');
    const now = kit.clock.now();
    const cohort = (await kit.db.doc(`cohorts/${cohortId}`).get()).data();
    if (!cohort) throw new Error(`publishGroup: no cohort ${cohortId}`);
    const tz = a.tz ?? cohort.homeZone;
    const WEEK = 7 * 24 * 3600 * 1000;
    const sessions = Array.from({ length: count }, (_, i) => ({ id: `${groupId}-s${i + 1}`, number: i + 1, startsAt: first + i * WEEK }));
    const group = { cohortId, trackId, name, status: 'Published', facilitatorUids, memberUids, capacity, schedule: { ...localParts(first, tz), tz, durationMin }, createdAt: new Date(now), updatedAt: new Date(now) };
    const admin = { uid: by, role: 'admin' };

    await kit.db.runTransaction(async (tx) => {
      const memberRefs = memberUids.map((u) => kit.db.doc(`members/${cohortId}_${u}`));
      const facRefs = facilitatorUids.map((u) => kit.db.doc(`members/${cohortId}_${u}`));
      const mSnaps = [];
      for (const r of memberRefs) mSnaps.push(await tx.get(r));
      const fSnaps = [];
      for (const r of facRefs) fSnaps.push(await tx.get(r));
      tx.set(kit.db.doc(`groups/${groupId}`), group);
      kit.writeEvent(tx, { cohortId, type: 'group.publish', actor: admin, object: `groups/${groupId}`, before: null, after: { status: 'Published', members: memberUids.length } });
      mSnaps.forEach((s, i) => {
        if (!s.exists) throw new Error(`publishGroup: ${memberUids[i]} has no member record (confirm first)`);
        tx.update(memberRefs[i], { status: 'Placed', groupId, updatedAt: new Date(now) });
        kit.writeEvent(tx, { cohortId, type: 'member.statusChanged', actor: admin, object: memberRefs[i].path, before: { status: s.data().status, groupId: null }, after: { status: 'Placed', groupId } });
      });
      fSnaps.forEach((s, i) => {
        if (s.exists) return;
        tx.set(facRefs[i], { cohortId, uid: facilitatorUids[i], role: 'facilitator', trackId, status: 'Assigned', groupId, createdAt: new Date(now), updatedAt: new Date(now) });
        kit.writeEvent(tx, { cohortId, type: 'member.create', actor: admin, object: facRefs[i].path, before: null, after: { role: 'facilitator', status: 'Assigned' } });
      });
      for (const s of sessions) {
        tx.set(kit.db.doc(`sessions/${s.id}`), { cohortId, groupId, trackId, number: s.number, startsAt: new Date(s.startsAt), durationMin, status: 'Scheduled', version: 1, createdAt: new Date(now), updatedAt: new Date(now) });
        kit.writeEvent(tx, { cohortId, type: 'session.create', actor: admin, object: `sessions/${s.id}`, before: null, after: { number: s.number, status: 'Scheduled' } });
      }
    });

    const out = { groupId, sessionIds: sessions.map((s) => s.id) };
    const person = async (uid) => {
      const u = (await kit.db.doc(`users/${uid}`).get()).data() ?? {};
      return { uid, email: u.email ?? `${uid}@example.test`, name: u.name ?? uid };
    };
    const testMode = kit.m.jobs ? kit.m.jobs.testModeOn(cohort, 'auto.calendar') : cohort.testMode !== false;
    const ctxG = { testMode, teamEmails: ((await kit.db.doc(`cohortPrivate/${cohortId}`).get()).data() ?? {}).testRecipients ?? [] };
    if (kit.m.calendar) {
      out.calendar = await kit.m.calendar.publishSeries({
        group: { id: groupId, ...group },
        sessions: sessions.map((s) => ({ sessionId: s.id, startAt: s.startsAt })),
        members: await Promise.all(memberUids.map(person)),
        facilitators: await Promise.all(facilitatorUids.map(person)),
        summary: `${cohort.name}: ${name}`,
        ctx: ctxG,
      });
    }
    if (kit.m.attendance) for (const s of sessions) await kit.m.attendance.scheduleWindow({ sessionId: s.id });
    if (kit.m.checkin) for (const s of sessions) await kit.m.checkin.scheduleCheckin(kit.deps, s.id);
    if (kit.m.slackBot) out.slack = await kit.m.slackBot.publishGroups({ cohort: { id: cohortId, ...cohort }, cohortId, ...ctxG }, { groups: [{ id: groupId, ...group }] });
    return out;
  },

  async feedback(kit, { uid, sessionId, answers, clientId }) {
    const fb = need(kit, 'feedback');
    const r = await fb.sendFeedback(kit.m.fbDeps, { uid }, { sessionId, answers, clientId: clientId ?? `kit${String(kit.clock.now()).slice(-8)}${uid}`.slice(0, 40) });
    if (kit.m.attendance) r.credit = await kit.m.attendance.onAnswer({ sessionId, uid });
    return r;
  },

  async checkIn(kit, { uid, sessionId, result, note, happenedAt }) {
    return need(kit, 'checkin').submitCheckIn(kit.deps, { uid }, { sessionId, result, ...(note ? { note } : {}), ...(happenedAt != null ? { happenedAt } : {}) });
  },

  async advance(kit, d) {
    const { do: _d, label: _l, ...rest } = d;
    return (await kit.tasks.runDue({ until: kit.clock.now() + durationMs(rest.ms ?? rest) })).map((t) => t.name);
  },

  async runDue(kit, { until, day }, ctx) {
    const end = day != null ? kit.clock.day(day) : at(until, kit, ctx) ?? kit.clock.now();
    return (await kit.tasks.runDue({ until: end })).map((t) => t.name);
  },

  async runNext(kit) {
    const t = await kit.tasks.runNext();
    return t ? { name: t.name, key: t.key, status: t.status } : null;
  },

  async expect(kit, { fn }, ctx) {
    return fn(kit, ctx);
  },
};

export async function runScenario(kit, steps, { actions = {}, log = null } = {}) {
  const table = { ...ACTIONS, ...actions };
  const transcript = [];
  const ctx = { results: [] };
  for (let i = 0; i < steps.length; i++) {
    const step = steps[i];
    const name = typeof step === 'function' ? step.name || 'fn' : step?.do;
    const label = typeof step === 'function' ? name : step.label ?? name;
    const entry = { index: i, action: name, label, at: kit.clock.now(), ok: false };
    transcript.push(entry);
    try {
      let result;
      if (typeof step === 'function') result = await step(kit, ctx);
      else {
        const fn = table[step?.do];
        if (!fn) throw new Error(`unknown action ${JSON.stringify(step?.do)}`);
        const { do: _d, label: _l, ...args } = step;
        result = await fn(kit, step.do === 'advance' ? step : args, ctx);
      }
      await kit.outbox.sync();
      entry.ok = true;
      entry.result = result;
      entry.endedAt = kit.clock.now();
      ctx.results[i] = result;
      if (log) log(`#${i} ${label} ok at ${new Date(entry.endedAt).toISOString()}`);
    } catch (e) {
      entry.error = e?.message ?? String(e);
      throw new ScenarioError(`step ${i} (${label}) failed: ${entry.error}`, { index: i, step, cause: e, transcript });
    }
  }
  return { transcript, ctx };
}
