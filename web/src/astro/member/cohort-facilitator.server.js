// The facilitator dashboard (task T28): what /account/facilitator shows, built on the server because LOGIC 4.3 says
// "Facilitator views built by a function". Four parts, from the approved slides (deck-x-fdash.js, "Facilitator
// dashboard" and "The facilitator's week"):
//   1. all my groups     a switch between my groups (or all of them), the next session of each with Join, doc, guide,
//                        Need a substitute and Move (moves happen here, never in Google Calendar)
//   2. check-in due      one tap Held, or Moved / Not held on the check-in page (T25); the G-A4 low form share question
//   3. who came          the attendance grid read from feedback forms (marks, LOGIC 5.5), with the X20 privacy rule
//   4. digest            the nameless weekly summary (E53, B8, R12): only from digest.minAnswers answers, never names
//
// The X20 rule (LOGIC 0.3 and 4.3 "See who sent a form"): for one session a facilitator sees COUNTS only while its
// feedback window is open and until that week's digest is sent or skipped. After that, the names of who sent, never
// what they wrote. A digest that rolled over (under the minimum) keeps its sessions counted, not named, until the
// digest that finally covers them is sent or skipped. With the digest Off, names show at the digest hour that would
// have come after the window closed.
//
// Two parts:
//   buildView(input)               pure: the records in, the view out. Every time is written by shared/time.js in the
//                                  facilitator's zone with the zone name (R14); no clock reads, no dates in code (R8).
//   facilitatorCallables(deps)     the callable facilitatorDashboard { cohortId?, zone? }: reads through deps.db,
//                                  checks the caller is a facilitator of that cohort, then buildView.
//   buildDigest(answers, options)  pure: the nameless digest for the digest job (E53), so the job and this page agree.
//
// Stored shapes read (the same paths as T14 onboarding.js and T23 feedback.js):
//   cohorts/{c}                     name, tracks [{ id, name, overrides }], settings, sessionCount
//   members/{c}_{uid}               role, status, trackId, groupId, tz
//   users/{uid}                     name, tz
//   groups/{g}                      cohortId, trackId, name, status, facilitatorUids, memberUids, schedule, calendar
//   sessions/{s}                    the instance: groupId, number, startsAt, durationMin, status, checkIn,
//                                   checkInDeadlineAt, substituteUids, visitorUids, docId?, guideUrl?
//   windows/{s}                     optional (T24): opensAt, closesAt, extendedUntil, state (one path, C20)
//   answers/{s}_{uid}               counted only (sessionId, void); the text is never read here
//   visits/{s}_{uid}                a one-week switch away (state Booked or Attended): not an expected sender
//   marks/{c}_{uid}_{k}             T24's mark: value, final
//   digests/{g}_{weekKey}           written by the digest job: groupId, sessionIds, sessionNumbers, state (G12: RolledOver,
//                                   ToApprove, Ready, Sent, Skipped, Covered), answerCount, scores { value, facilitation }, quotes,
//                                   themes, sentAt
//
// While this file lives in src/astro/member/ the shared imports are three levels up. Copied into
// firebase/functions/src/cohort/ (INTEGRATION-T28.md) they become ../../shared/: the only two lines to change.

import { CHECKIN_EARLY_MINUTES } from '../../../../shared/logic/session.js';
import { getSetting } from '../../../../shared/settings.js';
import { addDaysToDate, atLocalTime, feedbackWindow, formatDateTime, formatTime, isZone, localDate, toInstant, zoneAbbr, zonedParts } from '../../../../shared/time.js';

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;

export const FD = Object.freeze({
  // facilitator record states that see the dashboard (LOGIC 2.5); the closed ones see "this cohort has ended for you"
  open: ['Invited', 'Accepted', 'DetailsComplete', 'Confirmed', 'Assigned', 'Pool', 'Active', 'Finished', 'SurveySent', 'Certified'],
  closed: ['Ended', 'Withdrew', 'Past'],
  // instance states where a check-in is due (from endAt minus 15 minutes, LOGIC 2.7)
  due: ['Live', 'Ended', 'Unconfirmed'],
  upcoming: ['Scheduled', 'Live'],
  // a digest in one of these states has been dealt with, so names of who sent show (X20)
  // G12 digest.js states: ToApprove and Ready still wait; Covered is neither (a later digest took its sessions, so
  // names stay hidden until that one is Sent or Skipped, X20)
  digestDone: ['Sent', 'Skipped'],
  digestWaiting: ['Waiting', 'RolledOver', 'ToApprove', 'Ready'],
  // participant record states shown as "At risk" to the facilitator (LOGIC 2.4)
  risk: ['AtRisk', 'OutOfReach', 'RemovalPending'],
  away: ['Booked', 'Attended'],
  // the free text questions of the weekly form whose words may reach the facilitator (T23 DEFAULT_FORM). "docs" goes
  // to the course team only and is never quoted.
  quoteFields: ['worked', 'better', 'other'],
  scoreFields: ['value', 'facilitation'],
  maxQuotes: 3,
  maxDigests: 2, // per group, newest first
  maxQuote: 280,
});

// the pages the buttons open; the coordinator may pass deps.links to change any of them
export const LINKS = Object.freeze({
  checkin: (sessionId, result) => `/account/checkin?session=${encodeURIComponent(sessionId)}${result ? `&result=${encodeURIComponent(result)}` : ''}`,
  // the requests page needs the cohort to load (requestsView { cohortId }), then opens the kind for that session
  substitute: (sessionId, cohortId) => `/account/requests?kind=substitute&session=${encodeURIComponent(sessionId)}${cohortId ? `&cohort=${encodeURIComponent(cohortId)}` : ''}`,
  move: (sessionId, cohortId) => `/account/requests?kind=move&session=${encodeURIComponent(sessionId)}${cohortId ? `&cohort=${encodeURIComponent(cohortId)}` : ''}`,
  doc: (docId) => `/account/doc?doc=${encodeURIComponent(docId)}`,
  cohort: (cohortId) => `/account/facilitator?cohort=${encodeURIComponent(cohortId)}`,
});

// ---------- small helpers ----------

// a stored time: a number, a Date, an ISO string with a zone, or a Firestore Timestamp
export function ms(x) {
  if (x == null) return null;
  if (typeof x?.toMillis === 'function') return x.toMillis();
  try {
    return toInstant(x);
  } catch {
    return null;
  }
}

const str = (x, max = 200) => (typeof x === 'string' ? x.trim().slice(0, max) : '');

// "Ananya Kapoor" -> "Ananya K."; one word stays as it is
export function shortName(name) {
  const parts = str(name, 100).split(/\s+/).filter(Boolean);
  if (!parts.length) return 'A member';
  if (parts.length === 1) return parts[0];
  return `${parts[0]} ${parts[parts.length - 1][0].toUpperCase()}.`;
}
export const firstName = (name) => str(name, 100).split(/\s+/)[0] || 'there';

export const hoursText = (min) => {
  const h = min / 60;
  return h === 1 ? '1 hour' : `${Number.isInteger(h) ? h : h.toFixed(1)} hours`;
};

const DAY = { mon: 'Mon', tue: 'Tue', wed: 'Wed', thu: 'Thu', fri: 'Fri', sat: 'Sat', sun: 'Sun' };
const weekdayIn = (instant, zone) => DAY[zonedParts(instant, zone).weekday];

// a time near now reads short: "9:00 pm IST" on the same local day, "Wed 2 Dec, 1:00 am IST" otherwise
export function whenText(instant, now, zone) {
  return localDate(instant, zone) === localDate(now, zone) ? formatTime(instant, zone) : formatDateTime(instant, zone);
}

// whole local days from now to the instant, in the zone: 0 today, 1 tomorrow
function daysAway(instant, now, zone) {
  const a = Date.parse(`${localDate(now, zone)}T00:00:00Z`);
  const b = Date.parse(`${localDate(instant, zone)}T00:00:00Z`);
  return Math.round((b - a) / (24 * HOUR));
}

// The next time a weekday and hh:mm come round in a zone, strictly after an instant (the Sunday 10:00 digest)
export function nextWeekdayAt(after, zone, weekday, hhmm) {
  const today = localDate(after, zone);
  for (let i = 0; i <= 7; i++) {
    const date = addDaysToDate(today, i);
    const at = atLocalTime(date, hhmm, zone);
    if (zonedParts(at, zone).weekday === weekday && at > after) return at;
  }
  return null;
}

const listNames = (names) => (names.length <= 1 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`);
const sessionsLabel = (nums) => {
  const n = [...new Set(nums)].filter(Number.isFinite).sort((a, b) => a - b);
  if (!n.length) return 'This week';
  return n.length === 1 ? `Class ${n[0]}` : `Classes ${listNames(n.map(String))}`;
};

// ---------- the digest (E53) ----------

// The nameless digest from one group's answers since the last digest. answers: [{ values, void, hiddenFromFacilitator }]
// (T23 answer records). Names, uids, times and the order answers came in never reach the result: quotes are sorted
// so the order says nothing about who wrote first. A comment the team hid is left out without saying how many (F28).
export function buildDigest(answers, { minAnswers = 4 } = {}) {
  const usable = (Array.isArray(answers) ? answers : []).filter((a) => a && a.void !== true);
  const count = usable.length;
  if (count < minAnswers) return { state: 'RolledOver', answerCount: count };
  const scores = {};
  for (const f of FD.scoreFields) {
    const xs = usable.map((a) => a.values?.[f]).filter((v) => typeof v === 'number' && Number.isFinite(v));
    scores[f] = xs.length ? Math.round((xs.reduce((s, v) => s + v, 0) / xs.length) * 10) / 10 : null;
  }
  const quotes = [];
  for (const a of usable) {
    if (a.hiddenFromFacilitator) continue;
    for (const f of FD.quoteFields) {
      const t = str(a.values?.[f], 2000);
      if (t) quotes.push(t.length > FD.maxQuote ? `${t.slice(0, FD.maxQuote - 1).trimEnd()}…` : t);
    }
  }
  quotes.sort((x, y) => x.localeCompare(y));
  return { state: 'Ready', answerCount: count, scores, quotes };
}

// ---------- the view (pure) ----------

const MARK = {
  Attended: ['d', 'Sent the form'],
  AttendedElsewhere: ['o', 'In another group'],
  NotHeldForThem: ['n', 'Not counted for them'],
  PendingCheckin: ['w', 'Waiting for the check-in'],
  OpenNow: ['p', 'Form still open'],
};

function markCell(mark) {
  if (!mark) return { mark: 'w', label: 'Not counted yet' };
  if (mark.value === 'Missed') return { mark: 'x', label: mark.final ? 'Missed' : 'Missed, can still make it up' };
  const m = MARK[mark.value];
  return m ? { mark: m[0], label: m[1] } : { mark: 'w', label: 'Not counted yet' };
}

/**
 * input: {
 *   now, uid, zone (the facilitator's), cohort, record (my member record), cohorts [{ id, name }],
 *   me { name }, groups [{ id, ... }], sessions [{ id, ... }] (my groups' and the ones I cover),
 *   coverGroups { groupId: group } (groups I only cover as a substitute), people { uid: { name, tz, status, groupId } },
 *   marks { `${uid}_${k}`: mark }, sent { sessionId: n }, away { sessionId: n }, windows { sessionId: window },
 *   digests [{ id, ... }], groupNames { groupId: name }, links?, guideUrl?(cohort, trackId, k)
 * }
 */
export function buildView(input) {
  const { now, uid, cohort, record } = input;
  const zone = isZone(input.zone) ? input.zone : 'UTC';
  const links = { ...LINKS, ...(input.links || {}) };
  const track = (cohort?.tracks || []).find((t) => t.id === record?.trackId) || null;
  const trackId = track?.id ?? record?.trackId;
  const set = (key) => getSetting(cohort, trackId, key);
  const W = set('feedback.windowHours');
  const deadlineHours = set('checkin.deadlineHours');
  const minShare = set('attendance.minFormShare');
  const minNotice = set('move.minNoticeHours');
  const newDateDays = set('notHeld.newDateDays');
  const sessionCount = set('sessionCount');
  const digestMode = set('auto.digest');
  const cadence = set('digest.cadence');
  const digestDay = set('digest.day');
  const digestHour = set('digest.hour');
  const minAnswers = set('digest.minAnswers');
  const digestOn = digestMode !== 'Off' && cadence !== 'off';

  const base = {
    zone,
    zoneAbbr: zoneAbbr(now, zone),
    seed: str(uid, 128), // the facilitator's own Notionists face (T01: seed = user id)
    hello: `Hi ${firstName(input.me?.name)}`,
    eyebrow: ['Facilitator', str(cohort?.name, 100), str(track?.name, 100)].filter(Boolean).join(' · '),
    cohorts: (input.cohorts || []).map((c) => ({ id: c.id, name: str(c.name, 100) || 'Cohort', href: links.cohort(c.id), current: c.id === cohort?.id })),
  };
  if (!record) return { ...base, state: 'notFacilitator' };
  if (FD.closed.includes(record.status)) return { ...base, state: 'ended' };

  const people = input.people || {};
  const marks = input.marks || {};
  const sent = input.sent || {};
  const away = input.away || {};
  const windows = input.windows || {};
  const groupNames = input.groupNames || {};
  const allSessions = (input.sessions || []).filter((s) => s && s.id);
  const groups = [...(input.groups || [])].filter((g) => g && (g.facilitatorUids || []).includes(uid)).sort((a, b) => str(a.name).localeCompare(str(b.name)));
  const coverGroups = input.coverGroups || {};
  const groupOf = (id) => groups.find((g) => g.id === id) || coverGroups[id] || null;
  const isRegular = (gid) => groups.some((g) => g.id === gid);
  const mySessions = allSessions.filter((s) => isRegular(s.groupId) || (s.substituteUids || []).includes(uid));

  if (!groups.length && !mySessions.length) {
    return { ...base, state: record.status === 'Pool' ? 'pool' : 'empty', track: str(track?.name, 100) };
  }

  // the times of one instance
  const timesOf = (s) => {
    const start = ms(s.startsAt);
    const end = start + (Number(s.durationMin) || set('sessionLengthMin')) * MINUTE;
    const w = windows[s.id] || {};
    const derived = feedbackWindow(start, W);
    const opensAt = ms(w.opensAt) ?? derived.opensAt;
    const closesAt = ms(w.extendedUntil) ?? ms(w.closesAt) ?? derived.closesAt;
    const deadline = ms(s.checkInDeadlineAt) ?? closesAt + deadlineHours * HOUR;
    return { start, end, opensAt, closesAt, deadline, open: now >= opensAt && now < closesAt, closed: now >= closesAt };
  };
  const expectedOf = (s, g) => Math.max(0, (g?.memberUids || []).length + (s.visitorUids || []).length - (away[s.id] || 0));
  const countText = (s, g) => `${sent[s.id] || 0} of ${expectedOf(s, g)}`;
  const digestFor = (s) => (input.digests || []).filter((d) => (d.sessionIds || []).includes(s.id));
  const revealed = (s, t) => {
    if (!t.closed) return false;
    if (digestFor(s).some((d) => FD.digestDone.includes(d.state))) return true;
    if (!digestOn) {
      const at = nextWeekdayAt(t.closesAt, zone, digestDay, digestHour);
      return at != null && now >= at;
    }
    return false;
  };
  const nextDigestAt = digestOn && cadence === 'weekly' ? nextWeekdayAt(now, zone, digestDay, digestHour) : null;

  // ----- group switch -----
  const nextOf = (gid) =>
    allSessions
      .filter((s) => s.groupId === gid && FD.upcoming.includes(s.status) && timesOf(s).end > now)
      .sort((a, b) => ms(a.startsAt) - ms(b.startsAt))[0] || null;
  const anyOf = (gid) => allSessions.filter((s) => s.groupId === gid && s.status !== 'Cancelled').sort((a, b) => ms(a.startsAt) - ms(b.startsAt));
  const slotText = (gid) => {
    const s = nextOf(gid) || anyOf(gid).at(-1);
    return s ? `${weekdayIn(ms(s.startsAt), zone)} ${formatTime(ms(s.startsAt), zone)}` : '';
  };
  const switchList = groups.map((g) => ({ id: g.id, label: [str(g.name, 60), slotText(g.id).split(' ')[0]].filter(Boolean).join(' · ') }));

  // ----- check-in due, and check-ins that can still change -----
  const due = [];
  const checked = [];
  for (const s of mySessions) {
    const g = groupOf(s.groupId);
    const t = timesOf(s);
    const title = `${str(g?.name, 60) || 'Your group'} · Class ${s.number}`;
    if (!s.checkIn && FD.due.includes(s.status) && now >= t.end - CHECKIN_EARLY_MINUTES * MINUTE && now < t.deadline) {
      const n = sent[s.id] || 0;
      const exp = expectedOf(s, g);
      const low = exp > 0 && n * 100 < minShare * exp;
      due.push({
        sessionId: s.id,
        groupId: s.groupId,
        title,
        when: now < t.end ? `ends ${whenText(t.end, now, zone)}` : `ended ${whenText(t.end, now, zone)}`,
        formLine: t.open
          ? `Feedback form open until ${whenText(t.closesAt, now, zone)}. ${n} of ${exp} sent so far.`
          : `Feedback form closed. ${n} of ${exp} sent it.`,
        late: s.status === 'Unconfirmed' ? `Please check in by ${whenText(t.deadline, now, zone)}. After that it counts as held.` : '',
        lowShare: low ? `Only ${n} of ${exp} sent the form. Was it held?` : '',
        moved: links.checkin(s.id, 'Moved'),
        notHeld: links.checkin(s.id, 'NotHeld'),
        page: links.checkin(s.id),
        sortAt: t.end,
      });
    } else if (s.checkIn && now < t.deadline) {
      const r = s.checkIn.result;
      const line = r === 'Held' ? 'checked in as held' : r === 'Moved' ? 'checked in as moved' : 'checked in as not held';
      let next = `You can change it until ${whenText(t.deadline, now, zone)}.`;
      let href = links.checkin(s.id);
      let action = 'Change';
      if (r === 'NotHeld' && s.status === 'NotHeld') {
        const at = ms(s.checkIn.at);
        const by = at != null ? at + newDateDays * 24 * HOUR : null;
        if (by != null && now < by) {
          next = `Pick a new date by ${whenText(by, now, zone)}. After that the team picks one.`;
          href = links.move(s.id, s.cohortId);
          action = 'Pick a new date';
        }
      }
      checked.push({ sessionId: s.id, groupId: s.groupId, text: `${title}: ${line}. ${next}`, href, action, sortAt: t.end });
    }
  }
  due.sort((a, b) => a.sortAt - b.sortAt);
  checked.sort((a, b) => b.sortAt - a.sortAt);

  // ----- next sessions: one per group I lead, and each one I cover -----
  const nextList = [];
  const covering = mySessions.filter((s) => !isRegular(s.groupId) && FD.upcoming.includes(s.status) && timesOf(s).end > now);
  for (const s of [...groups.map((g) => nextOf(g.id)).filter(Boolean), ...covering]) {
    const g = groupOf(s.groupId);
    const regular = isRegular(s.groupId);
    const t = timesOf(s);
    const d = daysAway(t.start, now, zone);
    const rel = s.status === 'Live' || now >= t.start ? 'Live now' : d <= 0 ? 'Today' : d === 1 ? 'Tomorrow' : `In ${d} days`;
    const others = (g?.facilitatorUids || []).filter((f) => f !== uid).map((f) => shortName(people[f]?.name));
    const groupTz = g?.schedule?.tz;
    const groupTime = isZone(groupTz) && formatTime(t.start, groupTz) !== formatTime(t.start, zone) ? `${formatTime(t.start, groupTz)}, the group's time` : '';
    const meta = [
      `Class ${s.number}`,
      str(track?.name, 100),
      `${(g?.memberUids || []).length} people`,
      hoursText(Number(s.durationMin) || set('sessionLengthMin')),
      regular ? (others.length ? `with ${listNames(others)}` : '') : 'You are covering this one',
    ].filter(Boolean);
    const actions = [];
    const meet = str(g?.calendar?.meetLink, 300);
    if (/^https:\/\//.test(meet)) actions.push({ label: g?.calendar?.cohost === 'added' ? 'Join as co-host' : 'Join the call', href: meet, kind: 'primary', external: true });
    if (s.docId) actions.push({ label: 'Class doc', href: links.doc(s.docId), kind: 'ghost' });
    // only https:// or a site path reaches an href (as participant.js safeHref): never javascript: or data:
    const guideRaw = String((typeof input.guideUrl === 'function' ? input.guideUrl(cohort, trackId, s.number) : str(s.guideUrl, 300)) || '');
    const guide = /^https:\/\/[^\s"'<>]+$/i.test(guideRaw) || /^\/(?!\/)[^\s"'<>]*$/.test(guideRaw) ? guideRaw : '';
    if (guide) actions.push({ label: `Facilitator guide, Class ${s.number}`, href: guide, kind: 'ghost' });
    if (regular && s.status === 'Scheduled' && now < t.start) actions.push({ label: 'Need a substitute', href: links.substitute(s.id, s.cohortId), kind: 'line' });
    const canMove = regular && s.status === 'Scheduled' && now < t.start - minNotice * HOUR;
    const visitors = (s.visitorUids || []).map((v) => {
      const home = groupNames[people[v]?.groupId];
      return `${shortName(people[v]?.name)}, visitor${home ? ` from ${home}` : ''}`;
    });
    nextList.push({
      sessionId: s.id,
      groupId: s.groupId,
      covering: !regular,
      rel,
      title: `${str(g?.name, 60) || 'A group'} · ${formatDateTime(t.start, zone)}`,
      groupTime,
      meta: meta.join(' · '),
      visitors,
      actions,
      move: canMove ? links.move(s.id, s.cohortId) : '',
      sortAt: t.start,
    });
  }
  nextList.sort((a, b) => a.sortAt - b.sortAt);

  // ----- who came, from feedback forms -----
  const attendance = groups.map((g) => {
    const byNumber = new Map();
    for (const s of anyOf(g.id)) byNumber.set(s.number, s); // the latest instance of each number wins
    const notes = [];
    const cols = [];
    for (let k = 1; k <= sessionCount; k++) {
      const s = byNumber.get(k);
      if (!s) {
        cols.push({ k, label: `S${k}`, state: 'future' });
        continue;
      }
      const t = timesOf(s);
      if (s.status === 'NotHeld') cols.push({ k, label: `S${k}`, state: 'notHeld', title: 'Not held' });
      else if (s.status === 'Scheduled' && now < t.start) cols.push({ k, label: `S${k}`, state: 'future' });
      else if (revealed(s, t)) cols.push({ k, label: `S${k}`, state: 'shown' });
      else {
        cols.push({ k, label: `S${k}`, state: 'counts', count: countText(s, g) });
        if (t.open) notes.push(`Class ${k}: ${countText(s, g)} sent the form so far. Open until ${whenText(t.closesAt, now, zone)}.`);
        else if (t.closed || now >= t.end) {
          const at = digestOn && cadence === 'weekly' ? nextWeekdayAt(Math.max(now, t.closesAt), zone, digestDay, digestHour) : null;
          notes.push(`Class ${k}: ${countText(s, g)} sent the form. Their answers go into the feedback summary${at ? ` on ${formatDateTime(at, zone)}` : ''}, without names.`);
        }
      }
    }
    const rows = (g.memberUids || [])
      .map((m) => {
        const p = people[m] || {};
        const cells = cols.map((c) => {
          if (c.state === 'future') return { mark: 'f', label: 'Not yet' };
          if (c.state === 'notHeld') return { mark: 'n', label: 'Not held' };
          if (c.state === 'counts') return { mark: 'h', label: 'Shown in the next feedback summary, without names' };
          return markCell(marks[`${m}_${c.k}`]);
        });
        return { name: shortName(p.name), zone: isZone(p.tz) ? zoneAbbr(now, p.tz) : '', risk: FD.risk.includes(p.status), cells };
      })
      .sort((a, b) => a.name.localeCompare(b.name));
    const sNext = nextOf(g.id) || anyOf(g.id).at(-1);
    const others = (g.facilitatorUids || []).filter((f) => f !== uid).map((f) => shortName(people[f]?.name));
    return {
      groupId: g.id,
      name: str(g.name, 60),
      track: str(track?.name, 100),
      when: [slotText(g.id), others.length ? `with ${listNames(others)}` : ''].filter(Boolean).join(' · '),
      cols,
      rows,
      notes,
      empty: !sNext,
    };
  });

  // ----- the digest -----
  const items = [];
  const waiting = [];
  for (const g of groups) {
    const ds = (input.digests || []).filter((d) => d.groupId === g.id);
    ds.filter((d) => d.state === 'Sent' && (d.answerCount || 0) >= minAnswers)
      .sort((a, b) => (ms(b.sentAt) || 0) - (ms(a.sentAt) || 0))
      .slice(0, FD.maxDigests)
      .forEach((d) => {
        const sentAt = ms(d.sentAt);
        const score = (v) => (typeof v === 'number' && Number.isFinite(v) ? v.toFixed(1) : '');
        items.push({
          groupId: g.id,
          title: `${str(g.name, 60)} · ${sessionsLabel(d.sessionNumbers || [])}`,
          value: score(d.scores?.value),
          facilitation: score(d.scores?.facilitation),
          meta: `${d.answerCount} answers${sentAt != null ? ` · sent ${formatDateTime(sentAt, zone)}` : ''}`,
          themes: (d.themes || []).slice(0, 4).map((x) => ({ text: str(x?.text ?? x, 60), tone: x?.tone === 'warn' ? 'warn' : 'ok' })).filter((x) => x.text),
          quotes: (d.quotes || []).slice(0, FD.maxQuotes).map((q) => str(q, FD.maxQuote + 1)).filter(Boolean),
          sortAt: sentAt || 0,
        });
      });
    for (const d of ds.filter((x) => FD.digestWaiting.includes(x.state))) {
      waiting.push({ groupId: g.id, text: `${str(g.name, 60)} · ${sessionsLabel(d.sessionNumbers || [])}: not enough answers yet. They go into the next summary.` });
    }
  }
  items.sort((a, b) => b.sortAt - a.sortAt);
  let nextText = '';
  if (!digestOn) nextText = 'The feedback summary is off for this cohort.';
  else if (nextDigestAt != null) nextText = `Next feedback summary: ${formatDateTime(nextDigestAt, zone)}${digestMode === 'AskFirst' ? ', after the team has looked at it' : ''}.`;
  else if (cadence === 'eachSession') nextText = 'A feedback summary comes after each class.';
  else if (cadence === 'end') nextText = 'One feedback summary comes after the last class.';

  return {
    ...base,
    state: 'dashboard',
    track: str(track?.name, 100),
    groups: switchList,
    due,
    checked,
    next: nextList,
    attendance,
    digest: { on: digestOn, min: minAnswers, nextText, items, waiting },
  };
}

// ---------- the callable ----------

export class FacilitatorError extends Error {
  constructor(code) {
    super(code);
    this.name = 'FacilitatorError';
    this.code = code;
  }
}

// HttpsError codes for the callable wrapper in index.js
export function toHttpsError(e, HttpsError) {
  if (e instanceof FacilitatorError) {
    const code = e.code === 'unauthenticated' ? 'unauthenticated' : e.code === 'invalid' ? 'invalid-argument' : 'permission-denied';
    return new HttpsError(code, e.code, { code: e.code });
  }
  return new HttpsError('internal', 'error');
}

const ID = /^[A-Za-z0-9_-]{1,100}$/;
const chunks = (xs, n = 30) => Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, i * n + n));

/**
 * deps: { db (Firestore-like: doc(path).get() -> { exists, id, data() }; collection(name).where(f, op, v)...get() ->
 *        { docs: [{ id, data() }] }; the Admin SDK fits as it is), now(), org { homeZone }, links?, guideUrl? }
 */
export function facilitatorCallables(deps) {
  const getDoc = async (path) => {
    const s = await deps.db.doc(path).get();
    return s.exists ? { id: s.id ?? path.split('/').pop(), ...s.data() } : null;
  };
  const query = async (col, wheres) => {
    let q = deps.db.collection(col);
    for (const [f, op, v] of wheres) q = q.where(f, op, v);
    const s = await q.get();
    return s.docs.map((d) => ({ id: d.id, ...d.data() }));
  };
  const count = async (col, wheres) => {
    let q = deps.db.collection(col);
    for (const [f, op, v] of wheres) q = q.where(f, op, v);
    if (typeof q.count === 'function') {
      const agg = await q.count().get();
      return agg.data().count;
    }
    return (await q.get()).docs.length;
  };

  async function facilitatorDashboard(req) {
    const uid = req?.auth?.uid;
    if (!uid) throw new FacilitatorError('unauthenticated');
    const data = req.data || {};
    if (data.cohortId != null && !(typeof data.cohortId === 'string' && ID.test(data.cohortId))) throw new FacilitatorError('invalid');
    const now = deps.now();

    // my facilitator records, newest cohort first; the asked cohort, or the first open one
    const records = (await query('members', [['uid', '==', uid], ['role', '==', 'facilitator']])).filter((r) => [...FD.open, ...FD.closed].includes(r.status));
    const record = data.cohortId ? records.find((r) => r.cohortId === data.cohortId) : records.find((r) => FD.open.includes(r.status)) || records[0];
    const user = (await getDoc(`users/${uid}`)) || {};
    const zone = [record?.tz, user.tz, data.zone, deps.org?.homeZone].find(isZone) || 'UTC';
    const cohortList = [];
    for (const r of records) {
      const c = await getDoc(`cohorts/${r.cohortId}`);
      if (c) cohortList.push({ id: r.cohortId, name: c.name });
    }
    const cohort = record ? await getDoc(`cohorts/${record.cohortId}`) : null;
    const input = { now, uid, zone, cohort, record: cohort ? record : null, cohorts: cohortList.length > 1 ? cohortList : [], me: { name: user.name }, links: deps.links, guideUrl: deps.guideUrl };
    if (!cohort || !record || FD.closed.includes(record.status)) return buildView(input);
    const c = record.cohortId;

    const groups = await query('groups', [['cohortId', '==', c], ['facilitatorUids', 'array-contains', uid]]);
    const sessions = [];
    for (const g of groups) sessions.push(...(await query('sessions', [['groupId', '==', g.id]])));
    const covered = (await query('sessions', [['cohortId', '==', c], ['substituteUids', 'array-contains', uid]])).filter((s) => !groups.some((g) => g.id === s.groupId));
    sessions.push(...covered);
    const coverGroups = {};
    for (const gid of new Set(covered.map((s) => s.groupId))) {
      const g = await getDoc(`groups/${gid}`);
      if (g && g.cohortId === c) coverGroups[gid] = g;
    }

    // the people: members of my groups, co-facilitators, visitors
    const memberUids = [...new Set(groups.flatMap((g) => g.memberUids || []))];
    const otherUids = [...new Set([...groups, ...Object.values(coverGroups)].flatMap((g) => [...(g.facilitatorUids || []), ...(g.memberUids || [])]))];
    const visitorUids = [...new Set(sessions.flatMap((s) => s.visitorUids || []))];
    const people = {};
    for (const p of new Set([...memberUids, ...otherUids, ...visitorUids])) {
      if (p === uid) continue;
      const [u, m] = [await getDoc(`users/${p}`), await getDoc(`members/${c}_${p}`)];
      people[p] = { name: u?.name, tz: m?.tz || u?.tz, status: m?.status, groupId: m?.groupId };
    }
    const groupNames = {};
    for (const gid of new Set(visitorUids.map((v) => people[v]?.groupId).filter(Boolean))) {
      const g = groups.find((x) => x.id === gid) || (await getDoc(`groups/${gid}`));
      if (g) groupNames[gid] = g.name;
    }

    // marks of my members, read as a page of queries (30 uids each): T24's marks/ only (REVIEW-CODE-2 M4, C20)
    const marks = {};
    for (const part of chunks(memberUids)) {
      for (const m of await query('marks', [['cohortId', '==', c], ['uid', 'in', part]])) marks[`${m.uid}_${m.number}`] = m;
    }

    // T24's windows/ (one path)
    const windows = {};
    for (const s of sessions) {
      const w = await getDoc(`windows/${s.id}`);
      if (w) windows[s.id] = w;
    }
    const digests = [];
    for (const g of groups) digests.push(...(await query('digests', [['groupId', '==', g.id]])));

    // counts only for sessions that have started and are not Not held or Cancelled; visits away per session
    const sent = {};
    const away = {};
    for (const s of sessions) {
      const start = ms(s.startsAt);
      if (start == null || now < start || ['NotHeld', 'Cancelled', 'Scheduled'].includes(s.status)) continue;
      sent[s.id] = await count('answers', [['sessionId', '==', s.id], ['void', '==', false]]);
      const g = groups.find((x) => x.id === s.groupId) || coverGroups[s.groupId];
      let n = 0;
      for (const m of g?.memberUids || []) {
        const v = await getDoc(`visits/${s.id}_${m}`);
        if (v && FD.away.includes(v.state)) n++;
      }
      away[s.id] = n;
    }

    return buildView({ ...input, groups, sessions, coverGroups, people, marks, sent, away, windows, digests, groupNames });
  }

  return { facilitatorDashboard };
}
