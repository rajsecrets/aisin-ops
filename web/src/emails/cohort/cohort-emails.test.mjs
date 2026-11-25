// node --test src/emails/cohort/cohort-emails.test.mjs
// The cohort email templates (make-cohort.mjs) and their data (data.mjs): up to date on disk, house style, every
// field filled, and every time written in the recipient's zone with the zone name (R14, LOGIC 3.3 rule 1).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import * as time from '../../../../shared/time.js';
import { buildAll, FIELDS, T } from './make-cohort.mjs';
import { COHORT_NAMES, readCohortTemplate, templateName } from './templates.mjs';
import { makeCohortMail } from './data.mjs';
import { IST, PKT, LON, START, H, base, group, SAMPLES } from './samples.mjs';

// Handlebars as the mailer uses it (firebase/functions/src/mailer.js renderMail): html escapes, subject and text do not
const Handlebars = createRequire(new URL('../../../../firebase/functions/package.json', import.meta.url))('handlebars');
const hb = Handlebars.create();
const render = ({ name, data }) => {
  const t = readCohortTemplate(name);
  return {
    subject: hb.compile(t.subject, { noEscape: true })(data),
    html: hb.compile(t.html)(data),
    text: hb.compile(t.text, { noEscape: true })(data),
  };
};

const mail = makeCohortMail(time);

const DASHES = new RegExp('[' + String.fromCharCode(0x2013, 0x2014) + ']');

test('the files on disk are what make-cohort.mjs writes', () => {
  const built = buildAll();
  assert.deepEqual(Object.keys(built).sort(), [...COHORT_NAMES].sort());
  for (const [name, t] of Object.entries(built)) {
    assert.equal(readFileSync(new URL(`./${name}.html`, import.meta.url), 'utf8'), t.html, `${name}.html is stale: node src/emails/cohort/make-cohort.mjs`);
    assert.equal(readFileSync(new URL(`./${name}.txt`, import.meta.url), 'utf8'), t.text, `${name}.txt is stale`);
  }
});

test('house style: one crimson button at most, no dashes, a subject, the logo, test mode, no fixed dates or cohorts', () => {
  for (const name of COHORT_NAMES) {
    const t = readCohortTemplate(name);
    for (const s of [t.subject, t.html, t.text]) assert.ok(!DASHES.test(s), `${name}: en or em dash`);
    assert.ok((t.html.match(/class="btn-td"/g) || []).length <= 2, `${name}: too many buttons`);
    assert.match(t.html, /horizontal\.png/);
    assert.match(t.subject, /^\{\{#if test\}\}TEST: \{\{\/if\}\}/);
    assert.match(t.html, /prefers-color-scheme: dark[\s\S]*\.btn-td \{ background: #F5F3EE/, `${name}: crimson must not be the button on dark (R30)`);
    for (const s of [t.subject, t.html, t.text]) {
      assert.ok(!/\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\b|\b20\d\d\b|Cohort \d|\b(IST|PKT|GMT|BST)\b/.test(s.replace(/<style>[\s\S]*?<\/style>/g, '')), `${name}: a fixed date, zone or cohort`);
    }
    // the text version never escapes: every plain field is {{{x}}}
    assert.ok(!/(?<!\{)\{\{(?![#/{]|else)[a-z_]+\}\}(?!\})/.test(t.text), `${name}.txt has a {{x}} that would escape`);
  }
});

test('every template renders with every field filled, in html and text', () => {
  for (const name of COHORT_NAMES) {
    const out = mail.build(name, { ...base, zone: IST, ...SAMPLES[name] });
    assert.equal(out.name, name);
    for (const f of FIELDS[name]) {
      const key = f.replace('?', '');
      assert.ok(key in out.data, `${name}: data has no ${key}`);
      if (!f.endsWith('?')) assert.ok(out.data[key] !== '' && out.data[key] !== undefined, `${name}: ${key} is empty`);
    }
    const r = render(out);
    for (const [part, s] of Object.entries(r)) {
      assert.ok(!/\{\{|\}\}/.test(s), `${name} ${part}: an unfilled field`);
      assert.ok(!DASHES.test(s), `${name} ${part}: a dash came in through the data`);
    }
    assert.ok(!r.subject.startsWith('TEST'), `${name}: TEST outside test mode`);
    if (name !== 'cohort-session-reminder') assert.match(r.text, /Ananya/);
  }
});

test('every field a template uses is listed in FIELDS (and so filled by data.mjs)', () => {
  const common = new Set(['else', 'test', 'name_comma', 'first_name', 'name', 'when', 'who', 'url', 'this', 'line', 'gap', 'top']); // line, gap, top: the rows of cohort-team-note lines
  for (const name of COHORT_NAMES) {
    const t = readCohortTemplate(name);
    const used = new Set([...`${t.subject}${t.html}${t.text}`.matchAll(/\{\{\{?(?:#if |#unless |#each )?([a-z_]+)\}?\}\}/g)].map((m) => m[1]));
    const listed = new Set(FIELDS[name].map((f) => f.replace('?', '')));
    for (const u of used) assert.ok(common.has(u) || listed.has(u), `${name} uses ${u}, not in FIELDS`);
    assert.ok(T[name], name);
  }
});

test('times are written in the recipient zone with its name', () => {
  const f = { ...base, ...SAMPLES['cohort-weekly'] };
  const india = mail.build('cohort-weekly', { ...f, zone: IST }).data;
  assert.equal(india.when, 'Tue 1 Dec, 7:00 to 9:00 pm IST');
  assert.equal(india.form_closes, '1:00 am IST');
  assert.equal(india.day_phrase, 'on Tuesday');
  assert.equal(india.zone_name, 'IST');
  const lahore = mail.build('cohort-weekly', { ...f, zone: PKT }).data;
  assert.equal(lahore.when, "Tue 1 Dec, 6:30 to 8:30 pm PKT (7:00 to 9:00 pm IST, your group's time)");
  assert.equal(lahore.form_closes, '12:30 am PKT');
  const london = mail.build('cohort-weekly', { ...f, zone: LON }).data;
  assert.equal(london.when, "Tue 1 Dec, 1:30 to 3:30 pm GMT (7:00 to 9:00 pm IST, your group's time)");
  assert.equal(london.form_closes, '7:30 pm GMT');
  assert.equal(london.zone_name, 'GMT');
  // summer in London: the same IST clock reads one hour later (5.2 rule 2)
  const june = Date.UTC(2027, 5, 1, 13, 30);
  assert.match(mail.build('cohort-weekly', { ...f, startAt: june, zone: LON }).data.when, /^Tue 1 Jun, 2:30 to 4:30 pm BST \(7:00 to 9:00 pm IST/);
});

test('a deadline is one instant, read in each zone', () => {
  const deadline = Date.UTC(2026, 10, 10, 18, 29); // 11:59 pm IST
  const f = { ...base, confirmDeadlineAt: deadline, confirmPath: '/account/confirm?offer=o1' };
  assert.equal(mail.build('cohort/nudge', { ...f, zone: IST }).data.confirm_by, 'Tue 10 Nov, 11:59 pm IST');
  assert.equal(mail.build('cohort/nudge', { ...f, zone: PKT }).data.confirm_by, 'Tue 10 Nov, 11:29 pm PKT');
  assert.equal(mail.build('cohort/lastCall', { ...f, zone: LON }).data.confirm_by, 'Tue 10 Nov, 6:29 pm GMT');
  const r = render(mail.build('cohort/lastCall', { ...f, zone: LON }));
  assert.equal(r.subject, 'Last call: confirm your place by Tue 10 Nov, 6:29 pm GMT');
  assert.match(r.text, /https:\/\/aisafetyindia\.org\/account\/confirm\?offer=o1/);
});

test('crossing midnight, short ranges and other ways of writing a range', () => {
  assert.equal(mail.rangeText(Date.UTC(2026, 11, 1, 5, 30), Date.UTC(2026, 11, 1, 7, 30), IST), 'Tue 1 Dec, 11:00 am to 1:00 pm IST');
  assert.equal(mail.sessionWhen(Date.UTC(2026, 11, 1, 13, 30), Date.UTC(2026, 11, 1, 15, 30), 'Australia/Sydney', IST), "Wed 2 Dec, 12:30 to 2:30 am AEDT (Tue 1 Dec, 7:00 to 9:00 pm IST, your group's time)");
  assert.equal(mail.weeklyText(START, START + 2 * H, PKT, IST), "Tuesdays, 6:30 to 8:30 pm PKT (Tuesdays, 7:00 to 9:00 pm IST, your group's time)");
  assert.equal(mail.minutesText(60), '1 hour');
  assert.equal(mail.minutesText(90), '1 hour 30 minutes');
  assert.equal(mail.minutesText(30), '30 minutes');
  // a 24 hour window says the day
  const d = mail.build('cohort-weekly', { ...base, ...SAMPLES['cohort-weekly'], windowHours: 24, zone: IST }).data;
  assert.equal(d.form_closes, 'Wed 2 Dec, 7:00 pm IST');
});

test('the intensive format: session label and the evening before (R15)', () => {
  const d = mail.build('cohort-weekly', { ...base, ...SAMPLES['cohort-weekly'], intensive: true, zone: IST }).data;
  assert.equal(d.session_label, 'Session 3');
  assert.equal(d.day_phrase, 'tomorrow');
  assert.equal(render({ name: 'cohort-weekly', data: d }).subject, 'Session 3: your session on Tue 1 Dec, 7:00 pm IST');
});

test('missed session: count, at risk, out of reach, make-ups in the recipient zone', () => {
  const f = { ...base, ...SAMPLES['cohort-missed'], zone: LON };
  const atRisk = mail.build('cohort-missed', f).data;
  assert.equal(atRisk.at_risk, true);
  assert.equal(atRisk.out_of_reach, false);
  assert.equal(atRisk.count_line, 'You have missed 1 of 6 sessions so far.');
  assert.match(atRisk.makeups[0].when, /^Thu 3 Dec, 1:30 to 3:30 pm GMT \(7:00 to 9:00 pm IST/);
  assert.equal(atRisk.makeups[0].who, 'Rahul');
  const r = render({ name: 'cohort-missed', data: atRisk });
  assert.match(r.text, /One more missed session and the certificate is out of reach\./);
  assert.match(r.text, /MAKE IT UP THIS WEEK/);
  const early = mail.build('cohort-missed', { ...f, maxMissed: 2, makeups: [] }).data;
  assert.equal(early.at_risk, false);
  assert.match(early.count_line, /You can miss 1 more and still get the certificate\./);
  assert.doesNotMatch(render({ name: 'cohort-missed', data: early }).text, /out of reach|MAKE IT UP/);
  const gone = mail.build('cohort-missed', { ...f, misses: 2 }).data;
  assert.equal(gone.out_of_reach, true);
  assert.equal(templateName('cohort/atRisk'), 'cohort-missed');
});

test('not placed: only the groups it is given, each time in the recipient zone, each with its own link', () => {
  const d = mail.build('cohort/notPlaced', { ...base, ...SAMPLES['cohort-not-placed'], zone: PKT }).data;
  assert.equal(d.groups.length, 2);
  assert.equal(d.groups[1].url, 'https://aisafetyindia.org/account/choose-group?g=c');
  assert.match(d.groups[0].when, /PKT \(7:00 to 9:00 pm IST, your group's time\)$/);
  assert.throws(() => mail.build('cohort-not-placed', { ...base, ...SAMPLES['cohort-not-placed'], groups: [], zone: PKT }), /no group/);
});

test('names are escaped in html, kept as written in text; links must be ours or https', () => {
  const out = mail.build('cohort-certificate', { ...base, firstName: 'O’Brien <b>&', zone: IST, ...SAMPLES['cohort-certificate'] });
  const r = render(out);
  assert.match(r.html, /O&#x27;Brien &lt;b&gt;&amp;|O’Brien &lt;b&gt;&amp;/);
  assert.match(r.text, /O’Brien <b>&/);
  for (const bad of ['javascript:alert(1)', 'http://example.com', '//evil.example/x', 'not a link']) {
    assert.throws(() => mail.build('cohort-certificate', { ...base, zone: IST, certificatePath: bad }), /link|https/, bad);
  }
  assert.throws(() => mail.build('cohort-nudge', { ...base, zone: IST, confirmPath: '/x' }), /deadlineAt is missing/);
  assert.throws(() => mail.build('cohort-nudge', { ...base, zone: 'Mars/Base', confirmDeadlineAt: START, confirmPath: '/x' }), /time zone/);
  assert.throws(() => mail.build('cohort-nudge', { ...base, zone: IST, confirmDeadlineAt: '2026-12-01T10:00', confirmPath: '/x' }), /not an instant/);
  assert.throws(() => mail.build('cohort-nudge', { ...base, zone: IST, origin: 'http://x', confirmDeadlineAt: START, confirmPath: '/x' }), /origin/);
  assert.equal(mail.build('cohort-nudge', { ...base, zone: IST, origin: 'https://test.aisafetyindia.org/', confirmDeadlineAt: START, confirmPath: '/x' }).data.action_url, 'https://test.aisafetyindia.org/x');
});

test('test mode marks the subject and the body (LOGIC 3.3 rule 8)', () => {
  const r = render(mail.build('cohort-offer', { ...base, zone: IST, testMode: true, ...SAMPLES['cohort-offer'] }));
  assert.match(r.subject, /^TEST: A place for you in Technical AI Safety, Cohort X$/);
  assert.match(r.html, /TEST: sent to the team only/);
  assert.match(r.text, /^TEST: sent to the team only/);
});

test('optional parts disappear cleanly', () => {
  const d = mail.build('cohort-confirmed', { ...base, zone: IST, hoursPath: '/account/confirm?cohort=c1' }).data;
  const r = render({ name: 'cohort-confirmed', data: d });
  assert.doesNotMatch(r.html, /Join the Slack|We will email your group/);
  const noNext = render(mail.build('cohort-removed', { ...base, zone: IST, misses: 2, sessionsForThem: 6, reapplyPath: '/apply' }));
  assert.match(noNext.text, /Apply again:\nhttps:\/\/aisafetyindia\.org\/apply/);
  assert.doesNotMatch(noNext.text, /Keep my place/);
  const noName = render(mail.build('cohort-did-not-complete', { ...base, firstName: '', zone: IST, attended: 4, sessionsForThem: 6, maxMissed: 1 }));
  assert.match(noName.text, /^Hi\.$/m);
  assert.match(noName.text, /The certificate needs 5, so we cannot send one this time\./);
  assert.doesNotMatch(noName.text, /\n{3,}/);
});

test('template names: aliases from other tasks resolve, unknown names are refused', () => {
  assert.equal(templateName('cohort/confirmed'), 'cohort-confirmed');
  assert.equal(templateName('cohort/welcome'), 'cohort-confirmed');
  assert.equal(templateName('cohort/lastCall'), 'cohort-last-call');
  assert.equal(templateName('offerReminder'), 'cohort-offer-reminder');
  assert.equal(templateName('cohort-weekly'), 'cohort-weekly');
  assert.throws(() => templateName('cohort/nope'), /no cohort email/);
  for (const n of COHORT_NAMES) assert.match(n, /^[a-z0-9-]{1,100}$/, 'the mailer bundles only these names');
});

// ---------- G3 additions ----------

test('G3: the names other tasks already send resolve, with the facts they imply', () => {
  const map = {
    'cohort-decision-accepted': 'cohort-accepted', 'cohort-decision-waitlisted': 'cohort-decision-waitlisted',
    'cohort-decision-rejected': 'cohort-decision-rejected', 'cohort-decision-interview': 'cohort-decision-interview',
    'cohort-decision-facilitator-accepted': 'cohort-facilitator-welcome', 'cohort-decision-facilitator-rejected': 'cohort-decision-rejected',
    missedSession: 'cohort-missed', markCorrected: 'cohort-mark-corrected', missedSessionCorrection: 'cohort-missed-correction',
    attendanceClaimAsk: 'cohort-claim-ask', attendanceClaimDeclined: 'cohort-request-declined',
    notPlacedChoice: 'cohort-not-placed', groupAnnounced: 'cohort-group', newGroupMember: 'cohort-facilitator-new-member', moreHours: 'cohort-more-hours',
    'cohort/checkinAsk': 'cohort-checkin-ask', 'cohort/checkinReminder': 'cohort-checkin-reminder', 'cohort/notHeldNotice': 'cohort-not-held', 'cohort/checkinDecided': 'cohort-checkin-decided',
    'cohort.offer': 'cohort-offer', 'cohort.offerReminder': 'cohort-offer-reminder', 'cohort.offerWithdrawn': 'cohort-offer-withdrawn', 'cohort.waitlistClosed': 'cohort-waitlist-closed',
    newDateDue: 'cohort-pick-new-date', 'cohort/sessionSkipped': 'cohort-session-cancelled', 'cohort/sessionDropped': 'cohort-session-cancelled', 'cohort/whoLeads': 'cohort-substitute-added',
  };
  for (const [from, to] of Object.entries(map)) assert.equal(templateName(from), to, from);
  const fac = mail.build('cohort-decision-facilitator-waitlisted', { ...base, zone: IST, lastOfferAt: START, replyHours: 48 }).data;
  assert.equal(fac.facilitator, true);
  assert.equal(fac.last_offer_by, '', 'the waitlist deadline is for participant seats only');
  assert.match(render({ name: 'cohort-decision-waitlisted', data: fac }).text, /more people offering to lead than groups/);
  const declined = render(mail.build('attendanceClaimDeclined', { ...base, zone: IST, number: 2 }));
  assert.equal(declined.subject, 'About your note that you were on the call for Session 2');
  const dropped = mail.build('cohort/sessionDropped', { ...base, zone: IST, ...SAMPLES['cohort-session-cancelled'], kind: undefined });
  assert.equal(dropped.data.skipped, false);
  assert.match(render(dropped).text, /no new date is coming\. It counts against no one\./);
});

test('G3: facilitator times in their own zone, with the group time when it differs', () => {
  const f = { ...base, ...SAMPLES['cohort-facilitator-weekly'] };
  const lahore = mail.build('cohort-facilitator-weekly', { ...f, zone: PKT }).data;
  assert.equal(lahore.when, "Tue 1 Dec, 6:30 to 8:30 pm PKT (7:00 to 9:00 pm IST, your group's time)");
  assert.equal(lahore.form_closes, '12:30 am PKT');
  assert.equal(lahore.people_line, '8 members and 1 visitor expected. You lead with Nisha.');
  const r = render({ name: 'cohort-facilitator-weekly', data: lahore });
  assert.match(r.text, /Check in here: https:\/\/aisafetyindia\.org\/account\/checkin\?s=s3/);
  assert.match(r.text, /Open the session doc:\nhttps:\/\/aisafetyindia\.org\/account\/doc\?s=g1s3/);
  const groups = mail.build('cohort-facilitator-groups', { ...base, ...SAMPLES['cohort-facilitator-groups'], zone: LON }).data;
  assert.equal(groups.groups_line, 'Your 2 groups are set');
  assert.equal(groups.groups[0].when, "Tuesdays, 1:30 to 3:30 pm GMT (Tuesdays, 7:00 to 9:00 pm IST, your group's time), from Tue 1 Dec");
  assert.equal(groups.groups[0].who, 'Nisha (co-facilitator) and 8 members');
  assert.equal(groups.groups[1].who, '1 member');
  const one = mail.build('cohort-facilitator-groups', { ...base, zone: IST, ...SAMPLES['cohort-facilitator-groups'], groups: SAMPLES['cohort-facilitator-groups'].groups.slice(0, 1) });
  assert.equal(render(one).subject, 'Your group is set: Technical AI Safety, Cohort X');
  const nm = mail.build('newGroupMember', { ...base, ...SAMPLES['cohort-facilitator-new-member'], zone: IST }).data;
  assert.equal(nm.from_line, 'Session 3, Tue 1 Dec, 7:00 to 9:00 pm IST');
  assert.equal(mail.build('newGroupMember', { ...base, ...SAMPLES['cohort-facilitator-new-member'], fromSession: 1, zone: IST }).data.from_line, 'the first session, Tue 1 Dec, 7:00 to 9:00 pm IST');
});

test('G3: check-in ask, reminder and decided', () => {
  const ask = render(mail.build('cohort/checkinAsk', { ...base, ...SAMPLES['cohort-checkin-ask'], zone: IST }));
  assert.equal(ask.subject, 'Did Session 3 happen? Group A');
  assert.match(ask.text, /You can change it until Thu 3 Dec, 7:00 pm IST\./);
  const rem = render(mail.build('cohort/checkinReminder', { ...base, ...SAMPLES['cohort-checkin-reminder'], closesAt: undefined, zone: IST }));
  assert.match(rem.text, /If there is no check-in, the team will look at it with you\./);
  const dec = mail.build('cohort/checkinDecided', { ...base, ...SAMPLES['cohort-checkin-decided'], zone: IST }).data;
  assert.equal(dec.result_word, 'not held');
  assert.throws(() => mail.build('cohort/checkinDecided', { ...base, ...SAMPLES['cohort-checkin-decided'], result: 'Maybe', zone: IST }), /unknown check-in result/);
  assert.equal(mail.build('cohort-pick-new-date', { ...base, ...SAMPLES['cohort-pick-new-date'], zone: PKT }).data.pick_by, 'Thu 3 Dec, 4:30 pm PKT');
});

test('G3: the feedback digest has no names, escapes comments and never goes below the minimum', () => {
  const out = mail.build('cohort-feedback-digest', { ...base, ...SAMPLES['cohort-feedback-digest'], zone: IST });
  const d = out.data;
  assert.equal(d.weeks_label, 'Sessions 3 and 4');
  assert.equal(d.value_avg, '8.4');
  assert.equal(d.run_avg, '9');
  assert.equal(d.prep_line, 'About 45 minutes on average');
  assert.deepEqual(d.worked, ['The breakout on threat models.']);
  const r = render(out);
  assert.match(r.html, /More time for questions &lt;b&gt;please&lt;\/b&gt;/);
  assert.match(r.text, /ONE THING TO DO BETTER\n\n- More time for questions <b>please<\/b>/);
  assert.match(r.text, /How valuable: 8\.4 out of 10/);
  for (const k of Object.keys(d)) assert.ok(!/uid|email|sender/i.test(k), `digest carries ${k}`);
  assert.throws(() => mail.build('cohort-feedback-digest', { ...base, ...SAMPLES['cohort-feedback-digest'], answers: 3, zone: IST }), /at least 4 answers/);
  assert.throws(() => mail.build('cohort-feedback-digest', { ...base, ...SAMPLES['cohort-feedback-digest'], valueAvg: 11, zone: IST }), /0 to 10/);
  const plain = render(mail.build('cohort/digest', { ...base, ...SAMPLES['cohort-feedback-digest'], weeks: [5], worked: [], better: undefined, prepMinutes: undefined, intensive: true, zone: IST }));
  assert.equal(plain.subject, 'Feedback summary for Group A: Session 5');
  assert.doesNotMatch(plain.text, /WHAT WORKED|ONE THING|Preparation/);
});

test('G3: a substitute request covers several sessions, each in the recipient zone', () => {
  const d = mail.build('cohort-substitute-request', { ...base, ...SAMPLES['cohort-substitute-request'], zone: LON }).data;
  assert.equal(d.sessions.length, 2);
  assert.equal(d.sessions[0].name, 'Session 3');
  assert.match(d.sessions[1].when, /^Tue 8 Dec, 1:30 to 3:30 pm GMT \(7:00 to 9:00 pm IST/);
  assert.equal(d.sessions[0].url, 'https://aisafetyindia.org/account/requests?sub=r1');
  assert.equal(d.sessions[1].url, 'https://aisafetyindia.org/account/requests?sub=r1&s=4');
  assert.equal(render({ name: 'cohort-substitute-request', data: d }).subject, 'Can you lead Group A for 2 sessions?');
  const alone = mail.build('cohort-substitute-request', { ...base, ...SAMPLES['cohort-substitute-request'], sessions: SAMPLES['cohort-substitute-request'].sessions.slice(0, 1), alone: true, zone: IST });
  const r = render(alone);
  assert.equal(r.subject, 'Can you lead Group A alone on Tue 1 Dec?');
  assert.match(r.text, /^Can you lead alone, Ananya\?$/m);
  assert.match(r.text, /we are asking you first/);
  assert.throws(() => mail.build('cohort-substitute-request', { ...base, ...SAMPLES['cohort-substitute-request'], sessions: [], zone: IST }), /no session/);
});

test('G3: group notices: moved, not held, cancelled, who leads', () => {
  const moved = mail.build('cohort-session-moved', { ...base, ...SAMPLES['cohort-session-moved'], zone: PKT }).data;
  assert.equal(moved.was, "Tue 1 Dec, 6:30 to 8:30 pm PKT (7:00 to 9:00 pm IST, your group's time)");
  assert.match(moved.when, /^Wed 2 Dec, 6:30 to 8:30 pm PKT/);
  const newDate = render(mail.build('cohort/sessionNewDate', { ...base, ...SAMPLES['cohort-session-moved'], fromStartAt: undefined, zone: IST }));
  assert.match(newDate.text, /^A new date for Session 3, Ananya\.$/m);
  assert.doesNotMatch(newDate.text, /Was:/);
  const skipped = render(mail.build('cohort-session-cancelled', { ...base, ...SAMPLES['cohort-session-cancelled'], zone: IST }));
  assert.match(skipped.text, /Session 3 moves to the end of the course, Tue 29 Dec, 7:00 to 9:00 pm IST, so you still get every session\./);
  assert.throws(() => mail.build('cohort-session-cancelled', { ...base, ...SAMPLES['cohort-session-cancelled'], kind: 'maybe', zone: IST }), /skipped or dropped/);
  assert.match(render(mail.build('cohort-not-held', { ...base, ...SAMPLES['cohort-not-held'], zone: IST })).text, /This does not count against you\./);
  const who = render(mail.build('cohort/whoLeads', { ...base, ...SAMPLES['cohort-substitute-added'], facilitators: [], zone: IST }));
  assert.match(who.text, /The usual leader cannot make Group A/);
});

test('G3: R10 short notices: mark corrected, ignore the missed email, request declined', () => {
  const m = mail.build('markCorrected', { ...base, ...SAMPLES['cohort-mark-corrected'], zone: IST }).data;
  assert.equal(m.mark_word, 'present');
  assert.equal(m.when, 'Tue 1 Dec, 7:00 pm IST');
  assert.equal(m.count_line, 'You have missed 0 of 3 sessions so far. You can miss 1 more and still get the certificate.');
  assert.throws(() => mail.build('markCorrected', { ...base, ...SAMPLES['cohort-mark-corrected'], to: 'OpenNow', zone: IST }), /cannot set/);
  assert.equal(mail.build('markCorrected', { ...base, ...SAMPLES['cohort-mark-corrected'], misses: undefined, zone: IST }).data.count_line, '');
  assert.match(render(mail.build('missedSessionCorrection', { ...base, ...SAMPLES['cohort-missed-correction'], zone: IST })).subject, /^Please ignore our missed session email$/);
  for (const kind of ['switch', 'permanentSwitch', 'oneWeekSwitch', 'trackChange', 'nextCohort', 'claim', 'move']) {
    assert.ok(mail.build('cohort-request-declined', { ...base, zone: IST, kind }).data.request_line, kind);
  }
  assert.throws(() => mail.build('cohort-request-declined', { ...base, zone: IST, kind: 'other' }), /unknown request kind/);
  const r = render(mail.build('cohort-request-declined', { ...base, ...SAMPLES['cohort-request-declined'], zone: IST }));
  assert.equal(r.subject, 'About your request to change track');
  assert.match(r.text, /FROM THE TEAM\nThe Governance groups are full this cohort\./);
});

test('G3: waitlist closed, offer withdrawn, more hours and the decisions', () => {
  const closed = render(mail.build('cohort.waitlistClosed', { ...base, zone: IST, nextCohortLink: '/apply', nextCohortName: 'Cohort Y' }));
  assert.match(closed.text, /Apply for Cohort Y:\nhttps:\/\/aisafetyindia\.org\/apply/);
  const noNext = render(mail.build('cohort.waitlistClosed', { ...base, zone: IST }));
  assert.match(noNext.text, /Please apply again for a later cohort\./);
  assert.doesNotMatch(noNext.text, /Apply for/);
  assert.match(render(mail.build('moreHours', { ...base, zone: IST, link: '/account/confirm?cohort=c1' })).text, /Add free hours:\nhttps:\/\/aisafetyindia\.org\/account\/confirm\?cohort=c1/);
  const wl = mail.build('cohort-decision-waitlisted', { ...base, ...SAMPLES['cohort-decision-waitlisted'], zone: PKT }).data;
  assert.equal(wl.last_offer_by, 'Mon 7 Dec, 6:30 pm PKT');
  assert.equal(wl.reply_window, '48 hours');
  const rej = render(mail.build('cohort-decision-rejected', { ...base, zone: IST }));
  assert.match(rej.text, /We cannot offer you a place in Technical AI Safety this time\./);
  assert.match(rej.text, /Please apply again for a later cohort\./);
  assert.doesNotMatch(rej.text, /reading list/);
  const facRej = render(mail.build('cohort-decision-facilitator-rejected', { ...base, zone: IST }));
  assert.match(facRej.text, /ask you to lead a group in Technical AI Safety/);
  const iv = mail.build('cohort-decision-interview', { ...base, ...SAMPLES['cohort-decision-interview'], zone: IST }).data;
  assert.equal(iv.call_line, 'a short call of 15 minutes');
  assert.equal(iv.action_url, 'https://calendar.app.google/abc');
  assert.throws(() => mail.build('cohort-decision-interview', { ...base, zone: IST, bookingUrl: 'http://x.example' }), /https/);
  assert.match(render(mail.build('cohort-facilitator-welcome', { ...base, zone: IST, accountPath: '/account' })).text, /Please sign in with this email address\./);
});

test('G3: every T26 requests.js template name resolves (INTEGRATION-T26.md section 4)', () => {
  const t26 = {
    switchWeekBooked: 'cohort-switch-week-booked', switchWeekFacilitators: 'cohort-facilitator-member-change',
    switchWeekCancelled: 'cohort-switch-week-cancelled', switchWeekLapsed: 'cohort-visit-lapsed', switchAsked: 'cohort-switch-asked',
    switchDone: 'cohort-switch-done', switchFacilitators: 'cohort-facilitator-member-change', requestDeclined: 'cohort-request-declined',
    nextCohortKept: 'cohort-next-cohort-kept', sessionTimeChanged: 'cohort-session-moved', makeUpOffer: 'cohort-make-up-offer',
    visitCancelledByMove: 'cohort-visit-lapsed', substituteCoAsk: 'cohort-substitute-request', substituteAsk: 'cohort-substitute-request',
    substituteLeads: 'cohort-substitute-added', substituteLost: 'cohort-substitute-lost',
  };
  assert.equal(Object.keys(t26).length, 16);
  for (const [from, to] of Object.entries(t26)) assert.equal(templateName(from), to, from);
  assert.equal(mail.build('substituteCoAsk', { ...base, ...SAMPLES['cohort-substitute-request'], zone: IST }).data.alone, true);
  assert.equal(mail.build('substituteAsk', { ...base, ...SAMPLES['cohort-substitute-request'], zone: IST }).data.alone, false);
  const byMove = render(mail.build('visitCancelledByMove', { ...base, ...SAMPLES['cohort-visit-lapsed'], zone: IST }));
  assert.match(byMove.text, /Group C moved the session you booked \(Tue 1 Dec, 7:00 to 9:00 pm IST\), so your visit for Session 3 is off\./);
  assert.match(render(mail.build('switchWeekLapsed', { ...base, ...SAMPLES['cohort-visit-lapsed'], zone: IST })).text, /Group C will not meet on Tue 1 Dec/);
  assert.throws(() => mail.build('switchWeekFacilitators', { ...base, ...SAMPLES['cohort-facilitator-member-change'], direction: 'joining', zone: IST }), /one-week switch/);
});

test('G3: T26 switch emails in the recipient zone', () => {
  const booked = mail.build('switchWeekBooked', { ...base, ...SAMPLES['cohort-switch-week-booked'], zone: PKT }).data;
  assert.equal(booked.when, "Wed 2 Dec, 6:30 to 8:30 pm PKT (7:00 to 9:00 pm IST, your group's time)");
  assert.equal(booked.form_closes, 'Thu 3 Dec, 6:30 pm PKT');
  assert.match(render({ name: 'cohort-switch-week-booked', data: booked }).text, /instead of Group A/);
  const done = mail.build('switchDone', { ...base, ...SAMPLES['cohort-switch-done'], zone: LON }).data;
  assert.equal(done.first_session, "Session 4, Thu 3 Dec, 1:30 to 3:30 pm GMT (7:00 to 9:00 pm IST, your group's time)");
  assert.equal(done.not_held_line, 'Session 3 falls between the two groups for you, so it does not count against you.');
  assert.match(render({ name: 'cohort-switch-done', data: done }).text, /You are now in Technical AI Safety\. Your new group is Group E, led by Arjun\./);
  const two = mail.build('switchDone', { ...base, ...SAMPLES['cohort-switch-done'], notHeldForThem: [3, 2, 3], trackChange: false, zone: IST }).data;
  assert.equal(two.not_held_line, 'Sessions 2 and 3 fall between the two groups for you, so they do not count against you.');
  const asked = render(mail.build('switchAsked', { ...base, ...SAMPLES['cohort-switch-asked'], zone: IST }));
  assert.equal(asked.subject, 'We have your request to change track');
  assert.throws(() => mail.build('switchAsked', { ...base, kind: 'claim', zone: IST }), /kind must be/);
  for (const direction of ['visiting', 'away', 'joining', 'leaving']) {
    const d = mail.build('switchFacilitators', { ...base, ...SAMPLES['cohort-facilitator-member-change'], oneWeek: undefined, direction, zone: IST }).data;
    assert.match(d.line, /Meera/);
    assert.ok(!/uid/.test(JSON.stringify(d)), 'first name only, never a uid');
  }
  assert.throws(() => mail.build('switchFacilitators', { ...base, ...SAMPLES['cohort-facilitator-member-change'], direction: 'sideways', zone: IST }), /direction/);
  const mu = render(mail.build('makeUpOffer', { ...base, ...SAMPLES['cohort-make-up-offer'], zone: IST }));
  assert.match(mu.text, /It does not count against you\./);
  assert.match(mu.text, /Join this session: https:\/\/aisafetyindia\.org\/account\/requests\?visit=b/);
  assert.equal(render(mail.build('nextCohortKept', { ...base, ...SAMPLES['cohort-next-cohort-kept'], zone: IST })).subject, 'Your place in Cohort Y is kept');
  assert.throws(() => mail.build('nextCohortKept', { ...base, zone: IST }), /nextCohortName is missing/);
});

test('G3: one "Your group" template for G7 groups.js, T19 notplaced.js and T22 facts', () => {
  // G7: T22 facts, the first start as ISO, the group page link
  const g7 = { groupName: 'Group A', facilitators: ['Priya'], firstStartAt: new Date(START).toISOString(), sessionMinutes: 120, groupZone: IST, groupPath: '/account/group?cohort=c2' };
  const a = render(mail.build('groupAnnounced', { ...base, ...g7, zone: PKT }));
  // the subject gives their own time only (W5: a subject over 100 characters is cut on a phone); the body adds the group's
  assert.equal(a.subject, 'Your group: Group A, Tuesdays, 6:30 to 8:30 pm PKT');
  assert.match(a.text, /Tuesdays, 6:30 to 8:30 pm PKT \(Tuesdays, 7:00 to 9:00 pm IST, your group's time\)/);
  assert.match(a.text, /led by Priya\./);
  assert.match(a.text, /https:\/\/aisafetyindia\.org\/account\/group\?cohort=c2/);
  // T19: its own row, no facilitators, no length, no link; a late join from week 3
  const t19 = { group_name: 'Group B', first_session_at: new Date(START).toISOString(), from_session: 3, late_join: true, first_session: 'ignored', when: 'ignored' };
  const out = mail.build('groupAnnounced', { ...base, ...t19, zone: IST });
  assert.equal(out.data.weekly_time, 'Tuesdays, 7:00 pm IST');
  assert.equal(out.data.first_session, 'Tue 1 Dec, 7:00 pm IST');
  assert.equal(out.data.facilitator, '');
  assert.equal(out.data.action_url, 'https://aisafetyindia.org/account/group');
  const b = render(out);
  assert.doesNotMatch(b.text, /led by|Facilitator:/);
  assert.match(b.text, /You join from Session 3\. Sessions before then do not count against you\./);
  assert.ok(!/\{\{|\}\}/.test(b.html + b.text + b.subject));
  assert.equal(mail.build('groupAnnounced', { ...base, ...t19, zone: PKT }).data.weekly_time, "Tuesdays, 6:30 pm PKT");
  assert.throws(() => mail.build('groupAnnounced', { ...base, group_name: 'Group B', zone: IST }), /first_session_at is missing/);
});

test('G3: the digest takes G16 digest.js facts as they are', () => {
  const g16 = { groupName: 'Group A', sessionNumbers: [3], answers: 5, valueAvg: '8.2', runAvg: '9.0', prepLine: 'About 30 minutes on average', worked: ['Clear slides.'], better: [], other: ['x'], minAnswers: 4, actionPath: '/account/facilitator?cohort=c2' };
  const d = mail.build('cohort/feedbackDigest', { ...base, ...g16, zone: IST }).data;
  assert.equal(d.weeks_label, 'Session 3');
  assert.equal(d.value_avg, '8.2');
  assert.equal(d.run_avg, '9');
  assert.equal(d.prep_line, 'About 30 minutes on average');
  assert.equal(d.action_url, 'https://aisafetyindia.org/account/facilitator?cohort=c2');
  assert.deepEqual(d.other, ['x']);
  assert.match(render({ name: 'cohort-feedback-digest', data: d }).text, /ANYTHING ELSE\n\n- x\n/);
  assert.equal(mail.build('cohort/feedbackDigest', { ...base, ...g16, weeksLabel: 'Weeks 3 and 4', zone: IST }).data.weeks_label_lower, 'Session 3', 'built from the session numbers: Session, never Week (COPY-REVIEW 1.1)');
  assert.ok(!Object.keys(d).some((k) => /uid|email|sender|author/i.test(k)), 'no names, ever');
  assert.throws(() => mail.build('cohort/feedbackDigest', { ...base, ...g16, valueAvg: 'high', zone: IST }), /0 to 10/);
});

test('G21: the team note keeps the team words, escaped, unlinked, line by line, with test mode', () => {
  const facts = { subject: 'Change of reading — Session 4', body: 'Hello all,\n\nThe <b>second</b> reading moved — see https://example.org.\n\nSee you on the call.\nThe AI Safety India team' };
  for (const name of ['teamNote', 'cohort/teamNote', 'cohort-team-note']) assert.equal(templateName(name), 'cohort-team-note');
  const out = mail.build('teamNote', { ...base, ...facts, zone: LON });
  assert.equal(out.name, 'cohort-team-note');
  assert.equal(out.data.subject_line, 'Change of reading, Session 4', 'dashes become plain words');
  assert.deepEqual(out.data.lines.map((l) => [l.line, l.gap]), [['Hello all,', false], ['The <b>second</b> reading moved, see https://example.org.', true], ['See you on the call.', true], ['The AI Safety India team', false]]);
  const r = render(out);
  assert.equal(r.subject, 'Change of reading, Session 4');
  assert.match(r.html, /The &lt;b&gt;second&lt;\/b&gt; reading/);
  assert.ok(!r.html.includes('href="https://example.org'), 'no link is added');
  assert.match(r.text, /A note from the team, Ananya\.\n\nHello all,\n\nThe <b>second<\/b> reading moved, see https:\/\/example\.org\.\n\nSee you on the call\.\nThe AI Safety India team\n/);
  const t = render(mail.build('teamNote', { ...base, ...facts, zone: IST, testMode: true }));
  assert.match(t.subject, /^TEST: /);
  assert.match(t.text, /^TEST: sent to the team only/);
  assert.throws(() => mail.build('teamNote', { ...base, subject: 'Hi', body: 'x'.repeat(20), zone: IST }), /too short/);
  assert.throws(() => mail.build('teamNote', { ...base, subject: 'A subject', body: ' \n\n ', zone: IST }), /body is missing/);
});

// ---------- owner answer 4 and calm law 18: personal emails ----------

const rendered = (name, extra = {}) => render(mail.build(name, { ...base, zone: IST, ...SAMPLES[name], ...extra }));
const plain = (html) => html.replace(/<style>[\s\S]*?<\/style>/g, '').replace(/<[^>]+>/g, ' ').replace(/&#8217;/g, "'").replace(/\s+/g, ' ');

test('personal: every email greets the reader by first name', () => {
  for (const name of COHORT_NAMES) {
    const out = rendered(name);
    const h1 = (out.html.match(/<h1[\s\S]*?<\/h1>/) || [''])[0];
    assert.ok(/Ananya/.test(plain(h1)), `${name}: the headline does not greet by first name: ${plain(h1)}`);
    assert.ok(/Ananya/.test(out.text), `${name}.txt does not greet by first name`);
  }
});

test('personal: no generic wording where a name is available (a new member, someone, a participant, a facilitator)', () => {
  const GENERIC = /\b(a new member|someone|a participant|a facilitator|your facilitator|the facilitator|a member|the member|a person on the team|another person)\b/i;
  for (const name of COHORT_NAMES) {
    const out = rendered(name);
    for (const [kind, s] of [['subject', out.subject], ['html', plain(out.html)], ['text', out.text]]) {
      const m = s.match(GENERIC);
      assert.ok(!m, `${name} ${kind}: generic wording "${m?.[0]}"`);
    }
    // the templates themselves hold none either, outside what the sender's own text brings
    const t = readCohortTemplate(name);
    const src = [t.subject, plain(t.html), t.text].join(' ');
    assert.ok(!/\b(a new member|someone|a participant)\b/i.test(src), `${name}: generic wording in the template`);
  }
});

test('personal: the people in the email are named (member, requester, substitute, group leaders, who confirms)', () => {
  const nm = rendered('cohort-facilitator-new-member', { memberName: 'Asha Verma' });
  assert.match(nm.subject, /Asha Verma joins/);
  assert.match(plain(nm.html), /Asha Verma joined your group, Ananya/);
  assert.ok(!/new member/i.test(nm.text));
  assert.match(rendered('cohort-not-held').text, /Priya and Nisha will pick a new date/);
  assert.match(rendered('cohort-missed').text, /Priya can confirm it/);
  assert.match(rendered('cohort-feedback-reminder').text, /reach Priya without your name/);
  assert.match(rendered('cohort-substitute-added').text, /Priya cannot make/);
  assert.match(rendered('cohort-claim-ask').subject, /Meera says they were on the call/);
  assert.match(rendered('cohort-substitute-request').text, /Priya cannot lead/);
  assert.match(rendered('cohort-switch-done').text, /led by Arjun/);
  // without a name to give, the words stay plain and never claim a person
  const none = rendered('cohort-not-held', { facilitators: undefined });
  assert.match(none.text, /A new date will be picked/);
  assert.ok(!/undefined|\{\{/.test(none.text));
  // a person the sender did not name is refused, never written as "a new member"
  assert.throws(() => mail.build('cohort-facilitator-new-member', { ...base, zone: IST, ...SAMPLES['cohort-facilitator-new-member'], memberName: '' }), /memberName/);
});

test('calm law 18: one idea, one button, under 120 words, the time in the reader zone, a footer of two lines at most', () => {
  for (const name of COHORT_NAMES) {
    const out = rendered(name);
    assert.ok((out.html.match(/class="btn-td"/g) || []).length <= 1, `${name}: more than one button`);
    const [body, foot = ''] = out.text.replace(/^\{?T?E?S?T?:?[^\n]*sent to the team only[^\n]*\n\n/, '').split('\n--\n');
    const words = body.replace(/https?:\/\/\S+/g, '').split(/\s+/).filter(Boolean).length;
    // the team note is the team's own words, and a facilitator digest quotes comments: neither is ours to count
    if (!['cohort-team-note', 'cohort-feedback-digest'].includes(name)) assert.ok(words < 120, `${name}: ${words} words`);
    assert.ok(foot.trim().split('\n').length <= 2, `${name}: the footer has more than two lines`);
    const footHtml = (out.html.match(/<td class="foot-pad"[\s\S]*?<\/td>/) || [''])[0];
    assert.ok((footHtml.match(/<p /g) || []).length <= 2, `${name}: footer paragraphs in html`);
  }
});

test('calm law 18: a time in the email is in the reader zone (London reader, India group)', () => {
  const out = render(mail.build('cohort-weekly', { ...base, zone: LON, ...SAMPLES['cohort-weekly'] }));
  assert.match(out.text, /GMT|BST/);
  assert.match(out.text, /your group's time|IST/);
});
