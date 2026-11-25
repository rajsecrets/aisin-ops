// AISIN Forms, the home: the pure markup (mockups/m10-forms, approved 24 Nov 2026, the calm Live card).
//
// WIREFRAME
//   one Live card for the open form with the most answers: the state line with a small ring (open, closes in n days),
//     the form's title in the title face, "19 answers, 3 today", and on the right one quiet line of what to watch
//     ("6 started but not sent. A reminder goes Fri 28 Nov.") with the newest faces. The link is in the right-click menu.
//   then every form in one compact table (the kit's table.js): name, state as a Tonal pill, answers, closes.
//   A row opens the form; right click: Open, Answers, Automations, Copy link.
// Answers today, started but not sent and the newest people come from api.home(), which the server does not give yet:
// the live card then shows only what is real (the count). No value reaches the page without esc().

import { faceHtml } from '../ui/face.js';
import { pillHtml } from '../ui/pill.js';
import { tableHtml } from '../ui/table.js';
import { daysLeft, esc, when } from './ui.js';

export const stateWord = (f, now) => {
  if (f.trashed || f.state === 'Withdrawn') return 'Withdrawn';
  if (!Number.isInteger(f.liveVersion)) return 'Draft';
  if (f.closesAt && f.closesAt <= now) return 'Closed';
  return 'Live';
};
// ink for fine, crimson for needs you, nothing else (guide section 4): no green Live
const STATE_HUE = { Live: 'grey', Draft: 'grey', Closed: 'grey', Withdrawn: 'brand' };

/** the toolbar's tool: New form, for the team, when there is a list to add to (the empty state has its own) */
export const listTools = (forms, canCreate) => (canCreate && forms.length ? '<button type="button" class="fx-btn is-main" data-act="new">New form</button>' : '');

/** the open form the Live card shows: the live one with the most answers, or none */
export const heroOf = (forms, now) => [...forms].filter((f) => stateWord(f, now) === 'Live').sort((a, b) => (b.answerCount || 0) - (a.answerCount || 0))[0] || null;

/** the small ring: how much of the open time is gone (0 to 1), drawn with a dash length, never a style attribute */
function ring(f, now) {
  const left = daysLeft(f.closesAt, now);
  const part = left == null ? 0 : Math.max(0.08, Math.min(1, 1 - left / 14));
  const c = 2 * Math.PI * 6;
  return `<svg class="fx-ring" viewBox="0 0 16 16" aria-hidden="true" focusable="false"><circle cx="8" cy="8" r="6"/><circle class="fx-ring-on" cx="8" cy="8" r="6" stroke-dasharray="${(part * c).toFixed(1)} ${c.toFixed(1)}"/></svg>`;
}

function hero(f, home, { now, mockQ }) {
  const left = daysLeft(f.closesAt, now);
  const st = f.closesAt ? `Open, closes in ${left === 1 ? '1 day' : `${left} days`}` : 'Open, no close time';
  const n = f.answerCount || 0;
  const today = home && Number.isInteger(home.today) ? `, <b>${home.today}</b> today` : '';
  const side = home
    ? `<div class="fx-hside">
${Number.isInteger(home.started) ? `<p class="fx-hone"><b>${home.started}</b> started but not sent.${home.reminder ? ` ${esc(home.reminder)}.` : ''}</p>` : ''}
${home.newest?.length ? `<span class="fx-hfaces" aria-hidden="true">${home.newest.slice(0, 5).map((p) => faceHtml(p, { size: 24 })).join('')}</span><p class="fx-hnew">Newest: ${esc(home.newest[0].name.split(' ')[0])}, ${esc(home.newest[0].when)}</p>` : ''}
</div>`
    : '';
  return `<a class="fx-hero" href="results?f=${encodeURIComponent(f.id)}${esc(mockQ)}" data-form="${esc(f.id)}" data-ctx="form">
<div class="fx-hmain"><p class="fx-hst">${ring(f, now)}<span>${esc(st)}</span></p><h2 class="fx-htitle">${esc(f.title || 'Untitled form')}</h2><p class="fx-hbig"><b>${n}</b> ${n === 1 ? 'answer' : 'answers'}${today}</p></div>
${side}</a>`;
}

export function renderList(forms, { now, mockQ = '', canCreate, home = null, sort = null }) {
  if (!forms.length) {
    return `<main class="fx-main"><div class="fx-col"><div class="fx-empty"><h1 tabindex="-1" data-focus>No forms yet</h1><p>${canCreate ? 'Make one with New form. It stays a draft until you publish it.' : 'Forms shared with you appear here.'}</p>${canCreate ? '<button type="button" class="fx-btn is-main" data-act="new">New form</button>' : ''}</div></div></main>`;
  }
  const top = heroOf(forms, now);
  // the open form on the card is not repeated in the table (one fact, once: declutter 25 Nov)
  const rows = forms.filter((f) => f !== top).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)).map((f) => ({ ...f, st: stateWord(f, now) }));
  const columns = [
    { key: 'title', label: 'Form', icon: 'text', cell: (f) => `<a class="fx-tname" href="build?f=${encodeURIComponent(f.id)}${esc(mockQ)}">${esc(f.title || 'Untitled form')}</a>` },
    { key: 'st', label: 'State', icon: 'status', cell: (f) => pillHtml(f.st, { color: STATE_HUE[f.st] }) },
    { key: 'answerCount', label: 'Answers', icon: 'number', type: 'number', align: 'end', cell: (f) => `${f.answerCount || 0}<span class="vh"> ${(f.answerCount || 0) === 1 ? 'answer' : 'answers'}</span>` },
    { key: 'closesAt', label: 'Closes', icon: 'date', type: 'date', cell: (f) => esc(f.closesAt ? when(f.closesAt, now) : f.st === 'Draft' ? 'Not live yet' : 'No close time') },
  ];
  // the page has one title, the app name; the open form on the cream card is its subject (an h2)
  return `<main class="fx-main"><div class="fx-col fx-home">
<h1 class="fx-h1" tabindex="-1" data-focus>Forms</h1>
${top ? hero(top, home, { now, mockQ }) : ''}
${rows.length ? `<p class="fx-label">${top ? 'Other forms' : 'Every form'}</p>
<div class="fx-tablebox" data-table>${tableHtml({ columns, rows, rowKey: (f) => f.id, label: 'Forms', frozen: true, sort })}</div>` : ''}
</div></main>`;
}
export const renderSkeleton = () => '<main class="fx-main"><div class="fx-skel" aria-busy="true"><i></i><i></i><i></i></div></main>';
export const renderError = () => '<main class="fx-main"><div class="fx-empty"><h1 tabindex="-1" data-focus>The forms could not load</h1><p>Check your connection and try again.</p><button type="button" class="fx-btn is-main" data-act="retry">Try again</button></div></main>';
