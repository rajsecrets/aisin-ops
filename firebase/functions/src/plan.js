// Pure logic for the reminder emails: no Firebase imports, so it can be tested with `npm test`
// (node --test) on any computer, without credentials or an emulator.
//
// Every date question is asked in the settings time zone (Asia/Kolkata by default), by calendar day:
// "7 days before close" means the calendar day that is 7 days before the closing day, whatever the hour.

const DAY_MS = 24 * 60 * 60 * 1000;

// ---------- settings ----------

const int = (v, def, min, max) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : def;
};

// settings/reminders as written by the admin page, with safe defaults and clamped numbers.
// A missing document or missing switch means OFF. A missing testMode means ON (dry run).
export function normaliseSettings(raw) {
  const r = raw || {};
  const na = r.notApplied || {};
  const cs = r.closingSoon || {};
  const w = r.window || {};
  const days = Array.isArray(cs.daysBefore) ? cs.daysBefore : [7, 0];   // v2.9: a week before, and the closing day (0)
  let tz = typeof w.tz === 'string' && w.tz ? w.tz : 'Asia/Kolkata';
  try { new Intl.DateTimeFormat('en-GB', { timeZone: tz }); } catch { tz = 'Asia/Kolkata'; }
  return {
    exists: !!raw,
    notApplied: {
      enabled: na.enabled === true,
      afterDays: int(na.afterDays, 2, 0, 60),
      beforeCloseDays: int(na.beforeCloseDays, 3, 0, 60),
    },
    closingSoon: {
      enabled: cs.enabled === true,
      // v2.9: people who started the form and not submitted get the started versions (a week before, and the closing day).
      // A missing switch means ON (the owner's default); only an explicit false turns it off.
      started: cs.started !== false,
      daysBefore: [...new Set(days.map((d) => int(d, -1, 0, 60)).filter((d) => d >= 0))].sort((a, b) => a - b).slice(0, 5),
    },
    window: { startHour: int(w.startHour, 10, 0, 23), endHour: int(w.endHour, 18, 1, 24), tz },
    minGapDays: int(r.minGapDays, 3, 0, 60),
    testMode: r.testMode !== false,
  };
}

// ---------- time ----------

// Year, month, day, hour, minute of a moment in a time zone.
export function zoned(date, tz) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(date);
  const get = (t) => Number(parts.find((p) => p.type === t).value);
  return { y: get('year'), m: get('month'), d: get('day'), hour: get('hour'), minute: get('minute') };
}

// Whole calendar days since 1970 for the local date of a moment. Differences give calendar-day gaps.
export function dayNumber(date, tz) {
  const z = zoned(date, tz);
  return Math.floor(Date.UTC(z.y, z.m - 1, z.d) / DAY_MS);
}

// 'YYYY-MM-DD' for the local date of a moment.
export function dateKey(date, tz) {
  const z = zoned(date, tz);
  return `${z.y}-${String(z.m).padStart(2, '0')}-${String(z.d).padStart(2, '0')}`;
}

// Inside the send window? startHour inclusive, endHour exclusive (10 and 18 = 10:00 to 17:59).
export function inWindow(now, win) {
  const h = zoned(now, win.tz).hour;
  return win.startHour < win.endHour ? h >= win.startHour && h < win.endHour : false;
}

// "Friday 31 October, 11:59 pm IST" (Indian English order, as the email README asks).
export function closeText(date, tz) {
  const f = (o) => new Intl.DateTimeFormat('en-GB', { timeZone: tz, ...o }).format(date);
  const z = zoned(date, tz);
  const h12 = z.hour % 12 === 0 ? 12 : z.hour % 12;
  const ampm = z.hour < 12 ? 'am' : 'pm';
  const zone = tz === 'Asia/Kolkata' ? ' IST' : '';
  return `${f({ weekday: 'long' })} ${z.d} ${f({ month: 'long' })}, ${h12}:${String(z.minute).padStart(2, '0')} ${ampm}${zone}`;
}

// ---------- cohort ----------

// From cohort documents ({ id, status, opensAt: Date, closesAt: Date, ... }), the one taking applications now.
// Same test as the Apply page: status 'open' and now inside opensAt..closesAt. Several open: the one closing first.
export function pickOpenCohort(cohorts, now) {
  const t = now.getTime();
  return cohorts
    .filter((c) => c.status === 'open' && c.closesAt instanceof Date && c.closesAt.getTime() > t
      && (!(c.opensAt instanceof Date) || c.opensAt.getTime() <= t))
    .sort((a, b) => a.closesAt - b.closesAt)[0] || null;
}

// ---------- who gets what ----------

// At most this many reminders per person per cohort: not applied once, the week before, the closing day.
export const MAX_PER_COHORT = 3;
// The closing day email goes only while at least this long is left before closesAt.
export const LAST_DAY_MIN_MS = 2 * 60 * 60 * 1000;

// The key under users/{uid}.remindersSent that marks a reminder as sent for one cohort.
export const sentKey = (cohortId, stage) => `${cohortId}__${stage}`;

// Decide one person. Returns { send: true, kind, stage, daysLeft } or { send: false, reason }.
// person: { email, emailVerified, disabled, isStaff, emailOptOut, hasApplied, signedUpAt: Date,
//           lastReminderAt: Date | null, remindersSent: { [sentKey]: any },
//           applyStarted: { cohort, at: Date } | null   (v2.9: the apply form's started marker, never any answers) }
// v2.9 kinds of a closing soon stage (the stage id stays closingSoon-N, so one stage is one email whatever the kind):
//   before the closing day   'startedWeek' (A, started this cohort's form, the switch on) or 'closingSoon' (everyone else)
//   on the closing day (0)   'startedLastDay' (started) or 'lastDay' (C, not started); only with 2 hours or more left,
//                            and minGapDays does not hold it back when the earlier reminder was a closing soon stage.
export function decide(person, { now, settings, cohort }) {
  const tz = settings.window.tz;
  const no = (reason) => ({ send: false, reason });

  if (!person.email) return no('no-email');
  if (!person.emailVerified) return no('unverified');
  if (person.disabled) return no('disabled');
  if (person.emailOptOut === true) return no('opted-out');
  if (person.isStaff) return no('staff');
  if (person.hasApplied) return no('applied');

  const today = dayNumber(now, tz);
  const daysLeft = dayNumber(cohort.closesAt, tz) - today;
  const sent = person.remindersSent || {};
  const prefix = `${cohort.id}__`;
  // The closing day stage only ignores the gap against an earlier closing soon stage of this cohort ("stages ignore the
  // gap only against each other"); every other gap rule stays.
  const lastDayStage = settings.closingSoon.enabled && daysLeft === 0 && settings.closingSoon.daysBefore.includes(0);
  const afterStage = Object.keys(sent).some((k) => k.startsWith(`${prefix}closingSoon-`));
  if (person.lastReminderAt instanceof Date && settings.minGapDays > 0
      && now.getTime() - person.lastReminderAt.getTime() < settings.minGapDays * DAY_MS
      && !(lastDayStage && afterStage)) {
    return no('min-gap');
  }

  if (daysLeft < 0) return no('closed');
  if (Object.keys(sent).filter((k) => k.startsWith(prefix)).length >= MAX_PER_COHORT) return no('max-per-cohort');
  const st = person.applyStarted;
  const started = settings.closingSoon.started && !!st && st.cohort === cohort.id;

  // Closing soon comes first: it is the more useful message when both are due.
  // The stage is the smallest "days before" that today has reached. A stage missed earlier
  // (for example because of minGapDays) is skipped, never sent late.
  if (settings.closingSoon.enabled) {
    const stageDays = settings.closingSoon.daysBefore.find((n) => daysLeft <= n);
    if (stageDays !== undefined) {
      const stage = `closingSoon-${stageDays}`;
      if (!sent[sentKey(cohort.id, stage)]) {
        const startedAt = started && st.at instanceof Date ? st.at : null;
        if (daysLeft === 0) {
          if (cohort.closesAt.getTime() - now.getTime() < LAST_DAY_MIN_MS) return no('under-2-hours');
          return { send: true, kind: started ? 'startedLastDay' : 'lastDay', stage, stageDays, daysLeft, startedAt };
        }
        if (started) return { send: true, kind: 'startedWeek', stage, stageDays, daysLeft, startedAt };
        return { send: true, kind: 'closingSoon', stage, stageDays, daysLeft };
      }
    }
  }

  // Not applied: once per cohort, afterDays after sign up (or after the cohort opened, if they signed up before),
  // and never in the last beforeCloseDays, which belong to the closing soon reminders.
  if (settings.notApplied.enabled && !sent[sentKey(cohort.id, 'notApplied')]) {
    const from = Math.max(person.signedUpAt?.getTime?.() || 0, cohort.opensAt?.getTime?.() || 0);
    const daysSince = today - dayNumber(new Date(from), tz);
    if (daysLeft <= settings.notApplied.beforeCloseDays) return no('too-close-for-not-applied');
    if (daysSince < settings.notApplied.afterDays) return no('too-soon');
    return { send: true, kind: 'notApplied', stage: 'notApplied', daysLeft };
  }

  return no('nothing-due');
}

// ---------- the email ----------

export function firstName(name) {
  const n = String(name || '').trim().split(/\s+/)[0] || '';
  return n.slice(0, 40);
}

// "1 week left", "2 weeks left", "3 days left".
function timeLeft(n) {
  if (n >= 7 && n % 7 === 0) return n === 7 ? '1 week left' : `${n / 7} weeks left`;
  return n === 1 ? '1 day left' : `${n} days left`;
}

// Data for the 'reminder' template (emails/reminder.html): subject, title, when, note, action_label, action_url,
// unsubscribe_url, plus first_name. No em dashes, plain words. The subject is the title unless a kind says otherwise.
export function reminderData({ decision, cohort, tz, first, applyUrl, unsubscribeUrl }) {
  const cohortName = cohort.name || 'the next cohort';
  const programme = cohort.programme ? ` of ${cohort.programme}` : '';
  const hi = first ? `${first}, ` : '';
  const when = `Applications close ${closeText(cohort.closesAt, tz)}`;
  let title, note, action_label;

  const cn = cohort.name || 'cohort';   // the v2.9 emails name the cohort in the subject: never "the next cohort" there
  const tonight = () => `Applications close ${zoned(cohort.closesAt, tz).hour >= 17 ? 'tonight' : 'today'}, ${closeText(cohort.closesAt, tz)}`;
  const out = (o) => ({ first_name: first || '', when, action_url: applyUrl, unsubscribe_url: unsubscribeUrl, ...o });
  const draftNote = (first ? `Hi ${first}, your` : 'Your') + ` application to ${cn}${cohort.programme ? ` (${cohort.programme})` : ''} is started but not yet submitted. `
    + 'Your answers are saved on the device you started on, so open this link there to carry on where you left off.';
  if (decision.kind === 'startedWeek') {
    // A (v2.9): started the form, not submitted, a week (or another early stage) before the closing day
    const left = timeLeft(decision.daysLeft);
    return out({ subject: `[Action needed] ${left} to finish your ${cn} application`,
      title: `${left[0].toUpperCase()}${left.slice(1)} to finish your application.`,
      note: `${draftNote} Short, plain answers are fine; please write them yourself.`, action_label: 'Finish your application' });
  }
  if (decision.kind === 'startedLastDay') {
    // v2.9: started the form, not submitted, the closing day
    return out({ subject: `[Action needed] Last day to finish your ${cn} application`, title: 'Today is the last day to finish your application.',
      when: tonight(), note: draftNote, action_label: 'Finish your application' });
  }
  if (decision.kind === 'lastDay') {
    // C (v2.9): not started, the closing day
    return out({ subject: `Last day to apply to ${cn}`, title: 'Applications close today.', when: tonight(),
      note: `${first ? `Hi ${first}, you` : 'You'} made an account with AI Safety India but have not applied to ${cn} yet. Today is the last day.`,
      action_label: `Apply to ${cn}` });
  }

  if (decision.kind === 'closingSoon') {
    const n = decision.daysLeft;
    title = n <= 0 ? 'Applications close today.'
      : n === 1 ? 'Applications close tomorrow.'
        : n === 7 ? 'Applications close in a week.'
          : `Applications close in ${n} days.`;
    note = `${first ? `Hi ${first}, there` : 'There'} is still time to apply to ${cohortName}${cohort.programme ? ` (${cohort.programme})` : ''}.`;
    action_label = 'Apply now';
  } else {
    title = `Applications for ${cohortName} are open.`;
    note = `${hi ? `${hi}you` : 'You'} made an account with AI Safety India but have not applied to ${cohortName}${programme} yet. `
      + 'If you would like a place, you can apply any time before applications close.';
    action_label = 'Start your application';
  }

  return { subject: title, first_name: first || '', title, when, note, action_label, action_url: applyUrl, unsubscribe_url: unsubscribeUrl };
}

export { DAY_MS };
