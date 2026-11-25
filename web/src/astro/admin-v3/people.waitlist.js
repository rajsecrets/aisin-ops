// The new Admin (v3), People > Waitlist: the ranked list of one track, drawn from what the old Admin's Waitlist reads
// (admin-v2/waitlist.js: the cohortWaitlist* callables; the server writes every time in the viewer's zone already, so
// nothing here formats a date). Pure string building, every value through esc(). Styles: people.css. Taps:
// people.client.js.
//
//   the one thing that needs you, when there is one: a line and the one main button (Offer the place, Release
//     places, Close the list)
//   the list in rank order: position, name, one quiet line, and a state word only when it is not "Waiting";
//     seven rows, then "Show all 12"
//   a row with something to do opens a sheet: the facts, then Move up, Move down, Withdraw offer, Put back, Remove;
//     the last three ask once, with a reason that is kept in the log

import { esc } from '../../static/esc.js';

export const SHOWN = 7;

// the approval that asks for a decision now is the main button; Close the list otherwise waits in the "more" menu
export function asks(view) {
  const a = view?.approvals || [];
  const low = a.find((x) => x.kind === 'lowConfirmRate');
  const ask = a.find((x) => x.kind === 'waitlistOffer');
  const close = a.find((x) => x.kind === 'waitlistClose');
  return { main: low || ask || close || null, close: low || ask ? close || null : null };
}

/** The line above the list and its button: { text, button, id } or { text } or null. */
export function askLine(view) {
  const { main } = asks(view);
  const p = main?.payload || {};
  if (main?.kind === 'lowConfirmRate') return { text: `Offers are paused: ${p.confirmedShare} percent confirmed, ${p.minShare} needed. Check the emails reached people.`, button: 'Release places', id: main.id };
  if (main?.kind === 'waitlistOffer') return { text: `${p.seats} ${p.seats === 1 ? 'place is' : 'places are'} free, ${view.replyHours} hours each to confirm.`, button: p.seats === 1 ? 'Offer the place' : `Offer ${p.seats} places`, id: main.id };
  if (main?.kind === 'waitlistClose') return { text: `Week 1 is over. ${p.waiting} still waiting get the next cohort link.`, button: 'Close the list', id: main.id };
  if (view?.phase === 'closed') return { text: 'Offers are closed. Offers already out stay valid.' };
  if (view?.phase === 'before' && view.firstOfferText) return { text: `Offers start ${view.firstOfferText}.` };
  return null;
}

const ACT_ORDER = ['withdraw', 'putBack', 'remove'];
/** What may be done with a row, in the order the buttons show. */
export const actsOf = (r, view) => ACT_ORDER.filter((a) => (r.actions || []).includes(a) && !(a === 'putBack' && view?.phase === 'closed'));
export const waitingIds = (view) => (view?.rows || []).filter((r) => r.state === 'Waiting').map((r) => r.id);
const movable = (r, view) => (r.actions || []).includes('move') && view?.phase !== 'closed' && waitingIds(view).length > 1;
const opens = (r, view) => actsOf(r, view).length > 0 || movable(r, view);

/** The order after moving one waiting person up (-1) or down (1), or null when they are at the end already. */
export function movedOrder(view, id, delta) {
  const ids = waitingIds(view);
  const i = ids.indexOf(id);
  const j = i + delta;
  if (i < 0 || j < 0 || j >= ids.length) return null;
  ids.splice(j, 0, ids.splice(i, 1)[0]);
  return ids;
}

function row(r, view) {
  const word = r.state === 'Waiting' ? '' : esc(r.stateLabel || r.state);
  const inside = `<span class="pv-wpos">${r.position ? esc(r.position) : ''}</span><b>${esc(r.name)}</b><span>${esc(r.note || r.zone || '')}</span><span>${word}</span>`;
  return opens(r, view)
    ? `<li class="pp-li"><button type="button" class="pv-tr pv-wl" data-wl-row="${esc(r.id)}" aria-haspopup="dialog">${inside}</button></li>`
    : `<li class="pp-li"><div class="pv-tr pv-wl">${inside}</div></li>`;
}

/** The Waitlist inside the People page. view: one track's list from the server; all: past the first seven. */
export function renderWaitlist(view, { all = false } = {}) {
  if (!view) return '<p class="ax-group ax-empty" role="status">Loading the waitlist</p>';
  const rows = view.rows || [];
  if (!rows.length) return '<p class="ax-group ax-empty">Nobody is on this list yet.</p>';
  const ask = askLine(view);
  const top = ask
    ? `<div class="pv-ask"><p${ask.button ? '' : ' class="pv-quiet"'}>${esc(ask.text)}</p>${ask.button ? `<button type="button" class="p-button p-button-primary pv-btn" data-wl-approve="${esc(ask.id)}">${esc(ask.button)}</button>` : ''}</div>`
    : '';
  const cut = !all && rows.length > SHOWN + 1;
  const more = cut ? `<p class="pv-foot"><button type="button" class="p-button pv-btn" data-wl-all>Show all ${esc(rows.length)}</button></p>` : '';
  const rule = view.mode ? `<p class="pv-foot pv-quiet">${esc(`${view.mode} offers, ${view.replyHours} hours to reply, until ${view.lastOfferText || 'a date not set yet'}.`)}</p>` : '';
  return `${top}<ul class="ax-group pv-table" aria-label="${esc(`Waitlist, ${view.trackName || 'this track'}, in rank order`)}">${(cut ? rows.slice(0, SHOWN) : rows).map((r) => row(r, view)).join('')}</ul>${more}${rule}`;
}

export function renderWaitlistFailure(e) {
  const locked = /permission-denied/.test(String(e?.code || ''));
  return locked
    ? '<p class="ax-group ax-empty" role="status">Ask an admin for access to the waitlist.</p>'
    : '<div class="ax-group ax-empty" role="alert"><p>Could not load the waitlist. Check your connection and try again.</p><button type="button" class="p-button pv-btn" data-retry>Try again</button></div>';
}

const ASK = {
  remove: { h: (r) => `Remove ${r.name} from the waitlist?`, p: 'They stay out of every offer this cohort. They are not emailed.', ok: 'Remove' },
  withdraw: { h: (r) => `Withdraw the offer to ${r.name}?`, p: 'They get one short email. The place goes to the next person on the list at once.', ok: 'Withdraw offer' },
  putBack: { h: (r) => `Put ${r.name} back on the list?`, p: 'They return at their old rank and can be offered the next free place.', ok: 'Put back' },
};
export const WL_ACTIONS = Object.freeze(Object.keys(ASK));
export const doneWords = (kind, r) => ({ remove: `${r.name} removed.`, putBack: `${r.name} is back on the list.`, withdraw: `Offer to ${r.name} withdrawn.` })[kind];

/** The sheet of one row: the facts, then what may be done. */
export function rowSheet(r, view) {
  const o = r.offer;
  const n = waitingIds(view).length;
  const facts = [
    ['Status', r.stateLabel || r.state],
    r.position ? ['Position', `${r.position} of ${n}`] : null,
    r.zone ? ['Time zone', r.zone] : null,
    o?.sentText ? ['Offer sent', o.sentText] : null,
    o?.deadlineText ? ['Reply by', o.deadlineText] : null,
    o && Number.isInteger(o.remindersTotal) ? ['Reminders', `${o.remindersSent} of ${o.remindersTotal} sent`] : null,
  ].filter(Boolean);
  const move = movable(r, view)
    ? `<button type="button" class="p-button" data-wl-move="-1"${movedOrder(view, r.id, -1) ? '' : ' disabled'}>Move up</button><button type="button" class="p-button" data-wl-move="1"${movedOrder(view, r.id, 1) ? '' : ' disabled'}>Move down</button>`
    : '';
  const acts = actsOf(r, view).map((a) => `<button type="button" class="p-button" data-wl-ask="${a}">${esc(ASK[a].ok)}</button>`).join('');
  return `<div class="pv-form">
<h2 id="pv-sheet-h">${esc(r.name)}</h2>${r.note ? `<p class="pv-quiet">${esc(r.note)}</p>` : ''}
<dl class="pv-facts">${facts.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>
<div class="pv-sheet-b">${move}${acts}<button type="button" class="p-button p-button-primary" data-close data-autofocus>Done</button></div>
</div>`;
}

/** The one question before Remove, Withdraw offer or Put back, with the reason that is kept in the log. */
export function askSheet(kind, r, { problem = '', reason = '', busy = false } = {}) {
  const s = ASK[kind];
  if (!s) return '';
  return `<form class="pv-form" data-form="waitlist" data-kind="${esc(kind)}" novalidate>
<h2 id="pv-sheet-h">${esc(s.h(r))}</h2>
<p>${esc(s.p)}</p>
<label for="pv-w-r">Reason</label><textarea id="pv-w-r" name="reason" rows="3" maxlength="500" required data-autofocus${problem ? ' aria-invalid="true" aria-errormessage="pv-w-err"' : ''}>${esc(reason)}</textarea>
${problem ? `<p id="pv-w-err" class="pv-bad" role="alert">${esc(problem)}</p>` : ''}
<div class="pv-sheet-b"><button type="button" class="p-button" data-close${busy ? ' disabled' : ''}>Cancel</button><button type="submit" class="p-button p-button-primary"${busy ? ' disabled aria-busy="true"' : ''}>${esc(busy ? 'Saving' : s.ok)}</button></div>
</form>`;
}

// ---------- the one question before an email goes out (Offer places, Release places, Close the list) ----------

/** Above this many people the sheet names the first ones and says "and n more". */
export const NAMES_ALL = 20;
/** Names in a sentence: "Ana", "Ana and Ben", "Ana, Ben and Cara"; above NAMES_ALL the first twenty and "and n more". */
export function nameList(names) {
  const list = names.length > NAMES_ALL ? [...names.slice(0, NAMES_ALL), `${names.length - NAMES_ALL} more`] : names;
  return list.length > 1 ? `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}` : list[0] || '';
}
const peopleWord = (n) => `${n} ${n === 1 ? 'person' : 'people'}`;

/** What one approval will do: { count, h, p, ok } or null. The count and the names are the ones the email goes to. */
export function approvalAsk(view, approvalId) {
  const a = (view?.approvals || []).find((x) => x.id === approvalId);
  if (!a) return null;
  const waiting = (view.rows || []).filter((r) => r.state === 'Waiting').map((r) => r.name);
  const hours = `${view.replyHours} hours`;
  const p = a.payload || {};
  if (a.kind === 'waitlistOffer') {
    const who = waiting.slice(0, p.seats);
    const n = who.length || p.seats || 0;
    return { count: n, h: `Offer ${n === 1 ? 'the place' : `${n} places`} now?`, p: `${n === 1 ? 'One email goes' : `${n} emails go`} out now, to ${nameList(who)}. Each person has ${hours} to confirm.`, ok: n === 1 ? 'Offer the place' : `Offer ${n} places` };
  }
  if (a.kind === 'waitlistClose') {
    const n = waiting.length || p.waiting || 0;
    return { count: n, h: 'Close the list now?', p: `${peopleWord(n)} still waiting get an email with the next cohort link${waiting.length ? `: ${nameList(waiting)}` : ''}. Nobody else is offered a place in this cohort.`, ok: 'Close the list' };
  }
  if (a.kind === 'lowConfirmRate') {
    const who = Number.isInteger(p.seats) ? waiting.slice(0, p.seats) : [];
    return { count: who.length, h: 'Release the places now?', p: `Offers start again. ${who.length ? `${peopleWord(who.length)} get an email now: ${nameList(who)}.` : 'The next people on the list get an email now.'} Each person has ${hours} to confirm.`, ok: 'Release places' };
  }
  return null;
}

/** The confirm sheet: the sentence, a Cancel, and the one button that sends. It stays disabled while the call runs. */
export function approveSheet(ask, { problem = '', busy = false } = {}) {
  return `<form class="pv-form" data-form="approve" novalidate>
<h2 id="pv-sheet-h">${esc(ask.h)}</h2>
<p>${esc(ask.p)}</p>
${problem ? `<p class="pv-bad" role="alert">${esc(problem)}</p>` : ''}
<div class="pv-sheet-b"><button type="button" class="p-button" data-close data-autofocus${busy ? ' disabled' : ''}>Cancel</button><button type="submit" class="p-button p-button-primary"${busy ? ' disabled aria-busy="true"' : ''}>${esc(busy ? 'Sending' : ask.ok)}</button></div>
</form>`;
}
