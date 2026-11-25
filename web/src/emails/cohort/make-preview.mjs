// Renders every cohort email with the sample facts (samples.mjs) in two zones, for the preview page (src/emails/index.html)
// and the screenshot check. The data comes from data.mjs build() and the template is filled by Handlebars exactly as the
// mailer does it (firebase/functions/src/mailer.js renderMail: html escapes, subject and text do not).
//   node src/emails/cohort/make-preview.mjs           write preview.js (window.COHORT_PREVIEW) into this folder
//   node src/emails/cohort/make-preview.mjs --check   exit 1 if preview.js is not what this would write
// Run it after make-cohort.mjs. Needs the functions packages installed (Handlebars), as cohort-emails.test.mjs does.

import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import * as time from '../../../../shared/time.js';
import { COHORT_NAMES, readCohortTemplate } from './templates.mjs';
import { makeCohortMail } from './data.mjs';
import { IST, LON, base, SAMPLES } from './samples.mjs';

export const ZONES = Object.freeze([
  { id: 'india', zone: IST, label: 'India (Asia/Kolkata)' },
  { id: 'london', zone: LON, label: 'London (Europe/London)' },
]);

// What each email is and when it goes (LOGIC event numbers, INTEGRATION-T22.md)
export const ABOUT = {
  'cohort-accepted': ['Accepted (welcome)', 'E7: a participant is accepted in a decision batch.'],
  'cohort-confirmed': ['You are confirmed', 'E12a: the participant confirms their place and free hours.'],
  'cohort-nudge': ['Confirm nudge', 'E11: the place is not confirmed yet, a few days before the deadline.'],
  'cohort-last-call': ['Confirm last call', 'E11: the last day to confirm.'],
  'cohort-offer': ['Waitlist offer', 'E14: a place opens and goes to the next person on the waitlist.'],
  'cohort-offer-reminder': ['Waitlist offer reminder', 'E14a: the offer is not answered yet.'],
  'cohort-group': ['Your group', 'E20a: groups are published, or a not placed person is placed.'],
  'cohort-not-placed': ['Not placed: pick a group', 'E23: no group fits the free hours; the person picks one.'],
  'cohort-weekly': ['Weekly session email', 'E37: before each session (the evening before in an intensive).'],
  'cohort-session-reminder': ['Session reminder', 'E38: shortly before the session (session.reminderMinutes).'],
  'cohort-feedback-reminder': ['Feedback reminder', 'E52: the feedback form is open and not filled.'],
  'cohort-missed': ['Missed session (and at risk)', 'E46: a miss is judged; shows the at risk line at the limit.'],
  'cohort-removed': ['Removed', 'E48: misses passed the limit.'],
  'cohort-reflection': ['Reflection', 'E55: the course ends; the reflection opens.'],
  'cohort-reflection-reopen': ['Reflection reopened', 'E56: the team reopens the reflection.'],
  'cohort-certificate': ['Certificate', 'E58: the course is complete.'],
  'cohort-did-not-complete': ['Did not complete', 'E59: the course ends without completion.'],
  'cohort-facilitator-welcome': ['Facilitator welcome', 'A facilitator is accepted.'],
  'cohort-facilitator-groups': ['Facilitator: your groups', 'E20: groups are published.'],
  'cohort-facilitator-weekly': ['Facilitator weekly email', 'E37 for facilitators: before each session.'],
  'cohort-facilitator-new-member': ['Facilitator: new member', 'E24: a not placed person joins the group.'],
  'cohort-facilitator-member-change': ['Facilitator: member change', 'E39 and E41: a visit or a switch touches the group.'],
  'cohort-checkin-ask': ['Check-in ask', 'After the session: Held, Moved or Not held.'],
  'cohort-checkin-reminder': ['Check-in reminder', 'The check-in is not done yet.'],
  'cohort-checkin-decided': ['Check-in decided', 'The team settles a check-in.'],
  'cohort-pick-new-date': ['Pick a new date', 'E34: a session was not held; a new date is due.'],
  'cohort-feedback-digest': ['Feedback summary', 'The feedback of a group without names, to its facilitators.'],
  'cohort-substitute-request': ['Substitute request', 'A facilitator asks for cover.'],
  'cohort-substitute-added': ['Who leads this week', 'E45: a substitute leads a session.'],
  'cohort-substitute-lost': ['Substitute lost', 'A session moved and the substitute is not free.'],
  'cohort-claim-ask': ['Was this person on the call?', 'E49a: a participant taps "I was on the call".'],
  'cohort-session-moved': ['Session moved', 'E31: a session time changes after the weekly email.'],
  'cohort-not-held': ['Session not held', 'The check-in says the session was not held.'],
  'cohort-session-cancelled': ['Session skipped or dropped', 'A session is skipped (with a new date) or dropped.'],
  'cohort-make-up-offer': ['Make-up offer', 'E31b: a session moved and the person is not free.'],
  'cohort-mark-corrected': ['Attendance corrected', 'E50: a mark changes.'],
  'cohort-missed-correction': ['Ignore the missed email', 'A missed email went out by mistake.'],
  'cohort-request-declined': ['Request declined', 'R10: a request or a claim is declined.'],
  'cohort-switch-asked': ['Request received', 'A switch, track change or next cohort request is made.'],
  'cohort-switch-week-booked': ['One week visit booked', 'E39: a one week switch is booked.'],
  'cohort-switch-week-cancelled': ['One week visit cancelled', 'The person cancels a one week switch.'],
  'cohort-visit-lapsed': ['Visit lapsed', 'The host session is not held or moved.'],
  'cohort-switch-done': ['Switch done', 'E41: a permanent switch or track change is made.'],
  'cohort-next-cohort-kept': ['Place kept for the next cohort', 'E43: the person moves to the next cohort.'],
  'cohort-waitlist-closed': ['Waitlist closed', 'Week 1 ends with the person still waiting.'],
  'cohort-offer-withdrawn': ['Offer withdrawn', 'A waitlist offer is taken back.'],
  'cohort-more-hours': ['More free hours, please', 'E24a: no group fits; the person is asked for more hours.'],
  'cohort-decision-waitlisted': ['Decision: waitlisted', 'A decision batch puts the person on the waitlist.'],
  'cohort-decision-rejected': ['Decision: not this time', 'A decision batch declines the person.'],
  'cohort-team-note': ['Note from the team', 'G21: the team writes to chosen people (Email selected).'],
  'cohort-decision-interview': ['Decision: interview', 'A decision batch asks for a short call.'],
};

// The test samples carry odd input on purpose (markup, blank comments); the owner reviews ordinary input
const PREVIEW_FACTS = {
  'cohort-feedback-digest': {
    worked: ['The breakout on threat models.', 'Priya kept the discussion moving.'],
    better: ['More time for questions at the end, please.'],
    other: ['The reading on evals was the best so far.'],
  },
};

const Handlebars = createRequire(new URL('../../../../firebase/functions/package.json', import.meta.url))('handlebars');
const hb = Handlebars.create();

export function renderAll() {
  const mail = makeCohortMail(time);
  const emails = [];
  for (const name of COHORT_NAMES) {
    const t = readCohortTemplate(name);
    const about = ABOUT[name];
    if (!about) throw new Error(`make-preview: no ABOUT entry for ${name}`);
    const facts = { ...SAMPLES[name], ...(PREVIEW_FACTS[name] || {}) };
    if (!facts) throw new Error(`make-preview: no sample facts for ${name}`);
    const out = { name, title: about[0], when: about[1], subject: {}, html: {}, text: {} };
    for (const z of ZONES) {
      const { data } = mail.build(name, { ...base, zone: z.zone, ...facts });
      out.subject[z.id] = hb.compile(t.subject, { noEscape: true })(data);
      out.html[z.id] = hb.compile(t.html)(data);
      out.text[z.id] = hb.compile(t.text, { noEscape: true })(data);
    }
    emails.push(out);
  }
  return { zones: ZONES, emails };
}

const body = () =>
  `// Written by make-preview.mjs from the templates and samples.mjs. Do not edit: run node src/emails/cohort/make-preview.mjs\nwindow.COHORT_PREVIEW = ${JSON.stringify(renderAll())};\n`;

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const file = new URL('./preview.js', import.meta.url);
  const want = body();
  let have = null;
  try { have = readFileSync(file, 'utf8'); } catch { /* new */ }
  if (process.argv.includes('--check')) {
    if (have !== want) {
      console.error('src/emails/cohort/preview.js is out of date. Run: node src/emails/cohort/make-preview.mjs');
      process.exit(1);
    }
    console.log(`src/emails/cohort/preview.js: ${COHORT_NAMES.length} emails x ${ZONES.length} zones, up to date`);
  } else {
    if (have !== want) writeFileSync(file, want);
    console.log(`src/emails/cohort/preview.js: ${COHORT_NAMES.length} emails x ${ZONES.length} zones${have === want ? ', unchanged' : ' written'}`);
  }
}
