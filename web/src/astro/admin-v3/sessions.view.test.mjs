// The new Admin (v3), the Apple look: Sessions. Draws the sample week from admin v2's sessionsWeek, says every class in
// words, escapes every value, keeps the hooks admin-v2/sessions.client.js and sessions.client.js wire to, and has no em or en dashes.
//   node --test src/astro/admin-v3/sessions.view.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { esc } from '../../static/esc.js';
import { mockBackend, mockNow } from '../admin-v2/people.mock.js';
import * as V from './sessions.view.js';

V.useEscape(esc);
const ZONE = 'Asia/Kolkata';
const DASHES = new RegExp(`[${String.fromCharCode(0x2013, 0x2014)}]`); // en and em dash, by code so this file has none
// an hour after the sample moment (9:40 pm), when Group D's class has ended at 10:00 pm and its check-in is waited for
const week = async (at = mockNow() + 3600000) => {
  const r = await mockBackend({ as: 'owner', now: at }).sessionsWeek({ cohortId: 'mock-cohort-2' });
  return { ...r, zone: ZONE, mock: true };
};

test('Classes at the sample moment, 9:40 pm like Today: Group A held, Group D in class until 10:00 pm, nothing waits yet', async () => {
  const html = V.renderPage(await week(mockNow()));
  assert.match(html, /ss-st held"><i><\/i>Held/);
  assert.match(html, /ss-st live"><i><\/i>In class until 10:00 pm/);
  assert.doesNotMatch(html, /Waiting for check-in/);
});

test('Classes: the week strip, the class that needs you first as a wide ticket, then every other class by day, then the foot', async () => {
  const vm = await week();
  const html = V.renderPage(vm);
  assert.equal(vm.items.length, 6);
  // the strip: seven days, every class a mark on its day
  assert.equal((html.match(/<button type="button" class="ss-day[^"]*" data-day=/g) || []).length, 7);
  assert.equal((html.match(/<span class="ss-mk /g) || []).length, vm.items.length);
  assert.equal(V.weekDays(vm).length, 7);
  // one ticket per class, everyone shown, no fold
  assert.equal((html.match(/<article class="ss-tk/g) || []).length, vm.items.length);
  assert.doesNotMatch(html, / hidden>|data-all|Show all/);
  // the one that needs the team comes first, wide, with what to do
  const first = html.indexOf('<article class="ss-tk');
  assert.equal(html.indexOf('<article class="ss-tk feat"'), first);
  const feat = vm.items.find((r) => r.needsTeam);
  assert.match(html.slice(first, html.indexOf('</article>', first)), new RegExp(`data-class="${feat.id}" aria-haspopup="dialog">Open the class</button>`));
  assert.match(html, /<p class="ss-lab"><span>Needs you<\/span><\/p>/);
  // the rest by time
  const order = [...html.matchAll(/<article class="ss-tk" data-ctx-class="([^"]+)"/g)].map((x) => x[1]);
  const rest = vm.items.filter((r) => r !== feat).sort((a, b) => a.startsAt - b.startsAt).map((r) => r.id);
  assert.deepEqual(order, rest);
  assert.deepEqual(V.ordered(vm.items).map((r) => r.needsTeam), [true, false, false, false, false, false]);
  // the foot names the zone, once
  assert.match(html, /<p class="ax-ss-foot">Times are IST\.<\/p><\/div>$/);
  assert.equal((html.match(/IST/g) || []).length, 1);
  // a long week: every class shown
  const many = { ...vm, items: [...vm.items, ...vm.items.slice(1, 4).map((r, i) => ({ ...r, id: `x${i}`, needsTeam: false, chip: 'calendar' }))] };
  assert.equal((V.renderPage(many).match(/<article class="ss-tk/g) || []).length, 9);
});

test('Classes: every ticket says its group, class number, track, day, date, time, facilitator with a face, and its status', async () => {
  const vm = await week();
  const html = V.renderPage(vm);
  for (const r of vm.items) {
    const at = html.indexOf(`data-ctx-class="${r.id}"`);
    assert.ok(at > 0, r.groupName);
    const tk = html.slice(at, html.indexOf('</article>', at));
    assert.ok(tk.includes(`<button type="button" class="ss-open" data-class="${r.id}" aria-haspopup="dialog">${r.groupName}</button>`), 'the name opens this class as a sheet');
    assert.ok(tk.includes(`Class ${r.number}`));
    assert.match(tk, /<div class="ss-stub"><span>(Mon|Tue|Wed|Thu|Fri|Sat|Sun)<\/span><b>\d{1,2}<\/b><small>[A-Z][a-z]{2}<\/small><em>\d{1,2}:\d\d (am|pm)<\/em>/);
    assert.ok(tk.includes(r.facilitators[0]));
    assert.match(tk, /class="ss-fac"><img class="avatar pt-face" [^>]*data-avatar-seed="fac-/);
    assert.doesNotMatch(tk, /<text[^>]*>[A-Z]{1,2}<\/text>/, 'never initials');
    const s = V.statusOf(r, ZONE);
    const say = s.text || V.plainStatus(r, vm);
    const dateOnly = !s.text && !['Today', 'Tomorrow'].includes(say); // a phone hides a bare date: the stub shows the day
    assert.ok(tk.includes(`<p class="ss-st ${V.kindOf(r)}${dateOnly ? ' ss-date' : ''}"><i></i>${esc(say)}</p>`), r.chip);
  }
  assert.match(html, /Waiting for check-in/);
  assert.match(html, /Moved from (Mon|Tue|Wed|Thu|Fri|Sat|Sun) \d/);
  assert.match(html, /Priya S\. and Nisha V\./);
  assert.equal(V.facWords({ facilitators: [], substitutes: [] }), 'No facilitator yet');
  assert.equal(V.facWords({ facilitators: ['Sana K.'], substitutes: ['Dev A.'] }), 'Sana K., Dev A. standing in');
  assert.equal(V.lengthWords({ startsAt: 0, endsAt: 7200000 }), '2 hours');
  assert.equal(V.lengthWords({ startsAt: 0, endsAt: 5400000 }), '90 min');
});

test('Classes: crimson only for now and what needs the team', async () => {
  const vm = await week();
  const html = V.renderPage(vm);
  assert.match(html, /ss-st need"><i><\/i>Waiting for check-in/);
  assert.match(html, /ss-mk need">/);
  for (const r of vm.items) assert.equal(V.kindOf(r) === 'need', !!r.needsTeam && r.chip !== 'live', r.groupName);
  const tones = Object.fromEntries(['presumed', 'waiting', 'reminded', 'live', 'moved', 'notHeld', 'skipped', 'held', 'calendar'].map((chip) => [chip, V.statusOf({ chip }, ZONE).tone]));
  assert.deepEqual(tones, { presumed: 'need', waiting: 'need', reminded: 'need', live: 'live', moved: 'plain', notHeld: 'need', skipped: 'plain', held: 'plain', calendar: 'plain' });
  assert.equal(V.statusOf({ chip: 'held' }, ZONE).text, 'Held');
  assert.equal(V.statusOf({ chip: 'calendar' }, ZONE).text, '');
  const live = { ...vm.items[0], chip: 'live' };
  assert.match(V.statusOf(live, ZONE).text, /^In class until \d/);
  const css = readFileSync(new URL('./sessions.css', import.meta.url), 'utf8') + readFileSync(new URL('./sessions.kit.css', import.meta.url), 'utf8');
  // crimson only for "now" (live) and the one main button; a status that needs the team is ink (audit 25 Nov)
  assert.match(css, /\.ss-st\.live \{ color: var\(--aisin\);/);
  assert.match(css, /\.ss-st\.need \{ color: var\(--ax-label\);/);
  assert.doesNotMatch(css, /orange|amber|green/i);
});

test('Sessions: the weeks in the toolbar keep the client hook, with the current week marked now', async () => {
  const vm = await week();
  const bar = V.weekBarHtml(vm);
  assert.equal((bar.match(/data-week="\d+"/g) || []).length, 6, 'the six weeks of the course, as Today, Library and Feedback say (U60)');
  assert.match(bar, /data-week="3" aria-pressed="true">Week 3<span class="ax-ss-now">now<\/span>/);
  const other = V.weekBarHtml({ ...vm, week: { ...vm.week, n: 4, current: false }, nowWeek: 3 });
  assert.match(other, /data-week="4" aria-pressed="true">Week 4</);
  assert.match(other, /Week 3<span class="ax-ss-now">now/);
  assert.match(V.renderError('x'), /data-retry/);
  assert.match(V.renderLoading(), /<h1 class="vh"/);
  // admin v2's client draws through these (its views option)
  const client = readFileSync(new URL('../admin-v2/sessions.client.js', import.meta.url), 'utf8');
  assert.match(client, /mountSessions\(root, \{ api, review, views = null \}\)/);
  assert.match(client, /views\.page\(vm\(\)\)/);
});

test('Classes: tickets never open the old Admin; a class opens here, as a sheet', async () => {
  const vm = await week();
  const html = V.renderPage(vm);
  assert.doesNotMatch(html, /admin-v2/);
  // safeHref left with the links: a row is a button that opens the class on this page, so nothing here can leave the app
  const drawn = html + V.weekBarHtml(vm) + V.moreHtml(vm) + V.renderLoading() + V.renderError('x');
  assert.doesNotMatch(drawn, /href=|<a /);
  assert.equal((html.match(/<button type="button" class="ss-open" data-class="[^"]+" aria-haspopup="dialog">/g) || []).length, vm.items.length);
  // the "more" menu (Add a class, Skip a week) only with the Sessions power
  assert.equal(vm.can.move, true);
  const more = V.moreHtml(vm);
  assert.match(more, /data-menu aria-haspopup="menu" aria-expanded="false" aria-controls="ax-ss-menu" aria-label="More">/);
  assert.match(more, /<div class="ax-kit-menu" id="ax-ss-menu" role="menu" aria-label="More" hidden>/);
  assert.deepEqual([...more.matchAll(/role="menuitem" data-act="([a-z]+)" aria-haspopup="dialog">([^<]+)</g)].map((x) => [x[1], x[2]]), [['add', 'Add a class'], ['skip', 'Skip a week']]);
  assert.equal(V.moreHtml({ ...vm, can: { ...vm.can, move: false } }), '');
  assert.equal(V.moreHtml({ ...vm, can: null }), '');
  assert.doesNotMatch(V.moreHtml({ ...vm, week: null }), /data-act="skip"/);
  // the page boots the new Admin's own client and its sheet styles; that client mounts admin v2's week with these views
  const astro = readFileSync(new URL('./sessions.astro', import.meta.url), 'utf8');
  assert.match(astro, /import '\.\/parts\/parts\.css';\s*import '\.\/sessions\.css';\s*import '\.\/sessions\.kit\.css';/);
  assert.match(astro, /import \{ boot \} from '\.\/sessions\.client\.js';\s*boot\(\{ esc \}\);/);
  assert.match(astro, /<div id="sessions-v3" /);
  const client = readFileSync(new URL('./sessions.client.js', import.meta.url), 'utf8');
  assert.match(client, /import \{ mountSessions \} from '\.\.\/admin-v2\/sessions\.client\.js';/);
  assert.match(client, /export async function boot\(\{ esc, root = document\.getElementById\('sessions-v3'\) \} = \{\}\)/);
  assert.match(client, /mountSessions\(root, \{ api, review, views \}\)/);
  const used = [...new Set([...client.matchAll(/\bV\.([A-Za-z_]+)/g)].map((x) => x[1]))];
  assert.ok(used.length >= 4);
  for (const k of used) assert.notEqual(V[k], undefined, k);
});

test('Sessions: every value is escaped', async () => {
  const vm = await week();
  vm.items[0] = { ...vm.items[0], groupName: '<img src=x onerror=alert(1)>', trackName: '<b>t</b>', facilitators: ['<i>f</i>'], id: '"><script>' };
  const html = V.renderPage(vm);
  assert.doesNotMatch(html, /<img src=x|<b>t<\/b>|<i>f<\/i>|<script>/);
  assert.match(V.renderError('<b>No.</b> Try again.'), /&lt;b&gt;No./);
});

test('Sessions: empty weeks, the words helpers', async () => {
  assert.match(V.renderPage({ week: null, items: [], zone: ZONE }), /no first week yet/);
  assert.match(V.renderPage({ week: { n: 2, of: 8 }, items: [], zone: ZONE }), /No classes in week 2/);
  const t = Date.parse('2026-12-05T05:00:00Z'); // Sat 5 Dec, 10:30 am IST
  assert.equal(V.whenWords(t, t + 2 * 3600000, ZONE), 'Sat 5 Dec, 10:30 am to 12:30 pm');
  assert.equal(V.whenWords(t + 9 * 3600000, t + 11 * 3600000, ZONE), 'Sat 5 Dec, 7:30 to 9:30 pm');
  assert.equal(V.whenWords(null, null, ZONE), 'No time yet');
  // the "Needs you" titles are gone with that section: a row's title names the class, its status says what is wrong
  assert.equal(V.classTitle({ groupName: 'Group F', number: 2, chip: 'notHeld' }), 'Group F, class 2');
  assert.deepEqual(V.statusOf({ chip: 'notHeld' }, ZONE), { text: 'Not held, new date due', tone: 'need' });
  assert.deepEqual(V.statusOf({ chip: 'presumed' }, ZONE), { text: 'Held, no check-in', tone: 'need' });
  assert.equal(V.footWords({ now: t, zone: ZONE }), 'Times are IST.');
  assert.equal(V.classWords('Session 2 of 6 sessions'), 'Class 2 of 6 classes');
});

test('No em or en dashes in anything drawn or written', async () => {
  const vm = await week();
  const all = V.renderPage(vm) + V.weekBarHtml(vm) + V.renderLoading() + V.renderError();
  assert.doesNotMatch(all, DASHES);
  for (const f of ['sessions.view.js', 'sessions.astro', 'sessions.css', 'sessions.view.test.mjs', '../pages/admin-v3/sessions.astro']) {
    assert.doesNotMatch(readFileSync(new URL(f, import.meta.url), 'utf8'), DASHES, f);
  }
});

// ---------- fixes of 20 Nov 2026 (the walk report) ----------
import * as S from './sessions.sheet.view.js';

test('Errors: internal server text never reaches the screen; a plain sentence does', () => {
  for (const raw of ['internal', 'functions/permission-denied', 'TypeError: x is undefined', 'firebase: Error (auth/x).', 'not-found']) {
    assert.match(V.renderError(raw), /Check your connection and try again\./, raw);
    assert.doesNotMatch(V.renderError(raw), /TypeError|functions\/|firebase|not-found|internal/);
    assert.equal(S.problemWords({ message: raw }, 'Plain fallback.'), raw === 'not-found' ? 'That class is gone. Close this and look at the list again.' : 'Plain fallback.', raw);
    assert.doesNotMatch(S.failedSheet(raw), /TypeError|functions\/|firebase|internal/);
  }
  assert.match(V.renderError('Session 2 is full.'), /Class 2 is full\./);
  assert.equal(S.problemWords({ message: 'That session has started.' }, 'x'), 'That class has started.');
});

test('Held: the row says Held after Mark held, and the sheet says it once', async () => {
  const vm = await week();
  const held = vm.items.find((r) => r.chip === 'held');
  assert.ok(held, 'the sample has a held class');
  const html = V.renderPage(vm);
  const at = html.indexOf(`data-ctx-class="${held.id}"`);
  assert.match(html.slice(at, html.indexOf('</article>', at)), /<p class="ss-st held"><i><\/i>Held<\/p>/);
  const d = { session: { ...held, trackName: 'T' }, checkIn: { result: 'Held', by: 'Priya S.', at: held.startsAt, note: '' }, counts: { sent: 1, expected: 2 }, can: { move: false, checkIn: true, remind: false }, now: held.endsAt + 1, facilitators: [], timeline: { items: [] } };
  const sheet = S.classSheet(d, ZONE);
  assert.equal((sheet.match(/>Held</g) || []).length, 1, 'Held once in the sheet, on the check-in row');
});

test('Moved: the new week and day are named, and the old week keeps a quiet line', async () => {
  const vm = await week();
  const wk = vm.week;
  const next = wk.end + 2 * 3600000; // a Monday morning, the week after
  assert.equal(V.movedTo(next, wk, ZONE), `${V.dayWords(next, ZONE)}, week ${wk.n + 1}`);
  assert.equal(V.movedTo(wk.start + 3600000, wk, ZONE), `${V.dayWords(wk.start + 3600000, ZONE)}, week ${wk.n}`);
  assert.equal(V.movedTo(next + 7 * 86400000, wk, ZONE).slice(-6), `week ${wk.n + 2}`);
  assert.equal(V.movedTo(next, null, ZONE), V.dayWords(next, ZONE), 'no week known: the day only');
  const gone = { id: 'x-1', title: 'Group F, class 3', to: V.movedTo(next, wk, ZONE) };
  const html = V.renderPage({ ...vm, gone: [gone] });
  assert.match(html, new RegExp(`ax-ss-gone" data-gone="x-1"><div><b>Group F, class 3</b><p>Moved to ${gone.to.replace(/ /g, ' ')}</p>`));
  assert.doesNotMatch(html, /data-class="x-1"/, 'the quiet line is not a button');
  // a class that is still in the list is never also drawn as moved away
  const still = V.renderPage({ ...vm, gone: [{ ...gone, id: vm.items[0].id }] });
  assert.doesNotMatch(still, /ax-ss-gone/);
});

test('Remind: the line says the number on the button, or fewer, never a different one', () => {
  assert.equal(S.remindWords({ sent: 4 }, 4), 'Reminder sent to 4 people.');
  assert.equal(S.remindWords({ sent: 1 }, 1), 'Reminder sent to 1 person.');
  assert.equal(S.remindWords({ sent: 3 }, 4), 'Reminder sent to 3 of the 4.');
  assert.equal(S.remindWords({ sent: 3 }, 1), 'Reminder sent.', 'a number that does not fit the button is not printed');
  assert.equal(S.remindWords({ sent: 3 }), 'Reminder sent to 3 people.');
  assert.equal(S.remindWords({ state: 'nobody' }, 4), 'Everyone has sent the form. Nobody to remind.');
});

test('The client: Held lowers the sidebar count, a move names its new week, the old week keeps a line', () => {
  const src = readFileSync(new URL('./sessions.client.js', import.meta.url), 'utf8');
  assert.match(src, /function lowerBadge\(\)/);
  assert.match(src, /needsTeam\) lowerBadge\(\)/);
  assert.match(src, /V\.movedTo\(startsAt, week, zoneOf\(c\.d\)\)/);
  assert.match(src, /gone\.push\(\{ id: c\.id, title: V\.classTitle\(c\.d\.session\), to, week: week\.n \}\)/);
  assert.match(src, /Class moved to \$\{to\}\. Members get one email\./);
  assert.match(src, /S\.remindWords\(r, asked\)/);
});

test('Classes on a phone: one week line (Back, the week, Next, More); Class now: tap faces when they arrive, the count, Check in with who was here', async () => {
  const vm = await week();
  const html = V.renderPage({ ...vm, can: { move: true } });
  const line = V.phoneWeekHtml({ ...vm, can: { move: true } });
  assert.ok(html.includes(line), 'the week line sits over the strip');
  assert.match(line, new RegExp(`Week ${vm.week.n} of ${vm.week.of}`));
  assert.match(line, /data-ss-more aria-haspopup="menu" aria-label="More"/);
  assert.doesNotMatch(V.phoneWeekHtml({ ...vm, can: {} }), /data-ss-more/, 'More only for someone who may add a class');
  const live = vm.items.find((r) => r.startsAt != null);
  const d = { session: { ...live, trackName: 'T' }, checkIn: null, counts: { sent: 0, expected: 3 }, can: { move: false, checkIn: false, remind: false }, now: live.startsAt + 60000, facilitators: [], timeline: { items: [] },
    senders: [{ uid: 'u1', name: 'Om P.' }, { uid: 'u2', name: 'Zoya T.' }, { uid: 'u3', name: '<b>x</b>' }] };
  const here = { at: live.startsAt + 60000 };
  const now = S.classNowHtml(d, ZONE, { marks: { u1: { ...here, here: true }, u3: { ...here, here: true }, u2: { here: false } } });
  assert.match(now, /<b>2<\/b> of 3 here/);
  assert.match(S.classNowHtml(d, ZONE), /<b>0<\/b> of 3 here/, 'nobody is here until their face is tapped (the mockup: tap when they arrive)');
  assert.match(now, /data-uid="u2" aria-pressed="false"/);
  assert.match(now, /data-act="cn-in" disabled/, 'Check in waits until the end of the class nears');
  assert.match(now, /Check in opens at \d{1,2}:\d{2} (am|pm)\./);
  assert.doesNotMatch(now, /<b>x<\/b>/);
  assert.match(S.classNowHtml({ ...d, can: { ...d.can, checkIn: true } }, ZONE), /data-act="cn-in">Check in</);
  assert.equal(S.classNowHtml({ ...d, checkIn: { result: 'Held' } }, ZONE), '', 'checked in: no Class now');
  assert.equal(S.classNowHtml({ ...d, now: live.startsAt - 1 }, ZONE), '', 'not started: no Class now');
  assert.equal(S.classNowHtml({ ...d, senders: null }, ZONE), '', 'no names without the power');
  assert.equal(S.classNowNote(d, { u1: { here: true, at: live.startsAt }, u3: { here: true, at: live.startsAt } }, ZONE), 'Checked in on a phone. Here: 2 of 3. Not here: Zoya T.');
  assert.ok(S.classNowNote(d, {}).length >= 10, 'the check-in note is long enough for the server');
  assert.doesNotMatch(now + line, DASHES);
});

test('Attendance with no signal: the tap time shows who came late against the start, and the note says it', async () => {
  const vm = await week();
  const live = vm.items.find((r) => r.startsAt != null);
  const start = live.startsAt;
  const d = { session: { ...live, trackName: 'T' }, checkIn: null, counts: { sent: 0, expected: 3 }, can: { move: false, checkIn: true, remind: false }, now: start + 50 * 60000, facilitators: [], timeline: { items: [] },
    senders: [{ uid: 'u1', name: 'Om P.' }, { uid: 'u2', name: 'Kabir S.' }, { uid: 'u3', name: 'Dev K.' }] };
  const marks = {
    u1: { here: true, at: start + 14 * 60000 }, // 14 minutes in: on time
    u2: { here: true, at: start + 24 * 60000 }, // 24 minutes in: late, the time shows
    u3: { here: true, at: start + 2 * 60000, left: start + 40 * 60000 },
  };
  assert.equal(S.LATE_MIN, 15);
  assert.equal(S.lateOf(marks.u1, start), false);
  assert.equal(S.lateOf(marks.u2, start), true);
  assert.equal(S.lateOf({ ...marks.u2, onTime: true }, start), false, 'Came on time takes the late mark back');
  assert.equal(S.lateOf({ ...marks.u2, here: false }, start), false);
  const html = S.classNowHtml(d, ZONE, { marks });
  const face = (uid) => html.slice(html.indexOf(`data-uid="${uid}"`), html.indexOf('</button>', html.indexOf(`data-uid="${uid}"`)));
  const lateTime = V.hm(marks.u2.at, ZONE);
  assert.match(lateTime, /^\d{1,2}:\d{2} (am|pm)$/, 'times read as 7:00 pm');
  assert.match(html, /class="ss-cn-p in late" data-act="cn-tap" data-uid="u2"/);
  assert.match(face('u2'), new RegExp(`<small>${lateTime}</small>`));
  assert.match(face('u1'), /<small><\/small>/, 'on time: nothing under the face');
  assert.match(face('u3'), new RegExp(`<small>Left ${V.hm(marks.u3.left, ZONE)}</small>`));
  assert.match(html, /Tap a face when they arrive\. Press and hold for more\./);
  const note = S.classNowNote(d, marks, ZONE);
  assert.equal(note, `Checked in on a phone. Here: 3 of 3. Came late: Kabir S. at ${lateTime}. Left early: Dev K. at ${V.hm(marks.u3.left, ZONE)}.`);
  // a big group still fits the check-in form's 500 characters
  const many = { ...d, senders: Array.from({ length: 80 }, (_, i) => ({ uid: `p${i}`, name: `Person number ${i}` })) };
  const big = S.classNowNote(many, {}, ZONE);
  assert.ok(big.length <= 500, big.length);
  assert.match(big, /Not here: Person number 0, [^]*, and \d+ more\.$/);
  assert.doesNotMatch(html + note + big, DASHES);
});

test('Attendance with no signal: the quiet line says the honest state; Check in kept on the phone says when; the sample switch only in the sample', async () => {
  assert.equal(S.queueWords({ marks: 5, online: false }), 'Saved on this phone, sends when online');
  assert.equal(S.queueWords({ marks: 0, checkin: 1, online: false }), 'Saved on this phone, sends when online');
  assert.equal(S.queueWords({ marks: 5, online: true }), '5 marks saved on this phone. Check in sends them');
  assert.equal(S.queueWords({ marks: 1, online: true }), '1 mark saved on this phone. Check in sends them');
  assert.equal(S.queueWords({ checkin: 1, online: true, sending: true }), 'Sending');
  assert.equal(S.queueWords({ sent: true }), 'Sent');
  assert.equal(S.queueWords({}), '');
  assert.equal(S.queueWords({ checkin: 1, error: 'No signal.' }), 'Not sent yet, kept on this phone. No signal.');
  assert.equal(S.queueWords({ checkin: 1, error: 'x', page: true }), 'A check-in is not sent yet, kept on this phone. Open the class to see why.');
  assert.match(S.queueWords({ marks: 2, saved: false }), /will not keep the marks/);
  const vm = await week();
  const live = vm.items.find((r) => r.startsAt != null);
  const d = { session: { ...live, trackName: 'T' }, checkIn: null, counts: { sent: 0, expected: 2 }, can: { move: false, checkIn: true, remind: false }, now: live.startsAt + 60000, facilitators: [], timeline: { items: [] },
    senders: [{ uid: 'u1', name: 'Om P.' }, { uid: 'u2', name: 'Zoya T.' }] };
  const off = S.classNowHtml(d, ZONE, { line: 'Saved on this phone, sends when online', lineKind: 'off', queued: live.startsAt + 90 * 60000, sample: { off: true } });
  assert.match(off, /<p class="ss-cn-st" role="status"><span class="ss-cn-cap off"><svg[^]*<span>Saved on this phone, sends when online<\/span>/);
  assert.match(off, new RegExp(`data-act="cn-in" disabled>Checked in at ${V.hm(live.startsAt + 90 * 60000, ZONE)}<`), 'kept on the phone: the button says when, and cannot be pressed twice');
  assert.match(off, /data-act="cn-signal" aria-pressed="true">Sample: no signal</);
  assert.doesNotMatch(S.classNowHtml(d, ZONE), /cn-signal/, 'no switch outside the sample');
  assert.match(S.classNowHtml(d, ZONE), /<p class="ss-cn-st" role="status"><\/p>/, 'nothing kept: no line');
  // the page: the same line over the week, and the switch in the sample only
  const page = V.renderPage({ ...vm, queueLine: 'Saved on this phone, sends when online', sample: { off: false } });
  assert.match(page, /<p class="ss-q" id="ss-q" role="status">Saved on this phone, sends when online<\/p><button type="button" class="ss-cn-sig" data-ss-signal aria-pressed="false">Sample: no signal<\/button>/);
  assert.doesNotMatch(V.renderPage(vm), /data-ss-signal/);
  assert.match(V.renderPage(vm), /<p class="ss-q" id="ss-q" role="status"><\/p>/);
  // a kept check-in that met another one: the person chooses, nothing is overwritten
  const clash = S.clashHtml({ by: 'Priya', at: live.startsAt + 100 * 60000 }, ZONE);
  assert.match(clash, /Priya checked in first at \d{1,2}:\d{2} (am|pm)\. Your check-in from this phone is kept here, not sent\./);
  assert.match(clash, /data-act="clash-keep">Keep theirs<[^]*data-act="clash-send">Send mine</);
  assert.equal(S.clashHtml(null, ZONE), '');
});

test('Attendance with no signal: long press on a face opens the kit menu with Here now or Not here, Came on time, Left early, Undo', () => {
  const start = 1_000_000_000_000;
  const keys = (items) => items.map((it) => (it === '-' ? '-' : it.key));
  assert.deepEqual(keys(S.faceMenuItems(null, start)), ['here', 'ontime']);
  assert.deepEqual(keys(S.faceMenuItems({ here: true, at: start + 60000 }, start)), ['away', 'left'], 'on time already: no Came on time');
  assert.deepEqual(keys(S.faceMenuItems({ here: true, at: start + 30 * 60000 }, start, { undo: true })), ['away', 'ontime', 'left', '-', 'undo']);
  assert.deepEqual(keys(S.faceMenuItems({ here: true, at: start, left: start + 1 }, start)), ['away']);
  assert.ok(S.faceMenuItems(null, start).every((it) => it === '-' || /^[A-Z][a-z ]+$/.test(it.label)), 'plain words');
  const src = readFileSync(new URL('./sessions.client.js', import.meta.url), 'utf8');
  assert.match(src, /bindMenu\(\s+doc\.body,\s+'dialog\.ax-sh \.ss-cn-p\[data-uid\]',/, 'the faces use the kit menu (a sheet on a phone)');
  const ctx = readFileSync(new URL('../ui/ctx.js', import.meta.url), 'utf8');
  assert.match(ctx, /\(back\?\.closest\?\.\('dialog\[open\]'\) \|\| doc\.body\)\.appendChild\(el\)/, 'a menu from inside the class sheet opens over it');
});

test('Attendance with no signal: every tap and Check in is written to the queue before any call; replays when the signal is back; dedupes by class', () => {
  const src = readFileSync(new URL('./sessions.client.js', import.meta.url), 'utf8');
  const fn = (name) => src.slice(src.indexOf(`function ${name}(`), src.indexOf('\n  }\n', src.indexOf(`function ${name}(`)));
  // the keys, the marks and the send live in classnow.js, shared with the Now strip's sheet (PHONE-PLAN.md section 14)
  const core = readFileSync(new URL('./classnow.js', import.meta.url), 'utf8');
  const cfn = (name) => core.slice(core.indexOf(`function ${name}(`), core.indexOf('\n}\n', core.indexOf(`function ${name}(`)));
  const ci = fn('checkInNow');
  assert.ok(ci.indexOf('C.putCheckIn(queue') > -1 && ci.indexOf('C.putCheckIn(queue') < ci.indexOf('flushNow()'), 'Check in is kept before it is sent');
  assert.doesNotMatch(ci, /api\.teamCheckIn/, 'Check in never calls the server around the queue');
  assert.match(cfn('putCheckIn'), /queue\.put\(inKey\(/);
  assert.match(fn('setMark'), /C\.putMark\(queue,/);
  assert.match(cfn('putMark'), /queue\.put\(markKey\(/);
  assert.match(src, /onReconnect\(flushNow\)/);
  assert.match(src, /flushNow\(\); \/\/ what the last visit kept goes now/);
  assert.match(src, /C\.makeSender\(\{ api, queue,/);
  const send = cfn('makeSender');
  assert.ok(send.indexOf('api.sessionDetail') < send.indexOf('api.teamCheckIn'), 'the class is read before a replay');
  assert.match(send, /d\.checkIn && !x\.force/, 'a check-in already on the class is never sent again or overwritten');
  assert.match(core, /`classes:\$\{safe\(me\?\.uid/, 'one queue per signed in person');
  assert.match(src, /C\.classQueue\(me, review\.mock\)/);
  assert.match(src, /review\.mock/, 'the no signal switch is for the sample only');
});

