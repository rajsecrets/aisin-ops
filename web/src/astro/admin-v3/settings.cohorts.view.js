// The new Admin (v3), Settings: the cohort sheets behind the one row "Cohorts". Pure string building; every value goes
// through esc() (src/static/esc.js, passed in with useEscape). The rules, the checks and the words are admin v2's
// cohort setup, used as they are: admin-v2/cohort-setup.logic.js (every key, what it allows, who may change it) and
// cohort-setup.testmode.js. settings.cohorts.client.js loads the cohorts and saves; styles are settings.css.
//
// Three sheets over Settings (the hash picks one, as for every Settings sheet):
//   #cohorts      the cohorts, newest first, five lines then "Show all"; the one main button is New cohort
//   #cohort-new   a name and what to start from (the defaults, or a copy of a cohort); one button, Create cohort
//   #cohort       one cohort: name and format, its tracks (on or off, add one), then four folded parts, one line each
//                 until opened: Who gets emails (test mode), Rules, Dates and deadlines (windows), Automatic steps
//                 (automations). All tracks or one track. One button, Save: a sheet saves with its button, the page's
//                 own controls save as you make them (the line under the Settings title says both).
// #cohort-new asks for the name, the tracks with their seats, and the three dates (open, close, course start).
//
// The hooks the client wires to:
//   data-co="open" + data-id | "new" | "all" | "reload" | "add-track" | "revert" | "save"
//   data-co-level="" | "<trackId>"         the level the folded parts show
//   data-co-sw="track:<id>" | "test" | "set:<key>" (role="switch")
//   data-co-f="name" | "format"            the two fields of the record itself
//   data-co-k="<key>" + data-co-kind="json" | "int" | "text"   one setting, at the level shown
//   details[data-co-fold], #co-track-name, #co-test-to, form[data-coform="new"] with #co-new-name and #co-new-src

import * as L from '../admin-v2/cohort-setup.logic.js';
import * as T from '../admin-v2/cohort-setup.testmode.js';
import { sheet, switchHtml } from './settings.view.js';
import { dateHtml, timeHtml } from '../ui/datepick.js';
import { selectHtml } from '../ui/select.js';
import { stepperHtml } from '../ui/stepper.js';

let esc = null;
export function useEscape(fn) {
  if (typeof fn !== 'function' || fn(`<"&'>`) !== '&lt;&quot;&amp;&#39;&gt;') throw new TypeError('useEscape needs esc() from src/static/esc.js');
  esc = fn;
}
const need = () => {
  if (!esc) throw new Error('admin-v3/settings.cohorts.view.js: call useEscape(esc) first');
};

export const LIST_MAX = 5;
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const chev = '<span class="ax-st-chev"><svg class="ax-ic" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M9 5l7 7-7 7" stroke-width="2.4"/></svg></span>';
const quiet = (t) => `<span>${esc(t)}</span>`;
const title = (b, p = '', id = '') => `<div><b${id ? ` id="${esc(id)}"` : ''}>${esc(b)}</b>${p ? `<p>${esc(p)}</p>` : ''}</div>`;
const row = (label, end, line = '', id = '') => `<li class="ax-row plain">${title(label, line, id)}<span class="ax-end">${end}</span></li>`;
const idOf = (key) => `co-${String(key).replace(/\W/g, '-')}`;
const BACK = { view: 'cohorts', label: 'Cohorts' };

// ---------- the model ----------

/** The cohorts in the order shown: open ones first, then the newest number first. */
export function sortCohorts(cohorts = []) {
  const closed = (c) => (L.CLOSED.includes(c.status) ? 1 : 0);
  return [...cohorts].sort((a, b) => closed(a) - closed(b) || (b.number || 0) - (a.number || 0) || String(a.name || '').localeCompare(String(b.name || '')));
}

/** The record the sheets edit: the cohort without the fields the list carries beside it. */
const META = ['id', 'people', 'misses', 'createdAt', 'updatedAt', 'createdBy'];
export function recordOf(c) {
  if (!c) return null;
  const x = JSON.parse(JSON.stringify(c));
  for (const k of META) delete x[k];
  return x;
}

/**
 * The tracks a new cohort starts with: the organisation's tracks from Setup and Settings, Colours (settings.setup.js
 * programs), one source for both (first-run test 25 Nov 2026: setup said Technical and Governance, the new cohort said
 * Technical AI Safety and AI Governance). A track with a usual id keeps the usual description and rules; seats go in
 * the track's own seats field. null when there are none, so the defaults stand.
 */
export function tracksFromPrograms(programs, seats = {}) {
  const list = (programs || []).map((p) => String(p?.name || '').trim()).filter(Boolean);
  if (!list.length) return null;
  const usual = L.defaultTracks();
  const taken = [];
  return list.map((name) => {
    const id = L.trackIdFor(name, taken);
    taken.push(id);
    const d = usual.find((t) => t.id === id);
    const t = d ? { ...JSON.parse(JSON.stringify(d)), name } : { id, name, active: true };
    const n = Number(seats[name]);
    if (Number.isInteger(n) && n >= 1 && n <= 500) t.seats = n;
    return t;
  });
}

/** How many changes wait to be saved. */
export const changeCount = (saved, draft) => (saved && draft ? L.changes(saved, draft).length + T.testChanges(saved, draft).length : 0);

/** The first thing that blocks a save, in words, or ''. */
export function problemOf(draft) {
  const p = [...L.problems(draft), ...T.testProblems(draft)][0];
  if (!p) return '';
  const t = p.trackId ? (draft.tracks || []).find((x) => x.id === p.trackId)?.name : '';
  return `${t ? `${t}: ` : ''}${p.message}`;
}

// the choices of a number that may also be Off, or of a short range; a long range is typed instead (null)
function intChoices(key, spec, cur) {
  const step = spec.step || 1;
  const n = Math.floor((spec.max - spec.min) / step) + 1;
  if (n > 40 && !spec.off) return null;
  const stride = n <= 40 ? step : step * [5, 10, 15, 30, 60, 120].find((s) => n / s <= 30);
  const vals = [];
  for (let x = spec.min; x <= spec.max; x += stride) vals.push(x);
  if (!vals.includes(spec.max)) vals.push(spec.max);
  if (typeof cur === 'number' && !vals.includes(cur)) vals.push(cur);
  vals.sort((a, b) => a - b);
  const out = vals.filter((x) => L.valueOk(key, x) || x === cur);
  if (spec.off) out.push('off');
  return out;
}

// ---------- one setting, at the level shown ----------

/** The control of one key. lvl: null (all tracks) or a track id. can: may this person change it. */
export function control(draft, key, lvl, can, labelId) {
  need();
  const spec = L.specOf(key).allowed;
  const value = L.valueOf(draft, lvl, key);
  const words = (v) => (v === 'off' ? 'Off' : L.show(key, v));
  if (spec.kind === 'mode' && L.isLocked(key)) return quiet('Always on');
  if (!L.editableAt(key, lvl)) return quiet(lvl == null ? 'Set for each track' : words(value));
  if (!can) return quiet(words(value));
  const kit = { cls: 'ax-co-in', labelledBy: labelId, data: { coK: key, key: idOf(key) } };
  if (spec.kind === 'bool') return switchHtml(`co:${key}`, value === true, labelId).replace(/data-sw="[^"]*"/, `data-co-sw="${esc(`set:${key}`)}"`);
  if (spec.kind === 'hhmm') return timeHtml({ ...kit, data: { ...kit.data, coKind: 'text' }, value, step: 30 });
  let list = null;
  if (spec.kind === 'mode') list = L.allowedModes(key);
  else if (spec.kind === 'oneOf') list = [...spec.values.filter((x) => L.valueOk(key, x)), ...(spec.off ? ['off'] : [])];
  else if (spec.kind === 'int') list = intChoices(key, spec, value);
  if (list) {
    const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
    const cur = list.find((x) => same(x, value));
    return selectHtml({ ...kit, data: { ...kit.data, coKind: 'json' }, value: JSON.stringify(cur === undefined ? list[0] : cur), options: list.map((x) => [JSON.stringify(x), words(x)]) });
  }
  // a long range of numbers: the kit stepper, typed or minus and plus (ui/stepper.js)
  if (spec.kind === 'int') return stepperHtml({ id: `${idOf(key)}-n`, labelledBy: labelId, min: spec.min, max: spec.max, value, data: { ...kit.data, coKind: 'int' } });
  // a date, a day and time, or a list: read here, changed by the server's own steps
  return quiet(words(value));
}

const settingRow = (draft, f, lvl, can) => row(f.label, control(draft, f.key, lvl, can, idOf(f.key)), f.unit || '', idOf(f.key));

function fold(C, key, label, value, inner) {
  return `<details class="ax-sheet-fold" data-co-fold="${esc(key)}"${C.open?.has(key) ? ' open' : ''}><summary data-key="fold-${esc(key)}"><b>${esc(label)}</b><span>${esc(value)}</span></summary>${inner}</details>`;
}
const part = (id, label, rows) => (rows.length ? `<h3 class="ax-gh" id="${esc(id)}">${esc(label)}</h3><ul class="ax-group" aria-labelledby="${esc(id)}">${rows.join('')}</ul>` : '');

// ---------- the three sheets ----------

function listSheet(C, ui) {
  let body;
  if (C.status === 'error') body = `<p class="ax-sheet-warn" role="alert">${esc(C.error || 'The cohorts did not load. Try again.')}</p><div class="ax-sheet-acts"><button type="button" class="p-button ax-st-btn" data-co="reload">Try again</button></div>`;
  else if (C.status !== 'ready') body = '<p class="ax-sheet-note" role="status">Loading the cohorts</p>';
  else {
    const all = sortCohorts(C.cohorts);
    const list = C.showAll ? all : all.slice(0, LIST_MAX);
    const rows = list.map(
      (c) => `<li class="ax-row plain"><a class="ax-rowlink" href="#cohort" data-co="open" data-ctx="cohort" data-id="${esc(c.id)}" data-key="co-${esc(c.id)}">${title(c.name || 'No name yet')}<span class="ax-end">${quiet(c.status || '')}${chev}</span></a></li>`,
    );
    if (all.length > list.length) rows.push(`<li class="ax-row plain"><button type="button" class="ax-co-more" data-co="all" data-key="co-all">${esc(`Show all ${all.length}`)}</button></li>`);
    const can = L.abilities(C.actor, null).create;
    body = `${rows.length ? `<ul class="ax-group ax-sheet-g">${rows.join('')}</ul>` : '<p class="ax-sheet-note">No cohort yet.</p>'}
${can ? '<div class="ax-sheet-acts"><a class="p-button p-button-primary ax-st-btn" href="#cohort-new" data-co="new" data-key="co-new">New cohort</a></div>' : ''}`;
  }
  return sheet(ui, 'cohorts', 'co-list-h', 'Cohorts', body);
}

function newSheet(C, ui) {
  const f = C.newForm || { name: '', src: '' };
  const sources = sortCohorts(C.cohorts || []).filter((c) => c.system === 'v2');
  const opts = [['', 'Your tracks'], ...sources.map((c) => [c.id, `A copy of ${c.name}`])];
  const tracks = f.src ? [] : (C.programs || []).map((p) => String(p?.name || '').trim()).filter(Boolean);
  const seat = (name, i) =>
    row(name, stepperHtml({ id: `co-new-seat-${i}`, labelledBy: `co-new-t-${i}`, min: 1, max: 500, value: f.seats?.[name] ?? C.seatsDefault?.[name] ?? 20, unit: 'seat', data: { coNewSeat: name } }), '', `co-new-t-${i}`);
  const date = (key, label, line) =>
    row(label, dateHtml({ cls: 'ax-co-in', label: `${label}, date`, value: f[key] || '', placeholder: 'Not set', data: { coNd: key } }), line, `co-nd-${key}`);
  // one group for the three dates, the same three as the Applications switch (first-run test: Opens, Closes and
  // Course starts together, so "the course must start after applications close" has its field beside it)
  const dates = [
    date('openDate', 'Applications open', 'Empty: they open with the switch'),
    date('closeDate', 'Applications close', '11:59 pm that day'),
    date('startDate', 'Course starts', 'The first class week'),
  ];
  const body = `<form data-coform="new" novalidate>
<label class="ax-field"><span>Name</span><input id="co-new-name" maxlength="80" autocomplete="off" placeholder="Cohort 1" value="${esc(f.name)}"${f.err ? ' aria-invalid="true" aria-describedby="co-new-e"' : ''}></label>
<div class="ax-field"><span id="co-new-src-l">Start from</span>${selectHtml({ id: 'co-new-src', labelledBy: 'co-new-src-l', value: f.src || '', options: opts })}</div>
${f.src ? '<p class="ax-sheet-note">The copy takes the tracks, rules, dates and deadlines, and automatic steps. It takes no people, groups or dates.</p>' : part('co-new-tracks-h', 'Tracks and seats', tracks.map(seat))}
${f.src || tracks.length ? '' : '<p class="ax-sheet-note">No tracks yet. Add them in Settings, Colours, or in the Setup assistant.</p>'}
${part('co-new-dates-h', 'Dates', dates)}
${f.err ? `<p class="ax-st-err" id="co-new-e" role="alert">${esc(f.err)}</p>` : ''}
<p class="ax-sheet-note">It starts in Planning. Nobody can apply until you turn on Take applications, in Applications.</p>
<div class="ax-sheet-acts"><button type="submit" class="p-button p-button-primary ax-st-btn" data-key="co-create"${f.busy ? ' disabled aria-busy="true"' : ''}>${f.busy ? 'Creating' : 'Create cohort'}</button></div>
</form>`;
  return sheet(ui, 'cohort-new', 'co-new-h', 'New cohort', body, { back: BACK });
}

function editSheet(C, ui) {
  const d = C.draft;
  if (!d) return sheet(ui, 'cohort', 'co-edit-h', 'Cohort', '<p class="ax-sheet-note">Choose a cohort first.</p>', { back: BACK });
  const actor = C.actorFor ? C.actorFor(C.actor, C.id) : C.actor;
  const can = L.abilities(actor, d);
  const tcan = T.testAbilities(actor, d);
  const ro = !can.settings && !can.automations;
  const lvl = (d.tracks || []).some((t) => t.id === C.level) ? C.level : null;
  const dis = (ok) => (ok ? '' : ' disabled');

  const basics = [
    row('Name', `<input class="ax-co-in" data-co-f="name" data-key="co-f-name" maxlength="80" autocomplete="off" aria-labelledby="co-f-name-l" value="${esc(d.name || '')}"${dis(can.settings)}>`, '', 'co-f-name-l'),
    row('Format', selectHtml({ cls: 'ax-co-in', labelledBy: 'co-f-format-l', data: { coF: 'format', key: 'co-f-format' }, disabled: !can.format, value: d.format || 'weekly', options: L.FORMATS.map(([v, l]) => [v, l]) }), '', 'co-f-format-l'),
  ];

  const people = C.cohorts?.find((c) => c.id === C.id)?.people || {};
  const tracks = (d.tracks || []).map((t) => {
    const n = Number(people[t.id]) || 0;
    const id = `co-t-${t.id}`;
    const sw = switchHtml(`co:${t.id}`, t.active !== false, id, !can.tracks).replace(/data-sw="[^"]*"/, `data-co-sw="${esc(`track:${t.id}`)}"`);
    return row(t.name || t.id, sw, n ? plural(n, 'person', 'people') : '', id);
  });
  if (can.tracks) tracks.push(`<li class="ax-row plain"><span class="ax-co-add"><input class="ax-co-in" id="co-track-name" maxlength="60" autocomplete="off" placeholder="A new track" aria-label="Name of a new track"><button type="button" class="p-button ax-st-btn" data-co="add-track" data-key="co-add-track">Add</button></span></li>`);

  const seg =
    (d.tracks || []).length > 1
      ? `<div class="ax-co-seg" role="group" aria-label="Show the settings of">${[{ id: '', name: 'All tracks' }, ...d.tracks]
          .map((t) => `<button type="button" data-co-level="${esc(t.id)}" data-key="co-lvl-${esc(t.id || 'all')}" aria-pressed="${(t.id || null) === lvl ? 'true' : 'false'}">${esc(t.name || t.id)}</button>`)
          .join('')}</div>`
      : '';

  const ts = T.testState(d);
  const test = fold(
    C,
    'test',
    'Who gets emails',
    ts.on ? 'Only your team, for now' : 'Real people',
    `<ul class="ax-group">${row('Only your team gets emails', switchHtml('co:test', ts.on, 'co-test-l', ts.on ? !tcan.goLive : !tcan.edit).replace(/data-sw="[^"]*"/, 'data-co-sw="test"'), ts.on ? 'Emails go only to the addresses below' : 'Real emails go to real people', 'co-test-l')}</ul>
<label class="ax-field"><span>Test addresses for this cohort, one a line</span><textarea id="co-test-to" rows="3" spellcheck="false" autocomplete="off"${dis(tcan.edit)}>${esc(C.testText ?? ts.recipients.join('\n'))}</textarea></label>`,
  );

  const rulesParts = L.RULES.map((g, i) => part(`co-r-${i}`, g.title === 'Missed sessions' ? 'Missed classes' : g.title, g.fields.map((f) => settingRow(d, wordsOf(f), lvl, can.settings))));
  if (lvl != null) rulesParts.push(part('co-r-g', 'Group size', L.GROUP_FIELDS.map((f) => settingRow(d, wordsOf(f), lvl, can.settings))));
  const rules = fold(C, 'rules', 'Rules', `Certificate at ${L.certificateText(d, lvl ?? d.tracks?.[0]?.id ?? null)}`, rulesParts.join(''));
  const windows = fold(C, 'windows', 'Dates and deadlines', 'When each step happens', L.WINDOWS.map((g, i) => part(`co-w-${i}`, wordsOf(g).title, g.fields.map((f) => settingRow(d, wordsOf(f), lvl, can.settings)))).join(''));
  const v = (k) => L.valueOf(d, lvl, k);
  const notAuto = L.AUTOMATIONS.reduce((n, g) => n + g.rows.filter((r) => v(r.key) !== 'Automatic').length, 0);
  const autos = fold(
    C,
    'automations',
    'Automatic steps',
    notAuto ? `${notAuto} wait for you or are off` : 'All run by themselves',
    L.AUTOMATIONS.map((g, i) => part(`co-a-${i}`, wordsOf(g).title, g.rows.map((r) => row(classWords(r.name), control(d, r.key, lvl, can.automations, idOf(r.key)), classWords(r.when(v)), idOf(r.key))))).join(''),
  );

  const n = changeCount(C.saved, d);
  const acts = ro
    ? ''
    : `<div class="ax-sheet-acts" id="co-bar">${n ? '<button type="button" class="p-button ax-st-btn" data-co="revert" data-key="co-revert">Revert</button>' : ''}<button type="button" class="p-button p-button-primary ax-st-btn" data-co="save" data-key="co-save"${n && !C.busy ? '' : ' disabled'}${C.busy ? ' aria-busy="true"' : ''}>${esc(C.busy ? 'Saving' : n ? `Save ${plural(n, 'change')}` : 'Save')}</button></div>`;
  const body = `<ul class="ax-group ax-sheet-g">${basics.join('')}</ul>
${part('co-tracks-h', 'Tracks', tracks)}
${seg}
${test}${rules}${windows}${autos}
<p class="ax-st-err" id="co-msg" role="alert"${C.msg ? '' : ' hidden'}>${esc(C.msg || '')}</p>
${ro ? '<p class="ax-sheet-note">You can read these. Changing them needs the Settings or Automations power.</p>' : ''}
${acts}`;
  return sheet(ui, 'cohort', 'co-edit-h', d.name || 'Cohort', body, { back: BACK, lead: d.status || '' });
}

// the new Admin says "class" where the old one says "session"
const classWords = (s) => String(s ?? '').replace(/\bSessions\b/g, 'Classes').replace(/\bsessions\b/g, 'classes').replace(/\bSession\b/g, 'Class').replace(/\bsession\b/g, 'class');
const wordsOf = (f) => ({ ...f, ...(f.label ? { label: classWords(f.label) } : {}), ...(f.title ? { title: classWords(f.title) } : {}), ...(f.unit ? { unit: classWords(f.unit) } : {}) });

/** The three cohort sheets. C: the client's state; ui: the Settings page's (ui.view says which sheet is open). */
export function renderCohortSheets(C, ui = {}) {
  need();
  return `${listSheet(C, ui)}\n${newSheet(C, ui)}\n${editSheet(C, ui)}`;
}

// ---------- the two confirmations and the toast ----------

const alertHtml = (heading, lines, button, extra = '') =>
  `<form method="dialog" class="ap-alert-in"><h2 id="ap-alert-h">${esc(heading)}</h2>${lines.map((l) => `<p>${esc(l)}</p>`).join('')}${extra}<div class="ap-alert-b"><button type="button" class="p-button" data-alert="cancel">Cancel</button><button type="button" class="p-button p-button-primary" data-alert="ok">${esc(button)}</button></div></form>`;

/** Before test mode goes off: real emails from then on (the words are cohort-setup.testmode.js offWarning). */
export function liveAlert(draft, counts) {
  need();
  const w = T.offWarning(draft, counts);
  return alertHtml(w.title, [w.lines[0], w.lines[2]], w.confirm);
}

/** Before a rule changes while the cohort runs. preview: { onTrack, atRisk, outOfReach } | null (not known). */
export function guardAlert(labels, preview) {
  need();
  const line = preview
    ? `With these rules, today: ${plural(preview.onTrack, 'person', 'people')} on track, ${preview.atRisk} with one miss left, ${preview.outOfReach} who cannot finish.`
    : 'The change applies from the next class.';
  return alertHtml(
    'Change the rules while the cohort runs?',
    [`You are changing: ${labels.map(classWords).join(', ')}.`, line],
    'Save',
    '<label class="ax-co-past"><input type="checkbox" id="co-past"> Also count again the classes already held</label>',
  );
}

export function toastHtml(text, undo = false) {
  need();
  return `<span>${esc(text)}</span>${undo ? '<button type="button" class="p-toolbar-btn p-toolbar-text-btn" data-undo>Undo</button>' : ''}`;
}
