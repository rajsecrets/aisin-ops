// Calendar with Meet (admin-v3/calendar.view.js, calendar.mock.js): the rules and the drawing, no browser.
// node --test web/src/astro/admin-v3/calendar.view.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import * as V from './calendar.view.js';
import * as T from '../meet/time.js';
import { mockSource, sampleEvents } from './calendar.mock.js';

const Z = T.HOME_ZONE;
const TODAY = '2026-11-26'; // a Thursday
const NOW = T.localToUtc(Z, TODAY, 14 * 60);
const model = (extra = {}) => ({ zone: Z, today: TODAY, nowMs: NOW, mode: 'week', anchor: TODAY, narrow: false, events: sampleEvents(TODAY), people: { on: false, team: [], pick: [], busy: [] }, mock: true, canEdit: true, team: [], google: { connected: false }, polls: [], ownerBusy: [], meet: { filter: 'all', open: null, tab: 'all', hidden: [], hover: null }, voiceName: 'Maithili', ...extra });

test('days in view: a week from Monday, three on a phone, one in Day; Previous and Next', () => {
  assert.deepEqual(V.daysOf(model()), ['2026-11-23', '2026-11-24', '2026-11-25', '2026-11-26', '2026-11-27', '2026-11-28', '2026-11-29']);
  assert.deepEqual(V.daysOf(model({ narrow: true })), ['2026-11-26', '2026-11-27', '2026-11-28']);
  assert.deepEqual(V.daysOf(model({ mode: 'day' })), [TODAY]);
  assert.equal(V.stepAnchor(model(), 1), '2026-12-03');
  assert.equal(V.stepAnchor(model({ narrow: true }), -1), '2026-11-23');
  assert.equal(V.stepAnchor(model({ mode: 'month' }), 1), '2026-12-01');
  assert.equal(V.titleOf(model()), 'November 2026');
  assert.equal(V.titleOf(model({ anchor: '2026-12-01' })), 'November and December 2026');
});

test('placing: pieces of a day, side by side lanes for overlaps, snapping a drop', () => {
  const a = { id: 'a', kind: 'own', start: T.localToUtc(Z, TODAY, 600), end: T.localToUtc(Z, TODAY, 660) };
  const b = { id: 'b', kind: 'own', start: T.localToUtc(Z, TODAY, 630), end: T.localToUtc(Z, TODAY, 690) };
  const c = { id: 'c', kind: 'own', start: T.localToUtc(Z, TODAY, 720), end: T.localToUtc(Z, TODAY, 750) };
  const L = V.lanes(V.piecesOn([a, b, c], Z, TODAY));
  assert.deepEqual(L.map((p) => [p.e.id, p.lane, p.lanes]), [['a', 0, 2], ['b', 1, 2], ['c', 0, 1]]);
  assert.equal(V.dropStart(600, 44 * 1.4, 60), 690, '1.4 hours down snaps to 30 minute steps');
  assert.equal(V.dropStart(600, -9999, 60), V.H0);
  assert.equal(V.dropStart(600, 9999, 60), V.H1 - 60);
  assert.equal(V.minuteAt(44 * 3 + 10), V.H0 + 180);
  const moved = V.movedTo(a, Z, '2026-11-27', 900);
  assert.equal(moved.end - moved.start, 60 * T.MIN);
});

test('moving: own events and advising move; classes and Luma say where to change them', () => {
  const ev = sampleEvents(TODAY);
  const kind = (k) => ev.find((e) => e.kind === k);
  assert.equal(V.canMove(kind('own')), true);
  assert.equal(V.canMove(kind('adv')), true);
  assert.equal(V.canMove(kind('class')), false);
  assert.equal(V.canMove(kind('luma')), false);
  assert.match(V.whyNotMove(kind('class')), /class page/);
  assert.match(V.whyNotMove(kind('luma')), /Luma/);
  const html = V.weekHtml(model());
  assert.match(html, /class="cl-ev cl-own"[^>]*data-move="1"/);
  assert.doesNotMatch(html, /class="cl-ev cl-class[^"]*"[^>]*data-move/);
});

test('the week: today in crimson once, the now line, classes in their course colours, a right-click hook on every event', () => {
  const html = V.calendarHtml(model());
  assert.equal((html.match(/cl-dh cl-td/g) || []).length, 1);
  assert.match(html, /class="cl-now"/);
  assert.match(html, /cl-class cl-tr-gov/);
  assert.match(html, /cl-class cl-tr-tech/);
  assert.doesNotMatch(html, /blue|violet/i);
  for (const tag of html.match(/<[^>]*data-ev="[^"]*"[^>]*>/g)) assert.match(tag, /data-ctx="ev"/);
  assert.match(html, /cl-bar cl-bar-luma/);
  assert.match(html, /class="cl-mk cl-needs"/, 'a gate that needs you is marked');
  assert.doesNotMatch(html, /[–—]/);
  assert.match(V.monthHtml(model({ mode: 'month' })), /cl-mn cl-tdn/);
});

test('the people layer: busy bands without titles, the first hour free for all', () => {
  const src = mockSource({ today: TODAY, nowMs: NOW });
  const m = model({ people: { on: true, team: src.team, pick: ['t-zoya', 't-dev'], busy: [] } });
  const f = V.firstFree(m);
  assert.ok(f && f.date >= TODAY);
  const busy = [{ uid: 't-zoya', start: T.localToUtc(Z, '2026-11-27', 600), end: T.localToUtc(Z, '2026-11-27', 1080) }];
  const m2 = model({ people: { on: true, team: src.team, pick: ['t-zoya'], busy } });
  assert.deepEqual(V.busyOn(m2, '2026-11-27')[0], { from: 600, to: 1080, who: ['Zoya Khan'] });
  assert.match(V.weekHtml(m2), /Free for all 1/);
  assert.doesNotMatch(V.weekHtml(m2), /title="Busy: [^"]*Team weekly/);
});

test('the event card: links to the class doc session, slides, notes, the hackathon; only our paths or https', () => {
  const ev = sampleEvents(TODAY);
  const card = (k) => V.eventCardHtml(ev.find((e) => e.kind === k), model());
  assert.match(card('class'), /Open the class doc, session \d/);
  assert.match(card('class'), /Open slides/);
  assert.match(card('class'), /href="\/docs\?mock=1&amp;as=admin"/);
  assert.match(card('adv'), /Open advising notes/);
  assert.match(card('adv'), /Maithili tells/);
  assert.match(card('luma'), /Open the hackathon page/);
  assert.match(card('luma'), /target="_blank" rel="noopener noreferrer"/);
  assert.equal(V.safeHref('javascript:alert(1)'), '');
  assert.equal(V.safeHref('//evil.example'), '');
  assert.equal(V.safeHref('http://plain.example'), '');
  assert.equal(V.safeHref('/admin-v3/advising', true), '/admin-v3/advising?mock=1');
  const evil = { id: 'x', kind: 'own', start: NOW, end: NOW + 36e5, title: '<img src=x onerror=alert(1)>', people: [{ name: '<b>Z</b>' }], links: { call: 'javascript:alert(1)' } };
  const html = V.eventCardHtml(evil, model());
  assert.doesNotMatch(html, /<img src=x|<b>Z|javascript:/);
});

test('the create card and the polls draw escaped and say who sends', () => {
  const src = mockSource({ today: TODAY, nowMs: NOW });
  const st = { title: '"><script>', date: TODAY, min: 600, len: 60, people: ['t-isha'], link: '', docTitle: '', meet: false, note: '', err: '' };
  const html = V.createCardHtml(st, model({ team: src.team }));
  assert.doesNotMatch(html, /"><script>/);
  assert.match(html, /Added once Google Calendar is connected/);
  const m = model({ polls: src.polls, ownerBusy: src.ownerBusy() });
  const home = V.pollHomeHtml(m);
  assert.equal((home.match(/class="cl-pcard"/g) || []).length, 3);
  for (const tag of home.match(/<article[^>]*>/g)) assert.match(tag, /data-ctx="poll"/);
  const res = V.pollResultsHtml(src.polls[0], { ...m, meet: { ...m.meet, open: null } });
  assert.match(res, /Best times/);
  assert.match(res, /Who answered/);
  assert.match(V.pollLink(src.polls[0]), /^https:\/\/apps\.aisafetyindia\.org\/meet\/answer\?code=[A-Za-z0-9]{14}$/);
  const np = V.newPollHtml({ title: '', dates: [], month: '2026-11', startMin: 600, endMin: 1080, lengthMin: 60, made: null, err: '' }, m);
  assert.match(np, /disabled>2[0-5]</, 'days before today cannot be picked');
});

test('the sample stays in the sample: the live client never imports the mock at the top', () => {
  const client = readFileSync(new URL('./calendar.client.js', import.meta.url), 'utf8');
  assert.doesNotMatch(client, /^import[^\n]*calendar\.mock/m);
  assert.match(client, /await import\('\.\/calendar\.mock\.js'\)/);
  const guest = readFileSync(new URL('../meet/guest.client.js', import.meta.url), 'utf8');
  assert.doesNotMatch(guest, /admin-v2\/|shell\.|calendar\.(client|view|mock)/, 'the guest pages load no Admin file');
});

test('S15: outside links go through ui/link.js, https only; same-site paths stay', () => {
  assert.equal(V.safeHref('https://meet.google.com/abc-defg-hij'), 'https://meet.google.com/abc-defg-hij');
  for (const bad of ['javascript:alert(1)', 'http://lu.ma/x', '//evil.example/x', 'lu.ma/x', 'data:text/html,x', 'https://a:b@x.org/']) assert.equal(V.safeHref(bad), '', bad);
  assert.equal(V.safeHref('/admin-v3/sessions'), '/admin-v3/sessions');
  assert.match(readFileSync(new URL('./calendar.view.js', import.meta.url), 'utf8'), /import \{ normaliseLink \} from '\.\.\/ui\/link\.js'/);
});

test('declutter 25 Nov: one-line toolbar, one all-day strip, a class time once a month, start to end not length chips', () => {
  const m = model();
  const html = V.calendarHtml(m);
  assert.doesNotMatch(html, /class="cl-today"/, 'Today is a click on the title');
  assert.match(html, /<h1 class="cl-title" id="cl-title"><button type="button" class="cl-tbtn" data-today="1"/);
  assert.equal((html.match(/data-pmenu="1"/g) || []).length, 1, 'who is free and Find a time share one menu');
  assert.doesNotMatch(html, /data-people-layer|data-go="meet"|cl-dot/);
  assert.deepEqual(V.peopleMenuItems({ ...m, polls: [{ fresh: true }] }).map((i) => i.label), ['Show who is free', 'Find a time, new answers']);
  // a mark takes a free cell in the bars' rows: no row only for marks when the bars leave room
  const one = V.weekHtml(model({ events: [{ id: 'b', kind: 'luma', allDay: true, title: 'Sprint', from: TODAY, to: TODAY }, { id: 'k', kind: 'deadline', allDay: true, title: 'Due', from: T.addDays(TODAY, 1) }] }));
  assert.match(one, /<span class="cl-mks" style="grid-column:\d+;grid-row:1"><button type="button" class="cl-mk"/);
  // with a bar running through the day of a mark, the mark is still in row 1 (one strip, never a row of its own)
  const over = V.weekHtml(model({ events: [{ id: 'b', kind: 'luma', allDay: true, title: 'Sprint', from: V.daysOf(model())[0], to: V.daysOf(model())[6] }, { id: 'k', kind: 'gate', allDay: true, title: 'Gate', from: TODAY }] }));
  assert.match(over, /class="cl-mks" style="grid-column:\d+;grid-row:1"/);
  assert.doesNotMatch(over, /grid-row:2/);
  // Month: a weekly class says its time the first week only, and carries its track colour
  const month = V.monthHtml(model({ mode: 'month' }));
  assert.match(month, /cl-mi cl-mi-cls cl-tr-/);
  const groups = [...month.matchAll(/cl-mi-cls[^>]*>(<span class="cl-mt">[^<]*<\/span> )?([^<]+)</g)];
  const byName = new Map();
  for (const g of groups) byName.set(g[2], [...(byName.get(g[2]) || []), !!g[1]]);
  for (const [name, times] of byName) assert.ok(times.filter(Boolean).length <= 1 || new Set(times).size === 1 && times.length === 1, `${name} shows its time once`);
  // New event: one start and one end, never length chips beside a range
  const st = { title: '', date: TODAY, min: 600, len: 60, people: [], link: '', meet: false };
  const card = V.createCardHtml(st, model());
  assert.doesNotMatch(card, /data-len=/);
  assert.match(card, /data-ctime="1"[\s\S]*<span class="cl-q">to<\/span><button type="button" class="cl-chip" data-cend="1"[^>]*aria-label="Ends 11:00 am"/);
  assert.deepEqual(V.endItems(1320, 60).map((i) => i.label), ['10:30 pm, 30 min', '11:00 pm, 1 hour', '11:30 pm, 1 hour 30 min', '12:00 am, 2 hours']);
});

test('the week opens with nothing cut at the top: the first event whole, and the current hour whole on today', () => {
  const m = model();
  const px = (min) => Math.round(min * V.PPM);
  const pieces = V.daysOf(m).flatMap((d) => V.piecesOn(m.events, m.zone, d));
  for (const [nowMin, view] of [[14 * 60, 600], [21 * 60 + 40, 600], [21 * 60 + 40, 420], [7 * 60, 600]]) {
    const top = V.openTop(m, { date: TODAY, min: nowMin }, view);
    assert.equal((top + 8) % V.PX_HOUR, 0, '8 px above an hour line, so its label shows');
    const hourEnd = px(Math.floor(nowMin / 60) * 60 + 60);
    assert.ok(hourEnd <= top + view && hourEnd - V.PX_HOUR >= top, `the current hour is whole (${nowMin}, ${view})`);
    const cut = pieces.filter((p) => px(p.from) < top && px(p.to) > top);
    if (view >= 600) assert.deepEqual(cut.map((p) => p.e.title), [], `no event cut at the top (${nowMin})`);
  }
  // a week without today: the first event of the days in view starts whole
  const next = model({ anchor: T.addDays(TODAY, 7) });
  const first = Math.min(...V.daysOf(next).flatMap((d) => V.piecesOn(next.events, next.zone, d)).map((p) => p.from));
  const top = V.openTop(next, { date: TODAY, min: 14 * 60 }, 600);
  assert.ok(top <= px(first), 'the first event of the week starts in view');
});
