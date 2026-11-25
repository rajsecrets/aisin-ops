// Report a problem: the sheet's markup, pure (report.test.mjs reads it). The approved look is
// mockups/report-problem/ (sheet.html, png/sheet-*.png), placement A and wording A, text only for now.
//
// WIREFRAME (one job: tell the team what went wrong; one filled button per state; 22 title, body, small)
//   Report a problem                                      (x)
//   [banner: Not sent / You are offline, only after a send fails]
//   Your email, if you want a reply   (visitors only)
//   [ What happened? Ideas are welcome too.            ]
//   [ Page and device details               (switch on) ]
//   [ What is sent v  -> Page, Device, Browser, You, Time ]
//   (lock) Only the AI Safety India team sees this.
//                                   [Email us instead] [Send]
// Thanks: a check, "Thanks, the team has it", where a reply goes, Done.
// The phone shows it as a sheet from the bottom with a grab bar; a desktop as a centred panel on the paper.
// Everything a person typed or the browser reports is put in with esc() or textContent, never as markup.
import { esc } from '../../static/esc.js';
import { icon } from '../../static/vendor/lucide.js';
import { COPY, LIMITS } from './report.logic.js';

/** The five plain lines of "What is sent". sent: { page, device, browser, you, time } */
export function sentRows(sent = {}) {
  const rows = [['Page', sent.page || 'Not known'], ['Device', sent.device || 'Not known'], ['Browser', sent.browser || 'Not known'], ['You', sent.you || 'Not signed in'], ['Time', sent.time || '']];
  return rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('');
}

/** The banner above the box after a failed send: [title, line, tone] */
export function bannerOf(kind) {
  if (kind === 'offline') return [COPY.offlineTitle, COPY.offlineLine, 'warn'];
  if (kind === 'busy') return [COPY.busyTitle, COPY.busyLine, 'bad'];
  if (kind === 'closed') return [COPY.busyTitle, COPY.closedLine, 'bad'];
  return [COPY.errorTitle, COPY.errorLine, 'bad'];
}
export function bannerHtml(kind) {
  const [t, l, tone] = bannerOf(kind);
  return `<span class="rp-bi" aria-hidden="true">${icon(tone === 'warn' ? 'circle-off' : 'triangle-alert', { size: 20 })}</span><span class="rp-btx"><b>${esc(t)}</b><span>${esc(l)}</span></span>`;
}

/** Where a reply will go, on the thank-you screen */
export const thanksLine = (signedIn, email) => (signedIn ? (email ? COPY.thanksMember(email) : COPY.thanksNoEmail) : COPY.thanksVisitor);

/** The whole sheet. vm: { signedIn, sent, details (on unless the person switched it off) } */
export function sheetHtml(vm = {}) {
  const on = vm.details !== false;
  return `<div class="rp-grab" aria-hidden="true"></div>
<div class="rp-write" id="rp-write">
<div class="rp-bar"><h1 class="rp-title" id="rp-t" tabindex="-1">${esc(COPY.title)}</h1><button type="button" class="rp-x" data-act="close" aria-label="Close">${icon('x', { size: 16 })}</button></div>
<div class="rp-banner" id="rp-banner" role="alert" hidden></div>
<form class="rp-form" id="rp-form" novalidate>
<div class="rp-field" id="rp-email-row"${vm.signedIn ? ' hidden' : ''}><label for="rp-email">${esc(COPY.emailLabel)}</label><input id="rp-email" name="email" type="email" inputmode="email" autocomplete="email" maxlength="${LIMITS.email}" placeholder="${esc(COPY.emailPlaceholder)}"></div>
<label class="rp-vh" for="rp-text">${esc(COPY.prompt)}</label>
<textarea class="rp-text" id="rp-text" name="text" rows="5" maxlength="${LIMITS.text}" placeholder="${esc(COPY.prompt)}" data-autofocus></textarea>
<div class="rp-trap" aria-hidden="true"><label for="rp-website">Website</label><input id="rp-website" name="website" type="text" tabindex="-1" autocomplete="off"></div>
<div class="rp-group">
<div class="rp-row"><div class="rp-rtx"><span class="rp-rt" id="rp-dt">${esc(COPY.details)}</span><button type="button" class="rp-disc" id="rp-disc" aria-expanded="false" aria-controls="rp-sent">${esc(COPY.whatSent)}${icon('chevron-down', { size: 16 })}</button></div>
<button type="button" class="rp-sw" id="rp-sw" role="switch" aria-checked="${on}" aria-labelledby="rp-dt"><span aria-hidden="true"></span></button></div>
<dl class="rp-sent" id="rp-sent" hidden>${sentRows(vm.sent)}</dl>
</div>
<p class="rp-note">${icon('lock', { size: 16 })}<span>${esc(COPY.notice)}</span></p>
<p class="rp-err" id="rp-err" role="status"></p>
<div class="rp-acts"><a class="rp-btn plain" id="rp-mail" href="mailto:" hidden>${esc(COPY.emailInstead)}</a><button type="submit" class="rp-btn fill" id="rp-send" aria-disabled="true">${esc(COPY.send)}</button></div>
</form>
</div>
<div class="rp-thanks" id="rp-thanks" hidden>
<div class="rp-bar end"><button type="button" class="rp-x" data-act="close" aria-label="Close">${icon('x', { size: 16 })}</button></div>
<span class="rp-done-ic" aria-hidden="true">${icon('check', { size: 24 })}</span>
<h2 class="rp-title" id="rp-tt" tabindex="-1">${esc(COPY.thanksTitle)}</h2>
<p class="rp-lead" id="rp-tl">${esc(thanksLine(vm.signedIn, vm.email))}</p>
<div class="rp-acts"><button type="button" class="rp-btn fill" data-act="close">${esc(COPY.done)}</button></div>
</div>`;
}
