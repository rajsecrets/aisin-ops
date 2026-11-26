// The kit catalogue (/admin-v3/kit, sample mode and the team only): every element of web/src/astro/ui/ live, with its
// options, so builders and the owner can see what exists before drawing anything new (AGENT-GUIDE.md section 6).
// Not in the sidebar. Sample data only.
import { esc } from '../../static/esc.js';
import * as K from '../admin-v2/inbox.kit.js';
import { mountDateField, nextMonth } from '../ui/calendar.js';
import { openMenu } from '../ui/ctx.js';
import { dateHtml, openDatePicker, timeHtml, whenText } from '../ui/datepick.js';
import { faceHtml, stackHtml, upgradeFaces } from '../ui/face.js';
import { errorSummaryHtml, fieldHtml, mountFields } from '../ui/fields.js';
import { mountPeek } from '../ui/peek.js';
import { openPeoplePicker, pillHtml as peoplePill } from '../ui/people.js';
import { HUES, pillHtml } from '../ui/pill.js';
import { selectHtml } from '../ui/select.js';
import { stepperHtml } from '../ui/stepper.js';
import { mountTable, nextSort, tableHtml } from '../ui/table.js';
import { mountTabbar, tabbarHtml } from '../ui/tabbar.js';
import { nowStripHtml, tabBarHtml as phoneTabsHtml } from '../ui/phone.js';
import { openSheet } from '../ui/sheet.js';
import { bindRowActions } from '../ui/swipe.js';
import { showToast } from '../ui/toast.js';

const TEAM = [
  { id: 'u1', name: 'Priya Nair', role: 'Event owner' },
  { id: 'u2', name: 'Dev Malhotra', role: 'On-site lead' },
  { id: 'u3', name: 'Isha Rao', role: 'Comms' },
  { id: 'u4', name: 'Om Kapoor', role: 'Ops' },
];
const ROWS = [
  { id: 'a1', name: 'Meera Shah', track: 'Technical', city: 'Mumbai', score: 8 },
  { id: 'a2', name: 'Karan Gill', track: 'Governance', city: 'Chandigarh', score: 6 },
  { id: 'a3', name: 'Lina D Souza', track: 'Technical', city: 'Goa', score: 9 },
  { id: 'a4', name: 'Waqar Ali', track: 'Governance', city: 'Srinagar', score: 7 },
];
const FIELDS = [
  { id: 'kf-name', label: 'Your name', kind: 'name' },
  { id: 'kf-email', label: 'Email', kind: 'email', help: 'We write only about your application.' },
  { id: 'kf-track', label: 'Which track?', kind: 'radio', options: [['technical', 'Technical'], ['governance', 'Governance']] },
  { id: 'kf-why', label: 'Why does this matter to you now?', kind: 'longtext', maxWords: 150, help: 'Type - and a space for a list. Ctrl B for bold, Ctrl K for a link.', value: 'I work on **evals** and keep seeing:\n- tests that miss real use\n- no time to read the research' },
  { id: 'kf-site', label: 'Website or LinkedIn', kind: 'url', optional: true },
];

const section = (id, title, note, body) => `<section class="kt-sec" id="${id}"><h2 class="kt-h">${esc(title)}</h2><p class="kt-note">${esc(note)}</p>${body}</section>`;

export async function boot({ root = document.getElementById('kit-v3'), loc = location, doc = document } = {}) {
  if (!root) return;
  const R = K.reviewOf(loc.search, loc.hostname);
  const shell = await K.waitShell();
  const team = ['admin', 'operator', 'reviewer'].includes(shell?.me?.role);
  if (!R.mock || !team) {
    root.innerHTML = '<div class="ax-inner"><h1 class="kt-title">Kit</h1><p class="ax-group ax-empty">The kit catalogue opens in sample mode for the team only.</p></div>';
    return;
  }
  const today = new Date().toISOString().slice(0, 10);
  let sort = null;
  let density = 'compact';
  let when = { start: today, end: null, time: '' };
  let picked = ['u1', 'u3'];
  const cols = [
    { key: 'name', label: 'Name', icon: 'text', cell: (r) => `<span class="kt-nm">${faceHtml({ uid: r.id }, { size: 20 })}${esc(r.name)}</span>` },
    { key: 'track', label: 'Track', icon: 'select', cell: (r) => pillHtml(r.track) },
    { key: 'city', label: 'City', icon: 'text' },
    { key: 'score', label: 'Score', icon: 'number', align: 'end' },
  ];
  const table = () => tableHtml({ columns: cols, rows: ROWS, sort, density, frozen: true, label: 'Sample applications', summary: [{ key: 'name', kind: 'count' }, { key: 'score', kind: 'avg' }] });
  root.innerHTML = `<div class="ax-inner kt">
    <h1 class="kt-title">Kit</h1>
    <p class="kt-lead">Every shared element, live. Use these; never draw a new one. Files: web/src/astro/ui/. Sample data only.</p>
    ${section('kt-pills', 'Tag pills (pill.js)', 'The Tonal system: ten hues from one OKLCH rule, every pair at least 5.7:1. A known value keeps its hue in every table; others get a stable hue from the text. The crimson hue is used only by name.',
      `<div class="kt-row">${HUES.map((h) => pillHtml(h, { color: h })).join('')}</div><div class="kt-row">${['Technical', 'Governance', 'Mumbai', 'Delhi', 'Student', 'Senior'].map((t) => pillHtml(t)).join('')}</div>`)}
    ${section('kt-date', 'Date field (calendar.js)', 'The one date element for every form. Shows the date in words, takes typing (5 Jan, 5/1/27), opens the calendar from the button, Enter or Alt and Down. Under 600 px it is a bottom sheet.',
      `<div class="kt-form"><label class="pt-flabel" for="kt-start">When could you start? <span class="pt-fopt">(optional)</span></label><input id="kt-start" class="pt-finput" name="start"></div><p class="kt-out" id="kt-start-out" aria-live="polite">Value: none</p>`)}
    ${section('kt-sel', 'Menu, date and time fields (select.js, datepick.js)', 'The one menu for choosing a value: never the browser list. A quiet button with the value and a chevron; 32 px rows, a check on the chosen row, quiet group titles, counts as a grey number. Keys: Up and Down, type to jump, Enter, Esc, Tab. Custom lets people add their own value. A title keeps its own type. Dates open the kit calendar; times are the menu with Other time.',
      `<div class="kt-title-sel">${selectHtml({ id: 'kt-s-title', title: true, cls: 'kt-title', label: 'Event', value: 'blr', options: [['blr', 'Bengaluru AI Safety Sprint'], ['del', 'Delhi Evals Hackathon'], ['bom', 'Mumbai Policy Jam']] })}</div>
      <div class="kt-grid">
        <label class="pt-flabel" id="kt-s-co-l">Cohort</label>${selectHtml({ id: 'kt-s-co', labelledBy: 'kt-s-co-l', value: 'c2', options: [['all', 'All cohorts'], ['c1', 'Cohort 1'], ['c2', 'Cohort 2'], ['c3', 'Cohort 3']] })}
        <label class="pt-flabel" id="kt-s-box-l">Mailbox</label>${selectHtml({ id: 'kt-s-box', labelledBy: 'kt-s-box-l', value: 'inbox', options: [{ value: 'inbox', label: 'Inbox', count: 2, group: 'Mailboxes' }, { value: 'sent', label: 'Sent', group: 'Mailboxes' }, { value: 'f-apply', label: 'Cohort 2 application', count: 12, group: 'Form replies' }, { value: 'f-fb', label: 'Session feedback', group: 'Form replies' }] })}
        <label class="pt-flabel" id="kt-s-city-l">City</label>${selectHtml({ id: 'kt-s-city', labelledBy: 'kt-s-city-l', value: 'Bengaluru', options: [['Delhi', 'Delhi'], ['Bengaluru', 'Bengaluru'], ['Mumbai', 'Mumbai']], custom: { label: 'Other place...', placeholder: 'Type a city' } })}
        <label class="pt-flabel" id="kt-s-day-l">Day</label>${dateHtml({ id: 'kt-s-day', labelledBy: 'kt-s-day-l', value: today, label: 'Day' })}
        <label class="pt-flabel" id="kt-s-time-l">Start</label>${timeHtml({ id: 'kt-s-time', labelledBy: 'kt-s-time-l', value: '18:30' })}
      </div><p class="kt-out" id="kt-s-out" aria-live="polite">Change a value to see it here.</p>`)}
    ${section('kt-stp', 'Number with minus and plus (stepper.js)', 'Every number people change: click the number and type it (Enter or leaving saves, Esc puts it back), or tap minus and plus. Up and Down step, Home and End go to the limits. The unit stays as a quiet word. Fires change once per saved number.',
      `<div class="kt-grid"><label class="pt-flabel" id="kt-stp-a-l">Seats</label>${stepperHtml({ id: 'kt-stp-a', labelledBy: 'kt-stp-a-l', value: 20, min: 1, max: 500, unit: ['seat', 'seats'] })}
        <label class="pt-flabel" id="kt-stp-b-l">Emails a day, at most</label>${stepperHtml({ id: 'kt-stp-b', labelledBy: 'kt-stp-b-l', value: 200, min: 50, max: 2000, step: 50, unit: 'email' })}
        <label class="pt-flabel" id="kt-stp-c-l">Off</label>${stepperHtml({ id: 'kt-stp-c', labelledBy: 'kt-stp-c-l', value: 3, min: 1, max: 14, unit: 'day', disabled: true })}
      </div><p class="kt-out" id="kt-stp-out" aria-live="polite">Change a number to see it here.</p>`)}
    ${section('kt-dp', 'Date picker for the Admin (datepick.js)', 'The same calendar with Today, Tomorrow, Next week, a range and a time. Used by Hackathons.',
      `<button type="button" class="kt-btn" id="kt-dp">${esc(whenText(when))}</button>`)}
    ${section('kt-fields', 'Form fields (fields.js, richtext.js)', 'Label above, help under it, (optional) instead of stars, checked when you leave a field, an error list on submit, word counter. Long answers use the rich text field: select words and a small bubble offers bold, italic, link and lists (Aa for touch and keyboard; a bar above the keyboard on phones); start a line with a dash or 1. for a list; Ctrl B, Ctrl I, Ctrl K. Composer is the option for long essays. Stored as safe Markdown.',
      `<form class="kt-form" id="kt-form" novalidate><div id="kt-esum"></div>${FIELDS.map(fieldHtml).join('')}<button type="submit" class="kt-btn kt-main">Check answers</button></form>`)}
    ${section('kt-table', 'Table and side panel (table.js, peek.js)', 'Compact rows, a face beside each name, the name column stays put, sort by a header, totals at the bottom. Click a row for the floating panel; right-click for the menu.',
      `<div class="kt-row" role="group" aria-label="Row height">${['short', 'compact', 'medium', 'tall'].map((d) => `<button type="button" class="kt-btn kt-den" data-den="${d}" aria-pressed="${d === density}">${d}</button>`).join('')}</div><div id="kt-tablebox">${table()}</div>`)}
    ${section('kt-people', 'People picker and faces (people.js, face.js)', 'Faces never show initials. Several people per thing.',
      `<div class="kt-row"><span id="kt-pill">${peoplePill(TEAM.filter((p) => picked.includes(p.id)), { id: 'kt-pp' })}</span>${stackHtml(TEAM.map((p) => ({ uid: p.id })), { size: 24, max: 4 })}</div>`)}
    ${section('kt-toast', 'Toast with Undo (toast.js)', 'Every change can be undone for a few seconds.', '<button type="button" class="kt-btn" id="kt-toast">Remove a step</button>')}
    ${section('kt-tabs', 'Top tab bar (tabbar.js)', 'Spaces at the top, hidden until the pointer reaches the top edge, on keyboard focus, or the handle on touch. Pin keeps it shown. Shown here in a box; not in the frame yet.',
      `<div class="kt-tabbox">${tabbarHtml({ spaces: [{ key: 'home', label: 'Home', href: '#kt-tabs' }, { key: 'cohort', label: 'Cohort 2', href: '#kt-tabs', count: 3 }, { key: 'hack', label: 'Hackathons', href: '#kt-tabs' }, { key: 'suite', label: 'Suite', href: '#kt-tabs' }], current: 'cohort' })}<p class="kt-note">Shown here as it looks when open. In the frame it opens at the top edge.</p></div>`)}
    ${section('kt-phone', 'Phone shell (phone.js, sheet.js, swipe.js)', 'Under 760 px the Admin is a phone app: four tabs at the bottom (a crimson number for waiting work), the Now strip on top of them while a class is live, bottom sheets for every menu (drag the handle down, Esc or Close), and rows that swipe left for their first two actions; a long press or right click opens the same list as a menu.',
      `<div class="kt-phone"><div class="kt-ph-rows" id="kt-ph-rows" role="list" aria-label="Sample rows">${['Meera Shah', 'Karan Gill'].map((n, i) => `<div class="kt-ph-row" role="listitem" tabindex="0" data-ctx="row" data-i="${i}">${faceHtml({ uid: `a${i + 1}` }, { size: 32 })}<span>${esc(n)}</span></div>`).join('')}</div>
        <button type="button" class="kt-btn" id="kt-ph-sheet">Open a sheet</button>
        <div class="kt-ph-dock">${nowStripHtml({ title: 'Group D, in class', until: '10:00 pm', warn: 'not checked in', href: '#kt-phone', frac: 0.7 })}${phoneTabsHtml({ current: 'today', tabs: [{ key: 'today', label: 'Today', href: '#kt-phone', badge: { n: 4, urgent: true } }, { key: 'cohort', label: 'Cohort', href: '#kt-phone' }, { key: 'calendar', label: 'Calendar', href: '#kt-phone' }, { key: 'inbox', label: 'Inbox', href: '#kt-phone', badge: { n: 3, urgent: true } }] })}</div></div>`)}
  </div>`;
  upgradeFaces(root);

  // date field
  const out = root.querySelector('#kt-start-out');
  mountDateField(root.querySelector('#kt-start'), {
    today,
    min: today,
    label: 'when could you start',
    chips: [['As soon as possible', 'asap'], ['Next month', nextMonth(today)], ['Not sure yet', 'unsure']],
    onChange: (v) => (out.textContent = `Value: ${v || 'none'}`),
  });
  root.addEventListener('datefield:invalid', () => (out.textContent = 'That date is not clear. Try 5 Jan 2027, or pick one.'));

  // menus, dates and times: each fires change on its button with the value
  root.querySelector('#kt-sel').addEventListener('change', (e) => {
    const b = e.target.closest('.pt-pick');
    if (b) root.querySelector('#kt-s-out').textContent = `${b.id.replace('kt-s-', '')}: ${b.value || 'none'}`;
  });

  // steppers: one change event per saved number
  root.querySelector('#kt-stp').addEventListener('change', (e) => {
    if (e.target.classList.contains('pt-stp-in')) root.querySelector('#kt-stp-out').textContent = `${e.target.id.replace('kt-stp-', '')}: ${e.target.value}`;
  });

  // admin date picker
  const dp = root.querySelector('#kt-dp');
  dp.addEventListener('click', () => openDatePicker(dp, { ...when, today, onDone: (w) => { when = w; dp.textContent = whenText(w); } }));

  // fields
  const form = mountFields(root.querySelector('#kt-form'), FIELDS, { today });
  root.querySelector('#kt-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const errs = form.check();
    const box = root.querySelector('#kt-esum');
    box.innerHTML = errorSummaryHtml(errs);
    if (errs.length) box.firstElementChild.focus();
    else showToast('All answers look right');
  });

  // table, density, peek, menu
  const peek = mountPeek({
    label: 'Application',
    keys: () => ROWS.map((r) => r.id),
    rowSelector: '#kt-tablebox tr[data-row]',
    render: (id) => {
      const r = ROWS.find((x) => x.id === id);
      return `<div class="kt-pk"><h3 class="kt-pkh">${esc(r.name)}</h3><p class="kt-note">${pillHtml(r.track)} ${esc(r.city)}. Score ${r.score}.</p></div>`;
    },
  });
  const wireTable = () =>
    mountTable(root.querySelector('#kt-tablebox'), {
      onRow: (id, el) => peek.open(id, el),
      onSort: (key) => {
        sort = nextSort(sort, key);
        root.querySelector('#kt-tablebox').innerHTML = table();
        upgradeFaces(root);
      },
    });
  wireTable();
  root.addEventListener('click', (e) => {
    const d = e.target.closest('[data-den]');
    if (!d) return;
    density = d.dataset.den;
    root.querySelectorAll('[data-den]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.den === density)));
    root.querySelector('#kt-tablebox').innerHTML = table();
    upgradeFaces(root);
  });
  root.querySelector('#kt-tablebox').addEventListener('contextmenu', (e) => {
    const row = e.target.closest('tr[data-row]');
    if (!row) return;
    e.preventDefault();
    openMenu(e.clientX, e.clientY, [{ key: 'open', label: 'Open' }, { key: 'email', label: 'Copy email' }, '-', { key: 'rm', label: 'Remove', danger: true }], (k) => showToast(k === 'open' ? 'Opens the application' : k === 'email' ? 'Copied the email' : 'Removed', { undo: k === 'rm' ? () => showToast('Undone') : null }), { back: row });
  });

  // people
  root.addEventListener('click', (e) => {
    const p = e.target.closest('#kt-pill button, #kt-pill [data-people]');
    if (!p) return;
    openPeoplePicker(p, {
      team: TEAM,
      selected: picked,
      onChange: (sel) => {
        picked = sel;
        root.querySelector('#kt-pill').innerHTML = peoplePill(TEAM.filter((x) => picked.includes(x.id)), { id: 'kt-pp' });
        upgradeFaces(root);
      },
    });
  });

  // toast
  root.querySelector('#kt-toast').addEventListener('click', () => showToast('Removed. Setup and tech check', { undo: () => showToast('Undone') }));

  // tab bar (in its box)
  mountTabbar(root.querySelector('.kt-tabbox .pt-tabbar'), { storage: null });
  // phone parts: a sheet, and rows with one list of actions (swipe on touch, long press, right click)
  const shBtn = root.querySelector('#kt-ph-sheet');
  shBtn.addEventListener('click', () => openSheet({ title: 'Move the class', back: shBtn, html: '<p class="kt-note">Group D, class 3. Drag the handle down to close.</p><button type="button" class="kt-btn kt-main" data-sheet-close>Move and tell them</button>' }));
  bindRowActions(root.querySelector('#kt-ph-rows'), '.kt-ph-row', () => [{ key: 'later', label: 'Not now' }, { key: 'done', label: 'Done' }, '-', { key: 'rm', label: 'Remove', danger: true }], (k, row) => showToast(`${k === 'later' ? 'Moved to later' : k === 'done' ? 'Marked done' : 'Removed'}: ${row.textContent.trim()}`));

  doc.title = 'Kit · AI Safety India Admin';
}
