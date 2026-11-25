// The cohort email templates by name, and the reader the bundle script uses (same shape as src/emails/templates.mjs).
// Each is <name>.html and <name>.txt in this folder, written by make-cohort.mjs; the subject is the <title>.
// Names are flat ("cohort-nudge") because the mailer only bundles names matching /^[a-z0-9-]+$/ (mailer.js
// bundledTemplate) and a Firestore override lives at emailTemplates/<name>.

import { readFileSync } from 'node:fs';

export const COHORT_NAMES = Object.freeze([
  'cohort-accepted', 'cohort-confirmed', 'cohort-nudge', 'cohort-last-call', 'cohort-offer', 'cohort-offer-reminder',
  'cohort-group', 'cohort-not-placed', 'cohort-weekly', 'cohort-session-reminder', 'cohort-feedback-reminder',
  'cohort-missed', 'cohort-removed', 'cohort-reflection', 'cohort-reflection-reopen', 'cohort-certificate',
  'cohort-did-not-complete',
  // G3 additions: facilitator emails, R10 short notices, decisions (INTEGRATION-T22.md "G3 additions")
  'cohort-facilitator-welcome', 'cohort-facilitator-groups', 'cohort-facilitator-weekly', 'cohort-facilitator-new-member',
  'cohort-checkin-ask', 'cohort-checkin-reminder', 'cohort-checkin-decided', 'cohort-pick-new-date', 'cohort-feedback-digest',
  'cohort-substitute-request', 'cohort-substitute-added', 'cohort-claim-ask', 'cohort-session-moved', 'cohort-not-held',
  'cohort-session-cancelled', 'cohort-mark-corrected', 'cohort-missed-correction', 'cohort-request-declined',
  'cohort-visit-lapsed', 'cohort-waitlist-closed', 'cohort-offer-withdrawn', 'cohort-more-hours',
  'cohort-decision-waitlisted', 'cohort-decision-rejected', 'cohort-decision-interview',
  // for T26 (requests.js)
  'cohort-switch-week-booked', 'cohort-switch-week-cancelled', 'cohort-switch-asked', 'cohort-switch-done',
  'cohort-facilitator-member-change', 'cohort-next-cohort-kept', 'cohort-make-up-offer', 'cohort-substitute-lost',
  // for G21 (admin-actions.js, "Email selected": template key teamNote)
  'cohort-team-note',
]);

// "cohort/lastCall", "cohort/last-call", "cohort-last-call" or "lastCall" all name cohort-last-call (T14 and others
// call the mail helper with "cohort/<camelCase>"). Extra names for the same email: atRisk is the missed email (LOGIC
// 2.4: AtRisk has no email of its own), welcome is "You are confirmed" (auto.welcome, E12a).
const ALIAS = {
  'cohort-at-risk': 'cohort-missed', 'cohort-welcome': 'cohort-confirmed', 'cohort-choose-group': 'cohort-not-placed',
  // G3: the names other tasks already send (decisions.js, attendance.js, notplaced.js, checkin.js, waitlist.js)
  'cohort-decision-accepted': 'cohort-accepted',
  'cohort-decision-facilitator-accepted': 'cohort-facilitator-welcome',
  'cohort-facilitator-invite': 'cohort-facilitator-welcome',
  'cohort-decision-facilitator-waitlisted': 'cohort-decision-waitlisted',
  'cohort-decision-facilitator-rejected': 'cohort-decision-rejected',
  'cohort-decision-facilitator-interview': 'cohort-decision-interview',
  'cohort-decision-not-this-time': 'cohort-decision-rejected',
  'cohort-missed-session': 'cohort-missed',
  'cohort-missed-session-correction': 'cohort-missed-correction',
  'cohort-group-announced': 'cohort-group',
  'cohort-not-placed-choice': 'cohort-not-placed',
  'cohort-new-group-member': 'cohort-facilitator-new-member',
  'cohort-attendance-claim-ask': 'cohort-claim-ask',
  'cohort-attendance-claim-declined': 'cohort-request-declined',
  'cohort-not-held-notice': 'cohort-not-held',
  'cohort-new-date-due': 'cohort-pick-new-date',
  'cohort-session-skipped': 'cohort-session-cancelled',
  'cohort-session-dropped': 'cohort-session-cancelled',
  'cohort-session-new-date': 'cohort-session-moved',
  'cohort-time-changed': 'cohort-session-moved',
  'cohort-who-leads': 'cohort-substitute-added',
  'cohort-substitute-assigned': 'cohort-substitute-added',
  'cohort-digest': 'cohort-feedback-digest',
  // T26 requests.js TEMPLATES (requestDeclined, makeUpOffer, nextCohortKept, switchAsked, switchDone, switchWeekBooked,
  // switchWeekCancelled and substituteLost are their own names already)
  'cohort-switch-week-lapsed': 'cohort-visit-lapsed',
  'cohort-visit-cancelled-by-move': 'cohort-visit-lapsed',
  'cohort-switch-week-facilitators': 'cohort-facilitator-member-change',
  'cohort-switch-facilitators': 'cohort-facilitator-member-change',
  'cohort-session-time-changed': 'cohort-session-moved',
  'cohort-substitute-co-ask': 'cohort-substitute-request',
  'cohort-substitute-ask': 'cohort-substitute-request',
  'cohort-substitute-leads': 'cohort-substitute-added',
};
// Facts an alias implies (the caller's own facts win): a facilitator decision, the kind of a declined request, a
// skipped or dropped session, a new date after Not held.
const ALIAS_FACTS = {
  'cohort-decision-facilitator-waitlisted': { role: 'facilitator' },
  'cohort-decision-facilitator-rejected': { role: 'facilitator' },
  'cohort-decision-facilitator-interview': { role: 'facilitator' },
  'cohort-attendance-claim-declined': { kind: 'claim' },
  'cohort-session-skipped': { kind: 'skipped' },
  'cohort-session-dropped': { kind: 'dropped' },
  'cohort-session-new-date': { newDate: true },
  'cohort-visit-cancelled-by-move': { moved: true },
  'cohort-switch-week-facilitators': { oneWeek: true },
  'cohort-substitute-co-ask': { alone: true },
};
// "cohort/lastCall", "cohort.offer", "checkinAsk" -> "cohort-last-call", "cohort-offer", "cohort-checkin-ask"
const flat = (x) => {
  if (typeof x !== 'string' || !x) throw new TypeError('template name missing');
  return `cohort-${x.replace(/^cohort[/.-]/, '').replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase()}`;
};
export function templateName(x) {
  const f = flat(x);
  const name = ALIAS[f] || f;
  if (!COHORT_NAMES.includes(name)) throw new RangeError(`no cohort email template "${x}"`);
  return name;
}
export const aliasFacts = (x) => ({ ...(ALIAS_FACTS[flat(x)] || {}) });

// { subject, html, text } for one template, read from this folder.
export function readCohortTemplate(name) {
  const html = readFileSync(new URL(`./${name}.html`, import.meta.url), 'utf8');
  const text = readFileSync(new URL(`./${name}.txt`, import.meta.url), 'utf8');
  const subject = (html.match(/<title>([\s\S]*?)<\/title>/) || [])[1];
  if (!subject) throw new Error(`${name}.html has no <title>`);
  return { subject, html, text };
}
