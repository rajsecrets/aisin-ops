// Admin Settings (task G18, calm settings pass): the HTML of the page from settings.logic.js's view model. Pure string
// building; every value goes through esc() (src/static/esc.js, passed in with useEscape, as today.view.js does).
// Styles: calm.css (the shared calm pieces) and settings.css.
//
// Layout (mockups/cohort-admin/apple-pass-2 DESIGN-LAWS.md; Apple Settings: rows with their value, the form one tap
// away in a sheet):
//   Settings     the title, one search field that filters the rows (every row carries its words in data-find),
//                then grouped lists of rows, a plain label and its value in gray; a one tap value (a switch) sits
//                on the row itself, anything with several parts opens a panel:
//                Recent         the settings changed lately in this browser, moved here from their group (2.12)
//                Organisation   Home zone, Team emails for test mode, Connected services, Team
//                Email          Mail sender, Reminders, Confirmation emails (switch), Form notices (switch)
//                Cohort         Tracks, Rules, Windows, Automations, Test mode and dry runs (each opens Cohort setup),
//                               Demo data (an admin on the test site only)
//   the panel    a right side panel on a desktop, a sheet from the bottom on a phone, over the list:
//                #zone          the zone field and its one filled Save; saved in place, then Undo (settings.client.js)
//                #emails        the addresses and their one filled Save
//                #more          Connected services: each service with its status word (also #connectors from Today)
//                #c-<id>        one service, from #more: the account, the last check, the owner steps (Back returns);
//                               Google Calendar and Slack also Connect, Send a test invite, Disconnect (2.13,
//                               settings-connect.view.js)
//                #c-app         App credentials, from #more, the owner only (settings-connect.view.js)
//                #demo          Demo data (an admin on the test site only): Load demo data, or Remove with a confirm
//                #mail          Mail sender, #reminders  Reminders (settings-email.view.js)
// The panels are drawn together with the list and the page shows one (renderSettings(vm, ui) with ui.view).

import { NOTIF_ROWS, rowMatches } from './settings-email.js';
import { mailSheet, notifRow, remindersSheet } from './settings-email.view.js';
import { selectHtml } from '../ui/select.js';
import { appRowValue, appSheet, connectActs, connectFacts } from './settings-connect.view.js';

let esc = null;
export function useEscape(fn) {
  if (typeof fn !== 'function' || fn(`<"&'>`) !== '&lt;&quot;&amp;&#39;&gt;') throw new TypeError('useEscape needs esc() from src/static/esc.js');
  esc = fn;
}
const need = () => {
  if (!esc) throw new Error('settings.view.js: call useEscape(esc) first');
};

// Lucide shapes (ISC licence, https://lucide.dev): chevron-right, chevron-left
const svg = (d, cls) =>
  `<svg class="${cls}" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${d}</svg>`;
const CHEV = svg('<path d="m9 18 6-6-6-6"/>', 'cm-chev');
const LEFT = svg('<path d="m15 18-6-6 6-6"/>', 'st-i');

export const VIEWS = Object.freeze(['main', 'more', 'zone', 'emails', 'demo', 'mail', 'reminders']);
const TONE = { ok: 'ok', warn: 'warn', red: 'bad', plain: 'plain' };
const word = (c) => `<span class="cm-word ${TONE[c.tone] || 'plain'}">${esc(c.text)}</span>`;
const val = (t) => `<span class="cm-val">${esc(t)}</span>`;
const row = ({ attrs = '', title, value = '' }) =>
  `<li><a class="cm-row" ${attrs}><span class="cm-rb"><span class="cm-tx"><span class="cm-tt">${esc(title)}</span></span>${value}${CHEV}</span></a></li>`;
const hashRow = (view, o) => row({ ...o, attrs: `href="#${esc(view)}" data-view="${esc(view)}" aria-haspopup="dialog"` });
const shown = (ui, v) => ((ui.view || 'main') === v ? '' : ' hidden');
const cap = (id, text) => `<h2 class="st-cap" id="${id}">${esc(text)}</h2>`;
const shortZone = (vm) => (vm.zone ? vm.zoneText.split(',')[0] : 'Not set');
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const conView = (id) => `c-${id}`;

// the panel's bar: Back (to Connected services) on the left, Done on the right
const bar = (backTo = null) =>
  `<div class="st-pbar">${backTo ? `<a class="cm-btn plain st-back" href="#more" data-view="more">${LEFT}Connected services</a>` : '<span></span>'}<a class="cm-btn plain st-done" href="#" data-view="main">Done</a></div>`;

function servicesValue(vm) {
  const bad = vm.connectors.filter((c) => c.status === 'problem').length;
  const needed = vm.connectors.filter((c) => c.status === 'needed').length;
  if (bad) return word({ tone: 'warn', text: 'Needs a look' });
  if (needed) return word({ tone: 'red', text: `${needed} needed` });
  return val(`${vm.connectors.filter((c) => c.status === 'connected').length} connected`);
}

// ---------- the main list ----------

const SEARCH = svg('<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>', 'st-i');
// what search finds for each row besides its title and value (law 7: every setting by its words)
const FIND = {
  zone: 'time zone timezone area city dates',
  emails: 'test mode addresses recipients team',
  more: 'connectors google calendar meet email slack phone notifications push owner steps account',
  team: 'operators powers invite people roles',
  demo: 'test site sample load remove cohort',
  mail: 'email smtp hostinger mailbox password from name host port reply-to send test email sender',
  reminders: 'email daily cap not applied closing soon test mode window hours gap started',
  test: 'dry runs test mode cohort emails',
};
const li = (q) => (key, find, inner) => `<li data-key="${esc(key)}" data-find="${esc(find)}"${rowMatches(find, q) ? '' : ' hidden'}>${inner}</li>`;
const rowIn = (o) => `<a class="cm-row" ${o.attrs}><span class="cm-rb"><span class="cm-tx"><span class="cm-tt">${esc(o.title)}</span></span>${o.value || ''}${CHEV}</span></a>`;
const hashIn = (view, o) => rowIn({ ...o, attrs: `href="#${esc(view)}" data-view="${esc(view)}" aria-haspopup="dialog"` });
const findOf = (key, title, valueText = '') => `${title} ${valueText} ${FIND[key] || ''}`.trim();

/** Every row of the main list, in its home group: [{ key, group, html }] (html is the whole li). */
export function mainRows(vm, ui = {}) {
  const L = li(ui.q);
  const out = [];
  const add = (group, key, title, valueText, inner) => out.push({ key, group, html: L(key, findOf(key, title, valueText), inner) });
  const team = vm.links.find((l) => l.title === 'Team');
  const test = vm.links.find((l) => l.title === 'Test mode and dry runs');
  const zoneV = shortZone(vm);
  add('org', 'zone', 'Home zone', zoneV, hashIn('zone', { title: 'Home zone', value: val(zoneV) }));
  const mailsV = vm.emails.length ? plural(vm.emails.length, 'address', 'addresses') : 'None';
  add('org', 'emails', 'Team emails for test mode', mailsV, hashIn('emails', { title: 'Team emails for test mode', value: val(mailsV) }));
  add('org', 'more', 'Connected services', '', hashIn('more', { title: 'Connected services', value: servicesValue(vm) }));
  if (team) add('org', 'team', team.title, '', rowIn({ attrs: `href="${esc(team.href)}"`, title: team.title }));
  const em = vm.email;
  if (em) {
    const mv = em.mailValue;
    add('email', 'mail', 'Mail sender', mv.text, hashIn('mail', { title: 'Mail sender', value: mv.tone ? word(mv) : `<span class="cm-val st-acc">${esc(mv.text)}</span>` }));
    add('email', 'reminders', 'Reminders', em.remValue, hashIn('reminders', { title: 'Reminders', value: val(em.remValue) }));
    const dis = !vm.can.org;
    for (const r of NOTIF_ROWS) add('email', r.key, r.title, `${r.line} instant ${em.notif[r.key] ? 'on' : 'off'}`, notifRow(esc, em, r, dis));
  }
  for (const a of vm.areas || []) add('cohort', `area-${a.title.toLowerCase()}`, a.title, a.text, rowIn({ attrs: `href="${esc(a.href)}"`, title: a.title }));
  if (test) add('cohort', 'test', test.title, '', rowIn({ attrs: `href="${esc(test.href)}"`, title: test.title }));
  // Demo data (the test site only) closes the Cohort group: it loads a made-up Demo cohort
  if (vm.demo) add(vm.areas?.length || test ? 'cohort' : 'org', 'demo', 'Demo data', vm.demo.value, hashIn('demo', { title: 'Demo data', value: val(vm.demo.value) }));
  return out;
}

const GROUPS = [
  ['recent', 'Recent'],
  ['org', 'Organisation'],
  ['email', 'Email'],
  ['cohort', 'Cohort'],
];

function mainView(vm, ui) {
  const rows = mainRows(vm, ui);
  // Recent: the settings changed lately in this browser, taken out of their home group (nothing repeats)
  const recent = (ui.recent || []).filter((k) => rows.some((r) => r.key === k));
  for (const r of rows) if (recent.includes(r.key)) r.group = 'recent';
  const byRecent = (list) => (list[0]?.group === 'recent' ? recent.map((k) => list.find((r) => r.key === k)) : list);
  const q = String(ui.q || '');
  const sections = GROUPS.map(([g, label]) => {
    const mine = byRecent(rows.filter((r) => r.group === g));
    if (!mine.length) return '';
    const any = mine.some((r) => !/^<li[^>]* hidden>/.test(r.html));
    return `<section class="cm-sec st-sec" data-group="${g}" aria-labelledby="st-${g}-h"${any ? '' : ' hidden'}>${cap(`st-${g}-h`, label)}<ul class="cm-group st-list">${mine.map((r) => r.html).join('')}</ul></section>`;
  }).join('');
  const none = !rows.some((r) => !/^<li[^>]* hidden>/.test(r.html));
  return `<section class="st-view st-main" data-v="main" aria-label="Settings"${ui.view && ui.view !== 'main' ? ' inert' : ''}>
  <h1>Settings</h1>
  <label class="cm-search st-find">${SEARCH}<span class="cm-vh">Search settings</span><input type="search" id="st-q" placeholder="Search" autocomplete="off" spellcheck="false" enterkeyhint="search" value="${esc(q)}" aria-controls="st-rows"></label>
  <div id="st-rows">${sections}</div>
  <p class="cm-empty st-none" role="status"${none ? '' : ' hidden'}>${none ? `No setting matches ${esc(q)}.` : ''}</p>
</section>`;
}

// ---------- Connected services (one tap away) ----------

function moreView(vm, ui) {
  const cons = vm.connectors.map((c) => hashRow(conView(c.id), { title: c.name, value: word(c.chip) }));
  // the owner's one time app setup, after the services (2.13)
  if (vm.connect?.owner) cons.push(hashRow('c-app', { title: 'App credentials', value: val(appRowValue(vm.connect)) }));
  return `<section class="st-view st-panel" data-v="more" role="dialog" aria-modal="true" aria-labelledby="st-more-h"${shown(ui, 'more')}>
  ${bar()}
  <div class="st-pb"><h2 class="st-ph" id="st-more-h" tabindex="-1">Connected services</h2>
  <p class="cm-lead">${esc(vm.neededText)}. Google Workspace, Firebase and Luma are already in use; session docs are our own.</p>
  <ul class="cm-group st-list">${cons.join('')}</ul>
  ${vm.can.connectors ? '' : '<p class="cm-foot st-note">Only an admin connects or disconnects accounts.</p>'}</div>
</section>`;
}

// ---------- the two org forms ----------

function zoneView(vm, ui) {
  const ro = vm.can.org ? '' : ' disabled';
  const err = ui.zoneError ? `<p class="st-err" id="st-zone-e" role="alert">${esc(ui.zoneError)}</p>` : '';
  return `<section class="st-view st-panel" data-v="zone" role="dialog" aria-modal="true" aria-labelledby="st-zone-t"${shown(ui, 'zone')}>
  ${bar()}
  <div class="st-pb"><h2 class="st-ph" id="st-zone-t" tabindex="-1">Home zone</h2>
  <p class="cm-lead" id="st-zone-h">${esc(vm.zoneHint)}</p>
  <form class="st-form" data-form="zone" novalidate>
    <ul class="cm-group"><li class="cm-row"><span class="cm-rb"><span class="cm-tx"><span class="cm-tt">Now</span></span><span class="cm-val st-now">${esc(vm.zoneText)}</span></span></li></ul>
    <label class="cm-field"><span>New zone, as Area/City</span>
      ${selectHtml({ id: 'st-zone', name: 'zone', value: ui.zoneDraft ?? vm.zone ?? '', placeholder: 'Choose a zone', options: (ui.zoneList || []).map((z) => [z, z]), custom: { label: 'Other zone...', placeholder: 'Area/City' }, describedBy: `st-zone-h${ui.zoneError ? ' st-zone-e' : ''}`, invalid: !!ui.zoneError, disabled: !!ro })}
    </label>
    ${err}
    ${vm.can.org ? `<div class="cm-acts"><button type="submit" data-key="saveZone" class="cm-btn fill"${ui.busy === 'zone' ? ' disabled' : ''}>${ui.busy === 'zone' ? 'Saving' : 'Save'}</button></div>` : '<p class="cm-foot st-note">Only an admin changes the organisation settings. You can see them here.</p>'}
  </form></div>
</section>`;
}

function emailsView(vm, ui) {
  const ro = vm.can.org ? '' : ' disabled';
  const err = ui.emailsError ? `<p class="st-err" id="st-mail-e" role="alert">${esc(ui.emailsError)}</p>` : '';
  return `<section class="st-view st-panel" data-v="emails" role="dialog" aria-modal="true" aria-labelledby="st-mail-t"${shown(ui, 'emails')}>
  ${bar()}
  <div class="st-pb"><h2 class="st-ph" id="st-mail-t" tabindex="-1">Team emails for test mode</h2>
  <p class="cm-lead" id="st-mail-h">${esc(vm.emailsHint)} One address a line.</p>
  <form class="st-form" data-form="emails" novalidate>
    <label class="cm-field"><span class="cm-vh">Team addresses for test mode</span>
      <textarea id="st-mail" name="emails" rows="5" spellcheck="false" autocomplete="off" aria-describedby="st-mail-h${ui.emailsError ? ' st-mail-e' : ''}"${ui.emailsError ? ' aria-invalid="true"' : ''}${ro}>${esc(ui.emailsDraft ?? vm.emailsText)}</textarea>
    </label>
    ${err}
    ${vm.can.org ? `<div class="cm-acts"><button type="submit" data-key="saveEmails" class="cm-btn fill"${ui.busy === 'emails' ? ' disabled' : ''}>${ui.busy === 'emails' ? 'Saving' : 'Save addresses'}</button></div>` : '<p class="cm-foot st-note">Only an admin changes the organisation settings. You can see them here.</p>'}
  </form></div>
</section>`;
}

// ---------- demo data (the test site only) ----------

function demoView(vm, ui) {
  const d = vm.demo;
  if (!d) return '';
  const busy = ui.busy === 'demo';
  const err = ui.demoError ? `<p class="st-err" id="st-demo-e" role="alert">${esc(ui.demoError)}</p>` : '';
  let acts;
  if (!d.loaded) acts = `<button type="button" data-demo="load" class="cm-btn fill"${busy ? ' disabled' : ''}>${busy ? 'Loading' : 'Load demo data'}</button>`;
  else if (ui.demoConfirm)
    acts = `<p class="st-ask" id="st-demo-q">Remove all demo data? This cannot be undone.</p><button type="button" data-demo="clear" class="cm-btn fill" aria-describedby="st-demo-q"${busy ? ' disabled' : ''}>${busy ? 'Removing' : 'Remove'}</button><button type="button" data-demo="cancel" class="cm-btn plain"${busy ? ' disabled' : ''}>Cancel</button>`;
  else acts = '<button type="button" data-demo="ask" class="cm-btn fill">Remove demo data</button>';
  return `<section class="st-view st-panel" data-v="demo" role="dialog" aria-modal="true" aria-labelledby="st-demo-t"${shown(ui, 'demo')}>
  ${bar()}
  <div class="st-pb"><h2 class="st-ph" id="st-demo-t" tabindex="-1">Demo data</h2>
  <p class="cm-lead">${esc(d.text)}</p>
  <ul class="cm-group"><li class="cm-row"><span class="cm-rb"><span class="cm-tx"><span class="cm-tt">Now</span></span><span class="cm-val">${esc(d.value)}</span></span></li></ul>
  ${err}
  <div class="cm-acts">${acts}</div></div>
</section>`;
}

// ---------- one service ----------

function connectorView(c, vm, ui) {
  const v = conView(c.id);
  const status = `<li class="cm-row"><span class="cm-rb"><span class="cm-tx"><span class="cm-tt">Status</span></span>${word(c.chip)}</span></li>`;
  // Google Calendar and Slack with Connect (2.13): the account or workspace, when it was connected, and the actions
  const facts = c.connect ? status + connectFacts(esc, c.connect, vm.when) : [
    status,
    c.account ? `<li class="cm-row"><span class="cm-rb"><span class="cm-tx"><span class="cm-tt">Account</span></span><span class="cm-val st-acc">${esc(c.account)}</span></span></li>` : '',
    c.checked ? `<li class="cm-row"><span class="cm-rb"><span class="cm-tx"><span class="cm-tt">Last check</span></span><span class="cm-val st-acc">${esc(c.checked.replace(/^Checked /, ''))}</span></span></li>` : '',
  ].join('');
  const steps = vm.can.connectors
    ? `<details class="st-steps"${c.open ? ' open' : ''}><summary class="cm-row"><span class="cm-rb"><span class="cm-tx"><span class="cm-tt">Owner steps</span></span>${CHEV}</span></summary><ol>${c.steps
        .map((s) => `<li>${esc(s.text)}${s.code ? ` <code>${esc(s.code)}</code>` : ''}</li>`)
        .join('')}</ol></details>`
    : '';
  return `<section class="st-view st-panel" data-v="${esc(v)}" role="dialog" aria-modal="true" aria-labelledby="st-${esc(v)}-h"${shown(ui, v)}>
  ${bar('more')}
  <div class="st-pb"><h2 class="st-ph" id="st-${esc(v)}-h" tabindex="-1">${esc(c.name)}</h2>
  <p class="cm-lead">${esc(c.what)}</p>
  ${c.note ? `<p class="cm-foot st-warn">${esc(c.note)}</p>` : ''}
  <ul class="cm-group">${facts}</ul>
  ${c.connect ? connectActs(esc, c.connect, ui) : ''}
  ${steps ? `<div class="cm-group st-stepg">${steps}</div>` : ''}</div>
</section>`;
}

const helpers = (vm) => ({ esc, bar, shown, cap, word, val, fmt: vm.when, zoneAbbr: vm.zoneShort });

/** The whole screen. ui: { view: main | zone | emails | more | demo | c-<id>, zoneDraft, emailsDraft, zoneError, emailsError, demoError, demoConfirm, busy, zoneList } */
export function renderSettings(vm, ui = {}) {
  need();
  const open = ui.view && ui.view !== 'main';
  return `<div class="cm-pg st-pg">
${mainView(vm, ui)}
<a class="st-scrim" href="#" data-view="main" tabindex="-1" aria-hidden="true"${open ? '' : ' hidden'}></a>
${moreView(vm, ui)}
${zoneView(vm, ui)}
${emailsView(vm, ui)}
${demoView(vm, ui)}
${vm.email ? mailSheet(vm.email, ui, helpers(vm)) : ''}
${vm.email ? remindersSheet(vm.email, ui, helpers(vm), !vm.can.org) : ''}
${vm.connectors.map((c) => connectorView(c, vm, ui)).join('\n')}
${vm.connect ? appSheet(vm.connect, ui, helpers(vm)) : ''}
</div>`;
}

export function renderLoading() {
  return '<div class="cm-pg st-pg" aria-busy="true"><section class="st-view"><h1>Settings</h1><p class="cm-lead" role="status">Loading the settings</p><div class="cm-sec"><div class="cm-group st-skel"></div></div></section></div>';
}

export function renderError(text = 'The settings did not load. Check the connection and try again.') {
  need();
  return `<div class="cm-pg st-pg"><section class="st-view"><h1>Settings</h1><div class="cm-empty cm-sec" role="alert"><p class="st-errp">${esc(text)}</p><button type="button" class="cm-btn fill" data-retry>Try again</button></div></section></div>`;
}
