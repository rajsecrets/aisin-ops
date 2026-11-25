// Writes the cohort email templates (HTML and text) from one set of parts, in the house style of src/emails.
//   node src/emails/cohort/make-cohort.mjs           write <name>.html and <name>.txt into this folder
//   node src/emails/cohort/make-cohort.mjs --check   exit 1 if the files are not what this would write
//
// Every time in these emails arrives as a finished string written in the recipient's zone, with the zone name
// (LOGIC 3.3 rule 1, R14): data.mjs builds the fields from instants and zones with shared/time.js. The templates never
// hold a date, a time, a cohort name or a number of sessions; all of them come from the cohort record and getSetting.
// Field names are snake_case, as in the other templates (README.md, "Handlebars notes"). The fields of each template
// are listed in FIELDS below and checked by cohort-emails.test.mjs.

import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import * as P from './parts.mjs';

// ---------- one block = its HTML and its plain text ----------

const ENT = { '&#8217;': '’', '&amp;': '&', '&middot;': '·', '&nbsp;': ' ' };
// Plain text from a piece of HTML: links become "label: url", tags go, {{x}} becomes {{{x}}} (text is not HTML).
const toText = (html) =>
  html
    .replace(/<a href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g, '$2: $1')
    .replace(/<[^>]+>/g, '')
    .replace(/&#8217;|&amp;|&middot;|&nbsp;/g, (m) => ENT[m]);
const triple = (s) => s.replace(/\{\{(?![#/!>{]|else\b|@)([a-z_][a-z0-9_]*)\}\}/g, '{{{$1}}}');

const B = {
  h1: (t) => [P.h1(t), `${toText(t)}\n`],
  h2: (t) => [P.h2(t), `${toText(t).toUpperCase()}\n`],
  p: (t, top) => [P.p(t, top), `${toText(t)}\n`],
  small: (t, top) => [P.small(t, top), `${toText(t)}\n`],
  // a raw {{#if}} / {{/if}} around blocks, the same in both
  raw: (s) => Object.assign([s, s], { raw: true }),
  facts: (rows) => [P.facts(rows), `${rows.map(([l, v, when]) => (when ? `{{#if ${when}}}${l}: ${toText(v)}\n{{/if}}` : `${l}: ${toText(v)}\n`)).join('')}`],
  panel: (title, lines) => [P.panel(title, lines), `${toText(title).toUpperCase()}\n${lines.map((l) => `${toText(l)}\n`).join('')}`],
  groups: (key, linkLabel) => [P.groupList(key, linkLabel), `{{#each ${key}}}- {{name}}: {{when}}{{#if who}}, {{who}}{{/if}}\n  ${linkLabel}: {{url}}\n{{/each}}`],
  button: (label, url, w) => [P.button(label, url, w), `${label}:\n${url}\n`],
  // G3: a box of short lines from a list of strings (the digest comments)
  list: (key) => [P.list(key), `{{#each ${key}}}- {{this}}\n{{/each}}`],
};

const NOT_YOU = 'Questions? Just reply to this email.';
const ZONE = 'All times are in {{zone_name}}, your time zone.';
// the footer is two lines at most (calm law 18): why you got it, then the zone and the way to reply in one line
const ZONE_Q = 'All times are in {{zone_name}}, your time zone. Questions? Just reply to this email.';
const PLACE = 'You&#8217;re getting this because you have a place in {{track}}, {{cohort}}.';
const APPLIED = 'You&#8217;re getting this because you applied for {{track}}, {{cohort}}.';

// One template from its subject, preview line, blocks and footer lines.
// Text: a blank line between blocks. Handlebars drops a line that holds only {{#if}}, {{else}}, {{/if}} or {{/each}},
// so a raw tag starts its own line after the blank one, and a block ending in a tag gets its own line end.
function template({ subject, preview, blocks, foot }) {
  const html = P.head(subject) + '\n' + P.open(preview) + blocks.map((b) => b[0]).join('\n') + P.close(foot);
  const text = triple(
    `{{#if test}}TEST: sent to the team only, not to the person.\n\n{{/if}}AI Safety India\n\n${blocks.reduce((acc, b) => (b.raw ? `${acc}\n${b[1]}` : `${acc}${acc ? '\n' : ''}${b[1]}${/\}\}$/.test(b[1]) ? '\n' : ''}`), '')}\n--\n${foot.map(toText).join('\n')}\n`,
  ).replace(/\n{3,}/g, '\n\n');
  return { html, text };
}

// ---------- the templates ----------
// Copy: SPEC 10 and the four drafts in the deck (Accepted, Not this time, Did not complete, Certificate). Short,
// warm, one clear action each.

export const T = {};

// SPEC 4, E7 with X17: the Accepted decision is the welcome and carries the confirm link and the deadline.
T['cohort-accepted'] = {
  subject: 'You have a place in {{cohort}}',
  preview: 'Share your free hours by {{confirm_by}} to confirm.',
  blocks: [
    B.h1('Welcome{{name_comma}}.'),
    B.p('We are glad to offer you a place in {{track}}, {{cohort}}.'),
    B.p(`To confirm, share your free hours by ${P.strong('{{confirm_by}}')}. It takes about 2 minutes.`, 20),
    B.button('Confirm my place', '{{action_url}}', 220),
    B.raw('{{#if groups_on}}'),
    B.small('We will email your group and its time on {{groups_on}}.{{#if weeks_start}} Sessions start the week of {{weeks_start}}.{{/if}}'),
    B.raw('{{/if}}'),
    B.small('Plans changed? Say so on the same page and we will offer the place to the next person on the waitlist.', 12),
  ],
  foot: [APPLIED, ZONE_Q],
};

// E12a (auto.welcome): "You are confirmed"
T['cohort-confirmed'] = {
  subject: 'You are confirmed: {{track}}, {{cohort}}',
  preview: 'Your place is held. Here is what comes next.',
  blocks: [
    B.h1('You are confirmed{{name_comma}}.'),
    B.p('Thank you for sharing your free hours. Your place in {{track}}, {{cohort}} is held.'),
    B.raw('{{#if groups_on}}'),
    B.p('We will email your group and its time on {{groups_on}}. Google will then send the calendar invite with the Meet link.'),
    B.raw('{{/if}}'),
    B.raw('{{#if slack_url}}'),
    B.p('Meanwhile, join the course Slack to meet the others.', 20),
    B.button('Join the Slack', '{{slack_url}}', 200),
    B.raw('{{/if}}'),
    B.small(`Your free hours changed? ${P.link('Update them in your account', '{{hours_url}}')}.`),
  ],
  foot: [PLACE, ZONE_Q],
};

// E11: nudge 2 days before the deadline (onboard.nudgeDays), then the last call
T['cohort-nudge'] = {
  subject: 'Please confirm your place by {{confirm_by}}',
  preview: 'Your place in {{track}} is waiting. It takes about 2 minutes.',
  blocks: [
    B.h1('Your place is waiting{{name_comma}}.'),
    B.p(`Confirm your place in {{track}}, {{cohort}} by sharing your free hours. ${P.strong('Please do it by {{confirm_by}}.')}`),
    B.button('Confirm my place', '{{action_url}}', 220),
    B.small('Plans changed? Say so on the same page and we will offer the place to the next person on the waitlist.'),
  ],
  foot: [APPLIED, ZONE_Q],
};
T['cohort-last-call'] = {
  subject: 'Last call: confirm your place by {{confirm_by}}',
  preview: 'After {{confirm_by}} the place goes to the next person on the waitlist.',
  blocks: [
    B.h1('Last call{{name_comma}}.'),
    B.p(`Your place in {{track}}, {{cohort}} is held until ${P.strong('{{confirm_by}}')}. After that it goes to the next person on the waitlist.`),
    B.button('Confirm my place', '{{action_url}}', 220),
    B.small('Not coming after all? Say so on the same page, so the place goes to the next person on the list sooner.'),
  ],
  foot: [APPLIED, ZONE_Q],
};

// E14: a waitlist offer (waitlist.replyHours), and E14a its two reminders (waitlist.offerReminders)
T['cohort-offer'] = {
  subject: 'A place for you in {{track}}, {{cohort}}',
  preview: 'A place opened up. Confirm by {{reply_by}}.',
  blocks: [
    B.h1('A place opened up{{name_comma}}.'),
    B.p('We can offer you a place in {{track}}, {{cohort}}.'),
    B.p(`To confirm, share your free hours by ${P.strong('{{reply_by}}')}. It takes about 2 minutes.`, 20),
    B.button('Confirm my place', '{{action_url}}', 220),
    B.small('If we do not hear from you by then, the place goes to the next person on the list. Cannot take it? Say so on the same page.'),
  ],
  foot: ['You&#8217;re getting this because you are on the waitlist for {{track}}, {{cohort}}.', ZONE_Q],
};
T['cohort-offer-reminder'] = {
  subject: 'Your place is held until {{reply_by}}',
  preview: 'A reminder: confirm your place in {{track}} by {{reply_by}}.',
  blocks: [
    B.h1('Your place is still waiting{{name_comma}}.'),
    B.p(`We are holding a place for you in {{track}}, {{cohort}} until ${P.strong('{{reply_by}}')}.`),
    B.button('Confirm my place', '{{action_url}}', 220),
    B.small('After that it goes to the next person on the list. Cannot take it? Say so on the same page.'),
  ],
  foot: ['You&#8217;re getting this because you are on the waitlist for {{track}}, {{cohort}}.', ZONE_Q],
};

// E20a: "Your group" (on publish, or a late placement)
T['cohort-group'] = {
  subject: 'Your group: {{group_name}}, {{weekly_short}}',
  preview: '{{group_name}}{{#if facilitator}} with {{facilitator}}{{/if}}. First session {{first_session}}.',
  blocks: [
    B.h1('Meet your group{{name_comma}}.'),
    B.p('You are in {{group_name}} for {{track}}{{#if facilitator}}, led by {{facilitator}}{{/if}}.'),
    B.facts([
      ['Group', '{{group_name}}'],
      ['Led by', '{{facilitator}}', 'facilitator'],
      ['Every week', '{{weekly_time}}'],
      ['First session', '{{first_session}}'],
    ]),
    B.raw('{{#if from_line}}'),
    B.p('You join from {{from_line}}. Sessions before then do not count against you.', 20),
    B.raw('{{/if}}'),
    B.p('Google will send you the calendar invite with the Meet link. Accept it so every session shows in your calendar.', 24),
    B.raw('{{#if slack_url}}'),
    B.p(`Your group also has a Slack channel: ${P.link('join it here', '{{slack_url}}')}.`, 12),
    B.raw('{{/if}}'),
    B.button('Open my group', '{{action_url}}', 200),
    B.small('This time stopped working for you? Ask for a switch from your group page.'),
  ],
  foot: [PLACE, ZONE_Q],
};

// E23: Not placed, choose a group (2, 3 or more of their own track, each time in their zone)
T['cohort-not-placed'] = {
  subject: 'Choose your group for {{track}}',
  preview: 'No group fitted your free hours, so pick one of these.',
  blocks: [
    B.h1('Choose your group{{name_comma}}.'),
    B.p('No group fitted all of your free hours, so your place is kept. These {{track}} groups still have space. Pick the one that suits you best.'),
    B.groups('groups', 'Pick this group'),
    B.p(`${P.strong('Please choose by {{pick_by}}.')} Spaces go to whoever picks first.`, 24),
    B.button('See all the times', '{{action_url}}', 220),
    B.small(`None of these work? The team will look again if you add more free hours: ${P.link('update them here', '{{hours_url}}')}.`),
  ],
  foot: [PLACE, ZONE_Q],
};

// E37: the weekly session email (session.weeklyEmail), or the evening before for the intensive format (R15)
T['cohort-weekly'] = {
  subject: '{{session_label}}: your session on {{when_short}}',
  preview: '{{group_name}}{{#if facilitator}} with {{facilitator}}{{/if}}. Join, readings and the feedback form.',
  blocks: [
    B.h1('{{session_label}} is {{day_phrase}}{{name_comma}}.'),
    B.p('{{group_name}}{{#if facilitator}} with {{facilitator}}{{/if}}. {{when}}.'),
    B.button('Join the call', '{{join_url}}', 200),
    B.panel('Before the session', [
      `{{#if readings_line}}{{readings_line}}: ${P.link('open the list', '{{readings_url}}')}.{{else}}${P.link('Open the readings', '{{readings_url}}')}.{{/if}}`,
      `Your group&#8217;s session doc is ready: ${P.link('open the doc', '{{doc_url}}')}.`,
    ]),
    B.panel('The feedback form', ['It opens when the session starts and stays open {{window_hours}} hours, until {{form_closes}}. Sending it marks you present.']),
    B.raw('{{#if switch_url}}'),
    B.small(`Cannot make it? ${P.link('Join another {{track}} group this week', '{{switch_url}}')}. The calendar invite is already in your calendar.`),
    B.raw('{{else}}'),
    B.small('The calendar invite is already in your calendar.'),
    B.raw('{{/if}}'),
  ],
  foot: [PLACE, ZONE_Q],
};

// E38: session reminder (session.reminderMinutes): Join only
T['cohort-session-reminder'] = {
  subject: '{{session_label}} starts at {{starts_at}}',
  preview: '{{group_name}}. Join from here.',
  blocks: [
    B.h1('{{session_label}} starts in {{starts_in}}{{name_comma}}.'),
    B.p('{{group_name}}, {{when}}.'),
    B.button('Join the call', '{{join_url}}', 200),
  ],
  foot: [PLACE, ZONE],
};

// E52: feedback reminder (feedback.reminderHours), only to expected senders who have not sent
T['cohort-feedback-reminder'] = {
  subject: 'Your feedback form is open until {{closes_at}}',
  preview: 'Sending the form is what marks you present.',
  blocks: [
    B.h1('How was {{session_label_lower}}{{name_comma}}?'),
    B.p(`Please send the feedback form by ${P.strong('{{closes_at}}')}. It takes about 2 minutes, and sending it is what marks you present.`),
    B.button('Send my feedback', '{{action_url}}', 220),
    B.small('Your answers reach {{#if facilitator}}{{facilitator}}{{else}}the group leader{{/if}} without your name.'),
  ],
  foot: [PLACE, ZONE_Q],
};

// E46: one missed session email, with the at risk line when one more miss would end the certificate (LOGIC 2.4:
// AtRisk has no email of its own, the missed email carries it), and the same-track groups still meeting with the
// same session before the mark is final (5.5).
T['cohort-missed'] = {
  subject: 'We missed you at {{session_label_lower}}',
  preview: '{{count_line}}',
  blocks: [
    B.h1('We missed you{{name_comma}}.'),
    B.p('We did not get your feedback form for {{session_label_lower}}, so it counts as missed for now. {{count_line}}'),
    B.raw('{{#if at_risk}}'),
    B.p(P.strong('One more missed session and the certificate is out of reach.'), 12),
    B.raw('{{/if}}'),
    B.raw('{{#if out_of_reach}}'),
    B.p(P.strong('The certificate is now out of reach. The team will write to you about what comes next.'), 12),
    B.raw('{{/if}}'),
    B.raw('{{#if makeups}}'),
    B.h2('Make it up this week'),
    B.p('Join one of these {{track}} groups for the same session before {{final_by}}, send its feedback form, and it counts.', 8),
    B.groups('makeups', 'Join this session'),
    B.raw('{{/if}}'),
    B.small(`Were you on the call after all? {{#if facilitator}}{{facilitator}}{{else}}The group leader{{/if}} can confirm it: ${P.link('tell us here', '{{claim_url}}')}.`),
  ],
  foot: [PLACE, ZONE_Q],
};

// E48: removal, kindly (next cohort or reapply)
T['cohort-removed'] = {
  subject: 'About your place in {{cohort}}',
  preview: 'The certificate is out of reach this time. Here is what you can do next.',
  blocks: [
    B.h1('About your place{{name_comma}}.'),
    B.p('You have missed {{missed}} of the {{total}} sessions so far, so the certificate is out of reach this time. We have taken you out of your group, and Google will send the calendar cancellations.'),
    B.p('This is not a judgement of you. Plans change and weeks get full.', 12),
    B.raw('{{#if next_url}}'),
    B.p('You are welcome in {{next_cohort}} without applying again.', 20),
    B.button('Keep my place for {{next_cohort}}', '{{next_url}}', 300),
    B.raw('{{else}}'),
    B.p('You are welcome to apply again for a later cohort.', 20),
    B.button('Apply again', '{{reapply_url}}', 180),
    B.raw('{{/if}}'),
  ],
  foot: [PLACE, NOT_YOU],
};

// E55: Course reflection opens (reflection.openDays), and E56 the personal reopen on day 15 (reflection.reopenDays)
T['cohort-reflection'] = {
  subject: 'Your Course reflection for {{cohort}}',
  preview: 'One step left: send it by {{closes_at}} and your certificate is issued.',
  blocks: [
    B.h1('Well done for finishing{{name_comma}}.'),
    B.p('You came to enough sessions for the certificate. One step is left: your Course reflection.'),
    B.p(`It is open until ${P.strong('{{closes_at}}')}. When you send it, your certificate is issued.`, 12),
    B.button('Write my Course reflection', '{{action_url}}', 280),
    B.small('It also asks, if you like, for a photo and a few lines for our website. Both are optional.'),
  ],
  foot: [PLACE, ZONE_Q],
};
T['cohort-reflection-reopen'] = {
  subject: 'One more chance: your Course reflection',
  preview: 'We opened it again just for you, until {{open_until}}.',
  blocks: [
    B.h1('Your reflection is open again{{name_comma}}.'),
    B.p(`The Course reflection closed before we got yours, so we opened it again just for you, until ${P.strong('{{open_until}}')}. Send it and your certificate is issued.`),
    B.button('Write my Course reflection', '{{action_url}}', 280),
    B.small('This link is yours alone. Please do not share it.'),
  ],
  foot: [PLACE, ZONE_Q],
};

// E58: certificate (deck draft)
T['cohort-certificate'] = {
  subject: 'Your {{cohort}} certificate',
  preview: 'Your certificate lives on our website for good.',
  blocks: [
    B.h1('Well done{{name_comma}}.'),
    B.p('Thank you for your Course reflection. Your certificate for {{track}} lives on our website for good: download it or share the link, and anyone can check it is real.'),
    B.button('See my certificate', '{{certificate_url}}', 220),
    B.raw('{{#if alumni_url}}'),
    B.small(`Stay in touch with the others: ${P.link('join the alumni Slack channel', '{{alumni_url}}')}.`),
    B.raw('{{/if}}'),
    B.raw('{{#if facilitate_url}}'),
    B.small(`Want to lead a group next time? ${P.link('Apply to facilitate', '{{facilitate_url}}')}.`, 12),
    B.raw('{{/if}}'),
  ],
  foot: [PLACE, NOT_YOU],
};

// E59: did not complete (deck draft), Ask me first
T['cohort-did-not-complete'] = {
  subject: '{{cohort}}: where you got to',
  preview: 'You completed {{attended}} of {{total}} sessions.',
  blocks: [
    B.h1('Hi{{name_comma}}.'),
    B.p('You completed {{attended}} of {{total}} sessions. The certificate needs {{needed}}, so we cannot send one this time.'),
    B.raw('{{#if next_url}}'),
    B.p('You are welcome in {{next_cohort}} without applying again.', 12),
    B.button('Keep my place for {{next_cohort}}', '{{next_url}}', 300),
    B.raw('{{else}}'),
    B.p('You are welcome to apply again for a later cohort.', 12),
    B.button('Apply again', '{{reapply_url}}', 180),
    B.raw('{{/if}}'),
  ],
  foot: [PLACE, NOT_YOU],
};

// ---------- G3 additions: facilitator emails, R10 short notices, decisions ----------
// Same parts, same rules: every time is a finished string in the recipient's zone (data-g3.mjs), no dates, no cohort
// names, no counts in the copy. Facilitators read answers without names (R12); a member is named by first name only.

const FAC = 'You&#8217;re getting this because you facilitate {{track}}, {{cohort}}.';
const WAITING = 'You&#8217;re getting this because you are on the waitlist for {{track}}, {{cohort}}.';

// E7 facilitator Accepted and E17 the invite bound to that exact email (I35): "you will lead a group"
T['cohort-facilitator-welcome'] = {
  subject: 'You will lead a group in {{track}}, {{cohort}}',
  preview: 'Welcome to the team. Here is what comes next.',
  blocks: [
    B.h1('Welcome to the team{{name_comma}}.'),
    B.p('Thank you for leading a group in {{track}}, {{cohort}}. We are glad to have you.'),
    B.raw('{{#if groups_on}}'),
    B.p('You will hear your groups and their times on {{groups_on}}. Google will then send the calendar invites with the Meet links.'),
    B.raw('{{/if}}'),
    B.p(`${P.strong('Please sign in with this email address.')} Only this address opens your pages for the course, so check your details there.`, 20),
    B.button('Open my account', '{{action_url}}', 220),
    B.raw('{{#if slack_url}}'),
    B.small(`Meanwhile, ${P.link('join the course Slack', '{{slack_url}}')} to meet the other facilitators.`),
    B.raw('{{/if}}'),
  ],
  foot: [FAC, ZONE_Q],
};

// E20 for the facilitators: the groups they lead, each time in their zone (and the group's when it differs)
T['cohort-facilitator-groups'] = {
  subject: '{{groups_line}}: {{track}}, {{cohort}}',
  preview: 'Who you lead and when. Members got their own email.',
  blocks: [
    B.h1('{{groups_line}}{{name_comma}}.'),
    B.p('Here is who you lead and when. Each member got their own email with the time in their zone.'),
    B.groups('groups', 'Open the group'),
    B.p('Google will send the calendar invites with the Meet link. Accept them so every session shows in your calendar.', 24),
    B.button('Open my groups', '{{action_url}}', 200),
    B.small('Each session has its own doc, ready before the call. Before every session you will get a short email with the doc and the check-in link.'),
  ],
  foot: [FAC, ZONE_Q],
};

// E37 for the facilitators: the session doc, readings, Join, the check-in after the call, the feedback window
T['cohort-facilitator-weekly'] = {
  subject: '{{session_label}}: {{group_name}} on {{when_short}}',
  preview: 'Your session doc, the readings and the check-in link.',
  blocks: [
    B.h1('{{session_label}} for {{group_name}} is {{day_phrase}}{{name_comma}}.'),
    B.p('{{when}}.{{#if people_line}} {{people_line}}{{/if}}'),
    B.button('Open the session doc', '{{doc_url}}', 240),
    B.panel('Before the session', [
      `{{#if readings_url}}The group&#8217;s readings: ${P.link('open the list', '{{readings_url}}')}. {{/if}}The call: ${P.link('join it here', '{{join_url}}')}.`,
    ]),
    B.panel('After the session', [
      `When the call ends, check in with one tap: Held, Moved or Not held. ${P.link('Check in here', '{{checkin_url}}')}.`,
      'The feedback form stays open {{window_hours}} hours, until {{form_closes}}. Remind the group at the end of the call: sending it marks them present.',
    ]),
    B.raw('{{#if substitute_url}}'),
    B.small(`Cannot lead this one? ${P.link('Ask for a substitute', '{{substitute_url}}')}.`),
    B.raw('{{/if}}'),
  ],
  foot: [FAC, ZONE_Q],
};

// E24: a late joiner or a pick joins the group (review facilitator F14). First name only.
T['cohort-facilitator-new-member'] = {
  subject: '{{member}} joins {{group_name}}',
  preview: '{{member}} joins from {{from_line}}.',
  blocks: [
    B.h1('{{member}} joined your group{{name_comma}}.'),
    B.p('{{member}} joins {{group_name}} from {{from_line}}.'),
    B.p('{{member}} gets the calendar invites and a row in the session docs from then on. Sessions before that do not count against them.', 12),
    B.button('Open the group', '{{action_url}}', 200),
  ],
  foot: [FAC, ZONE_Q],
};

// E27: check in when the call ends (auto.checkinAsk)
T['cohort-checkin-ask'] = {
  subject: 'Did {{session_label_lower}} happen? {{group_name}}',
  preview: 'One tap: Held, Moved or Not held.',
  blocks: [
    B.h1('Did {{session_label_lower}} happen{{name_comma}}?'),
    B.p('{{group_name}}, {{when}}. Please check in with one tap: Held, Moved or Not held.'),
    B.button('Check in', '{{action_url}}', 180),
    B.small('The group&#8217;s attendance waits for your check-in.{{#if change_until}} You can change it until {{change_until}}.{{/if}}'),
  ],
  foot: [FAC, ZONE_Q],
};

// E28: the one check-in reminder (checkin.reminderHours); after the window the team is told (R4)
T['cohort-checkin-reminder'] = {
  subject: 'Reminder: check in for {{session_label_lower}}, {{group_name}}',
  preview: 'We have no check-in yet. One tap is enough.',
  blocks: [
    B.h1('A quick check-in{{name_comma}}.'),
    B.p('We have no check-in yet for {{group_name}}, {{when}}. Did it happen?'),
    B.button('Check in', '{{action_url}}', 180),
    B.small('This is the only reminder. {{#if closes_at}}If there is no check-in by {{closes_at}}, the team will look at it with you.{{else}}If there is no check-in, the team will look at it with you.{{/if}}'),
  ],
  foot: [FAC, ZONE_Q],
};

// The team decided a check-in (a clash, a late one, a change): the facilitators are told
T['cohort-checkin-decided'] = {
  subject: 'We updated the check-in for {{group_name}}, {{session_label_lower}}',
  preview: 'Marked as {{result_word}}.',
  blocks: [
    B.h1('A check-in was decided{{name_comma}}.'),
    B.p('The team marked {{group_name}}, {{when}}, as {{result_word}}.'),
    B.raw('{{#if note}}'),
    B.panel('The team&#8217;s note', ['{{note}}']),
    B.raw('{{/if}}'),
    B.button('See the session', '{{action_url}}', 200),
    B.small('Something not right? Reply to this email and we will look again.'),
  ],
  foot: [FAC, ZONE],
};

// E34: after Not held, the facilitator picks a new date within notHeld.newDateDays (R5)
T['cohort-pick-new-date'] = {
  subject: 'Pick a new date for {{session_label_lower}}, {{group_name}}',
  preview: 'Please pick one by {{pick_by}}.',
  blocks: [
    B.h1('Let&#8217;s find a new date{{name_comma}}.'),
    B.p(`{{group_name}} did not meet for {{session_label_lower}} ({{when}}). Please pick a new date ${P.strong('by {{pick_by}}')}. The page only offers times when the whole group is free.`),
    B.button('Pick a new date', '{{action_url}}', 200),
    B.small('If no date is picked by then, the team will set one or drop the session. A dropped session counts against no one.'),
  ],
  foot: [FAC, ZONE_Q],
};

// E53 (B8, R12): the weekly digest without names, only from digest.minAnswers answers
T['cohort-feedback-digest'] = {
  subject: 'Feedback summary for {{group_name}}: {{weeks_label}}',
  preview: '{{answers}} answers, without names.',
  blocks: [
    B.h1('Feedback for {{group_name}}{{name_comma}}.'),
    B.p('Here is what {{group_name}} said about {{weeks_label_lower}}. {{answers}} people answered, and answers never carry names.'),
    B.facts([
      ['How valuable', '{{value_avg}} out of 10'],
      ['How you ran it', '{{run_avg}} out of 10'],
      ['Preparation', '{{prep_line}}', 'prep_line'],
    ]),
    B.raw('{{#if worked}}'),
    B.h2('What worked'),
    B.list('worked'),
    B.raw('{{/if}}'),
    B.raw('{{#if better}}'),
    B.h2('One thing to do better'),
    B.list('better'),
    B.raw('{{/if}}'),
    B.raw('{{#if other}}'),
    B.h2('Anything else'),
    B.list('other'),
    B.raw('{{/if}}'),
    B.button('See all feedback', '{{action_url}}', 200),
    B.small('We send this summary only when at least {{min_answers}} answers are in, so no one can be picked out. Notes about the doc and readings go to the course team.'),
  ],
  foot: [FAC, NOT_YOU],
};

// E44 (R13, R16): one request may cover several sessions; the co-facilitator is asked first ("can you lead alone?")
T['cohort-substitute-request'] = {
  subject: '{{ask_line}}',
  preview: '{{requester}} cannot lead {{group_name}}. Can you help?',
  blocks: [
    B.h1('{{headline}}{{name_comma}}?'),
    B.p('{{requester}} cannot lead {{group_name}} for the {{sessions_word}} below. {{#if alone}}You co-facilitate this group, so we are asking you first.{{else}}You lead {{track}} groups and look free then, so we thought of you.{{/if}}'),
    B.groups('sessions', 'Answer for this session'),
    B.raw('{{#if answer_by}}'),
    B.p(P.strong('Please answer by {{answer_by}}.'), 24),
    B.raw('{{/if}}'),
    B.button('Say yes or no', '{{action_url}}', 200),
    B.small('If you say yes, you get the calendar invite, the session doc and the check-in. Cannot help? Say no on the same page.'),
  ],
  foot: [FAC, ZONE_Q],
};

// E45: "Who leads this week", to the group
T['cohort-substitute-added'] = {
  subject: 'Who leads {{session_label_lower}}: {{substitute}}',
  preview: '{{group_name}}, {{when_short}}.',
  blocks: [
    B.h1('{{substitute}} leads {{session_label_lower}}{{name_comma}}.'),
    B.p('{{#if facilitator}}{{facilitator}}{{else}}The usual leader{{/if}} cannot make {{group_name}}, {{when}}, so {{substitute}} will lead it. The time and the Meet link stay the same.'),
  ],
  foot: [PLACE, ZONE_Q],
};

// E49a: "I was on the call", one tap for the facilitator of the instance
T['cohort-claim-ask'] = {
  subject: '{{member}} says they were on the call: {{session_label_lower}}',
  preview: 'One tap confirms it or says no.',
  blocks: [
    B.h1('Was {{member}} on the call{{name_comma}}?'),
    B.p('{{member}} did not send the feedback form for {{group_name}}, {{when}}, and says they were there. One tap confirms it or says no.'),
    B.button('Confirm or say no', '{{action_url}}', 220),
    B.small('Please answer by {{answer_by}}. Not sure? Say so, and the team will decide.'),
  ],
  foot: [FAC, ZONE_Q],
};

// E31 "time changed" (after the weekly email went), and E35 a new date after Not held
T['cohort-session-moved'] = {
  subject: '{{session_label}} has a new time: {{when_short}}',
  preview: '{{group_name}}. Google will update your calendar.',
  blocks: [
    B.h1('{{#if new_date}}A new date for {{session_label_lower}}{{else}}{{session_label}} has moved{{/if}}{{name_comma}}.'),
    B.p('{{#if new_date}}{{group_name}} did not meet last time, so {{session_label_lower}} has a new date.{{else}}{{group_name}} moved {{session_label_lower}} to a new time.{{/if}}'),
    B.facts([
      ['New time', '{{when}}'],
      ['Was', '{{was}}', 'was'],
    ]),
    B.p('Google will update the invite in your calendar.', 24),
    B.button('Open my group', '{{action_url}}', 200),
    B.raw('{{#if switch_url}}'),
    B.small(`The new time does not suit you? ${P.link('Join another {{track}} group that week', '{{switch_url}}')}.`),
    B.raw('{{/if}}'),
  ],
  foot: [PLACE, ZONE_Q],
};

// E30: Not held, to the group ("new date coming")
T['cohort-not-held'] = {
  subject: '{{session_label}} did not take place',
  preview: 'A new date is coming. This does not count against you.',
  blocks: [
    B.h1('{{session_label}} did not take place{{name_comma}}.'),
    B.p('{{group_name}} did not meet on {{when}}. {{#if facilitator}}{{facilitator}} will pick a new date{{else}}A new date will be picked{{/if}}, and we will email you the new time.'),
    B.p('This does not count against you.', 12),
    B.button('Open my group', '{{action_url}}', 200),
  ],
  foot: [PLACE, ZONE_Q],
};

// R10 session cancelled: E32 skip a week (the session moves to the end, the count stays) or E35 drop
T['cohort-session-cancelled'] = {
  subject: 'No session on {{when_short}}: {{group_name}}',
  preview: '{{#if skipped}}{{session_label}} moves to the end of the course.{{else}}It counts against no one.{{/if}}',
  blocks: [
    B.h1('No session this time{{name_comma}}.'),
    B.raw('{{#if skipped}}'),
    B.p('{{group_name}} will not meet on {{when}}. {{session_label}} moves to the end of the course{{#if new_when}}, {{new_when}}{{/if}}, so you still get every session.'),
    B.raw('{{else}}'),
    B.p('{{session_label}} for {{group_name}} ({{when}}) will not take place, and no new date is coming. It counts against no one.'),
    B.raw('{{/if}}'),
    B.small('Google will send the calendar change.'),
  ],
  foot: [PLACE, ZONE_Q],
};

// E50 (R10): one short notice when a mark is corrected
T['cohort-mark-corrected'] = {
  subject: 'Your attendance for {{session_label_lower}} was corrected',
  preview: 'Now marked as {{mark_word}}.',
  blocks: [
    B.h1('A correction{{name_comma}}.'),
    B.p('We changed your attendance for {{session_label_lower}} ({{when}}) to {{mark_word}}.{{#if reason}} {{reason}}{{/if}}'),
    B.raw('{{#if count_line}}'),
    B.p('{{count_line}}', 12),
    B.raw('{{/if}}'),
    B.small(`See your attendance: ${P.link('open your course page', '{{course_url}}')}.`),
  ],
  foot: [PLACE, ZONE_Q],
};

// E50 case 7: a Not held came after the missed emails went
T['cohort-missed-correction'] = {
  subject: 'Please ignore our missed session email',
  preview: '{{session_label}} did not take place, so nothing is missed.',
  blocks: [
    B.h1('Please ignore our last email{{name_comma}}.'),
    B.p('{{session_label}} ({{when}}) did not take place after all, so it does not count as missed. Nothing changes for you.'),
    B.raw('{{#if course_url}}'),
    B.small(`See your attendance: ${P.link('open your course page', '{{course_url}}')}.`),
    B.raw('{{/if}}'),
  ],
  foot: [PLACE, ZONE_Q],
};

// R10: a request declined (switch, track change, next cohort, "I was on the call", a move)
T['cohort-request-declined'] = {
  subject: 'About {{request_line}}',
  preview: 'We could not say yes this time.',
  blocks: [
    B.h1('About your request{{name_comma}}.'),
    B.p('We could not say yes to {{request_line}} this time. Everything else stays as it was.'),
    B.raw('{{#if note}}'),
    B.panel('From the team', ['{{note}}']),
    B.raw('{{/if}}'),
    B.raw('{{#if requests_url}}'),
    B.small(`You can see your requests ${P.link('in your account', '{{requests_url}}')}.`),
    B.raw('{{/if}}'),
  ],
  foot: [PLACE, NOT_YOU],
};

// 2.9 oneWeekSwitch Booked to Lapsed: the host session is Not held or cancelled
T['cohort-visit-lapsed'] = {
  subject: 'Your visit to {{host_group}} is off',
  preview: 'That session will not take place. You can pick another.',
  blocks: [
    B.h1('Your visit is off{{name_comma}}.'),
    B.p('{{#if moved}}{{host_group}} moved the session you booked ({{when}}){{else}}{{host_group}} will not meet on {{when}}{{/if}}, so your visit for {{session_label_lower}} is off.'),
    B.p('You can pick another {{track}} group for that session, or go back to your own group if it still meets.', 12),
    B.button('Pick another group', '{{action_url}}', 220),
  ],
  foot: [PLACE, ZONE_Q],
};

// E16 (R10): the waitlist closes at the end of week 1 (no place this time)
T['cohort-waitlist-closed'] = {
  subject: 'No place this time in {{track}}, {{cohort}}',
  preview: 'The waitlist has closed. Thank you for waiting.',
  blocks: [
    B.h1('Thank you for waiting{{name_comma}}.'),
    B.p('The waitlist for {{track}}, {{cohort}} has now closed, and no place opened up for you this time. We are sorry.'),
    B.p('Groups only take new people in the first week, so we cannot offer more places now.', 12),
    B.raw('{{#if next_url}}'),
    B.p('We would love to see you in {{next_cohort}}.', 20),
    B.button('Apply for {{next_cohort}}', '{{next_url}}', 260),
    B.raw('{{else}}'),
    B.p('Please apply again for a later cohort.', 20),
    B.raw('{{/if}}'),
  ],
  foot: [WAITING, NOT_YOU],
};

// 2.2 Sent to Withdrawn: the team withdraws an offer (short email)
T['cohort-offer-withdrawn'] = {
  subject: 'About the place we offered in {{track}}',
  preview: 'We have had to withdraw it. We are sorry.',
  blocks: [
    B.h1('About your offer{{name_comma}}.'),
    B.p('We have had to withdraw the place we offered you in {{track}}, {{cohort}}. We are sorry for the change of plan.'),
    B.p('The link in our earlier email no longer works, so there is nothing you need to do.', 12),
  ],
  foot: [APPLIED, NOT_YOU],
};

// G21 "Email selected": a short note the team writes to chosen people. Subject and body are the team's own words,
// as plain text: every paragraph escaped, no links added. No zone line: the note carries no time we wrote.
T['cohort-team-note'] = {
  subject: '{{subject_line}}',
  preview: '{{preview_line}}',
  blocks: [
    B.h1('A note from the team{{name_comma}}.'),
    // one line per <p>: a new paragraph after a blank line, a line break inside one (a sign-off keeps its lines)
    [`{{#each lines}}${P.p('{{line}}', '{{top}}')}{{/each}}`, '{{#each lines}}{{#if gap}}\n{{/if}}{{line}}\n{{/each}}'],
  ],
  foot: ['You&#8217;re getting this because you take part in {{track}}, {{cohort}}.', NOT_YOU],
};

// E24a option: ask a Not placed person for more free hours
T['cohort-more-hours'] = {
  subject: 'Could you add a few more free hours?',
  preview: 'No {{track}} group with space fits your free hours yet.',
  blocks: [
    B.h1('A few more free hours{{name_comma}}?'),
    B.p('None of the {{track}} groups with space meets in the free hours you shared. If you can add a few more, we will find you a group.'),
    B.button('Add free hours', '{{action_url}}', 200),
    B.small('The grid shows every time in your zone.'),
  ],
  foot: [PLACE, NOT_YOU],
};

// E7: Waitlist ("we will write if a place opens"; the rank is never shown). Facilitator variant by role.
T['cohort-decision-waitlisted'] = {
  subject: 'Your application to {{track}}, {{cohort}}',
  preview: 'You are on our waitlist. We will write if a place opens.',
  blocks: [
    B.h1('Thank you for applying{{name_comma}}.'),
    B.raw('{{#if facilitator}}'),
    B.p('We have more people offering to lead than groups for {{track}}, {{cohort}} right now, so you are on our list. If a group needs a leader, we will email you.'),
    B.raw('{{else}}'),
    B.p('We cannot offer you a place in {{track}}, {{cohort}} yet, but you are on our waitlist. If a place opens, we will email you an offer.'),
    B.raw('{{/if}}'),
    B.raw('{{#if last_offer_by}}'),
    B.p('Places can open until {{last_offer_by}}. If none does, we will tell you.', 12),
    B.raw('{{/if}}'),
    B.raw('{{#if reply_window}}'),
    B.p('An offer needs your answer within {{reply_window}}, so please keep an eye on your inbox.', 12),
    B.raw('{{/if}}'),
    B.small('You do not need to do anything now.'),
  ],
  foot: [APPLIED, ZONE_Q],
};

// E7: Not this time (deck draft)
T['cohort-decision-rejected'] = {
  subject: 'Your application to {{cohort}}',
  preview: 'Thank you for applying. Here is our answer.',
  blocks: [
    B.h1('Thank you{{name_comma}}.'),
    B.p('We cannot {{#if facilitator}}ask you to lead a group{{else}}offer you a place{{/if}} in {{track}} this time. We build small groups for the right mix and timing, so this is not a judgement of you.'),
    B.p('Please apply again for {{next_cohort}}. Tell us what has changed since.', 12),
    B.raw('{{#if reading_url}}'),
    B.small(`New to AI safety? Start with our free ${P.link('reading list', '{{reading_url}}')}{{#if events_url}} and ${P.link('events', '{{events_url}}')}{{/if}}.`),
    B.raw('{{/if}}'),
  ],
  foot: [APPLIED, NOT_YOU],
};

// E7: Interview (book a short call through the booking link)
T['cohort-decision-interview'] = {
  subject: 'A short call about {{track}}, {{cohort}}',
  preview: 'Before we decide, we would like to talk. Book a time.',
  blocks: [
    B.h1('Let&#8217;s talk{{name_comma}}.'),
    B.p('Thank you for applying {{#if facilitator}}to lead a group in{{else}}to{{/if}} {{track}}, {{cohort}}. Before we decide, we would like {{call_line}} with you.'),
    B.p(`${P.strong('Please book a time{{#if book_by}} by {{book_by}}{{/if}}.')} The booking page shows the times in your zone.`, 20),
    B.button('Book a call', '{{action_url}}', 180),
  ],
  foot: [APPLIED, ZONE_Q],
};

// ---------- G3 for T26 (requests.js): switches, track change, next cohort, moves, substitutes ----------

// E39: a one-week switch booked (the visitor): Join, the host doc, the host form window
T['cohort-switch-week-booked'] = {
  subject: 'You are visiting {{group_name}}: {{when_short}}',
  preview: 'Join, the session doc and the feedback form for that week.',
  blocks: [
    B.h1('You are booked into {{group_name}}{{name_comma}}.'),
    B.p('For {{session_label_lower}} you join {{group_name}} instead of {{own_group}}: {{when}}.'),
    B.button('Join the call', '{{join_url}}', 200),
    B.panel('For that session', [
      `The group&#8217;s session doc: ${P.link('open the doc', '{{doc_url}}')}.`,
      'Send {{group_name}}&#8217;s feedback form by {{form_closes}}. It counts for you as if you were in your own group.',
    ]),
    B.small('Google will send the invite for this session and remove your own group&#8217;s session that week.'),
    B.raw('{{#if requests_url}}'),
    B.small(`Changed your mind? ${P.link('Cancel the visit', '{{requests_url}}')}.`, 12),
    B.raw('{{/if}}'),
  ],
  foot: [PLACE, ZONE_Q],
};

// 2.9 oneWeekSwitch Booked to Cancelled: the person cancelled the visit
T['cohort-switch-week-cancelled'] = {
  subject: 'Your visit is cancelled: {{session_label_lower}}',
  preview: 'You are back in {{own_group}} for that session.',
  blocks: [
    B.h1('Your visit is cancelled{{name_comma}}.'),
    B.p('You are back in {{own_group}} for {{session_label_lower}}, {{when}}. Google will put the session back in your calendar.'),
  ],
  foot: [PLACE, ZONE_Q],
};

// E40: a permanent switch, track change or next cohort waits for the team (B4: never a flat no)
T['cohort-switch-asked'] = {
  subject: 'We have {{request_line}}',
  preview: 'The team will look at it and write to you.',
  blocks: [
    B.h1('Thank you for asking{{name_comma}}.'),
    B.p('We have {{request_line}}. The team will look at it and write to you. Until then, nothing changes: keep joining your group as usual.'),
    B.small('Want to add something? Just reply to this email.'),
  ],
  foot: [PLACE],
};

// E41 and E42: a switch for good (or a track change) is Effective
T['cohort-switch-done'] = {
  subject: 'Your new group: {{group_name}}, {{weekly_short}}',
  preview: '{{group_name}}, from {{first_session}}.',
  blocks: [
    B.h1('Welcome to {{group_name}}{{name_comma}}.'),
    B.p('{{#if track_change}}You are now in {{track}}. {{/if}}Your new group is {{group_name}}{{#if facilitator}}, led by {{facilitator}}{{/if}}.'),
    B.facts([
      ['Group', '{{group_name}}'],
      ['Every week', '{{weekly_time}}'],
      ['From', '{{first_session}}'],
    ]),
    B.raw('{{#if not_held_line}}'),
    B.p('{{not_held_line}}', 20),
    B.raw('{{/if}}'),
    B.p('Google will swap the calendar invites. Your old group&#8217;s sessions leave your calendar after your last one there.', 20),
    B.raw('{{#if slack_url}}'),
    B.p(`Your new group&#8217;s Slack channel: ${P.link('join it here', '{{slack_url}}')}.`, 12),
    B.raw('{{/if}}'),
    B.button('Open my group', '{{action_url}}', 200),
  ],
  foot: [PLACE, ZONE_Q],
};

// E39 and E41: both facilitators are told when a member visits, is away, joins or leaves
T['cohort-facilitator-member-change'] = {
  subject: '{{headline}}: {{group_name}}',
  preview: '{{line}}',
  blocks: [
    B.h1('{{headline}}{{name_comma}}.'),
    B.p('{{line}}'),
    B.raw('{{#if note_line}}'),
    B.small('{{note_line}}', 16),
    B.raw('{{/if}}'),
    B.raw('{{#if action_url}}'),
    B.button('Open the group', '{{action_url}}', 200),
    B.raw('{{/if}}'),
  ],
  foot: [FAC, ZONE_Q],
};

// E43: the place is kept for the next cohort
T['cohort-next-cohort-kept'] = {
  subject: 'Your place in {{next_cohort}} is kept',
  preview: 'No need to apply again.',
  blocks: [
    B.h1('Your place is kept{{name_comma}}.'),
    B.p('You have a place in {{track}}, {{next_cohort}}, without applying again. We will write before it starts.'),
    B.p('We have taken you out of your group in {{cohort}} from your next session, and Google will send the calendar cancellations.', 12),
    B.raw('{{#if next_url}}'),
    B.button('See my place', '{{next_url}}', 200),
    B.raw('{{/if}}'),
  ],
  foot: [PLACE, NOT_YOU],
};

// E31b: a move to a time this person is not free for; it counts against no one, and a make-up is offered
T['cohort-make-up-offer'] = {
  subject: '{{session_label}} moved to a time you are not free',
  preview: 'It does not count against you. You can join another group.',
  blocks: [
    B.h1('{{session_label}} has moved{{name_comma}}.'),
    B.p('{{group_name}} now meets for {{session_label_lower}} at a time you said you are not free: {{when}}. It does not count against you.'),
    B.raw('{{#if makeups}}'),
    B.p('If you can, join one of these {{track}} groups for the same session instead:', 20),
    B.groups('makeups', 'Join this session'),
    B.raw('{{/if}}'),
    B.button('See all the times', '{{action_url}}', 220),
    B.small('If you can make the new time after all, just join as usual and send the feedback form.'),
  ],
  foot: [PLACE, ZONE_Q],
};

// G-M7: a substitute's cover is gone because the session moved
T['cohort-substitute-lost'] = {
  subject: 'No need to cover {{session_label_lower}}: {{group_name}}',
  preview: 'The session moved. Thank you for offering.',
  blocks: [
    B.h1('Thank you for offering{{name_comma}}.'),
    B.p('{{group_name}} moved {{session_label_lower}} to {{when}}, a time you are not free, so you no longer need to cover it. Google will take it off your calendar.'),
  ],
  foot: [FAC, ZONE_Q],
};

// The fields each template reads (data.mjs fills them; the test checks the two agree). test and name_comma are common.
export const FIELDS = {
  'cohort-accepted': ['cohort', 'track', 'confirm_by', 'action_url', 'groups_on?', 'weeks_start?', 'zone_name'],
  'cohort-confirmed': ['cohort', 'track', 'hours_url', 'groups_on?', 'slack_url?', 'zone_name'],
  'cohort-nudge': ['cohort', 'track', 'confirm_by', 'action_url', 'zone_name'],
  'cohort-last-call': ['cohort', 'track', 'confirm_by', 'action_url', 'zone_name'],
  'cohort-offer': ['cohort', 'track', 'reply_by', 'action_url', 'zone_name'],
  'cohort-offer-reminder': ['cohort', 'track', 'reply_by', 'action_url', 'zone_name'],
  'cohort-group': ['cohort', 'track', 'group_name', 'facilitator?', 'weekly_time', 'weekly_short', 'first_session', 'from_line?', 'action_url', 'slack_url?', 'zone_name'],
  'cohort-not-placed': ['cohort', 'track', 'groups', 'pick_by', 'action_url', 'hours_url', 'zone_name'],
  'cohort-weekly': ['cohort', 'track', 'session_label', 'session_label_lower', 'day_phrase', 'when', 'when_short', 'group_name', 'facilitator', 'join_url', 'readings_url', 'readings_line?', 'doc_url', 'window_hours', 'form_closes', 'switch_url?', 'zone_name'],
  'cohort-session-reminder': ['cohort', 'track', 'session_label', 'starts_at', 'starts_in', 'when', 'group_name', 'join_url', 'zone_name'],
  'cohort-feedback-reminder': ['cohort', 'track', 'session_label_lower', 'closes_at', 'facilitator?', 'action_url', 'zone_name'],
  'cohort-missed': ['cohort', 'track', 'session_label_lower', 'count_line', 'at_risk?', 'out_of_reach?', 'makeups?', 'final_by?', 'facilitator?', 'claim_url', 'zone_name'],
  'cohort-removed': ['cohort', 'track', 'missed', 'total', 'next_cohort?', 'next_url?', 'reapply_url'],
  'cohort-reflection': ['cohort', 'track', 'closes_at', 'action_url', 'zone_name'],
  'cohort-reflection-reopen': ['cohort', 'track', 'open_until', 'action_url', 'zone_name'],
  'cohort-certificate': ['cohort', 'track', 'certificate_url', 'alumni_url?', 'facilitate_url?'],
  'cohort-did-not-complete': ['cohort', 'track', 'attended', 'total', 'needed', 'next_cohort?', 'next_url?', 'reapply_url'],
};

// G3 additions (data-g3.mjs fills them)
Object.assign(FIELDS, {
  'cohort-facilitator-welcome': ['cohort', 'track', 'action_url', 'groups_on?', 'slack_url?', 'zone_name'],
  'cohort-facilitator-groups': ['cohort', 'track', 'groups_line', 'groups', 'action_url', 'zone_name'],
  'cohort-facilitator-weekly': ['cohort', 'track', 'session_label', 'session_label_lower', 'day_phrase', 'when', 'when_short', 'group_name', 'people_line?', 'doc_url', 'readings_url?', 'join_url', 'checkin_url', 'window_hours', 'form_closes', 'substitute_url?', 'zone_name'],
  'cohort-facilitator-new-member': ['cohort', 'track', 'member', 'group_name', 'from_line', 'action_url', 'zone_name'],
  'cohort-checkin-ask': ['cohort', 'track', 'session_label_lower', 'group_name', 'when', 'action_url', 'change_until?', 'zone_name'],
  'cohort-checkin-reminder': ['cohort', 'track', 'session_label_lower', 'group_name', 'when', 'action_url', 'closes_at?', 'zone_name'],
  'cohort-checkin-decided': ['cohort', 'track', 'session_label_lower', 'group_name', 'when', 'result_word', 'note?', 'action_url', 'zone_name'],
  'cohort-pick-new-date': ['cohort', 'track', 'session_label_lower', 'group_name', 'when', 'pick_by', 'action_url', 'zone_name'],
  'cohort-feedback-digest': ['cohort', 'track', 'group_name', 'weeks_label', 'weeks_label_lower', 'answers', 'value_avg', 'run_avg', 'prep_line?', 'worked?', 'better?', 'other?', 'action_url', 'min_answers'],
  'cohort-substitute-request': ['cohort', 'track', 'ask_line', 'headline', 'requester', 'group_name', 'sessions_word', 'alone?', 'sessions', 'answer_by?', 'action_url', 'zone_name'],
  'cohort-substitute-added': ['cohort', 'track', 'session_label_lower', 'substitute', 'facilitator', 'group_name', 'when', 'when_short', 'zone_name'],
  'cohort-claim-ask': ['cohort', 'track', 'member', 'session_label_lower', 'group_name', 'when', 'action_url', 'answer_by', 'zone_name'],
  'cohort-session-moved': ['cohort', 'track', 'session_label', 'session_label_lower', 'new_date?', 'group_name', 'when', 'when_short', 'was?', 'action_url', 'switch_url?', 'zone_name'],
  'cohort-not-held': ['cohort', 'track', 'session_label', 'group_name', 'when', 'facilitator?', 'action_url', 'zone_name'],
  'cohort-session-cancelled': ['cohort', 'track', 'session_label', 'group_name', 'when', 'when_short', 'skipped?', 'new_when?', 'zone_name'],
  'cohort-mark-corrected': ['cohort', 'track', 'session_label_lower', 'when', 'mark_word', 'reason?', 'count_line?', 'course_url', 'zone_name'],
  'cohort-missed-correction': ['cohort', 'track', 'session_label', 'when', 'course_url?', 'zone_name'],
  'cohort-request-declined': ['cohort', 'track', 'request_line', 'note?', 'requests_url?'],
  'cohort-visit-lapsed': ['cohort', 'track', 'host_group', 'moved?', 'when', 'session_label_lower', 'action_url', 'zone_name'],
  'cohort-waitlist-closed': ['cohort', 'track', 'next_cohort?', 'next_url?'],
  'cohort-offer-withdrawn': ['cohort', 'track'],
  'cohort-team-note': ['cohort', 'track', 'subject_line', 'preview_line', 'lines'],
  'cohort-more-hours': ['cohort', 'track', 'action_url'],
  'cohort-decision-waitlisted': ['cohort', 'track', 'facilitator?', 'last_offer_by?', 'reply_window?', 'zone_name'],
  'cohort-decision-rejected': ['cohort', 'track', 'facilitator?', 'next_cohort', 'reading_url?', 'events_url?'],
  'cohort-decision-interview': ['cohort', 'track', 'facilitator?', 'call_line', 'book_by?', 'action_url', 'zone_name'],
  // for T26
  'cohort-switch-week-booked': ['cohort', 'track', 'group_name', 'own_group', 'session_label_lower', 'when', 'when_short', 'join_url', 'doc_url', 'form_closes', 'requests_url?', 'zone_name'],
  'cohort-switch-week-cancelled': ['cohort', 'track', 'session_label', 'session_label_lower', 'own_group', 'when', 'zone_name'],
  'cohort-switch-asked': ['cohort', 'track', 'request_line'],
  'cohort-switch-done': ['cohort', 'track', 'track_change?', 'group_name', 'facilitator?', 'weekly_time', 'weekly_short', 'first_session', 'not_held_line?', 'slack_url?', 'action_url', 'zone_name'],
  'cohort-facilitator-member-change': ['cohort', 'track', 'headline', 'group_name', 'line', 'note_line?', 'action_url?', 'zone_name'],
  'cohort-next-cohort-kept': ['cohort', 'track', 'next_cohort', 'next_url?'],
  'cohort-make-up-offer': ['cohort', 'track', 'session_label', 'session_label_lower', 'group_name', 'when', 'makeups?', 'action_url', 'zone_name'],
  'cohort-substitute-lost': ['cohort', 'track', 'session_label_lower', 'group_name', 'when', 'zone_name'],
});

const DASHES = new RegExp('[' + String.fromCharCode(0x2013, 0x2014) + ']');

// { name: { html, text } } for every template
export function buildAll() {
  const out = {};
  for (const [name, t] of Object.entries(T)) {
    const built = template(t);
    for (const s of [built.html, built.text]) if (DASHES.test(s)) throw new Error(`${name}: en or em dash`);
    out[name] = built;
  }
  return out;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const check = process.argv.includes('--check');
  const stale = [];
  for (const [name, t] of Object.entries(buildAll())) {
    for (const [ext, body] of [['html', t.html], ['txt', t.text]]) {
      const file = new URL(`./${name}.${ext}`, import.meta.url);
      let have = null;
      try { have = readFileSync(file, 'utf8'); } catch { /* new file */ }
      if (have === body) continue;
      if (check) stale.push(`${name}.${ext}`);
      else writeFileSync(file, body);
    }
  }
  if (check && stale.length) {
    console.error(`src/emails/cohort is out of date (${stale.join(', ')}). Run: node src/emails/cohort/make-cohort.mjs`);
    process.exit(1);
  }
  console.log(`src/emails/cohort: ${Object.keys(T).length} templates${check ? ', up to date' : ' written'}`);
}
