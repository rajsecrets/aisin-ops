// Admin Feedback (2.11, gap filler G17): the pure view model of the Feedback screen. No DOM, no Firebase.
//
// Approved design: mockups/cohort-admin slide 49 ("Names for the team, nameless for facilitators"), slide 11
// (workflow 9, the weekly summary) and slide 43 (who sent the form). Rules: LOGIC.md 2.8 (feedback window), 3.1
// automation 42 `auto.digest`, E53 (digest), 4.3 ("See who sent a form", "Read answers with names", "Read the
// digest", "Hide a comment from the facilitator"), I26, I27, case 18 and 65; DECISIONS-v3 B8, R12 and "Weekly
// feedback form" (two required 1 to 10 scales: value, facilitation; T23 DEFAULT_FORM).
//
// buildFeedback(input) -> vm. input:
//   now (ms, server), zone (the viewer's, from the shell), homeZone
//   viewer   { uid, role: 'admin' | 'operator', powers: [...in this cohort], leads: [groupIds they facilitate] }
//   cohort   { id, name, status, tracks [{ id, name }], settings, settingsVersion }
//   groups   [{ id, name, trackId, facilitatorUids }]
//   sessions [{ id, groupId, number, startsAt, status, window: { state, closesAt }, expected, sent,
//              scores: { value, facilitation } | null }]     (feedbackOverview, INTEGRATION-G17.md)
//   answers  [{ answerId, sessionId, uid?, name?, values: { worked, better, other, docs }, private?, hidden,
//              hiddenReason?, version }]                     (only the ones with words in them)
//   digests  [{ id, groupId, state, label, answerCount, sentCount, builtAt }]   (G12 digestList items)
//   people   { uid: { name } }
//   week     optional session number; group optional group id ('all' or absent: every group)
//
// Who sees what (LOGIC 4.1 and 4.3; the server strips the same way, this is the second lock):
//   names on answers     admin, or the `feedback` power, never for a group the viewer leads (R12, case 18)
//   scores and words     admin, `feedback` or `reports` (reports: without names)
//   who sent (counts)    every power that opens the screen (`attendance` too)
//   summaries            admin or `feedback`; Approve also needs `approve` (digest.js teamOf)
//   hide from facilitator  whoever sees names on that answer, and only before that week's summary is Sent or Skipped
//   settings             `settings` for cadence, day and minimum; `automations` for the mode

import { formatDateTime, formatTime, isZone } from '../../../../shared/time.js';
import { getSetting } from '../../../../shared/settings.js';

export const LOW_SHARE = 0.5; // under half of the expected senders, once the form has closed: a low response flag
export const SCALE_MAX = 10; // T23 FEEDBACK.scale.max
export const MODES = Object.freeze([
  { value: 'Automatic', label: 'Automatic' },
  { value: 'AskFirst', label: 'Ask me first' },
  { value: 'Off', label: 'Off' },
]);
export const CADENCES = Object.freeze([
  { value: 'eachSession', label: 'Each session' },
  { value: 'weekly', label: 'Weekly' },
  { value: 'end', label: 'At the end' },
]);
export const DAYS = Object.freeze({ mon: 'Monday', tue: 'Tuesday', wed: 'Wednesday', thu: 'Thursday', fri: 'Friday', sat: 'Saturday', sun: 'Sunday' });
export const FIELDS = Object.freeze({
  worked: { label: 'What worked well', toFacilitator: true },
  better: { label: 'One thing to do better', toFacilitator: true },
  other: { label: 'Anything else', toFacilitator: true },
  docs: { label: 'About the doc and readings', toFacilitator: false, note: 'Course team only' },
});
export const HIDE_REASONS = Object.freeze(['About another participant', 'Personal details', 'Unkind or hurtful']);
// digest states (digest.js STATE): the ones still waiting on someone, and the ones dealt with
const WAITING = ['ToApprove', 'Ready', 'RolledOver'];
const DONE = ['Sent', 'Skipped'];

export const toMs = (x) => {
  if (x == null) return null;
  if (typeof x === 'number') return Number.isFinite(x) ? x : null;
  if (x instanceof Date) return x.getTime();
  if (typeof x.toMillis === 'function') return x.toMillis();
  if (typeof x === 'string') {
    const n = Date.parse(x);
    return Number.isFinite(n) ? n : null;
  }
  return null;
};

/** "Priya Sharma" -> "Priya S." */
export function shortName(name) {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '';
  return parts.length === 1 ? parts[0] : `${parts[0]} ${parts[parts.length - 1][0]}.`;
}

/** ['A', 'D'] -> "A and D"; three or more with commas */
export function listWords(xs) {
  const a = xs.filter(Boolean);
  if (a.length <= 1) return a.join('');
  return `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}`;
}

/** '10:00' -> '10:00 am', '18:30' -> '6:30 pm' */
export function hhmmWords(hhmm) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm || ''));
  if (!m) return '';
  const h = Number(m[1]);
  return `${h % 12 === 0 ? 12 : h % 12}:${m[2]} ${h < 12 ? 'am' : 'pm'}`;
}

/** One decimal, "8.6"; null stays null */
export const score1 = (x) => (typeof x === 'number' && Number.isFinite(x) ? (Math.round(x * 10) / 10).toFixed(1) : null);

export const letterOf = (g) => {
  const m = /([A-Z0-9]+)\s*$/.exec(String(g?.name || ''));
  return m ? m[1] : String(g?.name || g?.id || '');
};

export function access(viewer, groupId) {
  const p = new Set(viewer?.powers || []);
  const admin = viewer?.role === 'admin';
  const leads = (viewer?.leads || []).includes(groupId);
  const feedback = admin || p.has('feedback');
  return {
    names: feedback && !leads,
    words: feedback || p.has('reports'),
    scores: feedback || p.has('reports'),
    digests: feedback,
    approve: admin || (p.has('feedback') && p.has('approve')),
    leads,
  };
}

export function settingsAccess(viewer) {
  const p = new Set(viewer?.powers || []);
  const admin = viewer?.role === 'admin';
  return { settings: admin || p.has('settings'), automations: admin || p.has('automations') };
}

// The window in words (LOGIC 2.8): open until a time in the viewer's zone, closed, not held
function windowWords(s, zone, now) {
  const st = s.status;
  if (st === 'Cancelled') return { tone: 'muted', text: 'Cancelled' };
  if (st === 'NotHeld' || s.window?.state === 'Void') return { tone: 'warn', text: 'Not held, answers kept for the team' };
  const starts = toMs(s.startsAt);
  if (starts != null && starts > now) return { tone: 'muted', text: `Starts ${formatDateTime(starts, zone)}` };
  const closes = toMs(s.window?.closesAt);
  const state = s.window?.state || (closes != null && closes > now ? 'Open' : 'Closed');
  if (state === 'Open' && closes != null && closes > now) return { tone: 'info', text: `Form open until ${formatTime(closes, zone)}`, open: true };
  if (state === 'Final') return { tone: 'ok', text: 'Form closed, attendance final' };
  return { tone: 'ok', text: 'Form closed' };
}

function closed(s, now) {
  if (s.status === 'NotHeld' || s.status === 'Cancelled' || s.window?.state === 'Void') return false;
  const st = s.window?.state;
  if (st === 'Closed' || st === 'Final') return true;
  const closes = toMs(s.window?.closesAt);
  return closes != null && closes <= now;
}

/** The low response flag of one session, once its form has closed: under LOW_SHARE of who was expected, or under the
 * digest minimum (those answers roll into the next summary, LOGIC case 65) */
export function lowOf(s, now, minAnswers) {
  const expected = Math.max(0, Number(s.expected) || 0);
  const sent = Math.max(0, Number(s.sent) || 0);
  if (!closed(s, now) || !expected) return null;
  if (sent / expected < LOW_SHARE) return `Low response: ${sent} of ${expected} sent`;
  if (sent < minAnswers) return `Under ${minAnswers} answers: rolls into the next summary`;
  return null;
}

export function weeksOf(sessions, now) {
  const started = sessions.filter((s) => (toMs(s.startsAt) ?? Infinity) <= now).map((s) => s.number);
  const all = [...new Set(sessions.map((s) => s.number).filter(Number.isFinite))].sort((a, b) => a - b);
  const current = started.length ? Math.max(...started) : null;
  return { all, current };
}

/** The digest record that covers a session's group this round: the waiting one, else the newest */
function digestFor(digests, groupId, number) {
  const mine = digests.filter((d) => d.groupId === groupId);
  const wanted = mine.filter((d) => !d.label || d.label.includes(String(number)) || /week/i.test(d.label));
  const pick = (xs) => xs.sort((a, b) => (toMs(b.builtAt) ?? 0) - (toMs(a.builtAt) ?? 0))[0] || null;
  return pick(wanted.filter((d) => WAITING.includes(d.state))) || pick(wanted.filter((d) => DONE.includes(d.state))) || null;
}

export function buildFeedback(input) {
  const now = toMs(input.now) ?? 0;
  const zone = isZone(input.zone) ? input.zone : input.homeZone;
  const viewer = input.viewer || {};
  const cohort = input.cohort || { id: '', name: '' };
  const people = input.people || {};
  const groups = [...(input.groups || [])].sort((a, b) => letterOf(a).localeCompare(letterOf(b), 'en', { numeric: true }));
  const groupById = new Map(groups.map((g) => [g.id, g]));
  const trackName = (id) => (cohort.tracks || []).find((t) => t.id === id)?.name || '';
  const sessions = (input.sessions || []).filter((s) => groupById.has(s.groupId));
  const digests = input.digests || [];
  const weeks = weeksOf(sessions, now);
  const week = Number.isFinite(input.week) && weeks.all.includes(input.week) ? input.week : weeks.current;
  const groupFilter = input.group && groupById.has(input.group) ? input.group : 'all';
  const minAnswers = getSetting(cohort, null, 'digest.minAnswers');
  const isAdmin = viewer.role === 'admin';
  const anyDigests = isAdmin || (viewer.powers || []).includes('feedback');
  const anyScores = anyDigests || (viewer.powers || []).includes('reports');

  // the group filter: All groups, then one tab per group (slide 49 top right)
  const tabs = [{ id: 'all', label: 'All groups', on: groupFilter === 'all' }, ...groups.map((g) => ({ id: g.id, label: letterOf(g), name: g.name, on: groupFilter === g.id }))];
  const shown = groups.filter((g) => groupFilter === 'all' || g.id === groupFilter);
  const facNames = (g) => listWords((g.facilitatorUids || []).map((u) => shortName(people[u]?.name)).filter(Boolean));

  // ---- per session and group: forms against who was expected, the scores, the window, the flags ----
  const rows = [];
  const flags = [];
  for (const g of shown) {
    const s = sessions.find((x) => x.groupId === g.id && x.number === week);
    const a = access(viewer, g.id);
    const base = { groupId: g.id, group: g.name, letter: letterOf(g), track: trackName(g.trackId), facilitators: facNames(g) };
    if (!s) {
      rows.push({ ...base, none: true, status: { tone: 'muted', text: week ? `No session ${week} yet` : 'No session yet' } });
      continue;
    }
    const expected = Math.max(0, Number(s.expected) || 0);
    const sent = Math.max(0, Number(s.sent) || 0);
    const status = windowWords(s, zone, now);
    if ((toMs(s.startsAt) ?? 0) > now) {
      rows.push({ ...base, sessionId: s.id, number: s.number, none: true, status });
      continue;
    }
    const scores = a.scores && s.scores && sent > 0 ? { value: score1(s.scores.value), facilitation: score1(s.scores.facilitation) } : null;
    const low = lowOf(s, now, minAnswers);
    const row = {
      ...base,
      sessionId: s.id,
      number: s.number,
      when: toMs(s.startsAt) != null ? formatDateTime(toMs(s.startsAt), zone) : '',
      sent,
      expected,
      count: expected ? `${sent} of ${expected} sent` : `${sent} sent`,
      share: expected ? Math.min(1, sent / expected) : 0,
      scores,
      status,
      low,
    };
    rows.push(row);
  }
  // flags: the closed forms of this week and the week before (tonight's are still open), newest first
  for (const k of [week, week - 1]) {
    for (const g of shown) {
      const s = sessions.find((x) => x.groupId === g.id && x.number === k);
      const low = s && lowOf(s, now, minAnswers);
      if (low) flags.push({ groupId: g.id, sessionId: s.id, week: k, text: `${g.name}, session ${k}`, detail: low, href: k === week ? `#fb-row-${g.id}` : `?week=${k}` });
    }
  }

  // ---- the summaries (digests) waiting, then this week's dealt with ones ----
  const mode = getSetting(cohort, null, 'auto.digest');
  const cadence = getSetting(cohort, null, 'digest.cadence');
  const day = getSetting(cohort, null, 'digest.day');
  const hour = getSetting(cohort, null, 'digest.hour');
  const whenWords = `${DAYS[day] || ''}, ${hhmmWords(hour)} in each facilitator's zone`;
  const digestRows = [];
  if (anyDigests) {
    const visible = digests.filter((d) => groupById.has(d.groupId) && (groupFilter === 'all' || d.groupId === groupFilter) && d.state !== 'Covered');
    const order = { ToApprove: 0, Ready: 1, RolledOver: 2, Sent: 3, Skipped: 4 };
    visible.sort((x, y) => (order[x.state] ?? 9) - (order[y.state] ?? 9) || letterOf(groupById.get(x.groupId)).localeCompare(letterOf(groupById.get(y.groupId))));
    for (const d of visible) {
      const g = groupById.get(d.groupId);
      const a = access(viewer, d.groupId);
      if (!a.digests) continue;
      const fac = facNames(g);
      const n = d.answerCount || 0;
      const answers = `${n} ${n === 1 ? 'answer' : 'answers'}`;
      const line = {
        ToApprove: { tone: 'red', chip: 'Waiting for you', text: `${answers}. Goes to ${fac || 'the facilitator'} when you approve.` },
        Ready: { tone: 'ok', chip: 'Goes by itself', text: `${answers}. ${whenWords}.` },
        RolledOver: { tone: 'warn', chip: `Under ${minAnswers}`, text: `${answers}, so it rolls into the next summary. Nothing goes yet.` },
        Sent: { tone: 'muted', chip: 'Sent', text: `${answers}. Sent to ${fac || 'the facilitator'}.` },
        Skipped: { tone: 'muted', chip: 'Skipped', text: `${answers}. Not sent.` },
      }[d.state] || { tone: 'muted', chip: d.state, text: answers };
      digestRows.push({
        id: d.id,
        groupId: d.groupId,
        title: `${g.name} · ${d.label || 'This week'}`,
        ...line,
        state: d.state,
        canPreview: true,
        canApprove: d.state === 'ToApprove' && a.approve,
        canSkip: ['ToApprove', 'Ready'].includes(d.state),
      });
    }
  }
  const waitingCount = digestRows.filter((d) => d.state === 'ToApprove').length;

  // ---- the words people wrote: one card per answer (hide works per answer, digest.js compose) ----
  const cards = [];
  if (anyScores) {
    const weekSessions = new Map(sessions.filter((s) => s.number === week && shown.some((g) => g.id === s.groupId)).map((s) => [s.id, s]));
    for (const ans of input.answers || []) {
      const s = weekSessions.get(ans.sessionId);
      if (!s) continue;
      const g = groupById.get(s.groupId);
      const a = access(viewer, g.id);
      if (!a.words) continue;
      const parts = [];
      for (const [k, f] of Object.entries(FIELDS)) {
        const t = typeof ans.values?.[k] === 'string' ? ans.values[k].trim() : '';
        if (t) parts.push({ key: k, label: f.label, text: t, teamOnly: !f.toFacilitator, note: f.note || '' });
      }
      const priv = a.names && typeof ans.private === 'string' ? ans.private.trim() : '';
      if (priv) parts.push({ key: 'private', label: 'Told the team privately', text: priv, teamOnly: true, note: 'Only the team reads this' });
      if (!parts.length) continue;
      const d = digestFor(digests, g.id, s.number);
      const locked = d && DONE.includes(d.state);
      const toFac = parts.some((p) => !p.teamOnly);
      const name = a.names ? shortName(ans.name || people[ans.uid]?.name) || 'Name not on file' : '';
      cards.push({
        answerId: ans.answerId,
        uid: typeof ans.uid === 'string' && a.names ? ans.uid : null,
        version: ans.version ?? null,
        groupId: g.id,
        name,
        nameless: !a.names,
        where: `${g.name} · Session ${s.number}`,
        parts,
        hidden: ans.hidden === true,
        hiddenReason: ans.hidden ? String(ans.hiddenReason || '') : '',
        canHide: a.names && toFac && !locked,
        lockedWhy: a.names && toFac && locked ? (d.state === 'Sent' ? 'The summary already went' : 'The summary was skipped') : '',
      });
    }
    cards.sort((x, y) => Number(x.hidden) - Number(y.hidden) || x.where.localeCompare(y.where, 'en', { numeric: true }) || x.name.localeCompare(y.name));
  }
  // "Tell the team privately" notes of this week (team with names only): first on the page, never in a summary
  // the action: open the person on People (their email and history are there) to reply yourself
  const personHref = (uid) => (uid && cohort.id ? `/admin-v2/people?cohort=${encodeURIComponent(cohort.id)}#person-${encodeURIComponent(uid)}` : null);
  const privates = cards.flatMap((c) => c.parts.filter((p) => p.key === 'private').map((p) => ({ answerId: c.answerId, name: c.name, where: c.where, text: p.text, href: personHref(c.uid) })));
  const leadsShown = shown.filter((g) => (viewer.leads || []).includes(g.id)).map((g) => g.name);
  const namelessNote = !anyScores
    ? ''
    : !anyDigests
      ? 'You see what people wrote without names. Names need the Feedback with names power.'
      : leadsShown.length
        ? `You lead ${listWords(leadsShown)}, so names stay hidden there, as for every facilitator.`
        : '';

  // ---- the header line: "Week 3 so far · 9 answers from Groups A and D" ----
  const weekRows = rows.filter((r) => !r.none);
  const total = weekRows.reduce((n, r) => n + r.sent, 0);
  const from = weekRows.filter((r) => r.sent > 0).map((r) => r.letter);
  const sofar = week && week === weeks.current ? 'so far' : '';
  const subline = week
    ? [`Week ${week}${sofar ? ` ${sofar}` : ''}`, total ? `${total} ${total === 1 ? 'answer' : 'answers'} from ${from.length === 1 ? 'Group' : 'Groups'} ${listWords(from)}` : 'No answers yet']
        .filter(Boolean)
        .join(' · ')
    : 'No session has started yet. Answers show here from the first session.';

  const sa = settingsAccess(viewer);
  return {
    cohortId: cohort.id,
    cohortName: cohort.name,
    empty: !groups.length,
    subline,
    week,
    weeks: weeks.all,
    prevWeek: week ? weeks.all.filter((n) => n < week).pop() ?? null : null,
    nextWeek: week ? weeks.all.find((n) => n > week && n <= (weeks.current ?? 0)) ?? null : null,
    tabs,
    group: groupFilter,
    rows,
    flags,
    showScores: anyScores,
    digests: { show: anyDigests, rows: digestRows, waiting: waitingCount, off: mode === 'Off' || cadence === 'off' },
    cards,
    privates,
    showWords: anyScores,
    namelessNote,
    settings: {
      show: anyDigests || sa.settings || sa.automations,
      version: cohort.settingsVersion ?? 0,
      mode,
      cadence,
      day,
      hour,
      hourWords: hhmmWords(hour),
      minAnswers,
      canMode: sa.automations,
      canEdit: sa.settings,
      intro: `The summary goes ${mode === 'AskFirst' ? 'after you approve it' : mode === 'Off' ? 'nowhere while this is off' : 'by itself'}, with at least ${minAnswers} answers. Names are never in it.`,
    },
  };
}

/** The settings patch for cohortSetup { op: 'save' } (G1 admin-api.js): the whole settings map with one key changed */
export function settingsPatch(cohort, key, value) {
  const s = cohort?.settings || {};
  const windows = { ...(s.windows || {}) };
  const automations = { ...(s.automations || {}) };
  if (key === 'auto.digest') automations[key] = value;
  else windows[key] = value;
  return { settings: { ...s, windows, automations } };
}
