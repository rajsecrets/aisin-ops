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
    assert.equal((html.match(/class="cp-panel"[^>]*hidden/g) || []).length, 3, `${s}: three panels hidden`);
  }
});

test('before the session: Join, the doc with Your row, the readings, the next time', () => {
  const m = vmOf('before').moment;
  assert.equal(m.kind, 'next');
  assert.match(m.title, /^Class today, \d+:\d\d (am|pm) IST$/);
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
  assert.equal(m.primary.label, 'Join Group B this week');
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
  assert.equal(p.text, 'Needs 5 sessions, then your Course reflection. You can miss 1 more.');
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
  assert.equal(vm.group.facilitators[0].name, 'Rahul M.');
  assert.deepEqual(vm.group.members.slice(0, 3).map((m) => m.name), ['You', 'Dev', 'Nikhil']);
  assert.equal(vm.group.slack.name, '#sample-group-a');
  assert.equal(vm.group.switchWeek.label, 'Cannot make it this week');
  assert.equal(vm.me.requests[0].status, 'Waiting for the team');
  assert.match(vm.me.zone.text, /^Asia\/Kolkata \(IST\)$/);
  assert.ok(vm.changes.some((c) => c.label === 'Change my group'));
  assert.ok(!vm.changes.some((c) => c.key === 'week' && !c.href.includes('switchWeek')));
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
    viewer: () => ({ uid: 'u-ananya', name: 'Ananya Krishnan' }),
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
  assert.deepEqual(calls.sort(), ['cohort:sample', 'group:grp-a', 'sessions:grp-a']);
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
  const WORD = /\bSessions?\b|\b(the|a|this|This|next|each|last|first|live|your|past|those|no|from|From|one|every|today's)\s+sessions?\b|\bsessions? \$\{/g;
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

test('basics 11: one sample me on every member page, the person the header names', () => {
  const header = read('data.ts').match(/MOCK_NAME = '([^']+)'/)[1];
  const first = header.split(' ')[0];
  const me = sampleInput('before', { now: NOW }).people;
  assert.ok(Object.values(me).some((p) => p.name === header), 'the course sample has the header person');
  assert.equal(buildParticipant(sampleInput('before', { now: NOW })).firstName, first, 'the course page is about the header person');
  assert.equal(read('feedback.mock.json').match(/"firstName": "([^"]+)"/)[1], first);
  assert.match(read('cohort-facilitator.main.html'), new RegExp(`hello: 'Hi ${first}'`));
  assert.match(read('account.script.html'), new RegExp(header));
});
