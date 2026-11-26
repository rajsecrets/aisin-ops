// The new Admin (v3), Settings, "Seen as it arrives" (owner approved 25 Nov 2026): the tiles, each tile's controls,
// the live preview, the connection map and What changed. Draws the sample, escapes every value, keeps the hooks the
// shared admin v2 client wires to (every save path), never draws a native select, date or time field, and has no em
// or en dashes.
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { buildSettings } from '../admin-v2/settings.logic.js';
import { mockSettings } from '../admin-v2/settings.mock.js';
import { esc } from '../../static/esc.js';
import * as V from './settings.view.js';
import { TILES, mapHtml, servicesOf, stageHtml } from './settings.stage.js';
import { addChange, historyHtml, markUndone, MERGE_MS, whenText } from './settings.history.js';
import { describe as words, memoryStore, readKey, recordAfter, tileFromHash, writeKey } from './settings.tiles.client.js';
import { SAMPLE, sampleHistory } from './settings.tiles.mock.js';
import { VOICE_DEFAULT } from './settings.voice.js';
import { SENDING_DEFAULT, REPLIES_DEFAULT } from './settings.prefs.js';
import { PROGRAMS_DEFAULT } from './settings.setup.js';

V.useEscape(esc);
const NOW = Date.UTC(2026, 11, 1, 16, 10);
const vm = (o = {}) => buildSettings({ ...mockSettings({ state: 'full', as: 'owner', now: NOW, ...o }), now: NOW, host: 'localhost' });
const X = (o = {}) => ({
  now: NOW,
  voice: { ...VOICE_DEFAULT },
  sending: { ...SENDING_DEFAULT },
  replies: REPLIES_DEFAULT.map((r) => ({ ...r })),
  seats: { Technical: 20, Governance: 15 },
  docsTheme: 'cream',
  setup: { brand: '#9B1C2E', short: '', programs: PROGRAMS_DEFAULT.map((p) => ({ ...p })) },
  cohortName: 'Cohort 3',
  team: null,
  cohorts: null,
  sample: null,
  ...o,
});
const page = (tile, o = {}, m = vm(), ui = { zoneList: ['Asia/Kolkata', 'Europe/London', 'America/New_York'] }) => {
  V.useExtras(() => X({ tile, ...o }));
  return V.renderSettings(m, ui);
};
const pagePhone = (tile) => page(tile, { phone: true, pushed: true });
const ctl = (html) => html.slice(html.indexOf('<section class="st-ctl"'), html.indexOf('<section class="st-stage"'));
const stage = (html) => html.slice(html.indexOf('<section class="st-stage"'), html.indexOf('</section>', html.indexOf('<section class="st-stage"')));

test('Settings: the tiles on top, in order, each with a small preview and a one-line state', () => {
  const html = page('emails');
  const tiles = [...html.matchAll(/<button type="button" class="st-tile" role="tab" id="st-tile-([a-z]+)" data-tile="\1" data-ctx="tile" aria-selected="(true|false)"/g)].map((m) => [m[1], m[2]]);
  assert.deepEqual(
    tiles.map((t) => t[0]),
    ['emails', 'reminders', 'colours', 'time', 'team', 'cohorts', 'services', 'data'],
  );
  assert.deepEqual(tiles.filter((t) => t[1] === 'true').map((t) => t[0]), ['emails'], 'one tile is chosen');
  assert.match(html, /<b>Emails<\/b><small>From Maithili<\/small>/);
  assert.match(html, /<b>Time<\/b><small>Kolkata, IST<\/small>/);
  assert.match(html, /<b>Data<\/b><small>2 test addresses<\/small>/);
  assert.equal(TILES.length, 8);
  // an operator has no email part: no Reminders tile
  const op = page('reminders', {}, vm({ as: 'operator' }));
  assert.doesNotMatch(op, /data-tile="reminders"/);
  assert.match(op, /id="st-tile-emails"[^>]*aria-selected="true"/, 'a tile this person does not have falls back to the first');
});

test('Settings: Emails is the controls on the left and the email people get on the right', () => {
  const html = page('emails');
  const c = ctl(html);
  for (const k of ['voice.name', 'voice.booking', 'sending.replyTo']) assert.match(c, new RegExp(`data-st-in="${k.replace('.', '\\.')}"`), k);
  assert.match(c, /data-st-seg="voice\.mode" data-v="persona" aria-checked="true"/);
  assert.match(c, /data-st-step="sending\.dailyLimit"/);
  assert.match(c, /class="pt-stp-in"[^>]*data-st-step="sending.dailyLimit"/, "the number is the kit stepper: typed, or minus and plus");
  assert.match(c, /data-st-sel="sending\.quietFrom"/);
  // R3-5: the daily cap and quiet hours are kept in this browser only until they move to the server; U22: said once,
  // in plain words, under the group, never on each row
  assert.doesNotMatch(c, /In this browser only/);
  assert.equal((c.match(/class="st-q st-local"/g) || []).length, 1);
  assert.match(c, /<\/ul><p class="st-q st-local">No email hours and the daily limit are saved on this computer only, for now\.<\/p>/);
  // admin v2's switch keeps its hooks (saved in place by its client, then Undo)
  assert.match(c, /<li class="ax-row plain" data-tog="confirmations" data-ctx="setting" data-setting="n:confirmations">/);
  assert.match(c, /role="switch" class="ax-st-sw" data-sw="n:confirmations" data-key="sw-n:confirmations" aria-checked="(true|false)"/);
  // the full sheets stay one click away; the rarely used rows fold behind More; the mail sender lives in Services only
  assert.match(c, /<details class="st-more"><summary>More<\/summary>.*data-setting="n:teamNotices".*class="ax-rowlink pf-open" data-pf="voice"/s);
  assert.match(c, /class="st-link pf-open" data-pf="replies"/);
  assert.doesNotMatch(c, /href="#mail" data-view="mail"/);
  assert.match(stage(page('services', {}, vm({ mail: 'connected' }))), /href="#mail" data-view="mail"/, 'the diagram node opens the mail sender');
  const s = stage(html);
  assert.match(s, /Maithili at AI Safety India/);
  assert.match(s, /aditya-raj\.com\/meet/);
  assert.match(s, /Your application to Cohort 3 is in/);
  assert.match(s, /Maithili will get back to you/);
  assert.match(s, /class="pt-tag pt-tone" data-tone="#5A1A2A">Technical</, 'the track pill in the course colour');
  // the live site previews no made-up person: the merge fields show instead
  assert.match(s, /<span class="st-field">\{first name\}<\/span>/);
  assert.doesNotMatch(s, /Ananya/);
  // the sample previews a sample person
  assert.match(stage(page('emails', { sample: SAMPLE })), /Hello Ananya/);
});

test('Settings: the preview follows the settings (who signs, the booking link, confirmation off, a saved reply)', () => {
  const org = stage(page('emails', { voice: { ...VOICE_DEFAULT, mode: 'org' } }));
  assert.match(org, /<b>AI Safety India<\/b><small>to/);
  assert.match(org, /We will get back to you/);
  assert.match(org, /class="st-org"/, 'the organisation signs with its mark, never a face');
  assert.match(stage(page('emails', { voice: { ...VOICE_DEFAULT, booking: 'https://cal.example.org/m' } })), /cal\.example\.org\/m/);
  const off = vm();
  off.email.notif.confirmations = false;
  assert.match(stage(page('emails', {}, off)), /st-mail st-off[\s\S]*Not sent/);
  const reply = stage(page('emails', { msg: 'link', sample: SAMPLE }));
  assert.match(reply, /The link to apply/);
  assert.match(reply, /Hello Ananya, here is the link to apply/);
  // the quiet hours and the daily limit are said once, on the left (declutter review 25 Nov 2026)
  assert.doesNotMatch(stage(page('emails', { sending: { ...SENDING_DEFAULT, quietFrom: 21, quietTo: 8, dailyLimit: 350 } })), /form emails a day/);
});

test('Settings: Reminders are on the page with admin v2\'s hooks, and the right side draws the two weeks', () => {
  const html = page('reminders');
  const c = ctl(html);
  for (const re of [/data-sw="cs"/, /data-sw="na"/, /data-sw="cstart"/, /data-sw="test"/, /data-rem-step="afterDays"/, /data-rem-step="minGapDays"/, /class="pt-stp-in" id="st-r-after-n" role="spinbutton"/, /data-day="7"/, /data-hour="startHour"/, /data-hour="endHour"/]) assert.match(c, re);
  const s = stage(html);
  assert.match(s, /class="st-dot[^"]*" data-at="50"><em>7 days before/);
  assert.match(s, /Closing day/);
  assert.match(s, /Test mode: nothing is sent/);
});

test('Settings: Colours, Time, Team, Cohorts and Data', () => {
  const col = page('colours');
  assert.match(ctl(col), /data-st-colour="brand"/);
  assert.match(ctl(col), /data-st-colour="program" data-name="Governance" data-value="#123B3D"/);
  assert.match(ctl(col), /data-st-seg="docsTheme" data-v="cream" aria-checked="true"/);
  assert.match(stage(col), /st-paper st-cream/);
  assert.doesNotMatch(stage(page('colours', { docsTheme: 'white' })), /st-cream/);
  // the home zone: the kit menu in admin v2's zone form, never the browser's list
  const time = page('time');
  assert.match(ctl(time), /<form data-form="zone" novalidate>[\s\S]*class="pt-pick" id="st-zone" value="Asia\/Kolkata"[\s\S]*<input type="hidden" name="zone" value="Asia\/Kolkata" data-sel-for="st-zone">/);
  assert.match(stage(time), /Now, in the home zone/);
  assert.match(stage(time), /London/);
  // the team, as faces, never letters
  const team = page('team', { team: [{ uid: 'u1', name: 'Kavya Rao', role: 'admin', email: 'k@example.com' }] });
  assert.match(stage(team), /data-ctx="person"[^>]*>[\s\S]*Kavya Rao/);
  assert.match(ctl(team), /href="\/admin-v3\/team" data-ctx="row"/);
  // seats per track, the Applications slot, every cohort and New cohort
  const co = page('cohorts', { cohorts: [{ id: 'c3', name: 'Cohort 3', status: 'Planning', tracks: [] }] });
  assert.match(ctl(co), /data-st-step="seats\.Technical"/);
  assert.match(ctl(co), new RegExp(`id="${V.APPS_SLOT}"[\\s\\S]*href="/admin-v3/applications"`));
  assert.match(ctl(co), /href="#cohorts" data-view="cohorts"/);
  assert.match(ctl(co), /href="#cohort-new" data-view="cohort-new"/);
  assert.match(stage(co), /st-co st-co-on[\s\S]*Technical/);
  assert.doesNotMatch(stage(co), /\d+ seats/, 'the seats are said once, by the steppers (declutter review 25 Nov 2026)');
  const data = page('data');
  assert.match(ctl(data), /href="#emails" data-view="emails"/);
  assert.match(ctl(data), /href="#demo" data-view="demo"/);
  assert.match(stage(data), /asha@example\.org[\s\S]*neha@example\.org/);
});

test('Settings: Services shows the connection map; each service opens its sheet', () => {
  const html = page('services', {}, vm({ conn: 'google' }));
  const s = stage(html);
  assert.match(s, /class="st-map" role="group"/);
  for (const v of ['mail', 'c-calendar', 'c-slack', 'my-calendar']) assert.match(s, new RegExp(`class="st-node st-[lr]" data-ctx="service"[^>]*href="#${v}" data-view="${v}"`), v);
  assert.match(s, /<b>The Admin<\/b><small>\d of \d fine<\/small>/);
  const S = servicesOf(X({ vm: vm({ conn: 'none' }) }));
  assert.ok(S.right.find((x) => x.name === 'Slack').state !== 'ok');
  assert.doesNotMatch(mapHtml(X({ vm: vm() })), /14 events/, 'counts only in the sample');
  assert.match(mapHtml(X({ vm: vm(), sample: SAMPLE })), /14 events, 4 min ago/);
});

test('Settings: the sheets stay where admin v2 opens them, closed, with Done', () => {
  const html = page('emails');
  for (const v of ['mail', 'c-slack', 'c-calendar', 'c-app', 'emails', 'demo', 'my-calendar']) {
    assert.match(html, new RegExp(`<section class="st-view st-panel ax-sheet" data-v="${v}" role="dialog" aria-modal="true" aria-labelledby="[^"]+" hidden>`), v);
    assert.match(html, new RegExp(`data-view="main" data-key="done-${v}">Done</a>`), v);
  }
  assert.match(html, /<div class="st-main">/);
  assert.match(html, /class="st-scrim ax-sheet-scrim" href="#main" data-view="main"/);
  assert.equal(V.EXTRA_VIEWS.includes('cohorts'), true);
});

test('Settings: Connect sits in the service sheet when the app is set up and the service is not connected', () => {
  const html = page('services', {}, vm({ conn: 'google' }));
  assert.match(html, /data-conn="slack:start"/);
  assert.doesNotMatch(html, /data-conn="google:start"/, 'Google is connected, so it shows its state and opens its panel');
  assert.doesNotMatch(html, /admin-v2/, 'never a link into the old Admin');
  V.useExtras(() => X({ tile: 'services' }));
  const busy = V.renderSettings(vm({ conn: 'none' }), { connBusy: 'slack:start' });
  assert.match(busy, /data-conn="slack:start"[^>]*disabled aria-busy="true">Opening/);
  assert.doesNotMatch(page('services', {}, vm({ conn: 'noapp' })), /data-conn=/);
});

test('Settings: the mail sender says its state in words, on its node in the diagram (no second list)', () => {
  assert.match(stage(page('services', {}, vm({ mail: 'none' }))), /data-svc="Mail sender"[^>]*>[\s\S]*?st-need/);
  assert.match(stage(page('services', {}, vm({ mail: 'connected' }))), /data-svc="Mail sender" href="#mail" data-view="mail"/);
  assert.doesNotMatch(ctl(page('services', {}, vm({ mail: 'connected' }))), /Mail sender|Slack|Google Calendar/, 'the list that repeated the diagram is gone');
});

test('Settings: an operator sees no email part and cannot connect', () => {
  for (const t of ['emails', 'services', 'data']) {
    const html = page(t, {}, vm({ as: 'operator' }));
    assert.doesNotMatch(html, /Mail sender|data-sw=|data-conn=/, t);
  }
});

test('Settings: never a native select, option list, date or time field', () => {
  for (const t of V.TILE_IDS) {
    const html = page(t, { team: [], cohorts: [] });
    assert.doesNotMatch(html, /<select|<option|<datalist|type="date"|type="time"/, t);
  }
});

test('Settings: every value is escaped, and links stay inside the app', () => {
  const m = vm();
  m.zoneText = '<img src=x onerror=alert(1)>';
  m.email.remValue = '<b>x</b>';
  m.links = [{ title: 'Team', href: 'javascript:alert(1)' }];
  m.emails = ['<script>e</script>@x.org'];
  const bad = '<img src=x onerror=alert(2)>';
  const o = { voice: { ...VOICE_DEFAULT, name: bad, org: bad }, sending: { ...SENDING_DEFAULT, replyTo: bad }, replies: [{ id: 'r', title: bad, text: `${bad} {first name}` }], cohortName: bad, setup: { brand: '#9B1C2E', short: bad, programs: [{ name: bad, colour: '#5A1A2A' }] }, team: [{ uid: 'u', name: bad, email: bad, role: 'admin' }], cohorts: [{ id: 'c', name: bad, status: bad, tracks: [{ name: bad }] }], msg: 'r', sample: null };
  for (const t of V.TILE_IDS) {
    V.useExtras(() => X({ tile: t, ...o }));
    const html = V.renderSettings(m, { connErr: { service: 'slack', msg: '<script>x</script>' }, zoneList: [bad] });
    assert.doesNotMatch(html, /<img src=x|<b>x<\/b>|<script>/, t);
    assert.doesNotMatch(html, /javascript:/, t);
  }
  assert.equal(V.safeHref('//evil.example'), '#');
  assert.equal(V.safeHref('https://evil.example'), '#');
  assert.throws(() => V.useEscape((s) => s));
});

test('Settings: loading and error states', () => {
  assert.match(V.renderLoading(), /aria-busy="true"/);
  assert.match(V.renderError(), /data-retry/);
  assert.match(V.renderError('<i>x</i>'), /&lt;i&gt;/);
});

test('Settings: the client hook only adds, so admin v2 keeps its own drawing', async () => {
  const src = await import('node:fs').then((fs) => fs.readFileSync(new URL('../admin-v2/settings.client.js', import.meta.url), 'utf8'));
  assert.match(src, /views = V2/);
  assert.match(src, /root\.addEventListener\('st:redraw'/, 'the tiles ask admin v2 to draw again with st:redraw');
});

test('No em or en dashes in anything drawn', () => {
  let all = V.renderLoading() + V.renderError();
  for (const s of ['full', 'fresh', 'problem']) for (const t of V.TILE_IDS) all += page(t, { sample: SAMPLE, team: [], cohorts: [] }, vm({ state: s }));
  all += historyHtml({ list: sampleHistory(NOW), now: NOW, zone: 'Asia/Kolkata', live: true });
  assert.doesNotMatch(all, /[–—]/);
});

// ---------- What changed ----------

test('What changed: who, what, was and now, when, and Undo', () => {
  const list = sampleHistory(NOW);
  const html = historyHtml({ list, now: NOW, zone: 'Asia/Kolkata', me: 'mock-admin' });
  assert.equal((html.match(/class="st-h-it/g) || []).length, list.length);
  assert.match(html, /<b>Rohit Verma<\/b> changed <a class="st-h-what" href="#s-emails" data-st-go="emails">Replies go to<\/a>/);
  assert.match(html, /<b>You<\/b> changed/, 'my own changes say You');
  assert.match(html, /data-undo-change="h1"/);
  assert.match(html, /data-ctx="change" data-change="h2"/);
  assert.match(html, /<p class="st-h-wn"><span class="pt-tag pt-tone" data-tone="#2B58A2">Governance<\/span><span class="st-q" aria-label="changed to">to<\/span>/, 'a colour shows as the pill it was; was and now on one line');
  assert.doesNotMatch(html, /<div class="st-h-wn">/, 'no box round each change');
  assert.match(html, /Today, /);
  // a tile's own changes, and an undone change
  const only = historyHtml({ list: markUndone(list, 'h1'), now: NOW, tile: 'emails', labels: { emails: 'Emails' } });
  assert.match(only, /Only Emails/);
  assert.match(only, /<span class="st-h-done">Undone<\/span>/);
  assert.doesNotMatch(only, /Governance colour/);
  // the live note, and escaping
  assert.match(historyHtml({ list: [], live: true }), /Nothing changed yet\.[\s\S]*whole team's history/);
  const bad = addChange([], { key: 'k', label: '<script>x</script>', was: '<img src=x>', now: 'b', who: { uid: 'u', name: '<b>n</b>' } }, NOW);
  assert.doesNotMatch(historyHtml({ list: bad, now: NOW }), /<script>|<img src=x|<b>n<\/b>/);
});

test('What changed: changes in a row to one setting are one change; back to the start removes it', () => {
  const who = { uid: 'u1', name: 'Kavya' };
  let l = addChange([], { key: 'voice.booking', label: 'Booking link', was: 'a', now: 'b', who }, NOW);
  l = addChange(l, { key: 'voice.booking', label: 'Booking link', was: 'b', now: 'c', who }, NOW + 1000);
  assert.equal(l.length, 1);
  assert.deepEqual([l[0].was, l[0].now], ['a', 'c']);
  l = addChange(l, { key: 'voice.booking', label: 'Booking link', was: 'c', now: 'a', who }, NOW + 2000);
  assert.equal(l.length, 0, 'typing back to the old value is no change');
  l = addChange([], { key: 'x', was: '1', now: '2', who }, NOW);
  l = addChange(l, { key: 'x', was: '2', now: '3', who }, NOW + MERGE_MS + 1);
  assert.equal(l.length, 2, 'later, it is a new change');
  assert.equal(addChange([], { key: 'x', was: 'same', now: 'same', who }, NOW).length, 0);
  assert.equal(whenText(NOW - 864e5, NOW, 'UTC').startsWith('Yesterday, '), true);
  assert.match(whenText(NOW - 5 * 864e5, NOW, 'UTC'), /^[A-Z][a-z]{2} \d{1,2} [A-Z][a-z]{2}$/);
});

// ---------- the settings this page saves itself ----------

test('Tiles: each setting reads, writes and refuses a bad value, in one storage with the sheets', () => {
  const store = memoryStore();
  const s = { store, cohortId: 'c1' };
  assert.equal(readKey('voice.booking', s), VOICE_DEFAULT.booking);
  assert.equal(writeKey('voice.booking', 'javascript:alert(1)', s), 'The booking link must be a full https:// address.');
  assert.equal(writeKey('voice.booking', 'https://cal.example.org/m', s), '');
  assert.equal(readKey('voice.booking', s), 'https://cal.example.org/m');
  assert.equal(writeKey('voice.name', '   ', s), 'Give the persona a name.');
  assert.equal(writeKey('sending.replyTo', 'not an address', s), 'That reply address does not look right.');
  assert.equal(writeKey('sending.replyTo', 'hello@example.org', s), '');
  assert.equal(writeKey('sending.dailyLimit', 250, s), '');
  assert.equal(readKey('sending.dailyLimit', s), 250);
  assert.equal(writeKey('docsTheme', 'white', s), '');
  assert.equal(readKey('docsTheme', s), 'white');
  assert.equal(writeKey('program.Governance', '#1E2042', s), '');
  assert.equal(readKey('program.Governance', s), '#1E2042');
  assert.equal(writeKey('program.Governance', 'red', s), 'Pick a colour.');
  assert.equal(writeKey('seats.Technical', 0, s), 'Seats are a whole number from 1 to 500.');
  assert.equal(writeKey('seats.Technical', 24, s), '');
  assert.equal(readKey('seats.Technical', s), 24);
  assert.equal(readKey('seats.Technical', { store, cohortId: 'other' }), 20, 'seats are per cohort');
  assert.deepEqual(words('program.Governance', '#1E2042', s), { label: 'Governance colour', words: { text: 'Governance', tone: '#1E2042' } });
  assert.deepEqual(words('n:confirmations', false, s), { label: 'Confirmation email', words: 'Off' });
  assert.equal(words('sending.quietFrom', 7, s).words, '7:00 am');
});

test('Tiles: a link names a tile, a setting or the history; old links still land', () => {
  assert.deepEqual(tileFromHash('#s-emails:voice.booking'), { tile: 'emails', setting: 'voice.booking' });
  assert.deepEqual(tileFromHash('#s-services'), { tile: 'services', setting: '' });
  assert.deepEqual(tileFromHash('#s-history'), { tile: '', setting: '', history: true });
  assert.deepEqual(tileFromHash('#reminders'), { tile: 'reminders', setting: '' });
  assert.equal(tileFromHash('#s-%E0'), null, 'R3-2: a broken percent code is no tile, not a thrown error');
  assert.deepEqual(tileFromHash('#zone'), { tile: 'time', setting: '' });
  assert.deepEqual(tileFromHash('#connectors'), { tile: 'services', setting: '' });
  assert.equal(tileFromHash('#s-nope'), null);
  assert.deepEqual(tileFromHash('#mail'), { tile: 'services', setting: '' }, 'the mail sender sits on the Services map');
});

test('Tiles: every hash a page links to opens the tile that holds its row (first-run test: #demo opened Emails)', async () => {
  const { ACTIONS } = await import('../admin-v2/shell.js');
  const { GUIDE_STEPS } = await import('../admin-v2/guide.js');
  const want = { '#demo': 'data', '#emails': 'data', '#zone': 'time', '#my-calendar': 'time', '#connectors': 'services', '#more': 'services', '#mail': 'services', '#c-slack': 'services', '#c-calendar': 'services', '#c-app': 'services', '#reminders': 'reminders', '#cohorts': 'cohorts', '#cohort': 'cohorts', '#cohort-new': 'cohorts' };
  for (const [h, tile] of Object.entries(want)) assert.equal(tileFromHash(h)?.tile, tile, h);
  const linked = [...ACTIONS.filter((a) => a.page === 'settings').map((a) => a.hash), ...GUIDE_STEPS.filter((s) => s.page === 'settings').map((s) => s.hash)].filter(Boolean);
  for (const h of linked) assert.ok(tileFromHash(h)?.tile || tileFromHash(h)?.history, `${h} opens a tile`);
  // every sheet the page draws is a hash that lands on a tile
  for (const v of V.EXTRA_VIEWS) assert.ok(tileFromHash(`#${v}`)?.tile, v);
  assert.equal(tileFromHash('#constructor'), null, 'no inherited name is a tile');
});

test('Search finds the settings: each opens its tile', async () => {
  const { ACTIONS } = await import('../admin-v2/shell.js');
  const mine = ACTIONS.filter((a) => a.page === 'settings' && a.hash.startsWith('#s-'));
  assert.ok(mine.length >= 12);
  for (const a of mine) assert.ok(tileFromHash(a.hash), a.hash);
  assert.ok(mine.some((a) => a.hash === '#s-history'));
});

test('R3-3: a seat change the server refuses leaves What changed empty; a taken one is recorded once', async () => {
  const history = [];
  const rec = () => history.push('seats.technical');
  assert.equal(await recordAfter(Promise.reject(new Error('refused')), rec), false);
  assert.deepEqual(history, [], 'a rejecting pushSeats leaves the history empty');
  assert.equal(await recordAfter(Promise.resolve(), rec), true);
  assert.deepEqual(history, ['seats.technical']);
  assert.equal(await recordAfter(null, rec), true, 'no server save (the sample, a browser setting): recorded at once');
  assert.equal(history.length, 2);
});

test('the phone: a settings list (your card, three groups, What changed); a row pushes the tile with Back to Settings; the computer draws neither', () => {
  const desk = page('emails');
  assert.doesNotMatch(desk, /st-plist|st-phead|data-st-push/, 'the computer keeps the tiles');
  const list = page('emails', { phone: true, pushed: false, me: { uid: 'u1', name: 'Kavya Rao', role: 'admin' }, changesToday: 2 });
  assert.match(list, /class="ax-inner ax-st st-tiles st-ph"/);
  assert.match(list, /<h1 class="st-plt" id="ax-st-h"/, 'Settings is the large title');
  assert.match(list, /Settings<\/h1><p class="st-pq">Changes save as you make them\. A sheet saves with its button\.<\/p>/, 'the quiet line sits under the large title');
  assert.match(list, /class="st-pcard" href="\/account">.*<b>Kavya Rao<\/b><small>Owner, AI Safety India<\/small>/, 'the owner is named Owner, as everywhere else (U21)');
  assert.deepEqual([...list.matchAll(/class="st-psh">([^<]+)</g)].map((m) => m[1]), ['How it works', 'People and connections', 'Records']);
  for (const id of ['emails', 'time', 'colours', 'cohorts', 'team', 'services', 'data']) assert.match(list, new RegExp(`data-st-push="${id}"`), id);
  assert.match(list, /data-st-hist="1"[^>]*>.*What changed<\/span><span class="st-pe">2 today/);
  const pushed = page('time', { phone: true, pushed: true, me: { uid: 'u1', name: 'Kavya Rao', role: 'admin' } });
  assert.match(pushed, /st-ph st-pushed/);
  assert.match(pushed, /data-st-back="1".*<span>Settings<\/span>.*<h1 class="st-ptitle" tabindex="-1">Time<\/h1>/s);
  assert.doesNotMatch(pushed, /data-st-push=/);
  assert.match(page('emails', { phone: true, me: { name: '<b>' } }), /<b>&lt;b&gt;<\/b>/, 'the name is escaped');
});


// ---------- Emails on a phone (owner approved 25 Nov 2026: mockups/m27-phone-declutter/emails.html) ----------
test('Settings on a phone, Emails: the email first, then four rows that open sheets; the timing is in Reminders', () => {
  const html = pagePhone('emails');
  const work = html.slice(html.indexOf('id="st-work"'));
  const mail = work.indexOf('class="st-mail');
  const rows = work.indexOf('data-st-esheet="sign"');
  assert.ok(mail > 0 && rows > mail, 'the email comes before the rows');
  const labels = [...work.matchAll(/class="st-prow st-erow[^"]*"[^>]*><span class="st-pl">([^<]+)<\/span>/g)].map((m) => m[1]);
  assert.deepEqual(labels, ['Signs as', 'Booking link', 'Replies go to', 'Saved replies']);
  assert.equal((work.match(/data-st-esheet=/g) || []).length, 3, 'three rows open a sheet');
  assert.match(work, /class="st-prow st-erow pf-open" data-pf="replies"/, 'Saved replies opens the full editor');
  assert.doesNotMatch(work, /data-st-sel="sending\.quiet|data-st-step="sending\.dailyLimit"|data-st-in=/, 'no hours, stepper or fields on the screen');
  assert.match(work, /No email hours and the daily limit are in Reminders\./);
  assert.doesNotMatch(work, /click one to see it/, 'no desktop words');
  // Reminders on a phone carries them, with the one note
  const rem = pagePhone('reminders');
  assert.match(rem, /<h3 class="st-psh">Form emails<\/h3>/);
  assert.match(rem, /data-st-sel="sending\.quietFrom"/);
  assert.match(rem, /data-st-step="sending\.dailyLimit"/);
  assert.equal((rem.match(/class="st-q st-local"/g) || []).length, 1);
  // a computer never draws the phone screen, nor the timing in Reminders
  assert.doesNotMatch(page('emails'), /data-st-esheet/);
  assert.doesNotMatch(page('reminders'), /sending\.quietFrom/);
});

test('Settings on a phone, Emails: the sheets (Signs as with three choices and the name, or one field), escaped', () => {
  const D = { voice: { mode: 'persona', name: 'Maithili', ownName: '<b>x</b>', org: 'AI Safety India', booking: 'https://example.org/meet' }, sending: { replyTo: 'hello@example.org' } };
  const sign = V.emailSheetHtml('sign', D);
  assert.equal((sign.match(/role="radio" data-st-seg="voice\.mode"/g) || []).length, 3);
  assert.match(sign, /data-v="persona" aria-checked="true"><span class="st-pl"><b>Maithili<\/b>/);
  assert.match(sign, /data-st-in="voice\.name"/, 'the persona name shows only when the persona is chosen');
  assert.match(sign, /&lt;b&gt;x&lt;\/b&gt;/);
  assert.match(V.emailSheetHtml('sign', { voice: { ...D.voice, mode: 'own' } }), /data-st-in="voice\.ownName"/);
  assert.doesNotMatch(V.emailSheetHtml('sign', { voice: { ...D.voice, mode: 'org' } }), /data-st-in=/);
  assert.match(V.emailSheetHtml('book', D), /data-st-in="voice\.booking" value="https:\/\/example\.org\/meet"/);
  assert.match(V.emailSheetHtml('reply', D), /data-st-in="sending\.replyTo" value="hello@example\.org"/);
  assert.equal(V.signsAs({ mode: 'org', org: 'AISI' }), 'AISI');
  assert.doesNotMatch(sign + V.emailSheetHtml('book', D), /[–—]/);
});

test('Settings, U20 and U23: the hours take their room; the email preview is not a card in a grey box', () => {
  const css = readFileSync(new URL('./settings.css', import.meta.url), 'utf8');
  assert.match(css, /\.ax-st \.ax-end:has\(> \.ax-st-hours\) \{ max-width: none; flex: none; \}/);
  assert.match(css, /\.st-stage:has\(> \.st-mail\) \{ padding: 0; background: none; \}/);
});
