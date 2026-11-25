// The new Admin (v3), the Apple look: Sessions. Draws the sample week from admin v2's sessionsWeek, says every class in
// words, escapes every value, keeps the hooks admin-v2/sessions.client.js and sessions.client.js wire to, and has no em or en dashes.
//   node --test src/astro/admin-v3/sessions.view.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { esc } from '../../static/esc.js';
import { mockBackend } from '../admin-v2/people.mock.js';
import * as V from './sessions.view.js';

V.useEscape(esc);
const ZONE = 'Asia/Kolkata';
const DASHES = new RegExp(`[${String.fromCharCode(0x2013, 0x2014)}]`); // en and em dash, by code so this file has none
const week = async () => {
  const r = await mockBackend({ as: 'owner' }).sessionsWeek({ cohortId: 'mock-cohort-2' });
  return { ...r, zone: ZONE, mock: true };
};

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
    assert.ok(tk.includes(`<p class="ss-st ${V.kindOf(r)}"><i></i>${esc(s.text || V.plainStatus(r, vm))}</p>`), r.chip);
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
  assert.equal((bar.match(/data-week="\d+"/g) || []).length, 8);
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
