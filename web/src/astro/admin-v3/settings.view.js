// The new Admin (v3), Settings, "Seen as it arrives" (owner approved 25 Nov 2026: "1 plus 3's history",
// mockups/m24-settings v1, with variation 3's history and variation 2's connection map). Pure string building; every
// value goes through esc() (src/static/esc.js, passed in with useEscape); links go through safeHref.
//
// The question this screen answers: "what will people get, and how do I change it?"
//
// The page, as drawn:
//   a row of tiles on top    Emails, Reminders, Colours, Time, Team, Cohorts, Services, Data: each a small real
//                            preview and a one-line state (settings.stage.js TILES); one is chosen
//   the chosen tile's controls on the left, and on the right the thing people get (settings.stage.js stageHtml),
//   which follows each key as you type (settings.tiles.client.js redraws only the right side while you type)
//   What changed             the history, in the kit's side panel, opened from the toolbar (settings.history.js)
//
// Data, saves and taps are admin v2's: settings.logic.js builds the view model and admin-v2/settings.client.js runs
// the page, calling this module through its views option. The hooks that client wires to are kept:
//   .st-main, .st-panel[data-v], .st-scrim, h2.st-ph, a[data-view="main"]   the page, the sheets, Done
//   data-sw="n:confirmations" | "n:teamNotices" (role="switch")            saved in place, then Undo
//   data-form="mail" + data-mf, data-mail, #st-mf-*                        the mail sender (the owner only)
//   data-sw="na|cs|cstart|test", data-stp + data-d, data-day, data-hour    reminders, saved as you change them
//   data-form="zone" + #st-zone (name="zone"), data-form="emails" + #st-mail   the two org forms
//   data-conn="google:start|test|ask|disconnect|cancel" (and slack:)       Connected services
//   data-form="app" + data-ap, #st-ap-*                                    App credentials (the owner only)
//   data-demo="load|ask|clear|cancel"                                      Sample data (the test site only)
//   data-retry                                                             Try again after an error
// The settings this page saves itself (who signs, the booking link, form emails, colours, seats, the Docs page) carry
// data-st-in, data-st-seg, data-st-step, data-st-sel and data-st-colour (settings.tiles.client.js); the full sheets
// for them stay one click away (.pf-open, settings.prefs.client.js). Nothing here links to the old Admin.

import { CLOSING_DAYS, MAIL_FN, MAIL_RO, NOTIF_ROWS, PORTS, REMINDER_DAILY_CAP, STEP, pwNeeded } from '../admin-v2/settings-email.js';
import { allowed } from '../admin-v2/inbox.kit.js';
import { selectHtml } from '../ui/select.js';
import { stepperHtml } from '../ui/stepper.js';
import { TILE_IDS, phoneHeadHtml, phoneListHtml, stageHtml, tileHtml, tilesFor, trackPill } from './settings.stage.js';

let esc = null;
export function useEscape(fn) {
  if (typeof fn !== 'function' || fn(`<"&'>`) !== '&lt;&quot;&amp;&#39;&gt;') throw new TypeError('useEscape needs esc() from src/static/esc.js');
  esc = fn;
}
const need = () => {
  if (!esc) throw new Error('admin-v3/settings.view.js: call useEscape(esc) first');
};

// The rest of what the tiles show (who signs, form emails, colours, seats, the team, the chosen tile): settings.tiles
// .client.js hands it in with useExtras, so admin v2's client keeps calling renderSettings(vm, ui) as before.
let extras = () => ({});
export function useExtras(fn) {
  extras = typeof fn === 'function' ? fn : () => ({});
}

// links only ever go to a page of this app: a path starting with one "/" (never "//", a scheme or javascript:)
export const safeHref = (href) => (/^\/(?![/\\])/.test(String(href || '')) ? String(href) : '#');

export const APPLICATIONS = '/admin-v3/applications';
export const PAGES = Object.freeze({ team: '/admin-v3/team', orgs: '/admin-v3/orgs', analytics: '/admin-v3/analytics', setup: '/admin-v3/setup' });
// the cohort sheets (settings.cohorts.view.js): the admin v2 client lets the hash open these too
export const EXTRA_VIEWS = Object.freeze(['cohorts', 'cohort', 'cohort-new', 'my-calendar']);
export { TILE_IDS };

const P = {
  chev: '<path d="M9 5l7 7-7 7" stroke-width="2.4"/>',
  back: '<path d="M15 5l-7 7 7 7" stroke-width="2.4"/>',
  minus: '<path d="M5 12h14"/>',
  plus: '<path d="M5 12h14M12 5v14"/>',
};
const ic = (k) => `<svg class="ax-ic" viewBox="0 0 24 24" aria-hidden="true" focusable="false">${P[k]}</svg>`;
const chev = `<span class="ax-st-chev">${ic('chev')}</span>`;
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

// a status in words: only what needs you gets the crimson dot (warn); fine and plain are quiet words
const state = (tone, text) => `<span class="ax-st-state ${tone === 'warn' || tone === 'red' ? 'warn' : tone === 'ok' ? 'ok' : 'plain'}">${esc(text)}</span>`;
const quiet = (text) => `<span>${esc(text)}</span>`;
const title = (b, p = '', id = '') => `<div><b${id ? ` id="${esc(id)}"` : ''}>${esc(b)}</b>${p ? `<p>${esc(p)}</p>` : ''}</div>`;
const linkRow = (href, inner, end = '') => `<li class="ax-row plain"><a class="ax-rowlink" href="${esc(safeHref(href))}" data-ctx="row">${inner}<span class="ax-end">${end}${chev}</span></a></li>`;
/** A row that opens a sheet of this page (the hash). Shared with settings.cohorts.view.js. */
export const sheetRow = (view, inner, end = '') =>
  `<li class="ax-row plain"><a class="ax-rowlink" href="#${esc(view)}" data-view="${esc(view)}" aria-haspopup="dialog">${inner}<span class="ax-end">${end}${chev}</span></a></li>`;
const fact = (label, endHtml, line = '') => `<li class="ax-row plain">${title(label, line)}<span class="ax-end">${endHtml}</span></li>`;
const shown = (ui, v) => ((ui.view || 'main') === v ? '' : ' hidden');
const btn = (label, attrs = '', main = false) => `<button type="button" class="p-button${main ? ' p-button-primary' : ''} ax-st-btn" ${attrs}>${esc(label)}</button>`;

/**
 * A sheet over the page. back: { view, label } for a sheet opened from another sheet. Shared with
 * settings.cohorts.view.js. body is markup already built here (escaped where it was made).
 */
export function sheet(ui, view, id, heading, body, { back = null, lead = '' } = {}) {
  need();
  const left = back ? `<a class="ax-sheet-back" href="#${esc(back.view)}" data-view="${esc(back.view)}">${ic('back')}${esc(back.label)}</a>` : '<span></span>';
  return `<section class="st-view st-panel ax-sheet" data-v="${esc(view)}" role="dialog" aria-modal="true" aria-labelledby="${esc(id)}"${shown(ui, view)}>
<div class="ax-sheet-bar">${left}<a class="p-button ax-st-btn" href="#main" data-view="main" data-key="done-${esc(view)}">Done</a></div>
<h2 class="st-ph" id="${esc(id)}" tabindex="-1">${esc(heading)}</h2>
${lead ? `<p class="ax-sheet-lead">${esc(lead)}</p>` : ''}
${body}
</section>`;
}

// a switch on its row, as in System Settings (the v2 client toggles it: data-sw, aria-checked)
export const switchHtml = (key, on, labelId, dis = false) =>
  `<button type="button" role="switch" class="ax-st-sw" data-sw="${esc(key)}" data-key="sw-${esc(key)}" aria-checked="${on ? 'true' : 'false'}" aria-labelledby="${esc(labelId)}"${dis ? ' disabled' : ''}><span></span></button>`;
const switchRow = (id, label, key, on, dis, line = '', tog = '') =>
  `<li class="ax-row plain${dis ? ' ax-st-dim' : ''}"${tog ? ` data-tog="${esc(tog)}"` : ''} data-ctx="setting" data-setting="${esc(tog ? `n:${tog}` : `rem.${key}`)}">${title(label, line, id)}<span class="ax-end">${switchHtml(key, on, id, dis)}</span></li>`;

// ---------- the controls on the left ----------

// The Applications switch ("Applications for Cohort 3", applications.switch.*) is mounted into this slot by
// settings.astro once the frame knows the chosen cohort. Until then, and with no cohort, the slot keeps a link to
// Applications. It sits in the Cohorts tile; the slot's id is the hook settings.astro looks for after each draw.
export const APPS_SLOT = 'ax-st-apps-slot';
// A row that opens another page is drawn only for someone who may open that page (the same powers as the sidebar).
// Before the frame has said who the person is (and in the node tests) every row shows.
const opens = (powers, admin = false) => {
  const sh = globalThis.aisinShell;
  return !sh?.me || (allowed(sh, powers) && (!admin || sh.me.role === 'admin'));
};

const what = (text) => `<p class="st-what">${esc(text)}</p>`;
const grp = (rows, label = '') => {
  const r = rows.filter(Boolean);
  return r.length ? `<ul class="ax-group st-grp"${label ? ` aria-label="${esc(label)}"` : ''}>${r.join('')}</ul>` : '';
};
/** One quiet note under the settings kept in this browser only, not yet on the server (R3-5; UI-ISSUES U22: said once,
 * in plain words, never repeated on each row). */
export const LOCAL_ONLY = 'No email hours and the daily limit are saved on this computer only, for now.';
const ctlRow = (id, label, ctl, line = '', dim = false, key = '') =>
  `<li class="ax-row plain${dim ? ' ax-st-dim' : ''}"${key ? ` data-ctx="setting" data-setting="${esc(key)}"` : ''}>${title(label, line, id)}<span class="ax-end">${ctl}</span></li>`;
// a text field on its own row: the quiet label above it (a field people type into keeps the preview in step)
const fieldRow = (id, label, key, value, attrs = '', err = '') =>
  `<li class="ax-row plain st-fr" data-ctx="setting" data-setting="${esc(key)}"><label for="${esc(id)}">${esc(label)}</label><input class="st-in" id="${esc(id)}" data-st-in="${esc(key)}" value="${esc(value ?? '')}" autocomplete="off"${err ? ` aria-invalid="true" aria-describedby="${esc(id)}-e"` : ''}${attrs}>${err ? `<p class="ax-st-err" id="${esc(id)}-e" role="alert">${esc(err)}</p>` : ''}</li>`;
const seg = (key, labelId, opts, cur, dis = false) =>
  `<span class="st-seg" role="radiogroup" aria-labelledby="${esc(labelId)}">${opts
    .map(([v, l]) => `<button type="button" role="radio" data-st-seg="${esc(key)}" data-v="${esc(v)}" aria-checked="${v === cur ? 'true' : 'false'}" tabindex="${v === cur ? '0' : '-1'}"${dis ? ' disabled' : ''}>${esc(l)}</button>`)
    .join('')}</span>`;
// a number with minus and plus that can also be typed (the kit stepper, ui/stepper.js)
const stepHtml = (key, v, labelId, { min, max, by = 1, unit = '' }, dis = false) =>
  stepperHtml({ id: `${labelId}-n`, value: v, min, max, step: by, unit, labelledBy: labelId, disabled: dis, data: { stStep: key } });
const h12 = (h) => `${h % 24 % 12 || 12}:00 ${h % 24 < 12 ? 'am' : 'pm'}`; // one time format: 7:00 pm
const hours = () => Array.from({ length: 24 }, (_, h) => [String(h), h12(h)]);
const pfRow = (key, label, line) =>
  `<li class="ax-row plain"><button type="button" class="ax-rowlink pf-open" data-pf="${esc(key)}" data-ctx="setting" data-setting="${esc(`pf:${key}`)}" aria-haspopup="dialog">${title(label, line)}<span class="ax-end">${chev}</span></button></li>`;

// R3-5: no email hours and the daily limit live in this browser until the sending function reads them from the server;
// one quiet note under their group says so (U22). On a phone they sit in Reminders, with the other timing.
function sendingRows(s) {
  const quietHours = `<span class="ax-st-hours">${selectHtml({ id: 'st-s-qf', label: 'No email from', value: String(s.quietFrom ?? 22), data: { stSel: 'sending.quietFrom' }, options: hours() })}<span>to</span>${selectHtml({ id: 'st-s-qt', label: 'No email until', value: String(s.quietTo ?? 7), data: { stSel: 'sending.quietTo' }, options: hours() })}</span>`;
  return [
    ctlRow('st-s-q', 'No email', quietHours, '', false, 'sending.quiet'),
    ctlRow('st-s-lim', 'Form emails a day, at most', stepHtml('sending.dailyLimit', s.dailyLimit ?? 200, 'st-s-lim', { min: 50, max: 2000, by: 50 }), '', false, 'sending.dailyLimit'),
  ];
}
const localNote = () => `<p class="st-q st-local">${esc(LOCAL_ONLY)}</p>`;

function emailsCtl(vm, D) {
  const v = D.voice || {};
  const s = D.sending || {};
  const em = vm.email;
  const errs = D.errs || {};
  const draft = (k, x) => D.drafts?.[k] ?? x;
  const signs = ctlRow('st-v-mode-l', 'Signs as', seg('voice.mode', 'st-v-mode-l', [['persona', v.name || 'A persona'], ['own', v.ownName || 'My name'], ['org', v.org || 'Organisation']], v.mode), '', false, 'voice.mode');
  const nameRow =
    v.mode === 'persona'
      ? fieldRow('st-v-name', 'Persona name', 'voice.name', draft('voice.name', v.name), ' maxlength="40"', errs['voice.name'])
      : v.mode === 'own'
        ? fieldRow('st-v-own', 'My name', 'voice.ownName', draft('voice.ownName', v.ownName), ' maxlength="60"', errs['voice.ownName'])
        : '';
  const rows = [
    signs,
    nameRow,
    fieldRow('st-v-book', 'Booking link in emails', 'voice.booking', draft('voice.booking', v.booking), ' inputmode="url" spellcheck="false" autocapitalize="off" maxlength="500"', errs['voice.booking']),
    fieldRow('st-s-reply', 'Replies go to', 'sending.replyTo', draft('sending.replyTo', s.replyTo), ' type="email" inputmode="email" spellcheck="false" maxlength="254" placeholder="The sending address"', errs['sending.replyTo']),
    ...sendingRows(s),
  ];
  // the rarely used rows fold behind a quiet More (declutter review 25 Nov 2026); the mail sender lives in Services
  const notif = (r) => switchRow(`ax-st-n-${r.key}`, r.key === 'teamNotices' ? 'Form notices to the team' : 'Confirmation email', `n:${r.key}`, em.notif[r.key], !vm.can.org, r.key === 'teamNotices' ? 'A short line when a form arrives' : '', r.key);
  if (em) for (const r of NOTIF_ROWS) if (r.key !== 'teamNotices') rows.push(notif(r));
  const rare = grp([...(em ? NOTIF_ROWS.filter((r) => r.key === 'teamNotices').map(notif) : []), pfRow('voice', 'Who signs, in full', 'Gender, organisation and your own name'), pfRow('sending', 'Form emails, in full', 'The sender name for automations')]);
  const more = rare ? `<details class="st-more"><summary>More</summary>${rare}</details>` : '';
  const replies = (D.replies || [])
    .map((r) => `<button type="button" class="st-chip" data-st-msg="${esc(r.id)}" data-ctx="setting" data-setting="reply:${esc(r.id)}" aria-pressed="${D.msg === r.id ? 'true' : 'false'}">${esc(r.title)}</button>`)
    .join('');
  return `${what('The email every applicant gets the moment a form comes in.')}
${grp(rows, 'Emails')}${localNote()}
<div class="st-fld"><span class="st-lbl" id="st-rep-l">Saved replies, click one to see it</span><span class="st-chips" role="group" aria-labelledby="st-rep-l">${replies || '<span class="st-q">None saved yet.</span>'}</span><button type="button" class="st-link pf-open" data-pf="replies" aria-haspopup="dialog">Edit saved replies</button></div>
${more}`;
}

const errP = (id, msg) => (msg ? `<p class="ax-st-err" id="${id}" role="alert">${esc(msg)}</p>` : '');
const note = (text, id = '') => (text ? `<p class="ax-sheet-note st-note"${id ? ` id="${id}"` : ''}>${esc(text)}</p>` : '');
const needsYou = (text) => (text ? `<p class="ax-sheet-warn">${esc(text)}</p>` : '');
const when = (fmt, isoText) => (isoText && fmt ? fmt(Date.parse(isoText)) : '');
const hourOpts = (from) => Array.from({ length: 24 }, (_, i) => (from ? i : i + 1)).map((x) => [String(x), h12(x)]);
const hourPick = (key, hour, sel, from, label, ro, bad) =>
  selectHtml({ label, data: { hour, key }, disabled: ro, invalid: bad, describedBy: bad ? 'st-r-we' : '', value: String(sel), options: hourOpts(from) });
const stepper = (key, v, labelId, dis) =>
  stepperHtml({ id: `${labelId}-n`, value: v, min: STEP.min, max: STEP.max, unit: 'day', labelledBy: labelId, disabled: dis, data: { remStep: key } });

// the reminders, on the page (they save as you change them; admin v2's client does it)
function remindersCtl(vm, D = {}) {
  const em = vm.email;
  const ro = !vm.can.org;
  const r = em.rem;
  const na = r.notApplied;
  const cs = r.closingSoon;
  const w = r.window;
  const p = em.remProblems;
  const zone = w.tz && vm.zoneShort ? vm.zoneShort(w.tz) : 'IST';
  const days = `<span class="ax-st-days" role="group" aria-labelledby="st-r-days">${CLOSING_DAYS.map(
    (n) => `<button type="button" data-day="${n}" data-key="day-${n}" aria-pressed="${cs.daysBefore.includes(n)}"${ro || !cs.enabled ? ' disabled' : ''}>${esc(n ? plural(n, 'day') : 'Closing day')}</button>`,
  ).join('')}</span>`;
  const win = `<span class="ax-st-hours">${hourPick('hour-start', 'startHour', w.startHour, true, 'From', ro, !!p.window)}<span>to</span>${hourPick('hour-end', 'endHour', w.endHour, false, `To, ${zone}`, ro, !!p.window)}</span>`;
  const g1 = [
    switchRow('st-r-cs', 'Before applications close', 'cs', cs.enabled, ro),
    `<li class="ax-row plain ax-st-wrap${cs.enabled ? '' : ' ax-st-dim'}" data-ctx="setting" data-setting="rem.days">${title('Days before closing', '', 'st-r-days')}${days}</li>`,
    switchRow('st-r-start', 'Also people who started', 'cstart', cs.started, ro || !cs.enabled),
  ];
  const g2 = [
    switchRow('st-r-na', 'After someone signs up', 'na', na.enabled, ro),
    ctlRow('st-r-after', 'Send after', stepper('afterDays', na.afterDays, 'st-r-after', ro || !na.enabled), '', !na.enabled, 'rem.after'),
    ctlRow('st-r-stop', 'Stop before close', stepper('beforeCloseDays', na.beforeCloseDays, 'st-r-stop', ro || !na.enabled), '', !na.enabled, 'rem.stop'),
  ];
  const g3 = [
    ctlRow('st-r-win', 'Send between', win, '', false, 'rem.window'),
    ctlRow('st-r-gap', 'One per person every', stepper('minGapDays', r.minGapDays, 'st-r-gap', ro), '', false, 'rem.gap'),
    switchRow('st-r-test', 'Test mode', 'test', r.testMode, ro, r.testMode ? 'Logs who would get one, sends nothing' : ''),
  ];
  const warn = em.remLoadErr ? 'These settings did not load. Showing the defaults; reload to try again.' : em.mail.state !== 'connected' ? 'Nothing goes out until the mail sender is connected.' : '';
  return `${what('The nudge before applications close.')}${needsYou(warn)}
${grp(g1, 'Before applications close')}${p.days ? errP('st-r-de', p.days) : ''}
${grp(g2, 'After someone signs up')}
${grp(g3, 'Every reminder')}${p.window ? errP('st-r-we', p.window) : ''}
${note(`At most ${REMINDER_DAILY_CAP} a day, never to people who unsubscribed or applied.${ro ? '' : ' Changes save as you make them.'}`)}${D.phone ? phoneSending(D) : ''}`;
}

// On a phone the form emails' timing (no email hours, the daily limit) sits here with the other timing, not in Emails
// (owner approved 25 Nov 2026, mockups/m27-phone-declutter/emails.html)
const phoneSending = (D) => `<h3 class="st-psh">Form emails</h3>${grp(sendingRows(D.sending || {}), 'Form emails')}${localNote()}`;

// ---------- Emails on a phone (owner approved 25 Nov 2026: mockups/m27-phone-declutter/emails.html) ----------
// The email itself first, as the preview, then four rows that each open a sheet: Signs as, Booking link, Replies go to,
// Saved replies (the full editor). No email hours and the daily limit move to Reminders, which one line says. The rarely
// used switches stay one tap away under More. Above 760 px none of this is drawn.
const PI = {
  chev: '<path d="m9.5 6 6 6-6 6"/>',
  check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
};
const pic = (k, cls = '') => `<svg class="ax-ic${cls ? ` ${cls}` : ''}" viewBox="0 0 24 24" aria-hidden="true" focusable="false">${PI[k]}</svg>`;
const bareLink = (u) => String(u || '').replace(/^https?:\/\//i, '').replace(/\/$/, '');
/** Who signs, as the row says it: the persona's name, your own name or the organisation. */
export function signsAs(v = {}) {
  if (v.mode === 'own') return v.ownName || 'My name';
  if (v.mode === 'org') return v.org || 'Organisation';
  return v.name || 'A persona';
}
export const ESHEETS = Object.freeze({ sign: 'Signs as', book: 'Booking link', reply: 'Replies go to' });
/** The phone's Emails screen, under its large title: the email, the four rows, the line about Reminders, More. */
export function emailsPhoneHtml(vm, D) {
  need();
  const v = D.voice || {};
  const s = D.sending || {};
  const em = vm.email;
  const replyTo = s.replyTo || em?.mail?.replyTo || em?.mail?.user || '';
  const row = (k, end) =>
    `<li><button type="button" class="st-prow st-erow" data-st-esheet="${esc(k)}" aria-haspopup="dialog"><span class="st-pl">${esc(ESHEETS[k])}</span><span class="st-pe">${esc(end)}</span></button></li>`;
  const n = (D.replies || []).length;
  const rows = [
    row('sign', signsAs(v)),
    row('book', v.booking ? bareLink(v.booking) : 'None'),
    row('reply', replyTo || 'The sending address'),
    `<li><button type="button" class="st-prow st-erow pf-open" data-pf="replies" aria-haspopup="dialog"><span class="st-pl">Saved replies</span><span class="st-pe">${esc(n)}</span>${pic('chev', 'st-ech')}</button></li>`,
  ];
  const notif = (r) => switchRow(`ax-st-n-${r.key}`, r.key === 'teamNotices' ? 'Form notices to the team' : 'Confirmation email', `n:${r.key}`, em.notif[r.key], !vm.can.org, r.key === 'teamNotices' ? 'A short line when a form arrives' : '', r.key);
  const rare = grp([...(em ? NOTIF_ROWS.map(notif) : []), pfRow('voice', 'Who signs, in full', 'Gender, organisation and your own name'), pfRow('sending', 'Form emails, in full', 'The sender name for automations')]);
  return `${what('What an applicant gets the moment a form comes in.')}
<section class="st-stage st-ephone" id="st-stage" aria-label="What people get">${stageHtml('emails', D)}</section>
<section class="st-ctl st-ectl" id="st-ctl" aria-label="Change"><ul class="st-pls">${rows.join('')}</ul>
<p class="st-emore">No email hours and the daily limit are in Reminders.</p>
${rare ? `<details class="st-more"><summary>More</summary>${rare}</details>` : ''}</section>`;
}
/** A sheet of the phone's Emails screen: Signs as (three choices, then the name to sign with), or one field. */
export function emailSheetHtml(kind, D) {
  need();
  const v = D.voice || {};
  const s = D.sending || {};
  const errs = D.errs || {};
  const draft = (k, x) => D.drafts?.[k] ?? x;
  if (kind === 'sign') {
    const opts = [
      ['persona', v.name || 'A persona', 'A named voice for the whole team'],
      ['own', 'My name', v.ownName || 'Your own name'],
      ['org', v.org || 'Organisation', 'The organisation'],
    ];
    const cur = v.mode || 'persona';
    const choice = ([m, t, sub]) =>
      `<li><button type="button" class="st-prow st-eopt" role="radio" data-st-seg="voice.mode" data-v="${esc(m)}" aria-checked="${m === cur ? 'true' : 'false'}"><span class="st-pl"><b>${esc(t)}</b><small>${esc(sub)}</small></span>${m === cur ? pic('check', 'st-eck') : ''}</button></li>`;
    const nameRow =
      cur === 'persona'
        ? fieldRow('st-e-name', 'Persona name', 'voice.name', draft('voice.name', v.name), ' maxlength="40"', errs['voice.name'])
        : cur === 'own'
          ? fieldRow('st-e-own', 'My name', 'voice.ownName', draft('voice.ownName', v.ownName), ' maxlength="60"', errs['voice.ownName'])
          : '';
    return `<ul class="st-pls" role="radiogroup" aria-label="Signs as">${opts.map(choice).join('')}</ul>${nameRow ? grp([nameRow]) : ''}`;
  }
  if (kind === 'book')
    return `${grp([fieldRow('st-e-book', 'Booking link in emails', 'voice.booking', draft('voice.booking', v.booking), ' inputmode="url" spellcheck="false" autocapitalize="off" maxlength="500"', errs['voice.booking'])])}<p class="st-q st-local">Shown as Book a call in the email. Leave it empty for no button.</p>`;
  if (kind === 'reply')
    return grp([fieldRow('st-e-reply', 'Replies go to', 'sending.replyTo', draft('sending.replyTo', s.replyTo), ' type="email" inputmode="email" spellcheck="false" maxlength="254" placeholder="The sending address"', errs['sending.replyTo'])]);
  return '';
}

function coloursCtl(vm, D) {
  const ps = D.setup?.programs || [];
  const colour = (kind, label, value, name = '') =>
    `<div class="st-fld" data-ctx="setting" data-setting="${esc(kind === 'brand' ? 'setup.brand' : `program.${name}`)}"><span class="st-lbl">${label}</span><div class="st-colour" data-st-colour="${esc(kind)}" data-name="${esc(name)}" data-value="${esc(value)}" data-label="${esc(kind === 'brand' ? 'Brand colour' : `${name} colour`)}"></div></div>`;
  return `${what('The main button, the track pills and the Docs page, everywhere.')}
${colour('brand', 'Brand colour', D.setup?.brand || '#9B1C2E')}
${ps.map((p) => colour('program', trackPill(p.name, p.colour), p.colour, p.name)).join('')}
${grp([ctlRow('st-c-docs', 'Docs page', seg('docsTheme', 'st-c-docs', [['cream', 'Cream'], ['white', 'White']], D.docsTheme || 'cream'), '', false, 'docsTheme'), fieldRow('st-c-short', 'Short name, for small places', 'setup.short', D.drafts?.['setup.short'] ?? D.setup?.short ?? '', ' maxlength="24" placeholder="Operations"')], 'Look')}
${opens(['settings'], true) ? grp([linkRow(PAGES.setup, title('Setup assistant', 'Brand, programs and who signs, step by step'))]) : ''}`;
}

// the home zone: the kit menu, grouped by area, with Other zone...; picking one saves it (admin v2's zone form)
function timeCtl(vm, ui) {
  const ro = !vm.can.org;
  const list = (ui.zoneList || []).filter((z) => z.includes('/'));
  const cur = ui.zoneDraft ?? vm.zone ?? '';
  const opts = list.map((z) => ({ value: z, label: z.split('/').slice(1).join(', ').replace(/_/g, ' '), group: z.split('/')[0] }));
  const pick = selectHtml({
    id: 'st-zone',
    name: 'zone',
    labelledBy: 'st-zone-l',
    value: cur,
    placeholder: 'Choose the home zone',
    options: opts,
    custom: { label: 'Other zone...', placeholder: 'Area/City' },
    disabled: ro || ui.busy === 'zone',
    invalid: !!ui.zoneError,
    describedBy: `st-zone-h${ui.zoneError ? ' st-zone-e' : ''}`,
  });
  return `${what('The time every class, reminder and invite is written in.')}
<form data-form="zone" novalidate>${grp([ctlRow('st-zone-l', 'Home time zone', pick, '', false, 'zone')], 'Time zone')}
${errP('st-zone-e', ui.zoneError)}${note(vm.can.org ? vm.zoneHint : 'Only an admin changes this.', 'st-zone-h')}</form>
${grp([sheetRow('my-calendar', title('Your Google Calendar', 'Your own free and busy'), quiet('Not connected'))])}`;
}

function teamCtl(vm) {
  const rows = [];
  if (vm.links.some((l) => l.title === 'Team') && opens(['inviteOperators', 'auditRead', 'settings'])) rows.push(linkRow(PAGES.team, title('Team and roles', 'Invite someone, change a role or powers')));
  if (opens(['orgs'])) rows.push(linkRow(PAGES.orgs, title('Organisations')));
  return `${what('Who can open the Admin, and what each person may do.')}${grp(rows, 'Team') || note('Only an admin changes the team.')}`;
}

function applications() {
  return `<div id="${APPS_SLOT}">${opens(['review', 'decide']) ? `<h2 class="ax-gh" id="ax-st-apps">Applications</h2><ul class="ax-group st-grp" aria-labelledby="ax-st-apps">${linkRow(APPLICATIONS, title('Take applications', 'Open and close them in Applications'))}</ul>` : ''}</div>`;
}

function cohortsCtl(vm, D) {
  const seats = D.seats || {};
  const ro = !vm.can.org;
  const rows = Object.keys(seats).map((t) => ctlRow(`st-seat-${t}`, t, stepHtml(`seats.${t}`, seats[t], `st-seat-${t}`, { min: 1, max: 500, unit: 'seat' }, ro), '', false, `seats.${t}`));
  const more = vm.can.cohortSettings ? grp([sheetRow('cohorts', title('Every cohort', 'Tracks, rules, dates and automatic steps')), sheetRow('cohort-new', title('New cohort'))]) : '';
  return `${what(D.cohortName ? `Seats per track, for ${D.cohortName}. Decisions counts against these.` : 'Seats per track, for the cohort chosen in the sidebar.')}
${grp(rows, 'Seats per track')}
${applications()}
${more}`;
}

// Slack and Google Calendar: the two services you connect here (the mail sender has its own row)
const SERVICES = [
  { id: 'slack', name: 'Slack', line: 'A channel for each group', svc: 'slack', view: 'c-slack' },
  { id: 'calendar', name: 'Google Calendar', line: 'Class invites with a Meet link', svc: 'google', view: 'c-calendar' },
];
// the true state, in a word: fine says who it is connected as, quietly; only a problem or a needed service asks for you
function serviceEnd(c) {
  if (c.status === 'connected') return quiet(c.account || 'Connected');
  if (c.status === 'problem') return state('warn', 'Needs a look');
  if (c.status === 'needed') return state('warn', 'Not connected');
  return quiet('Not connected');
}

// the diagram on the right is the control: a click on a service opens its sheet (declutter review 25 Nov 2026: the list
// here named the same services with the same states). Only what the diagram has no node for stays: the owner's App
// credentials.
function servicesCtl(vm) {
  const rows = vm.connect?.owner ? [sheetRow('c-app', title('App credentials', 'Once, by the owner'))] : [];
  return `${what('Click a service on the right to connect it or see how it is doing.')}${rows.length ? grp(rows, 'Services') : ''}`;
}

function dataCtl(vm) {
  const rows = [sheetRow('emails', title('Test addresses', 'For emails in test mode'), quiet(vm.emails.length ? plural(vm.emails.length, 'address', 'addresses') : 'None'))];
  // the test site only: it loads a made up cohort to try the screens with
  if (vm.demo) rows.push(sheetRow('demo', title('Sample data'), quiet(vm.demo.value)));
  if (opens(['analytics'], true)) rows.push(linkRow(PAGES.analytics, title('Website analytics'))); // the page is for admins
  return `${what('What is kept for testing, and the safe ways to try things.')}${grp(rows, 'Data')}`;
}

const CONTROLS = { emails: emailsCtl, reminders: remindersCtl, colours: coloursCtl, time: timeCtl, team: teamCtl, cohorts: cohortsCtl, services: servicesCtl, data: dataCtl };

// ---------- the sheets ----------

function emailsSheet(vm, ui) {
  const ro = vm.can.org ? '' : ' disabled';
  const body = `<form data-form="emails" novalidate>
<label class="ax-field"><span>One address a line</span><textarea id="st-mail" name="emails" rows="5" spellcheck="false" autocomplete="off" aria-describedby="st-mail-h${ui.emailsError ? ' st-mail-e' : ''}"${ui.emailsError ? ' aria-invalid="true"' : ''}${ro}>${esc(ui.emailsDraft ?? vm.emailsText)}</textarea></label>
${errP('st-mail-e', ui.emailsError)}
${note(vm.can.org ? vm.emailsHint : 'Only an admin changes this.', 'st-mail-h')}
${vm.can.org ? `<div class="ax-sheet-acts"><button type="submit" data-key="saveEmails" class="p-button p-button-primary ax-st-btn"${ui.busy === 'emails' ? ' disabled' : ''}>${ui.busy === 'emails' ? 'Saving' : 'Save'}</button></div>` : ''}
</form>`;
  return sheet(ui, 'emails', 'st-mail-t', 'Test addresses', body);
}

function demoSheet(vm, ui) {
  const d = vm.demo;
  if (!d) return '';
  const busy = ui.busy === 'demo';
  const dis = busy ? ' disabled' : '';
  let acts;
  if (!d.loaded) acts = btn(busy ? 'Loading' : 'Load sample data', `data-demo="load"${dis}`, true);
  // removing asks once, in plain words
  else if (ui.demoConfirm) acts = `${btn('Cancel', `data-demo="cancel"${dis}`)}${btn(busy ? 'Removing' : 'Remove', `data-demo="clear" aria-describedby="st-demo-q"${dis}`, true)}`;
  else acts = btn('Remove sample data', 'data-demo="ask"');
  const body = `${errP('st-demo-e', ui.demoError)}
${d.loaded && ui.demoConfirm ? '<p class="ax-sheet-ask" id="st-demo-q">Remove all sample data? This cannot be undone.</p>' : ''}
<div class="ax-sheet-acts">${acts}</div>`;
  return sheet(ui, 'demo', 'st-demo-t', 'Sample data', body, { lead: `${d.value}. ${d.text}` });
}

function mailSheet(vm, ui) {
  const em = vm.email;
  const m = em.mail;
  const f = ui.mailForm || { user: m.user, password: '', fromName: m.fromName, host: m.host, port: m.port, replyTo: m.replyTo };
  const e = ui.mailErr || { field: '', msg: '' };
  const ro = !em.owner;
  const busy = ui.mailBusy || '';
  const dis = busy || ro ? ' disabled' : '';
  const inv = (k) => (e.field === k ? ' aria-invalid="true"' : '');
  const desc = (k) => ` aria-describedby="st-mf-h${e.field === k ? ' st-mf-e' : ''}"`;
  const field = (k, label, attrs) => `<label class="ax-field"><span>${esc(label)}</span><input id="st-mf-${k}" data-mf="${k}" value="${esc(f[k] ?? '')}"${attrs}${inv(k)}${desc(k)}${dis}></label>`;
  const lead = em.mailLoadErr
    ? 'The status did not load. Reload the page to try again.'
    : m.state === 'connected'
      ? `Email goes out from ${m.from || `${m.fromName} <${m.user}>`}.`
      : 'Nothing is sent until a mailbox is connected. New emails wait and go out once it is.';
  const lastErr = m.state === 'error' ? needsYou(`${m.lastError || 'The last attempt failed.'}${m.lastErrorAt && vm.when ? ` Last attempt ${when(vm.when, m.lastErrorAt)}.` : ''} Fix it below and save.`) : '';
  // write only: the input is never filled from the server, and the typed value is never put in the markup
  const showPw = (ui.mailPw && !ro) || !m.passwordSaved;
  const pw = showPw
    ? `<label class="ax-field"><span>Password</span><input id="st-mf-password" data-mf="password" type="password" autocomplete="new-password" spellcheck="false" maxlength="200"${inv('password')}${desc('password')}${dis}></label>${
        m.passwordSaved && !ro && !pwNeeded(m, f) ? `<p class="ax-sheet-inl">${btn('Keep the saved password', 'data-mail="keep" data-key="mail-keep"')}</p>` : ''
      }`
    : `<ul class="ax-group ax-sheet-g">${fact('Password', `<span id="st-mf-pwl">Saved</span>${ro ? '' : btn('Change', 'data-mail="change" data-key="mail-change" aria-describedby="st-mf-pwl"')}`)}</ul>`;
  const ports = PORTS.concat([465, 587].includes(+f.port) ? [] : [[+f.port, `Port ${f.port}`]]);
  const adv = `<details class="st-adv ax-sheet-fold"${ui.mailAdv ? ' open' : ''}><summary><b>Advanced</b><span>${esc(`${f.host}, port ${f.port}`)}</span></summary>
${field('host', 'SMTP host', ' spellcheck="false" autocomplete="off" maxlength="253"')}
<div class="ax-field"><span id="st-mf-port-l">Port</span>${selectHtml({ id: 'st-mf-port', labelledBy: 'st-mf-port-l', data: { mf: 'port' }, invalid: e.field === 'port', describedBy: `st-mf-h${e.field === 'port' ? ' st-mf-e' : ''}`, disabled: !!dis, value: String(+f.port), options: ports.map(([v, l]) => [String(v), l]) })}</div>
${field('replyTo', 'Reply-to', ' type="email" inputmode="email" spellcheck="false" autocomplete="off" maxlength="254" placeholder="Same as the sending address"')}
</details>`;
  const tested = m.lastTestAt ? `Last test ${when(vm.when, m.lastTestAt)}.` : '';
  const acts = ro
    ? ''
    : `<div class="ax-sheet-acts"><button type="button" class="p-button ax-st-btn" data-mail="test" data-key="mail-test"${m.passwordSaved && !busy ? '' : ' disabled'}${busy === 'test' ? ' aria-busy="true"' : ''}>${busy === 'test' ? 'Sending' : 'Send a test'}</button><button type="submit" class="p-button p-button-primary ax-st-btn" data-key="mail-save"${busy || !ui.mailCanSave ? ' disabled' : ''}${busy === 'save' ? ' aria-busy="true"' : ''}>${busy === 'save' ? 'Saving' : 'Save'}</button></div>`;
  const body = `${lastErr}
<form data-form="mail" novalidate>
${field('user', 'Sending email address', ' type="email" inputmode="email" spellcheck="false" autocomplete="off" maxlength="254" placeholder="team@aisafetyindia.org"')}
${pw}
${field('fromName', 'From name', ' maxlength="80" autocomplete="off" placeholder="AI Safety India"')}
${adv}
${errP('st-mf-e', e.msg)}
${note([ro ? MAIL_RO : MAIL_FN, ro ? '' : tested].filter(Boolean).join(' '), 'st-mf-h')}
${acts}
</form>`;
  return sheet(ui, 'mail', 'st-mf-t', 'Mail sender', body, { lead });
}

// one service: its true state, then the one thing you can do now. When the app is not set up yet, connecting needs
// the owner in the provider's console first: one line says so, and no button pretends otherwise.
function serviceSheet(s, c, vm, ui) {
  const m = c.connect;
  const facts = [fact('Status', c.status === 'connected' ? quiet('Connected') : serviceEnd(c))];
  if (m?.connected && m.account) facts.push(fact(m.accountLabel, quiet(m.account)));
  if (m?.connected && m.connectedAt && vm.when) facts.push(fact('Connected', quiet(vm.when(Date.parse(m.connectedAt)))));
  if (!m && c.account) facts.push(fact('Account', quiet(c.account)));
  const name = s.svc === 'google' ? 'Google' : 'Slack';
  const busy = String(ui.connBusy || '');
  const dis = busy ? ' disabled' : '';
  const b = (act, label, main = false, extra = '') => btn(label, `data-conn="${esc(`${s.svc}:${act}`)}" data-key="conn-${esc(`${s.svc}-${act}`)}"${dis}${busy === `${s.svc}:${act}` ? ' aria-busy="true"' : ''}${extra}`, main);
  const err = ui.connErr?.service === s.svc ? errP(`st-cn-e-${s.svc}`, ui.connErr.msg) : '';
  let acts = '';
  let line = '';
  let more = '';
  if (!m?.admin) line = 'Only an admin connects or disconnects accounts.';
  else if (!m.connected && !m.appReady) {
    line = m.owner
      ? `First save the ${name} app under App credentials. It takes two short steps in the ${name === 'Google' ? 'Google Cloud' : 'Slack'} console.`
      : `The owner sets up the ${name} app once, in the ${name === 'Google' ? 'Google Cloud' : 'Slack'} console. Then any admin can connect it here.`;
    if (m.owner) more = `<ul class="ax-group ax-sheet-g">${sheetRow('c-app', title('App credentials'))}</ul>`;
  } else if (ui.connConfirm === s.svc) {
    const q = s.svc === 'google' ? 'Disconnect Google Calendar? New groups get no invites and moved classes are not updated until someone connects again.' : 'Disconnect Slack? Nobody is added to or removed from channels until someone adds it again.';
    acts = `<p class="ax-sheet-ask" id="st-cn-q-${esc(s.svc)}">${esc(q)}</p><div class="ax-sheet-acts">${b('cancel', 'Cancel')}${b('disconnect', busy === `${s.svc}:disconnect` ? 'Disconnecting' : 'Disconnect', true, ` aria-describedby="st-cn-q-${esc(s.svc)}"`)}</div>`;
  } else if (!m.connected) {
    acts = `<div class="ax-sheet-acts">${b('start', busy === `${s.svc}:start` ? 'Opening' : m.startLabel, true)}</div>`;
    line = s.svc === 'google' ? 'Google opens in this tab. Sign in with the cohort account and allow both permissions.' : 'Slack opens in this tab. Choose the cohort workspace and press Allow.';
  } else {
    acts = `<div class="ax-sheet-acts">${b('ask', 'Disconnect')}${m.test ? b('test', busy === `${s.svc}:test` ? 'Sending' : 'Send a test invite to me') : ''}${m.problem ? b('start', busy === `${s.svc}:start` ? 'Opening' : m.startLabel, true) : ''}</div>`;
  }
  const body = `${needsYou(c.note)}<ul class="ax-group ax-sheet-g">${facts.join('')}</ul>${more}${err}${acts}${note(line)}`;
  return sheet(ui, s.view, `st-${s.view}-h`, s.name, body, { lead: c.what });
}

// the owner's one time app setup: the Google sign-in client and the Slack app
function appSheet(vm, ui) {
  const cn = vm.connect;
  if (!cn?.owner) return '';
  const f = ui.appForm || { googleId: cn.apps.google.clientId, googleSecret: '', slackId: cn.apps.slack.clientId, slackSecret: '' };
  const e = ui.appErr || { field: '', msg: '' };
  const busy = !!ui.appBusy;
  const dis = busy ? ' disabled' : '';
  const inv = (k) => (e.field === k ? ' aria-invalid="true" aria-describedby="st-ap-e"' : '');
  const field = (k, label, attrs) => `<label class="ax-field"><span>${esc(label)}</span><input id="st-ap-${k}" data-ap="${k}" value="${esc(f[k] ?? '')}"${attrs}${inv(k)}${dis}></label>`;
  // write only: the typed secret is never put in the markup (the client puts it back in the field)
  const secret = (k, label, saved) =>
    `<label class="ax-field"><span>${esc(label)}</span><input id="st-ap-${k}" data-ap="${k}" type="password" autocomplete="new-password" spellcheck="false" maxlength="200" placeholder="${saved ? 'Saved. Type a new one to replace it' : ''}"${inv(k)}${dis}></label>`;
  const redirect = (u) => (u ? `<p class="ax-sheet-note">Redirect address to paste: <code>${esc(u)}</code></p>` : '');
  const part = (id, label, x, a, b2, u) => `<h3 class="ax-gh" id="${id}">${esc(label)}<span>${x.saved ? 'Saved' : 'Not saved'}</span></h3>${a}${b2}${redirect(u)}`;
  const body = `<form data-form="app" novalidate>
${part('st-ap-g', 'Google', cn.apps.google, field('googleId', 'Client id', ' spellcheck="false" autocomplete="off" maxlength="120" placeholder="123-abc.apps.googleusercontent.com"'), secret('googleSecret', 'Client secret', cn.apps.google.saved), cn.redirects?.google)}
${part('st-ap-s', 'Slack', cn.apps.slack, field('slackId', 'Client id', ' spellcheck="false" autocomplete="off" maxlength="60" inputmode="decimal" placeholder="1234567890.1234567890"'), secret('slackSecret', 'Client secret', cn.apps.slack.saved), cn.redirects?.slack)}
${errP('st-ap-e', e.msg)}
<div class="ax-sheet-acts"><button type="submit" class="p-button p-button-primary ax-st-btn" data-key="app-save"${dis}${busy ? ' aria-busy="true"' : ''}>${busy ? 'Saving' : 'Save'}</button></div>
</form>`;
  return sheet(ui, 'c-app', 'st-ap-t', 'App credentials', body, { lead: 'Once, by the owner. After this any admin connects with one button. The secrets are kept encrypted and never shown again.' });
}

// Calendar (night task 8, docs/build/CALENDAR-PLAN.md section 5): each person connects their own Google Calendar for free
// and busy and two way sync of the team's own events. The server part (firebase/functions/src/calendar/google.js) is
// written and tested but not deployed, so the button says plainly what is left for the owner and does nothing else.
const MY_CAL_LINE = 'Your free and busy, and your own events kept in step';
function myCalendarSheet(ui) {
  const body = `<ul class="ax-group ax-sheet-g">${fact('Status', quiet('Not connected'))}${fact('Others see', quiet('Busy only, never titles'))}</ul>
<div class="ax-sheet-acts">${btn('Connect Google Calendar', 'disabled aria-describedby="st-mycal-n"', true)}</div>
${note('Connecting needs the owner to finish the Google setup first: a Google sign-in app for the calendar, two keys kept on our server, and the calendar functions switched on. Until then the Calendar shows our classes, advising and events, and Find a time uses the hours you mark.', 'st-mycal-n')}`;
  return sheet(ui, 'my-calendar', 'st-mycal-h', 'Google Calendar', body, { lead: MY_CAL_LINE });
}

// ---------- the page ----------

/** The data the tiles and the previews read: admin v2's view model plus what settings.tiles.client.js hands in. */
export function dataFor(vm, X = extras()) {
  return { now: Date.now(), ...X, vm };
}
/** The tile to show: the one asked for when this person has it, else the first. */
export function tileFor(D) {
  const ids = tilesFor(D).map((t) => t.id);
  return ids.includes(D.tile) ? D.tile : ids[0];
}

/** The left side of one tile, on its own. */
export function controlsHtml(id, vm, ui = {}, X = extras()) {
  need();
  return (CONTROLS[id] || CONTROLS.emails)(vm, id === 'time' ? ui : dataFor(vm, X));
}

/**
 * The whole page. ui: admin v2's (view, the drafts, the errors, what is busy). extra: the cohort sheets, already
 * built by settings.cohorts.view.js (settings.astro hands them in).
 */
export function renderSettings(vm, ui = {}, extra = '') {
  need();
  const open = ui.view && ui.view !== 'main';
  const D = dataFor(vm);
  const tile = tileFor(D);
  const services = SERVICES.map((s) => {
    const c = vm.connectors.find((x) => x.id === s.id);
    return c ? serviceSheet(s, c, vm, ui) : '';
  }).join('\n');
  const tiles = tilesFor(D)
    .map((t) => tileHtml(t, D, t.id === tile))
    .join('');
  // on a phone (D.phone): the list, or one tile pushed (D.pushed); the computer never draws these (settings.css)
  const ph = D.phone ? (D.pushed ? phoneHeadHtml(D, tile) : phoneListHtml(D)) : '';
  return `<div class="ax-inner ax-st st-tiles${D.phone ? (D.pushed ? ' st-ph st-pushed' : ' st-ph') : ''}">
<div class="st-main"${open ? ' inert' : ''}>
<h1 class="${D.phone && !D.pushed ? 'st-plt' : 'vh'}" id="ax-st-h" tabindex="-1">Settings</h1>${D.phone && !D.pushed ? '<p class="st-pq">Changes save as you make them. A sheet saves with its button.</p>' : ''}
${ph}<div class="st-gal pt-fade-x" role="tablist" aria-label="What a setting changes">${tiles}</div>
<div class="st-work" id="st-work" role="tabpanel" aria-labelledby="st-tile-${esc(tile)}" data-tile="${esc(tile)}">
${D.phone && D.pushed && tile === 'emails' && vm.email ? emailsPhoneHtml(vm, D) : `<section class="st-ctl" id="st-ctl" aria-label="Change">${CONTROLS[tile](vm, tile === 'time' ? ui : D)}</section>
<section class="st-stage" id="st-stage" aria-label="What people get">${stageHtml(tile, D)}</section>`}
</div>
</div>
${vm.email ? mailSheet(vm, ui) : ''}
${services}
${appSheet(vm, ui)}
${emailsSheet(vm, ui)}
${demoSheet(vm, ui)}
${myCalendarSheet(ui)}
${extra || ''}
<a class="st-scrim ax-sheet-scrim" href="#main" data-view="main" tabindex="-1" aria-hidden="true"${open ? '' : ' hidden'}></a>
</div>`;
}

export function renderLoading() {
  return '<div class="ax-inner ax-st" aria-busy="true"><h1 class="vh">Settings</h1><p class="ax-st-lead" role="status">Loading the settings</p></div>';
}

export function renderError(text = 'The settings did not load. Check the connection and try again.') {
  need();
  return `<div class="ax-inner ax-st"><h1 class="vh">Settings</h1><div class="ax-group ax-empty" role="alert"><p>${esc(text)}</p><button type="button" class="p-button ax-st-btn" data-retry>Try again</button></div></div>`;
}
