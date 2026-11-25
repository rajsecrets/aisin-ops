// Report a problem in the admin Inbox (connector 4): the message of a "Problem report" and the Mark fixed sheet.
// Pure markup; inbox.view.js renderSub hands a 'problem' submission here. Approved look: mockups/report-problem/
// inbox.html (png/inbox-desktop.png, inbox-desktop-fixed.png, inbox-phone-report.png).
//
// WIREFRAME
//   (More) (x)
//   PROBLEM REPORT                       crimson label
//   Ananya Krishnan                      the person, or Visitor
//   ananya.k@gmail.com                   or "No email given"
//   [ the words they wrote, as plain text, line breaks kept ]
//   Page     aisafetyindia.org/events    a link only when https on a host of shared/sites.js; else plain text
//   Device   iPhone, iOS 18, Safari 18, 390 by 844
//   Person   Signed in / Visitor, not signed in
//   Sent     Tue 1 Dec, 21:41
//   Reference PRB-4K7Q
//   [Mark fixed] [Reply]                 (Done: [Reopen] [Reply])
// Mark fixed: a switch "Email <first> that it is fixed" (on when there is an address), the message, one line on Undo,
// and the one filled button. Text only: every value goes through esc(), so nothing a person typed becomes markup.
import { siteForHost } from '../../../../../shared/sites.js';
import { esc, group, moreMenu, row } from '../inbox.kit.js';

const XICON = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>';
const EXT = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/></svg>';

/** The page as a link: only an https address on one of our hosts (a website host or an app host), else null */
export function pageLink(page) {
  try {
    const u = new URL(String(page || ''));
    if (u.protocol !== 'https:' || u.username || u.password || u.port || !siteForHost(u.hostname)) return null;
    return { href: u.origin + u.pathname, text: (u.host + u.pathname).replace(/\/$/, '') };
  } catch {
    return null;
  }
}

/** "iPhone, iOS 18, Safari 18, 390 by 844" */
export function deviceLine(a = {}) {
  const vp = /^(\d{2,5})x(\d{2,5})$/.exec(String(a.viewport || ''));
  return [a.device, a.browser, vp ? `${vp[1]} by ${vp[2]}` : ''].map((x) => String(x || '').trim()).filter(Boolean).join(', ');
}

const first = (s) => (s.person && s.person !== 'Visitor' && /^[\p{L}\p{M}'-]{1,40}$/u.test(s.f || '') ? s.f : '');

/** The More menu of a report: no "Mark as spam" step is lost, the rest as every message */
function reportMenu(s, me, admin) {
  const items = [];
  if (s.status !== 'new' && s.status !== 'spam') items.push({ act: 'set', id: 'new', label: 'Mark as new' });
  if (s.status !== 'in_progress' && s.status !== 'spam') items.push({ act: 'set', id: 'in_progress', label: 'Mark in progress' });
  items.push({ act: 'mine', label: s.assignee === me?.uid ? 'Unassign me' : 'Assign to me' });
  if (s.email) items.push({ act: 'copy', label: 'Copy email address' });
  items.push({ act: 'copy-link', label: 'Copy link' });
  if (s.status !== 'spam') items.push({ act: 'spam', label: 'Mark as spam' });
  if (admin) items.push({ act: 'delete', label: 'Delete' });
  return items;
}

/** A problem report, opened. vm: { me, admin, tz, now, whenFull(d, tz, now) } */
export function renderReport(s, vm = {}) {
  const a = s.answers || {};
  const link = pageLink(a.page || '');
  const page = link
    ? `<li><a class="cm-row" href="${esc(link.href)}" target="_blank" rel="noopener noreferrer"><span class="cm-rb"><span class="cm-tx"><span class="cm-tt">Page</span><span class="cm-ts rp-ib-link">${esc(link.text)} ${EXT}</span></span></span></a></li>`
    : row({ title: 'Page', line: String(a.page || '') || 'Not sent' });
  const when = typeof vm.whenFull === 'function' ? vm.whenFull(s.at, vm.tz, vm.now) : '';
  const rows = [
    page,
    row({ title: 'Device', line: deviceLine(a) || 'Not sent' }),
    row({ title: 'Person', line: s.person === 'Visitor' ? 'Visitor, not signed in' : 'Signed in' }),
    ...(when ? [row({ title: 'Sent', line: when })] : []),
    ...(s.ref ? [row({ title: 'Reference', line: s.ref })] : []),
  ];
  const done = s.status === 'done';
  const acts = done
    ? '<button type="button" class="cm-btn gray" data-act="set" data-id="in_progress">Reopen</button>'
    : '<button type="button" class="cm-btn fill" data-act="fixed">Mark fixed</button>';
  const reply = s.email ? '<button type="button" class="cm-btn gray" data-act="reply">Reply</button>' : '';
  return `<div class="cm-grab" aria-hidden="true"></div><div class="cm-sheet-bar ib-bar">${moreMenu(reportMenu(s, vm.me, vm.admin), 'More actions')}<button type="button" class="cm-circ sm" data-close aria-label="Close">${XICON}</button></div>
<p class="rp-ib-label">Problem report${done ? ' · Fixed' : ''}</p>
<h2 id="kit-sh-t" tabindex="-1">${esc(s.person || 'Visitor')}</h2><p class="cm-lead">${esc(s.email || 'No email given')}</p>
<div class="rp-ib-msg">${esc(a.text || '')}</div>
${group(rows)}
<div class="cm-acts ib-acts rp-ib-acts">${acts}${reply}</div>`;
}

/** The default words of the email, in the team's voice */
export const fixedText = (s) => `Thanks for telling us${first(s) ? `, ${first(s)}` : ''}. We fixed it. Sorry for the trouble.`;

/** The Mark fixed sheet. on: the email switch */
export function renderFixed(s, on = !!s.email) {
  const who = first(s);
  const can = !!s.email;
  return `<div class="cm-grab" aria-hidden="true"></div><div class="cm-sheet-bar"><button type="button" class="cm-circ sm" data-close aria-label="Close">${XICON}</button></div>
<h2 id="kit-sh-t" tabindex="-1">Mark fixed</h2>
<ul class="cm-group"><li><div class="cm-row"><span class="cm-rb"><span class="cm-tx"><span class="cm-tt" id="rp-fx-l">${esc(who ? `Email ${who} that it is fixed` : 'Email them that it is fixed')}</span><span class="cm-ts">${esc(can ? s.email : 'No email address to write to')}</span></span>
<button type="button" class="rp-ib-sw" role="switch" data-act="toggle" aria-checked="${can && on}" aria-labelledby="rp-fx-l"${can ? '' : ' disabled'}><span aria-hidden="true"></span></button></span></div></li></ul>
<label class="cm-field" for="rp-fx-m"${can && on ? '' : ' hidden'}><span>Message</span><textarea id="rp-fx-m" maxlength="2000" rows="4">${esc(fixedText(s))}</textarea></label>
<p class="cm-small rp-ib-note">The report moves to Done. Undo stays open for 10 seconds; the email waits until then.</p>
<div class="cm-stack"><button type="button" class="cm-btn fill" data-act="confirm-fixed">Mark fixed</button></div>`;
}
