// Admin Settings (task 2.12): the HTML of the Mail sender and Reminders sheets, and the two pieces every Settings row
// that changes in one tap uses (a switch, a stepper). Pure string building from settings-email.js's model; every value
// goes through esc(), which settings.view.js passes in. Styles: settings.css.
//
//   #mail        Mail sender: status, the form (address, password write only, from name, Advanced: host, port,
//                reply-to), the one filled Save and Send test email. The owner only; other admins read it.
//   #reminders   Reminders: three groups of rows (signed up but not applied, closing soon, every reminder). Each
//                change saves in place, then Undo (settings.client.js); no Save button.

import { CLOSING_DAYS, MAIL_FN, MAIL_RO, PORTS, REMINDER_DAILY_CAP, STEP, pwNeeded } from './settings-email.js';
import { selectHtml } from '../ui/select.js';

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** A switch (role switch, 44 tall); label: the id of the element that names it. */
export const switchHtml = (esc, key, on, labelId, dis = false) =>
  `<button type="button" role="switch" class="st-sw" data-sw="${esc(key)}" data-key="sw-${esc(key)}" aria-checked="${on ? 'true' : 'false'}" aria-labelledby="${esc(labelId)}"${dis ? ' disabled' : ''}><span></span></button>`;

/** A stepper: fewer, the value, more. */
const stepper = (esc, key, v, labelId, dis) =>
  `<span class="st-stp" role="group" aria-labelledby="${esc(labelId)}"><button type="button" data-stp="${esc(key)}" data-d="-1" data-key="stp-${esc(key)}-less" aria-label="Fewer days"${dis || v <= STEP.min ? ' disabled' : ''}><svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M5 12h14"/></svg></button><output>${esc(plural(v, 'day'))}</output><button type="button" data-stp="${esc(key)}" data-d="1" data-key="stp-${esc(key)}-more" aria-label="More days"${dis || v >= STEP.max ? ' disabled' : ''}><svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M5 12h14M12 5v14"/></svg></button></span>`;

const fact = (esc, title, valueHtml) =>
  `<li class="cm-row"><span class="cm-rb"><span class="cm-tx"><span class="cm-tt">${esc(title)}</span></span>${valueHtml}</span></li>`;
const ctlRow = (esc, id, title, ctl, line = '', dim = false) =>
  `<li class="cm-row st-ctl${dim ? ' st-dim' : ''}"><span class="cm-rb"><span class="cm-tx"><span class="cm-tt" id="${esc(id)}">${esc(title)}</span>${line ? `<span class="cm-ts">${esc(line)}</span>` : ''}</span>${ctl}</span></li>`;

/** One instant email row for the main list (r from NOTIF_ROWS): the switch sits on the row itself. */
export const notifRow = (esc, em, r, dis = false) =>
  `<div class="cm-row st-tog" data-tog="${esc(r.key)}"><span class="cm-rb"><span class="cm-tx"><span class="cm-tt" id="st-n-${esc(r.key)}">${esc(r.title)}</span><span class="cm-ts">${esc(r.line)}</span></span>${switchHtml(esc, `n:${r.key}`, em.notif[r.key], `st-n-${r.key}`, dis)}</span></div>`;

// ---------- Mail sender ----------

const when = (fmt, isoText) => (isoText && fmt ? fmt(Date.parse(isoText)) : '');

/**
 * em: buildEmail's model; ui: { view, mailForm, mailErr: { field, msg }, mailBusy, mailPw, mailAdv };
 * h: { esc, bar, shown, fmt (ms -> date and time in the home zone), word, val }
 */
export function mailSheet(em, ui, h) {
  const { esc } = h;
  const m = em.mail;
  const f = ui.mailForm || { user: m.user, password: '', fromName: m.fromName, host: m.host, port: m.port, replyTo: m.replyTo };
  const e = ui.mailErr || { field: '', msg: '' };
  const ro = !em.owner;
  const busy = ui.mailBusy || '';
  const dis = busy || ro ? ' disabled' : '';
  const inv = (k) => (e.field === k ? ' aria-invalid="true"' : '');
  const desc = (k) => ` aria-describedby="st-mf-h${e.field === k ? ' st-mf-e' : ''}"`;
  const status =
    m.state === 'connected' ? h.word({ tone: 'ok', text: 'Connected' }) : m.state === 'error' ? h.word({ tone: 'warn', text: 'Needs a look' }) : h.word({ tone: 'plain', text: 'Not connected' });
  const lead = em.mailLoadErr
    ? 'The status did not load. Reload the page to try again.'
    : m.state === 'connected'
      ? 'Hostinger sends about 1,000 emails a day from one mailbox. The site stops at 900 and sends the rest the next morning.'
      : 'Until a mailbox is connected nothing is sent. New emails wait and go out once it is.';
  const tested = m.lastTestAt ? when(h.fmt, m.lastTestAt) : m.verifiedAt ? 'Not sent yet' : '';
  const facts = [
    fact(esc, 'Status', status),
    m.passwordSaved ? fact(esc, 'Sends as', `<span class="cm-val st-acc">${esc(m.from || `${m.fromName} <${m.user}>`)}</span>`) : '',
    tested ? fact(esc, 'Last test', `<span class="cm-val st-acc">${esc(tested)}</span>`) : '',
  ].join('');
  const lastErr =
    m.state === 'error'
      ? `<p class="cm-foot st-warn">${esc(m.lastError || 'The last attempt failed.')}${m.lastErrorAt && h.fmt ? ` Last attempt ${esc(when(h.fmt, m.lastErrorAt))}.` : ''} Fix it below and press Save.</p>`
      : '';
  const field = (k, label, attrs) =>
    `<label class="cm-field"><span>${esc(label)}</span><input id="st-mf-${k}" data-mf="${k}" value="${esc(f[k])}"${attrs}${inv(k)}${desc(k)}${dis}></label>`;
  // write only: the input is never filled from the server, and the typed value is never put in the markup
  const showPw = (ui.mailPw && !ro) || !m.passwordSaved;
  const pw = showPw
    ? `<label class="cm-field"><span>Password</span><input id="st-mf-password" data-mf="password" type="password" autocomplete="new-password" spellcheck="false" maxlength="200"${inv('password')}${desc('password')}${dis}></label>${
        m.passwordSaved && !ro && !pwNeeded(m, f) ? '<button type="button" class="cm-btn plain st-inl" data-mail="keep" data-key="mail-keep">Keep the saved password</button>' : ''
      }`
    : `<ul class="cm-group st-pwg"><li class="cm-row"><span class="cm-rb"><span class="cm-tx"><span class="cm-tt" id="st-mf-pwl">Password</span></span><span class="cm-val">Saved</span>${
        ro ? '' : '<button type="button" class="cm-btn plain st-inl" data-mail="change" data-key="mail-change" aria-describedby="st-mf-pwl">Change</button>'
      }</span></li></ul>`;
  const ports = PORTS.concat([465, 587].includes(+f.port) ? [] : [[+f.port, `Port ${f.port}`]]);
  const adv = `<details class="st-adv"${ui.mailAdv ? ' open' : ''}><summary class="cm-row"><span class="cm-rb"><span class="cm-tx"><span class="cm-tt">Advanced</span></span><span class="cm-val st-acc">${esc(`${f.host}, port ${f.port}`)}</span><svg class="cm-chev" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="m9 18 6-6-6-6"/></svg></span></summary><div class="st-advb">
    ${field('host', 'SMTP host', ' spellcheck="false" autocomplete="off" maxlength="253"')}
    <div class="cm-field"><span id="st-mf-port-l">Port</span>${selectHtml({ id: 'st-mf-port', labelledBy: 'st-mf-port-l', data: { mf: 'port' }, invalid: e.field === 'port', describedBy: `st-mf-h${e.field === 'port' ? ' st-mf-e' : ''}`, disabled: !!dis, value: String(+f.port), options: ports.map(([v, l]) => [String(v), l]) })}</div>
    ${field('replyTo', 'Reply-to', ' type="email" inputmode="email" spellcheck="false" autocomplete="off" maxlength="254" placeholder="Same as the sending address"')}
  </div></details>`;
  const err = e.msg ? `<p class="st-err" id="st-mf-e" role="alert">${esc(e.msg)}</p>` : '';
  const note = ro ? '' : busy === 'save' ? 'Checking the login with Hostinger' : busy === 'test' ? 'Sending' : m.passwordSaved && em.myEmail ? `A test goes to ${em.myEmail}.` : '';
  const acts = ro
    ? ''
    : `<div class="cm-acts"><button type="submit" class="cm-btn fill" data-key="mail-save"${busy || !ui.mailCanSave ? ' disabled' : ''}${busy === 'save' ? ' aria-busy="true"' : ''}>${busy === 'save' ? 'Saving' : 'Save'}</button><button type="button" class="cm-btn gray" data-mail="test" data-key="mail-test"${m.passwordSaved && !busy ? '' : ' disabled'}${busy === 'test' ? ' aria-busy="true"' : ''}>Send test email</button></div><p class="cm-foot st-note" id="st-mf-n">${esc(note)}</p>`;
  return `<section class="st-view st-panel" data-v="mail" role="dialog" aria-modal="true" aria-labelledby="st-mf-t"${h.shown(ui, 'mail')}>
  ${h.bar()}
  <div class="st-pb"><h2 class="st-ph" id="st-mf-t" tabindex="-1">Mail sender</h2>
  <p class="cm-lead">${esc(lead)}</p>
  <ul class="cm-group">${facts}</ul>
  ${lastErr}
  <form class="st-form" data-form="mail" novalidate>
    ${field('user', 'Sending email address', ' type="email" inputmode="email" spellcheck="false" autocomplete="off" maxlength="254" placeholder="team@aisafetyindia.org"')}
    ${pw}
    ${field('fromName', 'From name', ' maxlength="80" autocomplete="off" placeholder="AI Safety India"')}
    ${adv}
    ${err}
    <p class="cm-foot st-note" id="st-mf-h">${esc(ro ? MAIL_RO : MAIL_FN)}</p>
    ${acts}
  </form></div>
</section>`;
}

// ---------- Reminders ----------

const hourOpts = (from) => Array.from({ length: 24 }, (_, i) => (from ? i : i + 1)).map((x) => [String(x), `${String(x).padStart(2, '0')}:00`]);
const hourPick = (key, hour, sel, from, label, ro, bad) =>
  selectHtml({ label, data: { hour, key }, disabled: ro, invalid: bad, describedBy: bad ? 'st-r-we' : '', value: String(sel), options: hourOpts(from) });

/** em: buildEmail's model; ui: { view }; h: { esc, bar, shown, cap, zoneAbbr (tz -> short name) }; ro: read only */
export function remindersSheet(em, ui, h, ro = false) {
  const { esc } = h;
  const r = em.rem;
  const na = r.notApplied;
  const cs = r.closingSoon;
  const w = r.window;
  const p = em.remProblems;
  const zone = w.tz && h.zoneAbbr ? h.zoneAbbr(w.tz) : 'IST';
  const g1 = [
    ctlRow(esc, 'st-r-na', 'Send this reminder', switchHtml(esc, 'na', na.enabled, 'st-r-na', ro)),
    ctlRow(esc, 'st-r-after', 'Send after', stepper(esc, 'afterDays', na.afterDays, 'st-r-after', ro || !na.enabled), 'From the day they sign up', !na.enabled),
    ctlRow(esc, 'st-r-stop', 'Stop before close', stepper(esc, 'beforeCloseDays', na.beforeCloseDays, 'st-r-stop', ro || !na.enabled), 'Before closing soon starts', !na.enabled),
  ].join('');
  const days = `<span class="st-days" role="group" aria-labelledby="st-r-days">${CLOSING_DAYS.map(
    (n) =>
      `<button type="button" data-day="${n}" data-key="day-${n}" aria-pressed="${cs.daysBefore.includes(n)}"${ro || !cs.enabled ? ' disabled' : ''}>${esc(n ? `${n} ${n === 1 ? 'day' : 'days'}` : 'Closing day')}</button>`,
  ).join('')}</span>`;
  const g2 = [
    ctlRow(esc, 'st-r-cs', 'Send this reminder', switchHtml(esc, 'cs', cs.enabled, 'st-r-cs', ro)),
    `<li class="cm-row st-ctl st-wrap${cs.enabled ? '' : ' st-dim'}"><span class="cm-rb"><span class="cm-tx"><span class="cm-tt" id="st-r-days">Days before close</span></span>${days}</span></li>`,
    ctlRow(esc, 'st-r-start', 'Also people who started', switchHtml(esc, 'cstart', cs.started, 'st-r-start', ro || !cs.enabled), 'In their own wording', !cs.enabled),
  ].join('');
  const g3 = [
    ctlRow(
      esc,
      'st-r-win',
      'Send between',
      `<span class="st-hours">${hourPick('hour-start', 'startHour', w.startHour, true, 'From', ro, !!p.window)}<span>to</span>${hourPick('hour-end', 'endHour', w.endHour, false, `To, ${zone}`, ro, !!p.window)}</span>`,
      zone,
    ),
    ctlRow(esc, 'st-r-gap', 'One per person every', stepper(esc, 'minGapDays', r.minGapDays, 'st-r-gap', ro)),
    ctlRow(esc, 'st-r-test', 'Test mode', switchHtml(esc, 'test', r.testMode, 'st-r-test', ro), r.testMode ? 'Logs who would get one, sends nothing' : 'Off: reminders go out for real'),
  ].join('');
  const warn = [
    em.remLoadErr ? 'These settings did not load. Showing the defaults; reload to try again.' : '',
    em.mail.state !== 'connected' && !em.remLoadErr ? 'Nothing goes out until the mail sender is connected.' : '',
  ].filter(Boolean);
  return `<section class="st-view st-panel" data-v="reminders" role="dialog" aria-modal="true" aria-labelledby="st-r-t"${h.shown(ui, 'reminders')}>
  ${h.bar()}
  <div class="st-pb"><h2 class="st-ph" id="st-r-t" tabindex="-1">Reminders</h2>
  <p class="cm-lead">Emails to people with an account and no application yet, once per cohort.${ro ? '' : ' Changes save as you make them.'}</p>
  ${warn.map((x) => `<p class="cm-foot st-warn">${esc(x)}</p>`).join('')}
  <section class="st-rg" aria-labelledby="st-rg1">${h.cap('st-rg1', 'Signed up, not applied')}<ul class="cm-group">${g1}</ul></section>
  <section class="st-rg" aria-labelledby="st-rg2">${h.cap('st-rg2', 'Applications closing soon')}<ul class="cm-group">${g2}</ul>${p.days ? `<p class="st-err" role="alert">${esc(p.days)}</p>` : ''}</section>
  <section class="st-rg" aria-labelledby="st-rg3">${h.cap('st-rg3', 'Every reminder')}<ul class="cm-group">${g3}</ul>${p.window ? `<p class="st-err" id="st-r-we" role="alert">${esc(p.window)}</p>` : ''}</section>
  <p class="cm-foot st-note">At most ${REMINDER_DAILY_CAP} reminders a day, and never to people who unsubscribed or already applied.</p></div>
</section>`;
}
