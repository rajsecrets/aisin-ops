// Admin Settings (G18): node --test src/astro/admin-v2/settings.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { esc } from '../../static/esc.js';
import * as S from './settings.logic.js';
import { renderError, renderLoading, renderSettings, useEscape } from './settings.view.js';
import { mockSettings } from './settings.mock.js';
import * as E from './settings-email.js';

useEscape(esc);
const NOW = Date.UTC(2027, 0, 5, 10, 0);
const owner = { uid: 'a', role: 'admin', allCohorts: true };
const operator = { uid: 'o', role: 'operator' };

test('connector status: words and objects, required ones Needed, optional ones Optional, failures Needs a look', () => {
  const org = { connectors: { calendar: { status: 'connected' }, email: 'error', slack: true } };
  assert.equal(S.connectorStatus(org, 'calendar'), 'connected');
  assert.equal(S.connectorStatus(org, 'email'), 'problem');
  assert.equal(S.connectorStatus(org, 'slack'), 'connected');
  assert.equal(S.connectorStatus(org, 'push'), 'optional');
  assert.equal(S.connectorStatus({}, 'calendar'), 'needed');
  assert.equal(S.connectorStatus(null, 'email'), 'needed');
  assert.deepEqual(S.CONNECTOR_IDS, ['calendar', 'email', 'slack', 'push']);
  for (const c of S.CONNECTORS) assert.ok(c.steps.length >= 3, c.id);
});

test('team addresses: cleaned, deduplicated, bad ones named, at most 20; the request uses the org op', () => {
  const r = S.parseEmails(' Asha@Example.org\nneha@example.org, asha@example.org; x@y');
  assert.deepEqual(r.emails, ['asha@example.org', 'neha@example.org']);
  assert.deepEqual(r.bad, ['x@y']);
  assert.match(r.problems[0], /Not an email address: x@y/);
  assert.match(S.parseEmails(Array.from({ length: 21 }, (_, i) => `a${i}@example.org`).join(' ')).problems[0], /At most 20/);
  assert.deepEqual(S.teamEmailsRequest('a@example.org', ['a@example.org']), { same: true, emails: ['a@example.org'] });
  const q = S.teamEmailsRequest('b@example.org');
  assert.deepEqual(q.data, { op: 'orgSettings', patch: { testTeamEmails: ['b@example.org'] }, reason: 'Test mode team addresses changed' });
  assert.ok(S.teamEmailsRequest('nope').problem);
});

test('home zone: a real zone name; the request is cohortSetup op homeZone (admin-api.js)', () => {
  assert.equal(S.zoneProblem(''), 'Choose the home zone.');
  assert.match(S.zoneProblem('India'), /not a time zone/);
  assert.equal(S.zoneProblem('Europe/London'), null);
  assert.deepEqual(S.zoneRequest('Europe/London', 'Europe/London'), { same: true });
  assert.deepEqual(S.zoneRequest('Europe/London', null).data, { op: 'homeZone', homeZone: 'Europe/London', reason: 'Home time zone set to Europe/London' });
  assert.match(S.zoneRequest('Europe/London', 'Asia/Dubai').data.reason, /from Asia\/Dubai to Europe\/London/);
  assert.equal(S.zoneLabel(null, NOW), 'Not set yet');
  assert.match(S.zoneLabel('Europe/London', NOW), /^GMT, Europe\/London$/);
});

test('who (LOGIC 4.1): org and connectors admin only; Team for admin or inviteOperators; cohort links by power', () => {
  assert.deepEqual(S.abilities(owner), { see: true, org: true, connectors: true, team: true, cohortSettings: true });
  assert.deepEqual(S.abilities(operator, ['automations']), { see: true, org: false, connectors: false, team: false, cohortSettings: true });
  assert.equal(S.abilities(operator, ['inviteOperators']).team, true);
  assert.equal(S.abilities(null).see, false);
  assert.equal(S.abilities({ role: 'participant' }).see, false);
});

test('view model: the full sample, a fresh org and a failing calendar', () => {
  const full = S.buildSettings({ ...mockSettings({ now: NOW }), now: NOW });
  assert.match(full.zoneText, /Asia\/Kolkata/);
  assert.deepEqual(full.emails, ['asha@example.org', 'neha@example.org']);
  assert.deepEqual(full.connectors.map((c) => c.status), ['connected', 'connected', 'optional', 'optional']);
  assert.equal(full.neededText, 'Everything needed is connected');
  assert.deepEqual(full.links.map((l) => l.title), ['Team', 'Cohort settings', 'Test mode and dry runs']);
  assert.equal(full.links[0].href, '/admin-v2/team');
  assert.match(full.connectors[0].checked, /^Connected /); // 2.13: the stored connection's date
  assert.match(full.connectors[1].checked, /^Checked /);

  const fresh = S.buildSettings({ ...mockSettings({ state: 'fresh', now: NOW }), now: NOW });
  assert.equal(fresh.zone, null);
  assert.equal(fresh.neededText, '2 connectors need you');
  assert.ok(fresh.connectors[0].open && fresh.connectors[1].open && !fresh.connectors[2].open);
  assert.match(fresh.emailsHint, /No address yet/);

  const bad = S.buildSettings({ ...mockSettings({ state: 'problem', now: NOW }), now: NOW });
  assert.equal(bad.connectors[0].status, 'problem');
  assert.match(bad.connectors[0].note, /expired/);
  assert.equal(bad.neededText, '1 connector needs you');

  const op = S.buildSettings({ ...mockSettings({ as: 'operator', now: NOW }), now: NOW });
  assert.equal(op.can.org, false);
  assert.ok(op.connectors.every((c) => !c.open));
  assert.deepEqual(op.links.map((l) => l.title), ['Cohort settings', 'Test mode and dry runs']);
});

test('render: owner sees forms and owner steps; operator sees read only notes and no steps; values escaped', () => {
  const html = renderSettings(S.buildSettings({ ...mockSettings({ state: 'fresh', now: NOW }), now: NOW }), { zoneList: ['Europe/London'] });
  assert.match(html, /<h1>Settings<\/h1>/);
  assert.match(html, /Owner steps/);
  assert.match(html, /<details class="st-steps" open>/);
  assert.match(html, /MAIL_KEY/);
  assert.match(html, /Save addresses/);
  assert.match(html, /&quot;value&quot;:&quot;Europe\/London&quot;/);
  assert.equal((html.match(/<h1/g) || []).length, 1);

  const op = renderSettings(S.buildSettings({ ...mockSettings({ as: 'operator', now: NOW }), now: NOW }));
  assert.doesNotMatch(op, /Owner steps/);
  assert.doesNotMatch(op, /Save addresses/);
  assert.match(op, /Only an admin connects or disconnects accounts/);
  assert.match(op, /<textarea[^>]* disabled>/);

  const evil = S.buildSettings({ org: { homeZone: 'Europe/London', connectors: { calendar: { status: 'connected', account: '<img src=x onerror=alert(1)>' } } }, me: owner, now: NOW });
  const out = renderSettings(evil, { zoneError: '<b>' });
  assert.doesNotMatch(out, /<img src=x/);
  assert.match(out, /&lt;img src=x/);
  assert.match(out, /aria-invalid="true"/);
  assert.match(renderLoading(), /aria-busy="true"/);
  assert.match(renderError(), /data-retry/);
});

test('demo data: an admin off the live site only; Not loaded or Loaded, N people; load, ask, then remove', () => {
  const st = { available: true, loaded: false, people: 0 };
  assert.equal(S.demoState(st, { admin: true, host: 'test.aisafetyindia.org' }).value, 'Not loaded');
  assert.equal(S.demoState({ available: true, loaded: true, people: 54 }, { admin: true, host: 'localhost' }).value, 'Loaded, 54 people');
  for (const host of ['aisafetyindia.org', 'www.aisafetyindia.org', 'aisafetyindia.com', 'AISAFETYINDIA.ORG']) assert.equal(S.demoState(st, { admin: true, host }), null, host);
  assert.equal(S.demoState(st, { admin: false, host: 'localhost' }), null);
  assert.equal(S.demoState({ available: false }, { admin: true, host: 'localhost' }), null);
  assert.equal(S.demoState(null, { admin: true, host: 'localhost' }), null);

  const vm = (demo, host = 'test.aisafetyindia.org', as = 'owner') => S.buildSettings({ ...mockSettings({ now: NOW, as, demo }), now: NOW, host });
  const off = renderSettings(vm('0'), { view: 'demo' });
  assert.match(off, /Demo data<\/span><\/span><span class="cm-val">Not loaded/);
  assert.match(off, /data-demo="load" class="cm-btn fill">Load demo data/);
  assert.match(off, /no email, Slack or calendar call/);
  assert.doesNotMatch(off, /Remove demo data/);
  const on = renderSettings(vm('1'), { view: 'demo' });
  assert.match(on, /Loaded, 54 people/);
  assert.match(on, /data-demo="ask" class="cm-btn fill">Remove demo data/);
  assert.doesNotMatch(on, /data-demo="clear"/);
  const ask = renderSettings(vm('1'), { view: 'demo', demoConfirm: true, demoError: '<b>no</b>' });
  assert.match(ask, /Remove all demo data\?/);
  assert.match(ask, /data-demo="clear"/);
  assert.match(ask, /data-demo="cancel" class="cm-btn plain">Cancel/);
  assert.match(ask, /&lt;b&gt;no/);
  assert.match(renderSettings(vm('1'), { view: 'demo', demoConfirm: true, busy: 'demo' }), />Removing</);
  // never on the live site, never for an operator
  assert.doesNotMatch(renderSettings(vm('1', 'aisafetyindia.org')), /Demo data/);
  assert.doesNotMatch(renderSettings(vm('1', 'localhost', 'operator')), /Demo data/);
});

test('no em or en dash, no hard-coded date, zone or cohort id in the settings files', () => {
  const dir = fileURLToPath(new URL('.', import.meta.url));
  for (const f of ['settings.logic.js', 'settings.view.js', 'settings.client.js', 'settings.css', 'settings.astro', 'settings-email.js', 'settings-email.view.js', 'settings-live.js', 'settings-connect.js', 'settings-connect.view.js']) {
    const text = readFileSync(dir + f, 'utf8');
    assert.doesNotMatch(text, /[—–]/, f);
    assert.doesNotMatch(text, /\b20\d\d-\d\d-\d\d\b/, f);
    assert.doesNotMatch(text, /Asia\/Kolkata|cohort-\d/, f);
  }
  assert.doesNotMatch(readFileSync(dir + 'settings.mock.js', 'utf8'), /[—–]/);
});

// ---------- 2.12: the mail sender, reminders, instant emails, search and Recent ----------

const full = (o = {}) => S.buildSettings({ ...mockSettings({ now: NOW, ...o }), now: NOW, host: 'localhost' });

test('mail sender: the old rules (address, write only password, host, port, reply-to)', () => {
  const m = E.normMail({ state: 'connected', user: 'Team@Example.org', host: 'smtp.hostinger.com', port: 465, passwordSaved: true });
  const f = E.mailForm(m);
  assert.equal(f.password, '');
  assert.equal(E.mailCheck(m, f), null);
  assert.equal(E.mailDirty(m, f), false);
  // a new address, host or port needs the password again
  assert.equal(E.pwNeeded(m, { ...f, user: 'new@example.org' }), true);
  assert.equal(E.pwNeeded(m, { ...f, port: 587 }), true);
  assert.equal(E.pwNeeded(m, { ...f, fromName: 'Other' }), false);
  assert.equal(E.mailCheck(m, { ...f, user: 'new@example.org' }).msg, E.MAIL_PW_AGAIN);
  assert.equal(E.mailCheck(m, { ...f, user: 'nope' }).field, 'user');
  assert.equal(E.mailCheck(E.normMail(null), { ...E.mailForm(E.normMail(null)), user: 'a@example.org' }).msg, 'Enter the password for this mailbox.');
  for (const h of ['127.0.0.1', 'mail.local', 'localhost', 'smtp.internal']) assert.equal(E.mailCheck(m, { ...f, host: h, password: 'x' }).field, 'host', h);
  assert.equal(E.mailCheck(m, { ...f, port: 25, password: 'x' }).field, 'port');
  assert.equal(E.mailCheck(m, { ...f, replyTo: 'bad' }).advanced, true);
  // the request: lower case, the password only when typed
  assert.deepEqual(E.mailRequest({ ...f, user: ' A@B.org ', fromName: ' ' }), { user: 'a@b.org', fromName: 'AI Safety India', host: 'smtp.hostinger.com', port: 465, replyTo: '' });
  assert.equal(E.mailRequest({ ...f, password: 'pw' }).password, 'pw');
  assert.equal(E.mailError({ code: 'functions/permission-denied' }), E.MAIL_RO);
  assert.deepEqual(E.mailValue(m), { text: 'Connected as team@example.org' });
  assert.equal(E.mailValue(E.normMail({ state: 'error' })).text, 'Needs a look');
  assert.equal(E.mailValue(E.normMail(null)).text, 'Not connected');
});

test('reminders: the plan.js defaults and clamps; changes, problems and the row value', () => {
  const none = E.normRem(null);
  assert.equal(none.exists, false);
  assert.equal(E.remValue(none), 'Off');
  const r = E.normRem({ notApplied: { enabled: true, afterDays: 99 }, closingSoon: { enabled: true, daysBefore: [0, 7, 7, -3] }, minGapDays: 'x' });
  assert.equal(r.notApplied.afterDays, 60);
  assert.deepEqual(r.closingSoon.daysBefore, [7, 0]);
  assert.equal(r.minGapDays, 3);
  assert.equal(r.testMode, true);
  assert.equal(E.remValue(r), 'Test mode, daily cap 200');
  assert.equal(E.remValue(E.remChange(r, { sw: 'test', on: false })), 'On, daily cap 200');
  assert.equal(E.remChange(r, { step: 'minGapDays', by: 1 }).minGapDays, 4);
  assert.equal(E.remChange(E.remChange(r, { step: 'afterDays', by: -1 }), { step: 'afterDays', by: 1 }).notApplied.afterDays, 14);
  assert.deepEqual(E.remChange(r, { day: 3 }).closingSoon.daysBefore, [7, 3, 0]);
  const noDays = E.remChange(E.remChange(r, { day: 7 }), { day: 0 });
  assert.match(E.remProblems(noDays).days, /at least one day/);
  assert.match(E.remProblems(E.remChange(r, { hour: 'startHour', value: 20 })).window, /start must be before/);
  assert.equal(r.window.tz, undefined, 'no zone is written when none was stored');
  assert.deepEqual(Object.keys(E.remRecord(r)).sort(), ['closingSoon', 'minGapDays', 'notApplied', 'testMode', 'window']);
  assert.match(E.remNote(r), /^notApplied \{/);
  assert.deepEqual(E.normNotif(null), { confirmations: true, teamNotices: true });
  assert.deepEqual(E.normNotif({ teamNotices: false }), { confirmations: true, teamNotices: false });
});

test('search and Recent: every word must match; recent keys newest first, at most 3, within 14 days', () => {
  assert.equal(E.rowMatches('Mail sender smtp password', ''), true);
  assert.equal(E.rowMatches('Mail sender smtp password', 'SMTP pass'), true);
  assert.equal(E.rowMatches('Mail sender smtp password', 'smtp zone'), false);
  const day = 864e5;
  let list = [];
  for (const [k, ago] of [['zone', 20], ['mail', 3], ['reminders', 1], ['emails', 2], ['demo', 5]]) list = E.noteRecent(list, k, NOW - ago * day);
  assert.deepEqual(E.recentKeys(list, NOW), ['reminders', 'emails', 'mail']);
  assert.deepEqual(E.recentKeys(E.noteRecent(list, 'zone', NOW), NOW), ['zone', 'reminders', 'emails']);
  assert.deepEqual(E.recentKeys('junk', NOW), []);
});

test('render: Email rows with their values and switches; search filters; Recent moves rows, never repeats them', () => {
  const html = renderSettings(full());
  assert.match(html, /<input type="search" id="st-q"/);
  assert.match(html, /Mail sender<\/span><\/span><span class="cm-val st-acc">Connected as team@example\.org/);
  assert.match(html, /Reminders<\/span><\/span><span class="cm-val">Test mode, daily cap 200/);
  assert.match(html, /data-sw="n:confirmations" data-key="sw-n:confirmations" aria-checked="true"/);
  assert.match(html, /data-sw="n:teamNotices" data-key="sw-n:teamNotices" aria-checked="false"/);
  assert.equal((html.match(/data-group=/g) || []).length, 3);
  assert.doesNotMatch(html, /class="cm-lead">The organisation/);
  assert.match(html, /id="st-org-h">Organisation</);

  const q = renderSettings(full(), { q: 'smtp' });
  assert.match(q, /<li data-key="mail" data-find="[^"]*">/);
  assert.match(q, /<li data-key="zone" data-find="[^"]*" hidden>/);
  assert.match(q, /data-group="cohort"[^>]* hidden>/);
  assert.match(renderSettings(full(), { q: 'zzzz' }), /No setting matches zzzz\./);

  const rec = renderSettings(full(), { recent: ['reminders', 'zone', 'gone'] });
  assert.match(rec, /data-group="recent"[^>]*><h2 class="st-cap" id="st-recent-h">Recent<\/h2><ul class="cm-group st-list"><li data-key="reminders"[^>]*>.*?<\/li><li data-key="zone"/s);
  assert.equal((rec.match(/<li data-key="reminders"/g) || []).length, 1);
  assert.ok(rec.indexOf('data-group="recent"') < rec.indexOf('data-group="org"'));

  // an operator sees no Email group; an admin who is not the owner reads the mail sender only
  const op = renderSettings(full({ as: 'operator' }));
  assert.doesNotMatch(op, /Mail sender|data-v="mail"|data-v="reminders"/);
  const adm = renderSettings(full({ as: 'admin' }), { view: 'mail' });
  assert.match(adm, /Only the owner can change the mail sender/);
  assert.doesNotMatch(adm, /Send test email/);
  assert.match(adm, /id="st-mf-user"[^>]* disabled/);
});

test('mail sheet: password write only, Change and Keep, Advanced, one filled button, the test button', () => {
  const vm = full();
  const ui = { view: 'mail', mailForm: { ...E.mailForm(vm.email.mail), password: 'secret-typed' }, mailCanSave: false };
  const html = renderSettings(vm, ui);
  assert.doesNotMatch(html, /secret-typed/);
  assert.match(html, /Password<\/span><\/span><span class="cm-val">Saved<\/span><button type="button" class="cm-btn plain st-inl" data-mail="change"/);
  assert.match(html, /data-mail="test"[^>]*>Send test email/);
  assert.match(html, /A test goes to asha@example\.org\./);
  const sheet = html.slice(html.indexOf('data-v="mail"'), html.indexOf('data-v="reminders"'));
  assert.equal((sheet.match(/cm-btn fill/g) || []).length, 1);
  assert.match(sheet, /<button type="submit" class="cm-btn fill" data-key="mail-save" disabled>/);
  const pw = renderSettings(vm, { ...ui, mailPw: true, mailForm: { ...ui.mailForm, user: 'x@example.org' }, mailErr: { field: 'password', msg: E.MAIL_PW_AGAIN }, mailAdv: true });
  assert.match(pw, /<input id="st-mf-password" data-mf="password" type="password" autocomplete="new-password"[^>]*aria-invalid="true"/);
  assert.doesNotMatch(pw, /id="st-mf-password"[^>]*value=/);
  assert.doesNotMatch(pw, /Keep the saved password/); // the address changed: the saved one cannot go with it
  assert.match(pw, /<details class="st-adv" open>/);
  const err = renderSettings(full({ mail: 'error' }), { view: 'mail' });
  assert.match(err, /Hostinger did not accept/);
  const none = renderSettings(full({ mail: 'none' }), { view: 'mail' });
  assert.match(none, /Until a mailbox is connected nothing is sent/);
  assert.match(none, /data-mail="test"[^>]* disabled/);
  assert.match(renderSettings(full({ mail: 'none' })), /Not connected/);
});

test('reminders sheet: three groups, switches, steppers at their limits, the days, the cap, the mail warning', () => {
  const html = renderSettings(full(), { view: 'reminders' });
  const sheet = html.slice(html.indexOf('data-v="reminders"'), html.indexOf('data-v="c-calendar"'));
  assert.match(sheet, /data-sw="na"[^>]*aria-checked="true"/);
  assert.match(sheet, /data-day="7" data-key="day-7" aria-pressed="true"/);
  assert.match(sheet, /data-day="3" data-key="day-3" aria-pressed="false"/);
  assert.match(sheet, /At most 200 reminders a day/);
  assert.equal((sheet.match(/class="cm-group"/g) || []).length, 3);
  assert.doesNotMatch(sheet, /cm-btn fill/);
  const off = renderSettings(full({ rem: 'off', mail: 'none' }), { view: 'reminders' });
  assert.match(off, /Nothing goes out until the mail sender is connected/);
  assert.match(off, /data-stp="afterDays" data-d="-1"[^>]* disabled/);
  assert.match(renderSettings(full({ rem: 'off' })), /Reminders<\/span><\/span><span class="cm-val">Off/);
  assert.match(renderSettings(full({ as: 'admin' }), { view: 'reminders' }), /Changes save as you make them/); // any admin (firestore.rules)
});

// ---------- 2.13: Connected services with a Connect button ----------

import * as C from './settings-connect.js';

const withConn = (conn, as = 'owner') => S.buildSettings({ ...mockSettings({ now: NOW, conn, as }), now: NOW, host: 'localhost' });
const panel = (html, v) => html.slice(html.indexOf(`data-v="${v}"`), html.indexOf('</section>', html.indexOf(`data-v="${v}"`)));
const fills = (html) => (html.match(/class="cm-btn fill"/g) || []).length;

test('connect: status and account come from the stored connection; operators see none of it', () => {
  const g = withConn('google');
  assert.equal(g.connectors[0].status, 'connected');
  assert.equal(g.connectors[0].account, 'cohorts@example.org');
  assert.equal(g.connectors[2].status, 'optional');
  const both = withConn('both');
  assert.equal(both.connectors[2].status, 'connected');
  assert.equal(both.connectors[2].connect.account, 'AISIN Cohorts');
  assert.equal(C.connectedText(both.connectors[2].connect), 'Connected to AISIN Cohorts');
  assert.equal(withConn('none').connectors[0].status, 'needed');
  assert.equal(withConn('problem').connectors[0].status, 'problem');
  const op = withConn('both', 'operator');
  assert.equal(op.connect, null);
  assert.ok(op.connectors.every((c) => !c.connect));
  // without the callable's answer, the org record decides as before
  const old = S.buildSettings({ org: { connectors: { calendar: 'connected' } }, me: owner, now: NOW });
  assert.equal(old.connectors[0].status, 'connected');
  assert.equal(old.connectors[0].connect, null);
});

test('connect panels: one filled button, Connect when not connected, test and Disconnect when connected, ask first', () => {
  let html = renderSettings(withConn('none'), { view: 'c-calendar' });
  let p = panel(html, 'c-calendar');
  assert.match(p, /data-conn="google:start"[^>]*>Connect Google Calendar</);
  assert.equal(fills(p), 1);
  assert.match(panel(html, 'c-slack'), />Add to Slack</);
  html = renderSettings(withConn('google'), { view: 'c-calendar' });
  p = panel(html, 'c-calendar');
  assert.match(p, /cohorts@example\.org/);
  assert.match(p, /data-conn="google:test"[^>]*>Send a test invite to me</);
  assert.match(p, /data-conn="google:ask"[^>]*>Disconnect</);
  assert.equal(fills(p), 0);
  p = panel(renderSettings(withConn('google'), { view: 'c-calendar', connConfirm: 'google' }), 'c-calendar');
  assert.match(p, /Disconnect Google Calendar\?/);
  assert.match(p, /data-conn="google:disconnect"/);
  assert.match(p, /data-conn="google:cancel"/);
  assert.equal(fills(p), 1);
  p = panel(renderSettings(withConn('problem'), { view: 'c-calendar' }), 'c-calendar');
  assert.match(p, />Connect again</);
  assert.match(p, /expired or was removed/);
  // no app saved yet: the owner gets a row to App credentials, another admin a line, nobody a Connect button
  p = panel(renderSettings(withConn('noapp'), {}), 'c-calendar');
  assert.match(p, /href="#c-app"/);
  assert.doesNotMatch(p, /data-conn="google:start"/);
  p = panel(renderSettings(withConn('noapp', 'admin'), {}), 'c-calendar');
  assert.match(p, /The owner sets up the Google app once/);
  assert.doesNotMatch(p, /#c-app/);
  // an operator sees no Connect at all
  assert.doesNotMatch(renderSettings(withConn('none', 'operator'), {}), /data-conn=/);
  // a busy button says so and every button waits
  p = panel(renderSettings(withConn('google'), { connBusy: 'google:test' }), 'c-calendar');
  assert.match(p, /aria-busy="true"[^>]*>Sending</);
});

test('App credentials: the owner only, secrets write only, the redirect addresses shown, checked before sending', () => {
  const html = renderSettings(withConn('google'), { view: 'c-app' });
  assert.match(panel(html, 'more'), /href="#c-app"[^>]*>.*App credentials.*2 of 2 saved/);
  const p = panel(html, 'c-app');
  assert.match(p, /connectGoogleCallback/);
  assert.match(p, /connectSlackCallback/);
  assert.match(p, /id="st-ap-googleSecret"[^>]*type="password"/);
  assert.doesNotMatch(p, /id="st-ap-googleSecret"[^>]*value=/);
  assert.equal(fills(p), 1);
  assert.doesNotMatch(renderSettings(withConn('google', 'admin'), {}), /data-v="c-app"/);
  const cn = C.normConnect(mockSettings({ now: NOW, conn: 'noapp' }).connect);
  assert.deepEqual(C.appRequests(cn, { googleId: '', slackId: '' }), { same: true });
  assert.equal(C.appRequests(cn, { googleId: 'nope' }).problem.field, 'googleId');
  assert.equal(C.appRequests(cn, { googleId: '123456789012-abcdefghijklmnop.apps.googleusercontent.com' }).problem.field, 'googleSecret');
  assert.deepEqual(C.appRequests(cn, { slackId: '1234567890.1234567890', slackSecret: 'abcdefgh123' }).requests, [{ service: 'slack', clientId: '1234567890.1234567890', clientSecret: 'abcdefgh123' }]);
  const saved = C.normConnect(mockSettings({ now: NOW, conn: 'both' }).connect);
  assert.deepEqual(C.appRequests(saved, C.appForm(saved)), { same: true });
});

test('connect: the return words, the address cleaned, only the two provider pages, errors in plain words', () => {
  assert.deepEqual(C.connectReturn('?mock=1&connect=google&result=ok'), { service: 'google', ok: true, view: 'c-calendar', text: 'Google Calendar is connected.' });
  assert.match(C.connectReturn('?connect=slack&result=expired').text, /10 minutes/);
  assert.match(C.connectReturn('?connect=slack&result=<b>').text, /did not finish/);
  assert.equal(C.connectReturn('?connect=evil&result=ok'), null);
  assert.equal(C.withoutReturn('?mock=1&connect=google&result=ok'), '?mock=1');
  assert.equal(C.withoutReturn('?connect=google&result=ok'), '');
  assert.ok(C.PROVIDER_URL.test('https://accounts.google.com/o/oauth2/v2/auth?client_id=x'));
  assert.ok(C.PROVIDER_URL.test('https://slack.com/oauth/v2/authorize?client_id=x'));
  assert.ok(!C.PROVIDER_URL.test('https://accounts.google.com.evil.example/o/oauth2/v2/auth?x'));
  assert.ok(!C.PROVIDER_URL.test('javascript:alert(1)'));
  assert.match(C.connectError({ code: 'functions/not-found' }), /next server update/);
  assert.equal(C.connectError({ code: 'functions/failed-precondition', message: 'Connect Google Calendar first.' }), 'Connect Google Calendar first.');
  // nothing secret in the model, and escaped on the page
  const evil = S.buildSettings({ org: {}, me: owner, now: NOW, connect: { owner: true, google: { connected: true, account: '<img src=x>' }, slack: { connected: false }, apps: {} } });
  assert.doesNotMatch(renderSettings(evil, {}), /<img src=x>/);
});
