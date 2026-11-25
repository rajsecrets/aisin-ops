// buildCast(): the named test cast (people.mjs) as the Firestore documents of the seeded state, day 0: decisions sent,
// groups published, sessions scheduled, nothing held yet. Pure: no Firebase, no clock, no zod. The same options give
// the same documents. Shapes follow shared/schemas/cohort.js (members, groups, sessions, requests, events, operators),
// application.js and profile.js; test/cohort-cast.test.mjs checks every document against them.
//
//   buildCast({ firstWeekStart: 'YYYY-MM-DD' (a Monday), cohortId = 'cohort-2', otherCohortId = 'cohort-3' })
//     -> { cohortId, firstWeekStart, seededAt, people, docs: [{ path, data }], expected: { requests, finals } }
//   renderStories(cast) -> the text of stories.md (one line per person)
//
// Every number (group size, session length and count, windows) comes from the cohort record through getSetting, and
// every time from shared/time.js with the zone name. No date is written here: all of them follow firstWeekStart.

import { addDaysToDate, atLocalTime, checkinDeadlineAt, parseSlotId, slotAt } from '../../../shared/time.js';
import { GOVERNANCE_OVERRIDES, getSetting } from '../../../shared/settings.js';
import { OPERATOR } from '../../../shared/schemas/cohort-limits.js';
import { FACILITATORS, GROUPS, PARTICIPANTS, TEAM, TRACKS, ZONES } from './people.mjs';

export const HOME_ZONE = ZONES.IST;
export const EMAIL_DOMAIN = 'example.test';
const MIN = 60 * 1000;
const DAY_MS = 24 * 60 * MIN;

// where people not in a group on day 0 end up (or would, for the waitlist)
const JOINS = Object.freeze({ p44: 'tech-c', p45: 'tech-b', p46: 'tech-a', p47: 'tech-d', p48: 'tech-d' });
// free hours of the one person nobody can place: only 1 hour blocks, in his own zone
const TOO_SHORT = Object.freeze(['mon-06:00', 'mon-06:30', 'wed-06:00', 'wed-06:30', 'sat-08:00', 'sat-08:30']);

const NOTES = Object.freeze({
  longName: 'Long name: must fit on every screen, email and the certificate',
  singleName: 'Single name, no surname: no form, email or certificate may ask for or invent one',
  accents: 'Accented name: shown, sorted, emailed and printed on the certificate exactly as written',
});

export const uidOf = (ref) => `cast-${ref}`;
export const emailOf = (name) =>
  `${name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '.')
    .replace(/^[.]+|[.]+$/g, '')}@${EMAIL_DOMAIN}`;

function assertMonday(date) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(date));
  if (!m) throw new TypeError(`firstWeekStart is YYYY-MM-DD, got ${String(date)}`);
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== date) throw new RangeError(`not a real date: ${date}`);
  if (d.getUTCDay() !== 1) throw new RangeError(`firstWeekStart must be a Monday: ${date}`);
}

const byIndex = (a, b) => parseSlotId(a).index - parseSlotId(b).index;
const sortSlots = (slots) => [...new Set(slots)].sort(byIndex);

export function buildCast({ firstWeekStart, cohortId = 'cohort-2', otherCohortId = 'cohort-3' } = {}) {
  assertMonday(firstWeekStart);
  if (!/^[a-z0-9-]{1,60}$/.test(cohortId) || !/^[a-z0-9-]{1,60}$/.test(otherCohortId) || cohortId === otherCohortId) {
    throw new RangeError('cohort ids are lower case letters, digits and dashes, and differ');
  }
  // day 0, noon at home: when the seeded state was made
  const seededAt = new Date(atLocalTime(addDaysToDate(firstWeekStart, -1), '12:00', HOME_ZONE));
  const appliedAt = new Date(seededAt.getTime() - 20 * DAY_MS);
  const homeAt = (day, hhmm) => new Date(atLocalTime(addDaysToDate(firstWeekStart, day - 1), hhmm, HOME_ZONE)).toISOString();
  const anchors = {
    'cohort.openAt': homeAt(-40, '09:00'),
    'cohort.closeAt': homeAt(-14, '23:59'),
    'cohort.decisionAt': homeAt(-6, '12:00'),
    'cohort.confirmDeadlineAt': homeAt(-3, '23:59'),
    'cohort.publishAt': homeAt(0, '12:00'),
    'cohort.firstWeekStart': homeAt(1, '00:00'),
  };
  const stamps = { createdAt: seededAt, updatedAt: seededAt };

  // ---------- cohorts ----------
  // the seats of a track: everyone given a place on day 0 (in a group, or Not placed), so a seat a leaver frees in week 1
  // goes to the waitlist (waitlist.js seatPlan reads overrides.seats)
  const seatsOf = (trackId) => PARTICIPANTS.filter((x) => x.track === trackId && (x.group || x.story === 'notPlaced')).length;
  const cohortName = (id) => (/^cohort-(\d+)$/.test(id) ? `Cohort ${id.slice(7)}` : id);
  const cohort = {
    name: cohortName(cohortId),
    programme: 'Fundamentals of Safe AI',
    status: 'closed',
    startDate: firstWeekStart,
    system: 'v2',
    tracks: [
      { ...TRACKS[0], active: true, overrides: { allowTrackChangeIn: ['governance'], seats: seatsOf('technical') } },
      // the target track's own allowTrackChangeIn decides a track change (requests.js trackAllows): Technical may move in
      { ...TRACKS[1], active: true, overrides: { ...GOVERNANCE_OVERRIDES, allowTrackChangeIn: ['technical'], seats: seatsOf('governance') } },
    ],
    sessionLengthMin: getSetting({}, null, 'sessionLengthMin'),
    sessionCount: getSetting({}, null, 'sessionCount'),
    settings: {
      windows: {
        'feedback.windowHours': getSetting({}, null, 'feedback.windowHours'),
        'checkin.deadlineHours': getSetting({}, null, 'checkin.deadlineHours'),
        'waitlist.replyHours': getSetting({}, null, 'waitlist.replyHours'),
        // the cohort's dates, as the setup assistant stores them (instants in UTC). Every other anchor follows
        // from these through shared/settings.js: the waitlist offers from the day after the confirm deadline
        // until a week after week 1 starts (waitlist.firstOfferAt, lastOfferAt).
        ...anchors,
      },
      // the run flips these; the seed starts on the defaults the brief names (removal Ask me first)
      automations: { 'auto.removeOutOfReach': 'AskFirst', 'auto.publishGroups': 'AskFirst' },
    },
    ...stamps,
  };
  const other = {
    name: cohortName(otherCohortId),
    programme: 'Fundamentals of Safe AI',
    status: 'draft',
    system: 'v2',
    tracks: TRACKS.map((t) => ({ ...t })),
    ...stamps,
  };
  const set = (trackId, key) => getSetting(cohort, trackId, key);
  const L = cohort.sessionLengthMin;
  const N = cohort.sessionCount;

  // ---------- groups and their sessions ----------
  const groupId = (ref) => `${cohortId}-${ref}`;
  const groupByRef = new Map(GROUPS.map((g) => [g.ref, g]));
  const startOf = (g, k) => atLocalTime(addDaysToDate(firstWeekStart, 7 * (k - 1) + g.weekday), g.startLocal, g.tz);
  const dayOf = (g, k) => 7 * (k - 1) + g.weekday + 1;
  // a group's session as free half hours in a person's zone, in week 1 and the same time a day later
  const slotsFor = (g, zone) => {
    const out = [];
    for (const extraDay of [0, 1]) {
      const s = startOf(g, 1) + extraDay * DAY_MS;
      for (let t = 0; t < L; t += 30) out.push(slotAt(s + t * MIN, zone));
    }
    return out;
  };

  // ---------- people ----------
  const people = [];
  for (const t of TEAM) people.push({ ...t, uid: uidOf(t.ref), email: emailOf(t.name), track: null, group: null });
  for (const f of FACILITATORS) {
    const groups = GROUPS.filter((g) => g.fac === f.ref).map((g) => g.ref);
    people.push({ ...f, role: 'facilitator', uid: uidOf(f.ref), email: emailOf(f.name), groups, group: groups[0] ?? null });
  }
  for (const x of PARTICIPANTS) {
    let plan = x.plan;
    if (!plan) {
      const g = groupByRef.get(x.group);
      const last = dayOf(g, N);
      plan = [
        [0, `Placed in ${g.name}; confirms free hours, joins Slack and the calendar`],
        ...(NOTES[x.story] ? [[0, NOTES[x.story]]] : []),
        [last, 'Last session; sends the feedback form; Course reflection opens'],
        [last + 1, 'Sends the reflection; certificate issued'],
      ];
    }
    people.push({ ...x, role: 'participant', uid: uidOf(x.ref), email: emailOf(x.name), joins: JOINS[x.ref] ?? null, plan, final: x.final ?? 'Certified' });
  }
  const byRef = new Map(people.map((x) => [x.ref, x]));

  const docs = [];
  const put = (path, data) => docs.push({ path, data });

  // settings/org: the org record the setup assistant writes (LOGIC 1.1 object 1): the home zone every date is shown
  // in, and the admin count Today's system health reads. Without it Applications, feedback and digests refuse to run.
  put('settings/org', { homeZone: HOME_ZONE, adminCount: TEAM.filter((t) => t.role === 'admin').length, updatedAt: seededAt });
  put(`cohorts/${cohortId}`, cohort);
  // test mode is on (absent means ON): every cohort email goes to the team's test address instead of the person, so the
  // run's emails land in mail/ (the outbox) addressed to the admin's @example.test address, never a real inbox
  put(`cohortPrivate/${cohortId}`, { testRecipients: [emailOf(TEAM.find((t) => t.role === 'admin').name)], testRecipientUids: [uidOf('admin')] });
  put(`cohorts/${otherCohortId}`, other);

  // users/{uid}: the profile the pages read the name from (members carry no name or email, I37)
  for (const x of people) put(`users/${x.uid}`, { name: x.name, email: x.email, journeyStep: 1, ...stamps });

  // staff/{uid}: the admin, and the two operators with their powers in the cast cohort only
  const admin = byRef.get('admin');
  for (const t of people.filter((x) => x.role === 'admin' || x.role === 'operator')) {
    if (t.role === 'admin') {
      put(`staff/${t.uid}`, { role: 'admin', canShortlist: true, email: t.email, name: t.name, addedBy: t.uid, at: seededAt });
    } else {
      const powers = t.powers === 'all' ? [...OPERATOR.powers] : [...t.powers];
      put(`staff/${t.uid}`, { role: OPERATOR.role, email: t.email, name: t.name, addedBy: admin.uid, at: seededAt, powers: { [cohortId]: powers } });
    }
  }

  // applications/{cohortId}_{uid}_{role}: everyone in the course applied
  const trackName = (id) => TRACKS.find((t) => t.id === id).name;
  // the v2 statuses decisions.js writes when a batch is sent (status DecisionSent with the decision); the one held for a
  // reference check is still Scored (undecided), so Decisions shows her as the one left to decide
  const appStatus = (x) => (x.story === 'lateJoiner' ? 'Scored' : 'DecisionSent');
  const decisionOf = (x) => (x.story === 'lateJoiner' ? {} : { decision: x.waitlist ? 'waitlisted' : 'accepted', decisionSentAt: new Date(seededAt.getTime() - 6 * DAY_MS) });
  const appId = (x) => `${cohortId}_${x.uid}_${x.role === 'facilitator' ? 'facilitator' : 'participant'}`;
  for (const x of people.filter((y) => y.role === 'participant' || y.role === 'facilitator')) {
    put(`applications/${appId(x)}`, {
      userId: x.uid,
      cohortId,
      name: x.name,
      email: x.email,
      location: x.city,
      applyingAs: x.role === 'facilitator' ? 'Facilitator' : 'Participant',
      trackInterest: trackName(x.track),
      ageConfirmed: true,
      consentGiven: true,
      status: x.role === 'facilitator' ? 'DecisionSent' : appStatus(x),
      ...(x.role === 'facilitator' ? { decision: 'accepted', decisionSentAt: new Date(seededAt.getTime() - 6 * DAY_MS) } : decisionOf(x)),
      submittedAt: appliedAt,
    });
  }

  // members/{cohortId}_{uid}: everyone who has confirmed by day 0
  const memberKey = (x) => `${cohortId}_${x.uid}`;
  const members = [];
  for (const x of people) {
    if (x.role === 'facilitator') {
      const gs = x.groups.map((r) => groupByRef.get(r));
      members.push({
        x,
        data: {
          cohortId,
          uid: x.uid,
          role: 'facilitator',
          trackId: x.track,
          status: gs.length ? 'Assigned' : 'Pool',
          groupId: gs.length ? groupId(gs[0].ref) : null,
          onboarding: { details: seededAt, freeHours: seededAt },
          tz: x.zone,
          // a pool facilitator is free when the group he covers meets
          availability: sortSlots((gs.length ? gs : [groupByRef.get('gov-e')]).flatMap((g) => slotsFor(g, x.zone))),
          ...stamps,
        },
      });
    } else if (x.role === 'participant' && (x.group || x.story === 'notPlaced')) {
      members.push({
        x,
        data: {
          cohortId,
          uid: x.uid,
          role: 'participant',
          trackId: x.track,
          status: x.group ? 'Placed' : 'NotPlaced',
          groupId: x.group ? groupId(x.group) : null,
          onboarding: { freeHours: seededAt },
          tz: x.zone,
          availability: sortSlots(x.group ? slotsFor(groupByRef.get(x.group), x.zone) : TOO_SHORT),
          ...stamps,
        },
      });
    }
  }
  for (const m of members) put(`members/${memberKey(m.x)}`, m.data);
  // the free hours the people who join later will send (the run types them in)
  for (const x of people) if (x.joins && x.story !== 'notPlaced') x.plannedAvailability = sortSlots(slotsFor(groupByRef.get(x.joins), x.zone));

  for (const g of GROUPS) {
    const id = groupId(g.ref);
    put(`groups/${id}`, {
      cohortId,
      trackId: g.track,
      name: g.name,
      status: 'Published',
      facilitatorUids: [uidOf(g.fac)],
      memberUids: people.filter((x) => x.role === 'participant' && x.group === g.ref).map((x) => x.uid),
      capacity: set(g.track, 'groupMax'),
      visitorCap: set(g.track, 'visitorCap'),
      schedule: { weekday: g.weekday, startLocal: g.startLocal, tz: g.tz, durationMin: L },
      ...stamps,
    });
    for (let k = 1; k <= N; k++) {
      const startAt = startOf(g, k);
      put(`sessions/${id}-s${k}`, {
        cohortId,
        groupId: id,
        trackId: g.track,
        number: k,
        startsAt: new Date(startAt),
        durationMin: L,
        status: 'Scheduled',
        version: 1,
        checkInDeadlineAt: new Date(
          checkinDeadlineAt({ startAt, windowHours: set(g.track, 'feedback.windowHours'), deadlineHours: set(g.track, 'checkin.deadlineHours') }),
        ),
        ...stamps,
      });
    }
  }

  // waitlists/{cohortId}_{trackId}/entries/{applicationId}: the ranked list, as firebase/functions/src/cohort/waitlist.js writes it
  for (const x of people.filter((y) => y.waitlist).sort((a, b) => a.waitlist - b.waitlist)) {
    put(`waitlists/${cohortId}_${x.track}/entries/${appId(x)}`, {
      applicationId: appId(x),
      personId: x.uid,
      cohortId,
      trackId: x.track,
      rank: x.waitlist,
      state: 'Waiting',
      offeredCount: 0,
      lastOfferId: null,
      ...stamps,
    });
  }

  put(`events/cast-seeded-${cohortId}`, {
    cohortId,
    type: 'cast.seeded',
    actorUid: 'system',
    actorRole: 'system',
    objectRef: `cohorts/${cohortId}`,
    before: null,
    after: { people: people.length, members: members.length, groups: GROUPS.length },
    at: seededAt,
    reason: 'Test cast for the real-life run (emulator only)',
  });

  // ---------- what the run must end with ----------
  const req = (ref, kind, status, payload, { requester = ref, decidedBy } = {}) => ({
    id: `cast-req-${ref}`,
    data: {
      cohortId,
      kind,
      status,
      requesterUid: uidOf(requester),
      memberId: memberKey(byRef.get(ref)),
      payload,
      version: 1,
      ...(decidedBy ? { decidedBy: uidOf(decidedBy), decidedAt: seededAt } : {}),
      ...stamps,
    },
  });
  const G = groupId;
  const requests = [
    req('p18', 'switchWeek', 'Done', { fromGroupId: G('tech-c'), toGroupId: G('tech-a'), week: 3 }),
    req('p22', 'switchWeek', 'Done', { fromGroupId: G('tech-c'), toGroupId: G('tech-a'), week: 5, bookedByTeam: true }, { requester: 'op-meera' }),
    req('p15', 'switchGroup', 'Effective', { fromGroupId: G('tech-b'), toGroupId: G('tech-d'), fromWeek: 2 }),
    req('p21', 'switchTrack', 'Effective', { fromTrackId: 'technical', toTrackId: 'governance', toGroupId: G('gov-e'), fromWeek: 3 }, { decidedBy: 'op-meera' }),
    req('p44', 'notPlaced', 'Effective', { choices: [G('tech-b'), G('tech-c'), G('tech-d')], pickedGroupId: G('tech-c') }),
    req('f-rohan', 'substitute', 'Covered', { sessionId: `${G('gov-e')}-s4`, substituteUid: uidOf('f-vikram') }),
  ];
  const finals = Object.fromEntries(people.map((x) => [x.uid, x.final]));

  return { cohortId, otherCohortId, firstWeekStart, seededAt, people, docs, expected: { requests, finals } };
}

// ---------- stories.md ----------
const dayText = (d) => (d < 0 ? `day ${d} (before week 1)` : `day ${d}`);
const FINAL_TEXT = { none: 'no place (never a member)', admin: 'admin throughout', operator: 'operator throughout' };

export function renderStories(cast) {
  const lines = [
    '# The test cast: what should happen to each person, and when',
    '',
    `Rendered from \`people.mjs\` by \`node firebase/scripts/seed-cohort-cast.mjs --stories\`; do not edit by hand. Day 1 is the`,
    'Monday of week 1 (the cohort record\'s first week); day 0 is the seeded state (decisions sent, groups published,',
    'nothing held). Times are in the zone named on the group. "Final" is the record state at the end of the cohort.',
    '',
  ];
  const where = (x) => {
    if (x.role === 'admin' || x.role === 'operator') return `${x.role}, ${x.zone}`;
    const grp = x.role === 'facilitator' ? (x.groups.length ? x.groups.join(' and ') : 'pool') : x.group || 'no group';
    return `${x.role}, ${x.track}, ${grp}, ${x.zone}`;
  };
  for (const x of cast.people) {
    const steps = x.plan.map(([d, t]) => `${dayText(d)}: ${t}`).join('; ');
    lines.push(`- **${x.name}** (${where(x)}): ${steps}. Final: ${FINAL_TEXT[x.final] ?? x.final}.`);
  }
  return `${lines.join('\n')}\n`;
}
