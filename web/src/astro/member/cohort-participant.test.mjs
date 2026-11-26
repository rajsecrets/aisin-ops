// Participant dashboard (T27): the view model, the markup and the loader. node --test src/astro/member/cohort-participant.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadParticipant, pickMember } from './cohort-participant.data.js';
import { STATES, sampleInput } from './cohort-participant.mock.js';
import { buildParticipant, freeHoursText, marksFor, progressCounts, shortName, timeRange, untilText, whenText } from './cohort-participant.model.js';
import { render, renderMessage } from './cohort-participant.view.js';

// a fixed clock: Tue 1 Dec 2026, 13:30 IST (08:00 UTC)
const NOW = Date.UTC(2026, 11, 1, 8, 0);
const HOUR = 3600e3;
const vmOf = (state, opts = {}) => buildParticipant(sampleInput(state, { now: NOW, ...opts }));
const DASHES = new RegExp('[\u2014\u2013]');

test('times are written in the person zone with its short name', () => {
  assert.equal(whenText(NOW + HOUR, NOW, 'Asia/Kolkata'), 'today, 2:30 pm IST');
  assert.equal(whenText(NOW + 24 * HOUR, NOW, 'Asia/Kolkata'), 'tomorrow, 1:30 pm IST');
  assert.match(whenText(NOW + 7 * 24 * HOUR, NOW, 'Asia/Kolkata'), /^Tue 8 Dec, 1:30 pm IST$/);
  assert.equal(timeRange(NOW, NOW + 2 * HOUR, 'Asia/Kolkata'), '1:30 to 3:30 pm IST');
  assert.equal(timeRange(NOW - 3 * HOUR, NOW, 'Asia/Kolkata'), '10:30 am to 1:30 pm IST');
});

test('a closing time after midnight carries its day (G34)', () => {
  const late = Date.UTC(2026, 11, 1, 19, 30); // 1:00 am IST on Wed 2 Dec
  assert.equal(untilText(late, NOW, 'Asia/Kolkata'), 'Wed 2 Dec, 1:00 am IST');
  assert.equal(untilText(NOW + HOUR, NOW, 'Asia/Kolkata'), '2:30 pm IST');
});

test('every review state builds and renders without a dash, a raw value or a script', () => {
  for (const s of STATES) {
    const vm = vmOf(s);
    const html = render(vm, 'today');
    assert.ok(!DASHES.test(html), `${s}: dash`);
    assert.ok(!/undefined|NaN|\[object/.test(html), `${s}: raw value`);
    assert.ok(!/<script|style="/.test(html), `${s}: script or inline style`);
    assert.equal((html.match(/<h1 /g) || []).length, 4, `${s}: one h1 per panel`);
    assert.equal((html.match(/class="cp-panel[^"]*"[^>]*hidden/g) || []).length, 3, `${s}: three panels hidden`);
  }
});

test('before the session: Join, the doc with Your row, the readings, the next time', () => {
  const m = vmOf('before').moment;
  assert.equal(m.kind, 'next');
  assert.equal(m.title, 'Class tomorrow, 8:00 pm IST', 'Group B, Wednesday 8:00 pm (admin-v3/sample.cohort.js)');
  assert.equal(m.primary.label, 'Join the call');
  assert.deepEqual(m.acts.map((a) => a.label), ['Class doc', '4 readings']);
  assert.match(m.prep.text, /your row in the class doc/);
});

test('live: the call and the open form; after the call: one big Give feedback', () => {
  const live = vmOf('live').moment;
  assert.equal(live.kind, 'live');
  assert.match(live.box.title, /^Feedback is open until /);
  const open = vmOf('open').moment;
  assert.equal(open.kind, 'open');
  assert.equal(open.feedback.hero, true);
  assert.match(open.feedback.href, /^\/account\/feedback\?session=ses-3$/);
  assert.match(open.text, /^Not marked yet for Class 3\./);
});

test('sent: the next class comes first, with a quiet note', () => {
  const m = vmOf('sent').moment;
  assert.equal(m.kind, 'next');
  assert.match(m.sentNote, /Class 3 feedback is sent/);
  assert.match(m.eyebrow, /Class 4/);
});

test('a provisional miss offers same week groups, the next cohort and I was on the call (G1, G3, G13)', () => {
  const m = vmOf('missed').moment;
  assert.equal(m.kind, 'missed');
  assert.equal(m.title, 'You missed Class 3');
  assert.match(m.text, /^One more and the certificate is out of reach\./);
  assert.equal(m.options.length, 2);
  assert.match(m.options[0].sub, /1 space for visitors/);
  assert.equal(m.primary.label, 'Join Group A this week');
  assert.match(m.primary.href, /kind=switchWeek/);
  assert.equal(m.claim.label, 'I was on the call');
  const wk3 = vmOf('missed').weeks[2];
  assert.equal(wk3.chip.text, 'Can make up');
  assert.match(wk3.when, /^Missed\. Make up by /);
});

test('the certificate count follows LOGIC 5.5: held for you, needed, can miss', () => {
  const p = vmOf('before').progress;
  assert.equal(p.summary, '2 of 6 attended');
  assert.equal(p.goalAfter, 5);
  assert.equal(p.text, 'Needs 5 classes, then your Course reflection. You can miss 1 more.');
  assert.match(vmOf('atrisk').progress.text, /You cannot miss another one\.$/);
  assert.equal(vmOf('atrisk').moment.risk, 'You cannot miss another class and keep your certificate.');
  assert.equal(vmOf('outofreach').moment.kind, 'outofreach');
  // a week 2 joiner: 5 held for them, may still miss 1
  const marks = [{ number: 1, value: 'NotHeldForThem' }, ...[2, 3, 4, 5, 6].map((n) => ({ number: n, value: 'NotYet' }))];
  assert.deepEqual(progressCounts({ marks, maxMissed: 1 }), { held: 5, attended: 0, missed: 0, needed: 4, canMiss: 1 });
});

test('marks never guess: without server marks a past session waits, an open window is OpenNow or Sent', () => {
  const inst = new Map([
    [1, { id: 'a', number: 1, start: NOW - 30 * 24 * HOUR, durationMin: 120, status: 'Held' }],
    [2, { id: 'b', number: 2, start: NOW - HOUR, durationMin: 120, status: 'Live' }],
    [3, { id: 'c', number: 3, start: NOW + HOUR, durationMin: 120, status: 'Scheduled' }],
  ]);
  const m = marksFor({ count: 3, inst, marks: null, sent: [], now: NOW, windowHours: 6 }).map((x) => x.value);
  assert.deepEqual(m, ['Waiting', 'OpenNow', 'NotYet']);
  const s = marksFor({ count: 3, inst, marks: null, sent: ['b'], now: NOW, windowHours: 6 }).map((x) => x.value);
  assert.equal(s[1], 'Sent');
});

test('a person outside the group zone sees both clocks (G18)', () => {
  const vm = vmOf('before', { zone: 'Asia/Karachi' });
  assert.match(vm.moment.title, /PKT$/);
  assert.match(vm.moment.text, /IST, your group's time\)$/);
  assert.match(vm.group.theirs, /^Your group's time: \w+days, .* IST$/);
  assert.match(vm.calendarNote, /\(PKT\)\.$/);
});

test('the states before and after the sessions', () => {
  assert.equal(vmOf('confirmed').moment.kind, 'confirmed');
  assert.equal(vmOf('confirmed').group.none, true);
  assert.match(vmOf('notplaced').moment.primary.href, /^\/account\/choose-group\?cohort=sample$/);
  assert.equal(vmOf('reflection').moment.primary.label, 'Write my reflection');
  assert.equal(vmOf('certified').me.certs.length, 1);
  const left = vmOf('left');
  assert.equal(left.state, 'closed');
  assert.equal(left.progress, null);
  assert.deepEqual(left.changes, []);
  assert.equal(left.me.leave, null);
  assert.equal(vmOf('none').state, 'none');
});

test('Group and Me: first names, Slack, Meet, Cannot make it as a button, open requests (G16, G17, G30)', () => {
  const vm = vmOf('atrisk');
  assert.equal(vm.group.facilitators[0].name, 'Rahul D.');
  assert.deepEqual(vm.group.members.slice(0, 3).map((m) => m.name), ['You', 'Dev', 'Nikhil']);
  assert.equal(vm.group.slack.name, '#sample-group-b');
  assert.equal(vm.group.switchWeek.label, 'Cannot make it this week');
  assert.equal(vm.me.requests[0].status, 'Waiting for the team');
  assert.match(vm.me.zone.text, /^Asia\/Kolkata \(IST\)$/);
  assert.ok(vm.changes.some((c) => c.label === 'Change my group'));
  assert.ok(!vm.changes.some((c) => c.key === 'week' && !c.href.includes('switchWeek')));
});

// ---------- Me A: the path to the certificate (M30, approved 25 Nov 2026) ----------

// the sample day of the page: Tue 1 Dec 2026, 9:40 pm IST; Group B meets Wednesdays at 8:00 pm
const EVE = Date.UTC(2026, 11, 1, 16, 10);
const meOf = (state, edit) => {
  const input = structuredClone(sampleInput(state, { now: EVE })); // the sample shares its people: edit a copy
  if (edit) edit(input);
  return buildParticipant(input);
};

test('Me sentence, on track: how many classes are left, then the reflection, and one miss is fine', () => {
  const p = meOf('before').path;
  assert.equal(p.tone, 'track');
  assert.equal(p.sentence, '3 more classes, then your reflection');
  assert.equal(p.calm, 'Your certificate needs 5 of the 6 classes. You can miss one and still get it.');
  assert.equal(p.foot, 'Missed a class? Join another group that week and it still counts.');
  assert.equal(p.phone, 'Tomorrow, 8:00 pm. Then 9, 16 and 23 Dec, and your reflection.');
  // no reflection in the rule: the certificate is the end
  const noRefl = meOf('before', (i) => (i.cohort.tracks[0].overrides = { reflectionRequired: false }));
  assert.equal(noRefl.path.seal, null);
  assert.equal(noRefl.path.sentence, '3 more classes, then your certificate');
  assert.equal(noRefl.path.phone, 'Tomorrow, 8:00 pm. Then 9, 16 and 23 Dec.');
});

test('Me sentence, behind: no miss left says so, plainly', () => {
  const p = meOf('atrisk').path;
  assert.equal(p.tone, 'behind');
  assert.equal(p.sentence, '4 more classes, and you cannot miss one');
  assert.equal(p.calm, 'Your certificate needs 5 of the 6 classes. You missed one, so come to every class left.');
  const out = meOf('outofreach').path;
  assert.equal(out.tone, 'out');
  assert.equal(out.sentence, 'The certificate is out of reach this time');
  assert.equal(out.phone, '');
  assert.equal(out.foot, '');
});

test('Me sentence, done: the reflection is the last step, then the certificate is ready', () => {
  const r = meOf('reflection').path;
  assert.equal(r.tone, 'done');
  assert.equal(r.sentence, 'Your reflection is the last step');
  assert.equal(r.cta.label, 'Write my reflection');
  assert.equal(r.seal.state, 'next', 'the seal is the next stop, ringed');
  const c = meOf('certified').path;
  assert.equal(c.sentence, 'Your certificate is ready');
  assert.equal(c.cta.href, '#certificate');
  assert.equal(c.seal.state, 'done');
  // enough classes but not final yet
  const enough = meOf('before', (i) => (i.marks = [1, 2, 3, 4, 5].map((n) => ({ number: n, value: 'Attended', final: true })))).path;
  assert.equal(enough.sentence, 'You came to enough classes');
  assert.equal(meOf('left').path, null, 'a person who left sees no path');
});

test('Me path: done in wine (with the class made up elsewhere), the next ringed with its day and time, the rest dated, then the seal', () => {
  const p = meOf('before').path;
  assert.deepEqual(p.stops.map((s) => s.state), ['done', 'done', 'next', 'todo', 'todo', 'todo']);
  assert.deepEqual(p.stops.map((s) => s.label), ['18 Nov', '24 Nov', 'Tomorrow', '9 Dec', '16 Dec', '23 Dec']);
  assert.deepEqual(p.stops.map((s) => s.sub), ['Class 1', 'with Group A', '8:00 pm', 'Class 4', 'Class 5', 'Class 6']);
  assert.deepEqual(p.stops.map((s) => s.day), ['18', '24', '2', '9', '16', '23']);
  assert.deepEqual(p.stops.map((s) => s.lit), [true, true, false, false, false, false], 'the line is wine up to the next stop');
  assert.deepEqual(p.seal, { state: 'todo', label: 'Reflection', sub: 'about 10 min' });
  // a final miss is grey, a miss that can still be made up says so, a class waiting for its check-in is its own state
  assert.deepEqual(meOf('atrisk').path.stops.slice(0, 3).map((s) => [s.state, s.sub]), [['done', 'Class 1'], ['miss', 'Missed'], ['next', '9:30 pm']]);
  assert.equal(meOf('missed').path.stops[2].state, 'makeup');
  assert.equal(meOf('sent').path.stops[2].state, 'wait');
  // the markup: one ringed stop, read out as a step, and the seal last
  const html = render(meOf('before'), 'me');
  assert.equal((html.match(/class="cp-st st-next/g) || []).length, 1);
  assert.match(html, /<span class="sr">Class 3, next, Tomorrow, 8:00 pm<\/span>/);
  assert.match(html, /<li class="cp-st seal st-todo">/);
  assert.match(html, /<h2 class="cp-cert-t" id="cp-cert-h">3 more classes, then your reflection<\/h2>/);
});

test('Me card: face, track and group, free hours as a week with the class inside, the time zone with its clock', () => {
  const c = meOf('before').card;
  assert.equal(c.name, 'Pooja Bhat');
  assert.equal(c.line, 'Technical AI Safety, Group B');
  assert.equal(c.hours, '11 free hours a week.');
  assert.equal(c.fits, 'Your Wednesday class fits.');
  assert.equal(c.zoneText, 'Kolkata time, 9:40 pm now');
  assert.equal(c.hoursHref, '/account/confirm?cohort=sample', 'Change opens the existing free hours screen');
  assert.equal(c.zoneHref, '/account/confirm?cohort=sample', 'and the existing time zone screen');
  const wed = c.week.find((d) => d.day === 'Wed');
  assert.equal(wed.cls, true);
  assert.equal(wed.cells.filter((x) => x === 'c').length, 4, 'a two hour class is four half hours');
  assert.equal(c.week.find((d) => d.day === 'Tue').cells.filter((x) => x === 'f').length, 6);
  // a class outside the free hours is said, not hidden
  const off = meOf('before', (i) => (i.member.availability = ['tue-19:00', 'tue-19:30'])).card;
  assert.equal(off.fits, 'Your Wednesday class is outside them.');
  assert.equal(meOf('before', (i) => (i.member.availability = [])).card.hours, 'Free hours not shared yet.');
});

test('Me facilitator: face, name, one Message button only when a contact is in the data, and the group link', () => {
  const f = meOf('before').facilitator;
  assert.equal(f.name, 'Rahul Desai');
  assert.equal(f.role, 'Your facilitator');
  assert.deepEqual(f.message, { label: 'Message Rahul', href: 'mailto:rahul.desai@example.org' });
  assert.equal(f.count, '8 people');
  const slack = meOf('before', (i) => (i.people['u-priya'].slackId = 'U0123ABCD')).facilitator;
  assert.equal(slack.message.href, 'https://slack.com/app_redirect?channel=U0123ABCD', 'a Slack member id opens a direct message');
  const none = meOf('before', (i) => (i.people['u-priya'] = { name: 'Rahul D.' })).facilitator;
  assert.equal(none.message, null, 'no contact, no button');
  const bad = meOf('before', (i) => (i.people['u-priya'] = { name: 'Rahul D.', email: 'x" onclick="y', slackId: 'javascript:1' })).facilitator;
  assert.equal(bad.message, null);
  const html = render(meOf('before'), 'me');
  assert.match(html, /<a class="cp-fac-g" href="#group">/);
  assert.match(html, /href="mailto:rahul\.desai@example\.org"/);
  const bare = render(meOf('before', (i) => (i.people['u-priya'] = { name: 'Rahul D.' })), 'me');
  assert.ok(!bare.slice(bare.indexOf('id="me"')).includes('Message'), 'the Me panel draws no Message button');
});

test('Me settings: one calm group of four, Make a change folded with the existing flow, requests kept', () => {
  const html = render(meOf('before'), 'me');
  const set = html.match(/<div class="cp-group cp-list cp-set">([\s\S]*?)<\/div><details/)[1];
  assert.deepEqual([...set.matchAll(/<b>([^<]+)<\/b>/g)].map((m) => m[1]), ['Notifications', 'Get the app', 'Community', 'Report a problem']);
  assert.match(html, /<details class="cp-group cp-fold"><summary class="cp-row">/);
  assert.ok(!/<details[^>]*\bopen\b/.test(html), 'Make a change starts folded');
  const fold = html.match(/<details class="cp-group cp-fold">([\s\S]*?)<\/details>/)[1];
  assert.deepEqual([...fold.matchAll(/<b>([^<]+)<\/b>/g)].map((m) => m[1]), ['Make a change', 'Cannot make it this week', 'Change my group', 'Move to the next cohort', 'Leave the course']);
  assert.match(fold, /href="\/account\/requests\?cohort=sample&amp;kind=switchGroup"/);
  assert.ok(!fold.includes('Change my free hours'), 'free hours change once, on her card');
  // the order: path, then the cards, then settings
  const at = (s) => html.indexOf(s);
  assert.ok(at('cp-cert') < at('cp-bento') && at('cp-bento') < at('cp-set'));
  assert.match(render(meOf('atrisk'), 'me'), /<h2 class="cp-gh">Your requests<\/h2>/);
  assert.ok(!html.includes('Your requests'));
});

test('Me: every state renders the page in plain words (no dash, no Session, times as 8:00 pm)', () => {
  for (const s of STATES) {
    const html = render(meOf(s), 'me');
    const me = html.slice(html.indexOf('id="me"'));
    assert.ok(!DASHES.test(me), `${s}: dash`);
    assert.ok(!/\bSession\b/.test(me), `${s}: Session`);
    assert.ok(!/\d:\d\d ?[AP]M\b|\d{2}:\d{2}/.test(me.replace(/<[^>]+>/g, ' ')), `${s}: a time not written as 8:00 pm`);
  }
});

test('the member header logo stays on one line at phone width (M30)', () => {
  const css = read('account.css');
  const phone = css.slice(css.indexOf('M30 (25 Nov 2026)'));
  assert.match(phone, /@media \(max-width: 767\.98px\)/);
  assert.match(phone, /\.bar \.brand-wrap \{ flex: none; \}/);
  assert.match(phone, /\.ll-logo, \.ll-logo \.wm, \.ll \.w \{ white-space: nowrap; \}/);
  assert.match(phone, /\.ll \.w, \.ll \.w\.out \{ transform: none; \}/);
});

test('everything a person wrote is escaped', () => {
  const input = sampleInput('before', { now: NOW });
  input.people['u-dev'] = { name: '<img src=x onerror=alert(1)>' };
  input.curriculum[2].title = '"><script>x</script>';
  const html = render(buildParticipant(input), 'group');
  assert.ok(!html.includes('<img src=x'));
  assert.ok(!html.includes('<script>'));
  assert.ok(html.includes('&lt;img'));
});

test('helpers', () => {
  assert.equal(shortName('Priya Sharma'), 'Priya S.');
  assert.equal(shortName('Om'), 'Om');
  assert.deepEqual(freeHoursText(['tue-19:00', 'tue-19:30', 'sat-10:00']), { text: '1.5 hours a week', sub: 'Tue, Sat' });
  assert.deepEqual(freeHoursText([]), { text: 'Not shared yet', sub: '' });
  assert.match(renderMessage('signin'), /href="\/signin"/);
});

test('the loader reads only what the rules allow and survives a failing part', async () => {
  const calls = [];
  const sample = sampleInput('before', { now: NOW });
  const store = {
    viewer: () => ({ uid: 'u-pooja', name: 'Pooja Bhat' }),
    members: () => [
      { ...sample.member, cohortId: 'old', status: 'Certified', updatedAt: NOW - 400 * 24 * HOUR },
      { ...sample.member, updatedAt: NOW },
      { ...sample.member, cohortId: 'x', role: 'facilitator', status: 'Active', updatedAt: NOW },
    ],
    cohort: (id) => (calls.push(`cohort:${id}`), sample.cohort),
    group: (id) => (calls.push(`group:${id}`), sample.group),
    sessions: (g) => (calls.push(`sessions:${g}`), sample.sessions),
    requests: () => {
      throw Object.assign(new Error('denied'), { code: 'permission-denied' });
    },
    extras: () => ({ serverNow: NOW, marks: sample.marks, people: sample.people, curriculum: sample.curriculum, docs: sample.docs }),
  };
  const input = await loadParticipant(store, { browserZone: 'Europe/London' });
  assert.deepEqual(calls.sort(), ['cohort:sample', 'group:grp-b', 'sessions:grp-b']);
  assert.equal(input.zone, 'Asia/Kolkata'); // the profile zone wins over the browser's
  assert.equal(input.now, NOW);
  assert.deepEqual(input.requests, []);
  assert.equal(input.problems[0].what, 'requests');
  assert.equal(buildParticipant(input).moment.kind, 'next');
  assert.equal(pickMember([{ role: 'participant', cohortId: 'a', status: 'Withdrew' }], 'b'), null);
  const none = await loadParticipant({ members: () => [] }, { browserZone: 'Asia/Kolkata' });
  assert.equal(buildParticipant(none).state, 'none');
});

// ---------- basics (docs/build/BASICS-LESSONS.md 9 and 11) ----------
import { readFileSync, readdirSync } from 'node:fs';

const HERE = new URL('./', import.meta.url);
const read = (f) => readFileSync(new URL(f, HERE), 'utf8');
const MEMBER_FILES = readdirSync(HERE).filter((f) => /\.(html|js|ts|astro|json)$/.test(f) && !/test|INTEGRATION/.test(f));

test('basics 9: the member pages say Class, as the Admin does, never Session in the words people read', () => {
  // auth sessions and event titles are not classes
  const KEEP = /Your session has ended|Coworking session|reading sessions|no-sessions-left/;
  // "session" before a number in a template ("Group A, session ${n}") counts too
  const WORD = /\bSessions?\b|\b(the|a|this|This|next|each|last|first|live|your|Your|past|those|no|from|From|one|every|today's|Move|own|That)\s+sessions?\b|\}<\/b>? ?sessions\b|\} sessions\b|\bplural\([^)]*'session'|\bsessions? \$\{/g;
  const bad = [];
  for (const f of MEMBER_FILES) {
    read(f).split('\n').forEach((line, i) => {
      const t = line.trim();
      if (t.startsWith('//') || t.startsWith('*') || t.startsWith('/*') || KEEP.test(line)) return;
      for (const m of line.matchAll(WORD)) {
        const before = line[m.index - 1] || '';
        const after = line[m.index + m[0].length] || '';
        if (/[.\/\-_?&$#@'"]/.test(before) || /[=\-_:(\['"]/.test(after)) continue; // keys, paths, names in code
        bad.push(`${f}:${i + 1} ${m[0]}`);
      }
    });
  }
  assert.deepEqual(bad, []);
});

test('basics 11: one sample me on every member page, the person the header names; the facilitator page is about the facilitator', async () => {
  const data = read('data.ts');
  const header = data.match(/MOCK_NAME = '([^']+)'/)[1];
  const fac = data.match(/MOCK_FACILITATOR = '([^']+)'/)[1];
  const first = header.split(' ')[0];
  const me = sampleInput('before', { now: NOW }).people;
  assert.ok(Object.values(me).some((p) => p.name === header), 'the course sample has the header person');
  assert.equal(buildParticipant(sampleInput('before', { now: NOW })).firstName, first, 'the course page is about the header person');
  assert.equal(read('feedback.mock.json').match(/"firstName": "([^"]+)"/)[1], first);
  assert.match(read('account.script.html'), new RegExp(header));
  const { SAMPLE_ME } = await import('./people-gallery.mock.js');
  assert.equal(SAMPLE_ME.name, header, 'Community: the same me');
  // the member is a participant of the Admin's sample, in the group the course page names, and never a facilitator
  const { FACILITATORS, facilitatorsOf } = await import('../admin-v3/sample.cohort.js');
  assert.ok(!Object.values(FACILITATORS).some((f) => f.name === header), 'the sample member facilitates no group');
  assert.equal(SAMPLE_ME.groupName, sampleInput('before', { now: NOW }).group.name, 'Community and Course: one group');
  assert.match(read('requests.main.html'), new RegExp(`state: 'participant'[^\n]*group: \{ id: 'gB', name: '${SAMPLE_ME.groupName}' \}`), 'Requests: the same group');
  assert.match(read('feedback.mock.json'), new RegExp(`"name": "${SAMPLE_ME.groupName}"`), 'Feedback: the same group');
  // the facilitator page talks about the facilitator, and its header names her (views/MemberPage.astro)
  assert.ok(Object.values(FACILITATORS).some((f) => f.name === fac), 'the facilitator page is a facilitator of the sample');
  assert.match(read('cohort-facilitator.main.html'), new RegExp(`hello: 'Hi ${fac.split(' ')[0]}'`));
  assert.equal(facilitatorsOf('B')[0].name.split(' ')[0], read('feedback.mock.json').match(/"facilitator": "([^"]+)"/)[1], 'Feedback names the facilitator of the group');
});
