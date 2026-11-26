// Cohort setup (T09): the screens. Vanilla module, mounted on <div data-cohort-setup> inside the Admin v2 shell (T05).
//
// The light settings pass (2.12, BRIEF-212; mockups/cohort-admin/apple-pass-2 DESIGN-LAWS.md and CONTROL-GUIDE.md;
// Apple Settings: one grouped list, a search field on top, the value changed right on its row):
//   Cohorts   the list (running and planned; past behind Show all), List or Timeline, New cohort, Duplicate (More)
//   a cohort  a search field that filters every setting, then grouped lists of rows. Each row is a title, one line
//             of detail and its control, right on the row:
//               Basics                     Name (inline edit), Format (picker), Applications open and close
//                                          (date), Dates that follow (panel)
//               Tracks                     one row per track (panel: name, groups, certificate, its own changes)
//               Sessions and groups        Sessions (stepper), Session length (picker), Group size (panel: range),
//                                          Visitors, Facilitators (pickers)
//               Certificate and attendance misses (picker), reflection and project (toggles), the form window and
//                                          its reminder (pickers), the rest (steppers)
//               Windows and reminders      one row per area that opens in place; Quiet hours (panel)
//               Automations                one row per area that opens in place; each automation's mode is a compact
//                                          picker on its row
//               Test mode                  Test mode (toggle), Team addresses and Dry runs (panels)
//   the panel  only for settings with several parts (group size, quiet hours, a track and its changes, the dates
//              that follow, team addresses, dry runs). A right side panel on a desktop, a sheet from the bottom on a
//              phone. One level: nothing in a panel opens another panel.
// Every change saves in place, then offers Undo. Asked first only for what needs it: the running cohort guard (G-R1,
// who it affects) and turning test mode off (Go live). Every time shown is in the org's home zone with its name
// (shared/time.js). Logic: cohort-setup.logic.js. Test mode: cohort-setup.testmode.js. Stores: cohort-setup.data.js.
//
// Review states (not on aisafetyindia.org): ?mock=1 &sec=cohorts|cohort|basics|tracks|rules|windows|automations|test
//   &track=<id> (the track the group size panel opens on) &sheet=<trackId> &panel=<page> &dialog=new|duplicate
//   &cohort=<id> &view=timeline &q=<search words> &as=operator &fail=1. Panels: timeline, size, quiet, track:<id>,
//   recipients, dry. Older links still land: field:<key>, wg:<n>, ag:<n>, mode:<key>, dg:<n>, cert, attendance,
//   windows, test, name, format, open, close open the place on the page that now holds them.
//
// Icons: Lucide (ISC licence, https://lucide.dev, https://github.com/lucide-icons/lucide), paths copied inline.

import { isLiveHost } from '../../../../shared/sites.js';
import { esc } from '../../static/esc.js';
import { zoneAbbr } from '../../../../shared/time.js';
import { actorFor, liveStore, mockStore } from './cohort-setup.data.js';
import * as L from './cohort-setup.logic.js';
import * as T from './cohort-setup.testmode.js';
import { dateHtml, timeHtml } from '../ui/datepick.js';
import { selectHtml } from '../ui/select.js';

// a server or code message is shown only when it is a plain sentence; codes and internals get the page's own words
const plainMsg = (m, fb) => (typeof m === 'string' && /\s/.test(m) && /[.!?]$/.test(m.trim()) && !/\b(function|undefined|TypeError|firebase|functions\/)/i.test(m) ? m : fb);

// keep the keyboard place across a re-render (A11Y F-04): the focused control's id, or its tag and data attributes
function focusKey(root) {
  const a = globalThis.document?.activeElement;
  if (!a || a === document.body || !root?.contains?.(a)) return null;
  if (a.id) return `#${CSS.escape(a.id)}`;
  const data = [...a.attributes].filter((x) => x.name.startsWith('data-')).map((x) => `[${x.name}="${CSS.escape(String(x.value))}"]`).join('');
  return data ? `${a.tagName.toLowerCase()}${data}` : null;
}
function refocus(root, key) {
  if (!key) return;
  const el = root.querySelector(key);
  if (el && el !== document.activeElement) el.focus({ preventScroll: true });
}

// dialogs keep where focus came from and give it back when they go (A11Y F-11): removing a dialog straight away stops
// the browser from doing it
function openDialog(dlg) {
  if (!dlg.open) dlg.aisinOpener = document.activeElement;
  dlg.showModal();
}
function dropDialog(dlg) {
  const back = dlg.aisinOpener;
  dlg.remove();
  if (back && back !== document.body && back.isConnected) back.focus();
}

const ICON = {
  minus: '<path d="M5 12h14"/>',
  plus: '<path d="M5 12h14"/><path d="M12 5v14"/>',
  more: '<circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/><circle cx="5" cy="12" r="1"/>',
  right: '<path d="m9 18 6-6-6-6"/>',
  left: '<path d="m15 18-6-6 6-6"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  updown: '<path d="m7 15 5 5 5-5"/><path d="m7 9 5-5 5 5"/>',
  search: '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>',
};
const icon = (n, cls = 'cs-i') => `<svg class="${cls}" viewBox="0 0 24 24" aria-hidden="true" focusable="false">${ICON[n]}</svg>`;
const chev = () => icon('right', 'cm-chev cs-i');

// the pages of the screen; the old setting tabs land on a group of the cohort page
const TABS = [
  ['cohorts', 'Cohorts'],
  ['cohort', 'Cohort'],
  ['basics', 'Name and dates'],
  ['tracks', 'Tracks'],
  ['rules', 'Rules'],
  ['windows', 'Windows'],
  ['automations', 'Automations'],
  ['test', 'Test mode'],
];
const LANDING = {
  basics: { group: 'cs-g-basics' },
  tracks: { group: 'cs-g-tracks' },
  rules: { group: 'cs-g-sessions' },
  windows: { group: 'cs-g-windows' },
  automations: { group: 'cs-g-auto' },
  test: { group: 'cs-g-test' },
};
const STATUS_CHIP = { Planning: 'plain', 'Applications open': 'info', Reviewing: 'info', Onboarding: 'info', Running: 'ok', Closing: 'warn', Closed: 'plain', Archived: 'plain' };
const statusWord = (s) => `<span class="cm-word ${STATUS_CHIP[s] || 'plain'}">${esc(s || 'Planning')}</span>`;
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// CONTROL-GUIDE.md: a picker for a short list (up to 12 numbers, or any named list), a stepper above that, never a
// stepper for 5 or fewer choices
const PICK_MAX = 12;
const SIZE_KEYS = ['groupMin', 'groupTarget', 'groupMax'];
const QUIET_KEYS = ['email.quietStart', 'email.quietEnd', 'email.quietSendAt'];
const TRACK_ONLY = ['visitorCap', 'facilitatorsPerGroup', 'maxMissed', 'reflectionRequired', 'projectRequired'];
const SESSION_KEYS = ['sessionCount', 'sessionLengthMin'];
const CERT_KEYS = ['maxMissed', 'reflectionRequired', 'projectRequired'];
const ATTEND_KEYS = ['feedback.windowHours', 'feedback.reminderHours', 'attendance.minFormShare', 'removal.notNowDays'];
const FIELD = (() => {
  const m = {};
  for (const g of [...L.RULES, ...L.WINDOWS]) for (const f of g.fields) m[f.key] = f;
  for (const f of L.GROUP_FIELDS) m[f.key] = f;
  return m;
})();
const AUTO = (() => {
  const m = {};
  for (const g of L.AUTOMATIONS) for (const r of g.rows) m[r.key] = r;
  return m;
})();
// the group heading each setting sits under, for the track page's "Add a change" picker
const HOME = (() => {
  const m = {};
  for (const k of SESSION_KEYS) m[k] = 'Sessions';
  for (const k of ATTEND_KEYS) m[k] = 'Attendance';
  for (const g of L.WINDOWS) for (const f of g.fields) m[f.key] = g.title;
  for (const g of L.AUTOMATIONS) for (const r of g.rows) m[r.key] = `Automations: ${g.title}`;
  return m;
})();

const LIVE_HOST = { test: (h) => isLiveHost(h) }; // the live hosts: the one list in shared/sites.js

/**
 * @param {HTMLElement} root
 * @param {{ mock?: Record<string, unknown> | null }} [options] mock: the fixture records used only with ?mock=1 off the live host
 */
export async function mount(root, { mock: mockData = null } = {}) {
  const q = new URLSearchParams(location.search);
  const useMock = q.get('mock') === '1' && !LIVE_HOST.test(location.hostname) && mockData;
  const store = useMock ? mockStore(mockData, { as: q.get('as') || 'admin', fail: q.get('fail') === '1' }) : liveStore();

  const first = TABS.some(([k]) => k === q.get('sec')) ? q.get('sec') : 'cohorts';
  const S = {
    sec: LANDING[first] ? 'cohort' : first,
    landing: LANDING[first] || null,
    view: q.get('view') === 'timeline' ? 'timeline' : 'list', // Cohorts: List or Timeline
    showAll: false, // Cohorts: past cohorts behind Show all
    level: q.get('track') || null, // the track the group size panel shows
    cohorts: [],
    org: { homeZone: null },
    actor: null,
    id: q.get('cohort') || null,
    saved: null,
    draft: null,
    panel: null, // the one open panel page, or null
    open: new Set(), // the areas opened in place (w:<n> windows, a:<n> automations)
    query: q.get('q') || '', // the search field
    trackAdd: new Set(), // keys picked in a track's "Add a change", shown until the panel closes
    busy: false,
    again: false,
    msg: '',
    error: '',
    testText: undefined,
  };
  let timer = 0;

  root.innerHTML = '<div class="cm-pg cs-pg"><h1 class="cm-title">Cohorts</h1><p class="cm-lead cs-load" role="status">Loading the cohort settings</p></div>';
  try {
    const d = await store.load();
    S.cohorts = d.cohorts;
    S.org = d.org || { homeZone: null };
    S.actor = d.actor;
  } catch (e) {
    root.innerHTML = `<div class="cm-pg cs-pg cs-gate" role="alert"><h1 class="cm-title">Cohort settings</h1><p>${esc(plainMsg(e.message, 'Could not load the cohorts. Reload the page.'))}</p></div>`;
    return;
  }
  const byNumber = [...S.cohorts].sort((a, b) => (b.number || 0) - (a.number || 0));
  if (!S.cohorts.some((c) => c.id === S.id)) S.id = (byNumber.find((c) => !L.CLOSED.includes(c.status)) || byNumber[0])?.id || null;
  pick(S.id);

  // the shell's cohort switcher (T05) tells the page which cohort is open: v2:cohort on document, detail = the shell
  // state (detail.cohort.id); the older admin:cohort { cohortId } on window still works (INTEGRATION-ALL C24)
  const onCohort = async (ev) => {
    const id = ev.detail?.cohort?.id || ev.detail?.cohortId;
    if (!id || id === S.id || !S.cohorts.some((c) => c.id === id)) return;
    await flush();
    if (dirty() && !confirm('Leave this cohort without saving your changes?')) return;
    closePanel(false);
    pick(id);
    render();
  };
  document.addEventListener('v2:cohort', onCohort);
  window.addEventListener('admin:cohort', onCohort);
  window.addEventListener('beforeunload', (ev) => {
    if (dirty()) ev.preventDefault();
  });

  function pick(id) {
    S.id = id;
    const c = S.cohorts.find((x) => x.id === id) || null;
    S.saved = c ? stripMeta(c) : null;
    S.draft = c ? stripMeta(c) : null;
    if (S.level && !(S.draft?.tracks || []).some((t) => t.id === S.level)) S.level = null;
    S.error = '';
  }
  const meta = () => S.cohorts.find((x) => x.id === S.id) || {};
  const dirty = () => !!S.draft && (L.changes(S.saved, S.draft).length > 0 || T.testChanges(S.saved, S.draft).length > 0);
  const testCan = () => T.testAbilities(actorFor(S.actor, S.id), S.draft || {});
  const can = () => L.abilities(actorFor(S.actor, S.id), S.draft || {});
  const zone = () => S.org.homeZone;
  const zoneName = () => (zone() ? `${zoneAbbr(Date.now(), zone())}, ${zone()}` : '');
  const tracks = () => S.draft?.tracks || [];
  const trackName = (id) => tracks().find((t) => t.id === id)?.name || id;
  const on = () => tracks().filter((t) => t.active !== false);
  const pool = () => (on().length ? on() : tracks());

  // ---------- values as the rows say them ----------

  const unitWord = (f) => (f?.unit ? f.unit.split(' ')[0] : '');
  // "48 hours", "25%", "Off", "2 hours"
  function say(key, value) {
    const f = FIELD[key];
    if (typeof value !== 'number' || key === 'sessionLengthMin' || key === 'feedback.windowHours') return L.show(key, value);
    const u = unitWord(f);
    if (u === 'percent') return `${value}%`;
    if (!u) return String(value);
    const w = value === 1 ? u.replace(/^(hours|days|minutes|weeks|seconds|answers|people)\b/, (x) => (x === 'people' ? 'person' : x.slice(0, -1))) : u;
    return `${value} ${w}`;
  }
  const say2 = (key, value) => (AUTO[key] ? L.show(key, value) : say(key, value));
  // a track's value differs from what it would inherit
  const ownAt = (key, trackId) => {
    const c = S.draft;
    if (!L.editableAt(key, trackId)) return false;
    const eff = L.effective(c, trackId, key);
    return eff.source === 'track' && !same(eff.value, L.inherited(c, key).value);
  };
  // the value a row shows for "all tracks": the cohort value, or for a track only key the tracks' shared value
  // (undefined when they differ)
  function allValue(key) {
    if (L.editableAt(key, null) || !tracks().length) return L.valueOf(S.draft, null, key);
    const v = pool().map((t) => L.valueOf(S.draft, t.id, key));
    return v.every((x) => same(x, v[0])) ? v[0] : undefined;
  }
  const valueAt = (key, lvl) => (lvl === '*' ? allValue(key) : L.valueOf(S.draft, lvl, key));
  const modeCounts = (rows, trackId = null) =>
    L.MODES.map((m) => [m, rows.filter((r) => L.valueOf(S.draft, trackId, r.key) === m).length])
      .filter(([, n]) => n)
      .map(([m, n]) => `${n} ${L.MODE_LABEL[m].toLowerCase()}`)
      .join(', ');

  // ---------- render the page ----------

  const parentOf = (sec) => (sec === 'cohorts' ? null : 'cohorts');
  const titleOf = (sec) => (sec === 'cohort' ? S.draft?.name || 'Cohort' : TABS.find(([k]) => k === sec)[1]);

  function render() {
    const focus = document.activeElement?.closest?.('.cs-pg [data-f]')?.dataset.f;
    const fk = focus ? null : focusKey(root);
    const c = S.draft;
    if (!c && S.sec !== 'cohorts') S.sec = 'cohorts';
    const up = parentOf(S.sec);
    const lead = S.sec === 'cohort' && c ? cohortLead(c) : esc('Each cohort keeps its own people and groups.');
    const search =
      S.sec === 'cohort' && c
        ? `<div class="cm-search cs-search" role="search">${icon('search')}<label class="cm-vh" for="cs-q">Search settings</label><input type="search" id="cs-q" data-f="search" placeholder="Search settings" autocomplete="off" spellcheck="false" value="${esc(S.query)}"></div>`
        : '';
    root.innerHTML = `<div class="cm-pg cs-pg">
      ${up ? `<div class="cs-bar"><button type="button" class="cm-btn plain cs-back" data-act="tab" data-v="${up}" data-f="back">${icon('left')}${esc(titleOf(up))}</button>${moreMenu()}</div>` : ''}
      <div class="cm-head"><div><h1 class="cm-title cs-h" tabindex="-1">${esc(titleOf(S.sec))}</h1><p class="cm-lead">${lead}</p></div>${headActions()}${up ? '' : moreMenu()}</div>
      ${readOnlyNote()}${search}
      <div class="cs-body">${c || S.sec === 'cohorts' ? (S.sec === 'cohorts' ? cohortsView() : cohortView()) : empty()}</div>
      <p class="cs-sr" role="status" aria-live="polite">${esc(S.msg)}</p></div>`;
    if (S.panel) drawPanel();
    if (S.navFocus) {
      S.navFocus = false;
      const target = S.landing?.group ? root.querySelector(`#${S.landing.group}`) : null;
      if (target) target.scrollIntoView?.({ block: 'start' });
      if (!S.panel) root.querySelector('.cs-h')?.focus({ preventScroll: !!target });
    } else if (!S.panel) {
      if (focus) root.querySelector(`[data-f="${CSS.escape(focus)}"]`)?.focus();
      else refocus(root, fk);
    }
  }
  // only the list under the search field, so typing keeps its place
  function renderBody() {
    const body = root.querySelector('.cs-body');
    if (body && S.sec === 'cohort' && S.draft) body.innerHTML = cohortView();
  }

  function cohortLead(c) {
    const from = c.duplicatedFrom ? ` Copied from ${esc(S.cohorts.find((x) => x.id === c.duplicatedFrom)?.name || c.duplicatedFrom)}.` : '';
    return `${statusWord(c.status)}${from}`;
  }

  // the one More menu: the rare actions (DECLUTTER: Duplicate, Test mode, Dry runs)
  function moreMenu() {
    const a = can();
    const items = [
      a.create && S.cohorts.some((c) => c.system === 'v2') ? '<li><button type="button" class="cm-mi" data-act="dialog" data-v="duplicate" data-f="dup">Duplicate a cohort</button></li>' : '',
      S.draft ? '<li><button type="button" class="cm-mi" data-act="tab" data-v="test" data-f="m-test">Test mode</button></li>' : '',
      S.draft ? '<li><button type="button" class="cm-mi" data-act="panel" data-v="dry" data-f="m-dry">Dry runs</button></li>' : '',
    ].join('');
    if (!items) return '';
    return `<details class="cm-more cs-more"><summary class="cm-circ" aria-label="More">${icon('more')}</summary><ul class="cm-menu" role="list">${items}</ul></details>`;
  }

  function headActions() {
    if (S.sec === 'cohorts' && can().create) return '<button type="button" class="cm-btn fill" data-act="dialog" data-v="new" data-f="new">New cohort</button>';
    return '';
  }

  function readOnlyNote() {
    if (!S.draft || S.sec === 'cohorts') return '';
    const a = can();
    const note = (t) => `<p class="cm-foot cs-note">${t}</p>`;
    if (L.CLOSED.includes(S.draft.status)) return note('This cohort is closed. Its settings are kept as they were and cannot change.');
    if (!a.settings && !a.automations) return note('You can see these settings. Changing them needs the Settings power.');
    if (!a.settings) return note('You can change the automations. The other settings need the Settings power.');
    if (L.RUNNING.includes(S.draft.status)) return note('This cohort is running. Changes to attendance, the form window or the certificate apply from the next session.');
    return '';
  }

  const empty = () => '<p class="cm-empty cs-empty">No cohort yet. <button type="button" class="cm-btn plain" data-act="tab" data-v="cohorts">Go to Cohorts</button></p>';

  // ---------- rows ----------
  // Each row is { s: words search reads, html }. A disclosure row opens a panel (one level, never from a panel).

  const rowB = (page, title, value, { f = `p-${page}`, cls = '', bad = '', detail = '' } = {}) =>
    `<li><button type="button" class="cm-row${cls}" data-act="panel" data-v="${esc(page)}" data-f="${esc(f)}" aria-haspopup="dialog"><span class="cm-rb"><span class="cm-tx"><span class="cm-tt">${esc(title)}</span>${
      detail ? `<span class="cm-ts">${esc(detail)}</span>` : ''
    }</span>${bad ? `<span class="cm-word bad">${esc(bad)}</span>` : ''}${value !== '' ? `<span class="cm-val">${esc(value)}</span>` : ''}${chev()}</span></button></li>`;
  // a row that only says its value (nothing to change here)
  const rowS = (title, value, detail = '') =>
    `<li class="cm-row"><span class="cm-rb"><span class="cm-tx"><span class="cm-tt">${esc(title)}</span>${detail ? `<span class="cm-ts">${esc(detail)}</span>` : ''}</span><span class="cm-val">${esc(value)}</span></span></li>`;
  const cap = (id, text) => `<h2 class="cs-cap" id="${id}">${esc(text)}</h2>`;

  const idOf = (key, lvl) => `fd-${key.replace(/\W/g, '-')}${lvl == null ? '' : lvl === '*' ? '-all' : `-${lvl}`}`;

  // the choices a value can take, when they are few enough for a picker (else null: a stepper)
  function choicesOf(key, lvl) {
    const spec = L.specOf(key).allowed;
    const cur = valueAt(key, lvl);
    if (spec.kind === 'mode') return L.allowedModes(key);
    let vals = null;
    if (spec.kind === 'oneOf') vals = [...spec.values, ...(spec.off ? ['off'] : [])];
    else if (spec.kind === 'int') {
      const step = spec.step || 1;
      if ((spec.max - spec.min) / step > 200) return null;
      vals = [];
      for (let x = spec.min; x <= spec.max; x += step) vals.push(x);
    }
    if (!vals) return null;
    vals = vals.filter((x) => x === 'off' || L.valueOk(key, x));
    if (key === 'feedback.reminderHours') {
      const ok = new Map(L.reminderChoices(S.draft, lvl === '*' ? null : lvl).map((x) => [x.value, x.ok]));
      vals = vals.filter((x) => ok.get(x) || same(x, cur));
    }
    if (key === 'maxMissed') {
      const n = Math.min(...(lvl === '*' ? pool() : [{ id: lvl }]).map((t) => L.valueOf(S.draft, t.id, 'sessionCount')));
      vals = vals.filter((x) => x < n || same(x, cur));
    }
    // a long range of numbers is a stepper; a named list (session length, days, cadence) stays a picker
    if (spec.kind === 'int' && key !== 'sessionLengthMin' && vals.length > PICK_MAX) return null;
    if (spec.kind === 'int' && spec.off) vals.push('off');
    return vals;
  }

  // the one control for a value, right on its row. lvl: null = all tracks (the cohort value), '*' = every track at
  // once (a track only key), else a track id. Read only: the value as words.
  function control(key, lvl, labelId, allowed) {
    const spec = L.specOf(key).allowed;
    const value = valueAt(key, lvl);
    const id = idOf(key, lvl);
    const data = `data-k="${esc(key)}" data-t="${esc(lvl ?? '')}"`;
    if (spec.kind === 'mode' && L.isLocked(key)) return '<span class="cm-val">Always on</span>';
    if (!allowed) return `<span class="cm-val">${esc(value === undefined ? 'Varies by track' : say2(key, value))}</span>`;
    if (spec.kind === 'bool')
      return switchBtn(`set:${key}:${lvl ?? ''}`, value === true, false, labelId, id, value === undefined);
    if (spec.kind === 'hhmm')
      return timeHtml({ id, cls: 'cs-in cs-time', labelledBy: labelId, value, step: 30, data: { act: 'set', kind: 'text', k: key, t: lvl ?? '', f: id } });
    const list = choicesOf(key, lvl);
    if (list) {
      const cur = list.find((x) => same(x, value));
      const opts = list.map((x) => [JSON.stringify(x), x === 'off' ? 'Off' : say2(key, x)]);
      return `<span class="cs-pop">${selectHtml({ id, labelledBy: labelId, value: cur === undefined ? '' : JSON.stringify(cur), placeholder: value === undefined ? 'Varies' : undefined, options: opts, data: { act: 'set', kind: 'json', k: key, t: lvl ?? '', f: id } })}</span>`;
    }
    if (spec.kind === 'int') return stepper(key, lvl, value, id, labelId, data);
    return `<span class="cm-val">${esc(say2(key, value))}</span>`;
  }

  // how far one tap of a stepper moves: 1, or a round step on a long range (typing any allowed number still works)
  function stepOf(key) {
    const spec = L.specOf(key).allowed;
    if (spec.step) return spec.step;
    const span = spec.max - spec.min;
    const unit = unitWord(FIELD[key]);
    if (span <= 60) return 1;
    if (unit === 'hours') return span % 12 === 0 ? 12 : 6;
    if (unit === 'minutes') return 15;
    return 5;
  }

  // a compact stepper: minus, the number (a real number field), plus. Below the smallest value it turns Off, when Off
  // is allowed. Marked data-control="stepper" with its range for the calm check.
  function stepper(key, lvl, value, id, labelId, data) {
    const spec = L.specOf(key).allowed;
    const step = stepOf(key);
    const off = value === 'off';
    const lo = off ? false : spec.off ? true : value - 1 >= spec.min;
    const hi = off || value + 1 <= spec.max;
    const mid = off
      ? `<output id="${id}" class="cs-out" aria-labelledby="${labelId}">Off</output>`
      : `<input type="number" inputmode="numeric" id="${id}" class="cs-in cs-num" data-act="set" data-kind="int" ${data} data-f="${id}" min="${spec.min}" max="${spec.max}" step="1" value="${esc(value)}" aria-labelledby="${labelId}">`;
    return `<span class="cs-step" role="group" aria-labelledby="${labelId}" data-control="stepper" data-min="${spec.min}" data-max="${spec.max}" data-step="1"><button type="button" class="cs-sb" data-act="step" data-d="-${step}" ${data} data-f="${id}-m" aria-label="Less"${lo ? '' : ' aria-disabled="true"'}>${icon('minus')}</button>${mid}<button type="button" class="cs-sb" data-act="step" data-d="${step}" ${data} data-f="${id}-p" aria-label="More"${hi ? '' : ' aria-disabled="true"'}>${icon('plus')}</button></span>`;
  }

  function switchBtn(act, isOn, disabled, labelledby = '', id = '', mixed = false) {
    return `<button type="button" role="switch" class="cs-switch" data-act="switch" data-s="${esc(act)}" data-f="${esc(id || act)}"${id ? ` id="${id}"` : ''} aria-checked="${mixed ? 'false' : isOn}"${labelledby ? ` aria-labelledby="${labelledby}"` : ''}${disabled ? ' disabled' : ''}><span></span></button>`;
  }

  // the one line under a value's title: a problem, else where the tracks differ, else what it means
  function detailOf(key, lvl) {
    const c = S.draft;
    const probs = probsFor([key], lvl === '*' ? undefined : lvl);
    if (probs.length) return { text: probs[0].message, bad: true };
    if (lvl == null) {
      const diff = tracks().filter((t) => ownAt(key, t.id));
      if (diff.length) return { text: `${diff[0].name}: ${say2(key, L.valueOf(c, diff[0].id, key))}${diff.length > 1 ? `, and ${diff.length - 1} more` : ''}` };
    }
    if (lvl === '*' && allValue(key) === undefined) return { text: pool().map((t) => `${t.name} ${say2(key, L.valueOf(c, t.id, key))}`).join(', ') };
    const v = (k) => L.valueOf(c, lvl === '*' ? null : lvl, k);
    if (key === 'sessionCount') {
      const t = lvl && lvl !== '*' ? lvl : pool()[0]?.id;
      if (t) return { text: `The certificate needs ${L.certificateText(c, t)}.` };
    }
    if (key === 'feedback.windowHours') return { text: `Closes ${L.lengthText(v('feedback.windowHours') * 60 - v('sessionLengthMin'))} after the session ends.` };
    if (key === 'feedback.reminderHours') return { text: v(key) === 'off' ? 'No reminder.' : 'After the session ends, before the form closes.' };
    if (AUTO[key]) return { text: AUTO[key].when(v) };
    const f = FIELD[key];
    const cap1 = (x) => x[0].toUpperCase() + x.slice(1);
    // a stepper shows a bare number, so its line starts with the unit; a picker's choices already carry it
    if (f?.unit && L.specOf(key).allowed.kind === 'int' && !choicesOf(key, lvl)) {
      const unit = f.unit === 'percent' ? 'Percent' : cap1(f.unit);
      return { text: f.help ? `${unit}. ${f.help}` : unit };
    }
    if (f?.help) return { text: f.help };
    const rest = f?.unit?.split(' ').slice(1).join(' ');
    return rest ? { text: cap1(rest) } : { text: '' };
  }

  // a value's row: title, one line, the control on the row
  function setRow(key, { lvl = null, title = null, allowed = null, cls = '', reset = '' } = {}) {
    const ok = allowed ?? (AUTO[key] ? can().automations : can().settings);
    const lid = `${idOf(key, lvl)}-l`;
    const t = title || FIELD[key]?.label || AUTO[key]?.name || L.labelOf(key);
    const d = detailOf(key, lvl);
    return {
      s: `${t} ${d.text} ${HOME[key] || ''}`,
      html: `<li class="cm-row cs-ir${cls}"><span class="cm-rb"><span class="cm-tx"><span class="cm-tt" id="${lid}">${esc(t)}</span>${
        d.text ? `<span class="cm-ts${d.bad ? ' cs-err' : ''}"${d.bad ? ' role="alert"' : ''}>${esc(d.text)}</span>` : ''
      }</span>${control(key, lvl, lid, ok)}</span>${reset}</li>`,
    };
  }

  // an area that opens in place (no panel): its row, then its rows under it when open
  function area(id, title, value, children) {
    const isOpen = S.open.has(id);
    return { area: true, id, title, value, children, isOpen };
  }

  // ---------- Cohorts: running ones as rows, past ones behind Show all, List or Timeline ----------

  function datesOf(c, z) {
    const t = L.timeline(c, z);
    const open = t.find((r) => r.key === 'cohort.openAt')?.at;
    const close = t.find((r) => r.key === 'cohort.closeAt')?.at;
    return open && close ? `Applications ${L.shownAt(open, z)} to ${L.shownAt(close, z)}` : 'Dates not set';
  }

  function cohortRow(c, z) {
    const here = c.id === S.id;
    return `<li><button type="button" class="cm-row" data-act="cohort" data-v="${esc(c.id)}" data-f="c-${esc(c.id)}"${here ? ' aria-current="true"' : ''}><span class="cm-rb"><span class="cm-tx"><span class="cm-tt">${esc(c.name || c.id)}</span><span class="cm-ts">${esc(datesOf(c, z))}</span></span>${statusWord(c.status)}${chev()}</span></button></li>`;
  }

  function cohortsView() {
    const z = zone();
    const all = [...S.cohorts].sort((a, b) => (b.number || 0) - (a.number || 0));
    const now = all.filter((c) => !L.CLOSED.includes(c.status));
    const past = all.filter((c) => L.CLOSED.includes(c.status));
    const seg = `<div class="cm-seg cs-seg2" role="group" aria-label="Show cohorts as"><button type="button" data-act="cview" data-v="list" data-f="cv-list" aria-pressed="${S.view === 'list'}">List</button><button type="button" data-act="cview" data-v="timeline" data-f="cv-tl" aria-pressed="${S.view === 'timeline'}">Timeline</button></div>`;
    if (S.view === 'timeline') {
      const rows = now
        .flatMap((c) => L.timeline(c, z).filter((r) => r.at != null).map((r) => ({ c, r })))
        .sort((x, y) => x.r.at - y.r.at)
        .map(({ c, r }) => `<li class="cm-row"><span class="cm-rb"><span class="cm-tx"><span class="cm-tt">${esc(r.label)}</span><span class="cm-ts">${esc(c.name)}</span></span><span class="cm-val">${esc(L.shownAt(r.at, z))}</span></span></li>`)
        .join('');
      return `${seg}<section class="cm-sec cs-sec" aria-labelledby="cs-tl-h">${cap('cs-tl-h', 'What follows from the dates')}${rows ? `<ul class="cm-group">${rows}</ul>` : '<p class="cm-empty">No dates set yet.</p>'}${z ? `<p class="cm-foot">Times in ${esc(zoneName())}.</p>` : ''}</section>`;
    }
    const list = now.length ? `<ul class="cm-group">${now.map((c) => cohortRow(c, z)).join('')}</ul>` : '<p class="cm-empty">No cohorts yet.</p>';
    const pastBlock = !past.length
      ? ''
      : S.showAll
        ? `<section class="cm-sec cs-sec" aria-labelledby="cs-past">${cap('cs-past', 'Past cohorts')}<ul class="cm-group">${past.map((c) => cohortRow(c, z)).join('')}</ul></section>`
        : `<section class="cm-sec"><ul class="cm-group"><li><button type="button" class="cm-row" data-act="showAll" data-f="show-all"><span class="cm-rb"><span class="cm-tx"><span class="cm-tt">Show all</span></span><span class="cm-val">${esc(plural(past.length, 'past cohort'))}</span>${chev()}</span></button></li></ul></section>`;
    return `${seg}<section class="cm-sec" aria-label="Cohorts">${list}</section>${pastBlock}`;
  }

  // ---------- one cohort: one grouped list, filtered by the search field ----------

  function groups() {
    const c = S.draft;
    const z = zone();
    const a = can();
    const lid = (x) => `cs-${x}-l`;

    // Basics: name and dates change right on the row
    const nameRow = {
      s: `Name ${c.name}`,
      html: `<li class="cm-row cs-ir"><span class="cm-rb"><label class="cm-tx" for="cs-name"><span class="cm-tt">Name</span></label>${
        a.settings ? `<input id="cs-name" class="cs-inl" data-act="name" data-f="name" maxlength="80" value="${esc(c.name)}" autocomplete="off">` : `<span class="cm-val">${esc(c.name)}</span>`
      }</span></li>`,
    };
    const cur = c.format || 'weekly';
    const fmtWord = L.FORMATS.find(([x]) => x === cur)?.[1] || cur;
    const formatRow = {
      s: `Format ${fmtWord} weekly flexible intensive`,
      html: `<li class="cm-row cs-ir"><span class="cm-rb"><span class="cm-tx"><span class="cm-tt" id="${lid('fmt')}">Format</span><span class="cm-ts">${esc(a.format ? 'Groups and sessions are made from it.' : 'Fixed once onboarding starts.')}</span></span>${
        a.format
          ? `<span class="cs-pop">${selectHtml({ id: 'cs-format', labelledBy: lid('fmt'), value: cur, options: L.FORMATS.map(([x, l]) => [x, l]), data: { act: 'format', f: 'format' } })}</span>`
          : `<span class="cm-val">${esc(fmtWord)}</span>`
      }</span></li>`,
    };
    const dateRow = (k, title) => {
      const key = k === 'open' ? 'cohort.openAt' : 'cohort.closeAt';
      const at = k === 'open' ? '9:00 am' : '11:59 pm';
      const line = z ? `At ${at} ${zoneAbbr(Date.now(), z)}.` : 'Set the home zone in Settings first.';
      const ctl = z && a.settings ? dateHtml({ id: `cs-${k}`, cls: 'cs-in cs-date', labelledBy: lid(k), value: L.dateOf(c, key, z), data: { act: 'date', v: `${k}Date`, f: k } }) : `<span class="cm-val">${esc(z && L.dateOf(c, key, z) ? L.shownAt(L.timeline(c, z).find((r) => r.key === key)?.at, z).replace(/,.*$/, '') : 'Not set')}</span>`;
      return { s: `${title} dates`, html: `<li class="cm-row cs-ir"><span class="cm-rb"><span class="cm-tx"><span class="cm-tt" id="${lid(k)}">${esc(title)}</span><span class="cm-ts">${esc(line)}</span></span>${ctl}</span></li>` };
    };
    const set = L.timeline(c, z).filter((r) => r.at != null).length;
    const basics = [nameRow, formatRow, dateRow('open', 'Applications open'), dateRow('close', 'Applications close'), { s: 'Dates that follow timeline decisions confirm deadline week 1', html: rowB('timeline', 'Dates that follow', set ? plural(set, 'date') : 'Not set yet') }];

    // Tracks: each a disclosure row (a track has several parts)
    const full = tracks().length >= 4;
    const trackRows = tracks().map((t) => {
      const people = meta().people?.[t.id] ?? 0;
      const off = t.active === false;
      const n = L.trackChanges(c, t.id).length;
      return { s: `${t.name} track`, html: rowB(`track:${t.id}`, t.name, off ? 'Off' : plural(people, 'person', 'people'), { f: `ed-${t.id}`, cls: off ? ' cs-offrow' : '', detail: n ? `${plural(n, 'own setting')}` : '' }) };
    });
    if (a.tracks && !full) trackRows.push({ s: 'Add a track', html: '<li><button type="button" class="cm-row is-link" data-act="addTrack" data-f="add"><span class="cm-rb"><span class="cm-tx"><span class="cm-tt">Add a track</span></span></span></button></li>' });

    // Sessions and groups
    const sizeDetail = pool().length > 1 && new Set(pool().map((t) => SIZE_KEYS.map((k) => L.valueOf(c, t.id, k)).join())).size > 1 ? 'Varies by track' : `Aim for ${L.valueOf(c, pool()[0]?.id ?? null, 'groupTarget')}`;
    const sessions = [
      setRow('sessionCount'),
      setRow('sessionLengthMin'),
      { s: 'Group size smallest largest aim', html: rowB('size', 'Group size', sizeText(), { detail: probsFor(SIZE_KEYS).length ? 'Needs a fix' : sizeDetail }) },
      setRow('visitorCap', { lvl: '*' }),
      setRow('facilitatorsPerGroup', { lvl: '*' }),
    ];

    // Certificate and attendance
    const cert = [setRow('maxMissed', { lvl: '*' }), setRow('reflectionRequired', { lvl: '*' }), setRow('projectRequired', { lvl: '*' }), ...ATTEND_KEYS.map((k) => setRow(k))];

    // Windows and reminders: each area opens in place; quiet hours is one row with a panel
    const windows = L.WINDOWS.map((g, i) => {
      const keys = g.fields.map((f) => f.key).filter((k) => !QUIET_KEYS.includes(k));
      const kids = keys.map((k) => setRow(k));
      if (g.fields.some((f) => QUIET_KEYS.includes(f.key))) {
        const v = (k) => L.valueOf(c, null, k);
        kids.unshift({ s: 'Quiet hours emails night held', html: rowB('quiet', 'Quiet hours', `${v('email.quietStart')} to ${v('email.quietEnd')}`, { detail: `Held emails go at ${v('email.quietSendAt')}` }) });
      }
      return area(`w:${i}`, g.title, plural(g.fields.length - (g.fields.some((f) => QUIET_KEYS.includes(f.key)) ? 2 : 0), 'setting'), kids);
    });

    // Automations: each area opens in place; the mode is a compact picker on each row
    const autos = L.AUTOMATIONS.map((g, i) => area(`a:${i}`, g.title, modeCounts(g.rows), g.rows.map((r) => setRow(r.key))));

    // Test mode
    const st = T.testState(c);
    const tc = testCan();
    const recErr = T.testProblems(c).find((p) => p.key === 'testRecipients');
    const nrec = st.recipients.length;
    const test = [
      {
        s: 'Test mode go live real emails',
        html: `<li class="cm-row cs-ir"><span class="cm-rb"><span class="cm-tx"><span class="cm-tt" id="tm-on-l">Test mode</span><span class="cm-ts">${esc(st.on ? 'Emails go only to the team addresses.' : 'Off: real emails to real people.')}</span></span>${switchBtn('test-on', st.on, !(st.on ? tc.goLive : tc.edit), 'tm-on-l', 'tm-on')}</span></li>`,
      },
      { s: 'Team addresses test emails recipients', html: rowB('recipients', 'Team addresses', nrec ? plural(nrec, 'address', 'addresses') : 'None', { bad: recErr ? 'Needed' : '' }) },
      { s: 'Dry runs plan only', html: rowB('dry', 'Dry runs', st.dryRun.length ? `${st.dryRun.length} plan only` : 'None') },
    ];

    return [
      { id: 'cs-g-basics', label: 'Basics', rows: basics },
      { id: 'cs-g-tracks', label: 'Tracks', rows: trackRows, foot: full && a.tracks ? 'At most 4 tracks.' : '' },
      { id: 'cs-g-sessions', label: 'Sessions and groups', rows: sessions },
      { id: 'cs-g-cert', label: 'Certificate and attendance', rows: cert },
      { id: 'cs-g-windows', label: 'Windows and reminders', rows: windows, foot: "Times are in each person's own zone unless they say the home zone." },
      { id: 'cs-g-auto', label: 'Automations', rows: autos, foot: a.automations ? 'Ask me first waits in Needs you on Today for one tap.' : 'Changing a mode needs the Run automations power.' },
      { id: 'cs-g-test', label: 'Test mode', rows: test },
    ];
  }

  // the words of the search field, each one found somewhere in the row
  const words = () =>
    S.query
      .toLowerCase()
      .split(/\s+/)
      .filter(Boolean);
  const hit = (text, w) => w.every((x) => text.toLowerCase().includes(x));

  function cohortView() {
    const w = words();
    let shown = 0;
    const out = groups().map((g) => {
      const items = [];
      for (const r of g.rows) {
        if (!r.area) {
          if (!w.length || hit(r.s, w)) items.push(r.html);
          continue;
        }
        // an area shows the rows that match; when only its name matches, all of them
        const some = r.children.filter((k) => hit(k.s, w));
        const kids = !w.length ? r.children : some.length ? some : hit(r.title, w) ? r.children : [];
        if (w.length && !kids.length) continue;
        const open = w.length ? true : r.isOpen;
        items.push(
          `<li><button type="button" class="cm-row cs-area" data-act="area" data-v="${esc(r.id)}" data-f="x-${esc(r.id)}" aria-expanded="${open}"${w.length ? ' disabled' : ''}><span class="cm-rb"><span class="cm-tx"><span class="cm-tt">${esc(r.title)}</span><span class="cm-ts">${esc(r.value)}</span></span>${chev()}</span></button></li>`,
        );
        if (open) for (const k of kids) items.push(k.html.replace(/^<li class="/, '<li class="cs-sub ').replace(/^<li>/, '<li class="cs-sub">'));
      }
      shown += items.length;
      if (!items.length) return '';
      return `<section class="cm-sec cs-sec" aria-labelledby="${g.id}">${cap(g.id, g.label)}<ul class="cm-group">${items.join('')}</ul>${g.foot && !w.length ? `<p class="cm-foot">${esc(g.foot)}</p>` : ''}</section>`;
    });
    if (w.length && !shown) return `<p class="cm-empty cs-none" role="status">No setting matches "${esc(S.query)}".</p>`;
    return out.join('');
  }

  const sizeText = (trackId = null) => {
    const c = S.draft;
    if (trackId != null) return `${L.valueOf(c, trackId, 'groupMin')} to ${L.valueOf(c, trackId, 'groupMax')}`;
    const ts = pool();
    if (!ts.length) return `${L.specOf('groupMin').default} to ${L.specOf('groupMax').default}`;
    return `${Math.min(...ts.map((t) => L.valueOf(c, t.id, 'groupMin')))} to ${Math.max(...ts.map((t) => L.valueOf(c, t.id, 'groupMax')))}`;
  };

  function probsFor(keys, lvl) {
    return L.problems(S.draft).filter((p) => keys.includes(p.key) && (lvl === undefined || (p.trackId ?? null) === (lvl ?? null)));
  }

  // ---------- the panel: one dialog, one page, never a panel from a panel ----------

  const PANELS = { timeline: 'Dates that follow', size: 'Group size', quiet: 'Quiet hours', recipients: 'Team addresses', dry: 'Dry runs' };
  const splitPage = (p) => {
    const i = p.indexOf(':');
    return i < 0 ? [p, ''] : [p.slice(0, i), p.slice(i + 1)];
  };
  function pageTitle(p) {
    const [k, v] = splitPage(p);
    return k === 'track' ? trackName(v) : PANELS[k] || '';
  }
  function pageOk(p) {
    const [k, v] = splitPage(p);
    if (k === 'track') return tracks().some((t) => t.id === v);
    return Object.hasOwn(PANELS, k);
  }

  // an older panel link lands on the place that holds it now: a group, with its area open
  function landFor(p) {
    const [k, v] = splitPage(p);
    const where = (key) => {
      const wi = L.WINDOWS.findIndex((g) => g.fields.some((f) => f.key === key));
      if (QUIET_KEYS.includes(key)) return { group: 'cs-g-windows', open: [`w:${wi}`], panel: 'quiet' };
      if (wi >= 0) return { group: 'cs-g-windows', open: [`w:${wi}`] };
      const ai = L.AUTOMATIONS.findIndex((g) => g.rows.some((r) => r.key === key));
      if (ai >= 0) return { group: 'cs-g-auto', open: [`a:${ai}`] };
      if (SIZE_KEYS.includes(key)) return { group: 'cs-g-sessions', panel: 'size' };
      if (CERT_KEYS.includes(key) || ATTEND_KEYS.includes(key)) return { group: 'cs-g-cert' };
      return { group: 'cs-g-sessions' };
    };
    if (k === 'field' || k === 'mode') return where(v);
    if (k === 'wg') return { group: 'cs-g-windows', open: [`w:${v}`] };
    if (k === 'ag') return { group: 'cs-g-auto', open: [`a:${v}`] };
    if (k === 'windows') return { group: 'cs-g-windows', open: [`w:0`] };
    if (k === 'dg') return { group: 'cs-g-test', panel: 'dry' };
    if (k === 'cert' || k === 'attendance') return { group: 'cs-g-cert' };
    if (k === 'test') return { group: 'cs-g-test' };
    if (['name', 'format', 'open', 'close'].includes(k)) return { group: 'cs-g-basics' };
    return null;
  }

  function panelEl() {
    let dlg = document.getElementById('cs-panel');
    if (dlg) return dlg;
    dlg = document.createElement('dialog');
    dlg.id = 'cs-panel';
    dlg.className = 'cm-sheet cs-panel';
    dlg.setAttribute('aria-labelledby', 'cs-p-h');
    dlg.innerHTML = '<div class="cs-p-in"></div>'; // the page is drawn inside, so the Undo toast beside it stays
    document.body.appendChild(dlg);
    dlg.addEventListener('click', (ev) => {
      if (ev.target === dlg) return closePanel(true); // a tap on the backdrop
      onClick(ev);
    });
    dlg.addEventListener('change', onChange);
    // while a group size handle moves: keep smallest <= aim <= largest and move its number with it
    dlg.addEventListener('input', (ev) => {
      const el = ev.target;
      if (!el.matches?.('input[data-act="range"]')) return;
      const box = el.closest('.cs-range');
      const val = (k) => Number(box.querySelector(`[data-k="${k}"]`).value);
      const i = SIZE_KEYS.indexOf(el.dataset.k);
      let n = Number(el.value);
      if (i > 0) n = Math.max(n, val(SIZE_KEYS[i - 1]));
      if (i < 2) n = Math.min(n, val(SIZE_KEYS[i + 1]));
      el.value = String(n);
      el.setAttribute('aria-valuetext', plural(n, 'person', 'people'));
      const lo = Number(el.min);
      const pct = (x) => ((x - lo) / (Number(el.max) - lo)) * 100;
      box.style.setProperty('--lo', `${pct(val('groupMin'))}%`);
      box.style.setProperty('--hi', `${pct(val('groupMax'))}%`);
      const num = box.querySelector(`.cs-rn-${el.dataset.k}`);
      num.style.setProperty('--at', `${pct(n)}%`);
      num.querySelector('b').textContent = String(n);
    });
    dlg.addEventListener('cancel', (ev) => {
      ev.preventDefault();
      closePanel(true);
    });
    return dlg;
  }

  function openPanel(page, { level } = {}) {
    if (!S.draft || !pageOk(page)) return;
    if (level !== undefined) S.level = level;
    S.opener = document.activeElement?.closest?.('[data-f]')?.dataset.f || null;
    S.panel = page;
    S.trackAdd = new Set();
    S.error = '';
    S.newPage = true;
    drawPanel();
  }

  function drawPanel() {
    const dlg = panelEl();
    const page = S.panel;
    if (!page || !pageOk(page)) {
      closePanel(false);
      return;
    }
    const focus = S.newPage ? null : document.activeElement?.closest?.('#cs-panel [data-f]')?.dataset.f;
    const scroll = S.newPage ? 0 : dlg.querySelector('.cs-p-b')?.scrollTop || 0;
    const { lead, body } = pageBody(page);
    dlg.querySelector('.cs-p-in').innerHTML = `<div class="cm-grab" aria-hidden="true"></div><div class="cs-p-bar"><span></span><button type="button" class="cm-btn plain cs-done" data-act="pclose" data-f="pdone">Done</button></div>
      <div class="cs-p-b"><h2 id="cs-p-h" tabindex="-1">${esc(pageTitle(page))}</h2>${lead ? `<p class="cm-lead cs-p-lead">${lead}</p>` : ''}${body}
      ${S.error ? `<p class="cs-err cs-p-err" role="alert">${esc(S.error)}</p>` : ''}</div>`;
    if (!dlg.open) openDialog(dlg);
    const b = dlg.querySelector('.cs-p-b');
    if (b) b.scrollTop = scroll;
    const f = focus && dlg.querySelector(`[data-f="${CSS.escape(focus)}"]`);
    if (f) f.focus({ preventScroll: true });
    else dlg.querySelector('#cs-p-h')?.focus({ preventScroll: true });
    S.newPage = false;
  }

  async function closePanel(save = true) {
    if (!S.panel) return;
    S.panel = null;
    S.trackAdd = new Set();
    const dlg = document.getElementById('cs-panel');
    if (dlg?.open) dlg.close();
    if (save) await flush({ closing: true });
    S.error = '';
    render();
    const back = S.opener && root.querySelector(`[data-f="${CSS.escape(S.opener)}"]`);
    if (back) back.focus();
    S.opener = null;
  }

  // ---------- panel pages ----------

  const noteIf = (yes, text) => (yes ? `<p class="cm-foot">${esc(text)}</p>` : '');
  const list = (rows) => `<ul class="cm-group">${rows.map((r) => (typeof r === 'string' ? r : r.html)).join('')}</ul>`;

  function pageBody(page) {
    const [k, v] = splitPage(page);
    const c = S.draft;
    if (k === 'track') return trackPage(v);
    if (k === 'size') return sizePage();
    if (k === 'quiet') return quietPage();
    if (k === 'timeline') {
      const z = zone();
      const rows = L.timeline(c, z).map((r) => `<li class="cm-row${r.at == null ? ' off' : ''}"><span class="cm-rb"><span class="cm-tx"><span class="cm-tt">${esc(r.label)}</span></span><span class="cm-val">${esc(L.shownAt(r.at, z))}</span></span></li>`);
      return { lead: esc(`Each one is a gap from the open and close dates. Reminders follow by themselves.${z ? ` Times in ${zoneName()}.` : ''}`), body: `<ol class="cm-group cs-tl">${rows.join('')}</ol>` };
    }
    if (k === 'recipients') return recipientsPage();
    if (k === 'dry') {
      const t = testCan();
      const st = T.testState(c);
      const secs = L.AUTOMATIONS.map((g, i) => {
        const rows = g.rows.map((r) => {
          const id = `dr-${r.key.slice(5)}`;
          return `<li class="cm-row cs-sw"><span class="cm-rb"><span class="cm-tx"><span class="cm-tt" id="${id}">${esc(r.name)}</span></span>${switchBtn(`dry:${r.key}`, T.dryRunOn(c, r.key), !t.edit, id, `${id}-s`)}</span></li>`;
        });
        return `<section class="cs-psec" aria-labelledby="dg-${i}">${cap(`dg-${i}`, g.title)}<ul class="cm-group">${rows.join('')}</ul></section>`;
      });
      return {
        lead: esc(`On: the automation plans only and writes what it would have done to the log. ${st.dryRun.length ? `${plural(st.dryRun.length, 'automation plans', 'automations plan')} only now.` : 'Every automation acts as set.'}`),
        body: `${secs.join('')}${noteIf(!t.edit, 'Changing a dry run needs the Run automations power.')}`,
      };
    }
    return { lead: '', body: '' };
  }

  // a segmented picker made of real radio inputs (arrow keys move, the screen reader reads a radio group)
  function radios(name, opts, label) {
    return `<fieldset class="cs-segr"><legend class="cm-vh">${esc(label)}</legend><div class="cs-segw">${opts
      .map((o) => `<label><input type="radio" name="${esc(name)}" value="${esc(o.v)}" data-act="radio" data-s="${esc(name)}" data-f="${esc(`${name}=${o.v}`)}"${o.on ? ' checked' : ''}><span>${esc(o.label)}</span></label>`)
      .join('')}</div></fieldset>`;
  }

  // Group size: the track picker (a segmented control) and one bar with three handles for that track
  function sizePage() {
    const a = can();
    const ids = tracks().map((t) => t.id);
    let lvl = S.level;
    if (!ids.includes(lvl)) lvl = pool()[0]?.id ?? ids[0] ?? null;
    if (lvl == null) return { lead: esc('Add a track first. Group sizes are set per track.'), body: '' };
    const seg = ids.length > 1 ? radios('size-track', tracks().map((t) => ({ v: t.id, label: t.name, on: t.id === lvl })), 'Track') : '';
    const probs = probsFor(SIZE_KEYS, lvl);
    const people = meta().people?.[lvl] ?? 0;
    const v = (k) => L.valueOf(S.draft, lvl, k);
    const g = people ? Math.max(1, Math.round(people / v('groupTarget'))) : 0;
    const line = probs.length ? '' : `Groups of ${v('groupMin')} to ${v('groupMax')}, aiming for ${v('groupTarget')}${g ? `: about ${plural(g, 'group')} for ${people} people` : ''}.`;
    return {
      lead: esc('Drag the three handles, or use the arrow keys. "Has space" means fewer members than the largest.'),
      body: `${seg}${sizeControl(lvl, a.tracks)}${probs.length ? `<p class="cs-err cs-p-err" role="alert">${esc(probs[0].message)}</p>` : ''}${line ? `<p class="cs-preview" aria-live="polite">${esc(line)}</p>` : ''}${noteIf(!a.tracks, 'Changing it needs the Settings power.')}`,
    };
  }

  // group size as one bar with three handles (smallest, aim, largest), each a real range input
  function sizeControl(lvl, allowed) {
    const c = S.draft;
    const v = Object.fromEntries(SIZE_KEYS.map((k) => [k, L.valueOf(c, lvl, k)]));
    const top = Math.min(L.specOf('groupMax').allowed.max, 12);
    const bottom = L.specOf('groupMin').allowed.min;
    if (!allowed) return list(SIZE_KEYS.map((k) => rowS(FIELD[k].label, String(v[k]))));
    const pct = (n) => ((n - bottom) / (top - bottom)) * 100;
    const names = { groupMin: '', groupTarget: 'aim', groupMax: '' };
    const inputs = SIZE_KEYS.map(
      (k) =>
        `<input type="range" class="cs-r cs-r-${k}" min="${bottom}" max="${top}" step="1" value="${v[k]}" data-act="range" data-k="${k}" data-t="${esc(lvl ?? '')}" data-f="rg-${k}" aria-label="${esc(FIELD[k].label)}" aria-valuetext="${esc(plural(v[k], 'person', 'people'))}">`,
    ).join('');
    const num = (k) => `<span class="cs-rn cs-rn-${k}" style="--at:${pct(v[k])}%"><b>${v[k]}</b>${names[k]}</span>`;
    return `<div class="cs-range" style="--lo:${pct(v.groupMin)}%;--hi:${pct(v.groupMax)}%"><div class="cs-rnums" aria-hidden="true">${num('groupMin')}${num('groupMax')}</div><div class="cs-rbar"><span class="cs-rtrack" aria-hidden="true"><span class="cs-rfill"></span></span>${inputs}</div><div class="cs-rnums cs-rnums-b" aria-hidden="true">${num('groupTarget')}</div></div>`;
  }

  // Quiet hours: the three times and the day they make, for all tracks
  function quietPage() {
    const a = can();
    const v = (k) => L.valueOf(S.draft, null, k);
    const diff = tracks().filter((t) => QUIET_KEYS.some((k) => ownAt(k, t.id)));
    const label = { 'email.quietStart': 'Starts', 'email.quietEnd': 'Ends', 'email.quietSendAt': 'Held emails go at' };
    return {
      lead: esc("No email goes out in these hours, in each person's own zone. What is held goes at the send time."),
      body: `${quietBar()}${list(QUIET_KEYS.map((k) => setRow(k, { title: label[k], allowed: a.settings })))}<p class="cs-preview" aria-live="polite">${esc(`Quiet from ${v('email.quietStart')} to ${v('email.quietEnd')}. Held emails go at ${v('email.quietSendAt')}.`)}</p>${
        diff.length ? `<p class="cm-foot">${esc(`${diff.map((t) => t.name).join(' and ')} ${diff.length === 1 ? 'has' : 'have'} its own quiet hours, set on the track.`)}</p>` : ''
      }`,
    };
  }

  // quiet hours on a 24 hour bar (a picture of the three times; the time fields are the controls)
  function quietBar() {
    const v = (k) => L.valueOf(S.draft, null, k);
    const h = (t) => {
      const [a, b] = String(t).split(':').map(Number);
      return ((a + b / 60) / 24) * 100;
    };
    const s = h(v('email.quietStart'));
    const e = h(v('email.quietEnd'));
    const parts = s <= e ? [[s, e]] : [[s, 100], [0, e]];
    return `<div class="cs-day" aria-hidden="true"><div class="cs-daybar">${parts.map(([a, b]) => `<span class="cs-quiet" style="left:${a}%;width:${b - a}%"></span>`).join('')}<span class="cs-send" style="left:${h(v('email.quietSendAt'))}%"></span></div><div class="cs-dayh"><span>0</span><span>6</span><span>12</span><span>18</span><span>24</span></div></div>`;
  }

  // ---------- the track panel: everything one track has, in one place ----------

  function trackPage(id) {
    const a = can();
    const c = S.draft;
    const t = tracks().find((x) => x.id === id);
    const n = tracks().length;
    const i = tracks().findIndex((x) => x.id === id);
    const people = meta().people?.[id] ?? 0;
    const dis = a.tracks ? '' : ' disabled';
    const tid = `tk-${id}`;
    const linkRow = (act, d, f, text) => `<li><button type="button" class="cm-row is-link" data-act="${act}" data-v="${esc(id)}" data-d="${d}" data-f="${f}"><span class="cm-rb"><span class="cm-tx"><span class="cm-tt">${text}</span></span></span></button></li>`;
    const move = a.tracks && n > 1 ? [i > 0 ? linkRow('move', -1, `up-${esc(id)}`, 'Move up') : '', i < n - 1 ? linkRow('move', 1, `dn-${esc(id)}`, 'Move down') : ''].join('') : '';
    const sizeProb = probsFor(SIZE_KEYS, id);

    // the track's own values of the settings every track also reads from the cohort: each with Reset
    const own = L.trackChanges(c, id)
      .map((x) => x.key)
      .filter((k) => !TRACK_ONLY.includes(k) && !SIZE_KEYS.includes(k));
    const keys = [...new Set([...own, ...S.trackAdd])];
    const resetBtn = (k) =>
      ownAt(k, id) && (AUTO[k] ? a.automations : a.settings)
        ? `<button type="button" class="cm-btn plain cs-reset" data-act="reset" data-k="${esc(k)}" data-t="${esc(id)}" data-f="rs-${esc(k)}" aria-label="${esc(`Reset ${L.labelOf(k)} to the all tracks value`)}">Reset</button>`
        : '';
    const changeRows = keys.map((k) => setRow(k, { lvl: id, cls: ' cs-lv', reset: resetBtn(k) }));
    const addable = Object.keys(HOME).filter((k) => !keys.includes(k) && L.editableAt(k, id) && !(AUTO[k] && L.isLocked(k)) && (AUTO[k] ? a.automations : a.settings));
    const byHome = new Map();
    for (const k of addable) byHome.set(HOME[k], [...(byHome.get(HOME[k]) || []), k]);
    const add = addable.length
      ? `<li class="cm-row cs-ir"><span class="cm-rb"><span class="cm-tx"><span class="cm-tt" id="${tid}-add">Add a setting for this track</span></span><span class="cs-pop">${selectHtml({ labelledBy: `${tid}-add`, value: '', placeholder: 'Choose', options: [...byHome].flatMap(([h, ks]) => ks.map((k) => ({ value: k, label: L.labelOf(k), group: h }))), data: { act: 'trackAdd', v: id, f: 'tk-add' } })}</span></span></li>`
      : '';

    const remove = a.tracks
      ? L.canRemoveTrack(c, id, people)
        ? `<ul class="cm-group"><li><button type="button" class="cm-row is-link" data-act="removeTrack" data-v="${esc(id)}" data-f="sh-rm"><span class="cm-rb"><span class="cm-tx"><span class="cm-tt">Remove this track</span></span></span></button></li></ul>`
        : '<p class="cm-foot cs-foot0">A track can be removed only in Planning with nobody in it. Turn it off instead.</p>'
      : '';
    return {
      lead: esc(`${plural(people, 'person', 'people')}. Short name for links: ${id}. It never changes, so people and groups keep pointing at it.`),
      body: `<label class="cm-field"><span>Track name</span><input id="sh-name" data-act="trackName" data-f="sh-name" maxlength="80" value="${esc(t.name)}"${dis}></label>
        <label class="cm-field"><span>Short description, on the apply form</span><textarea id="sh-desc" rows="3" maxlength="500" data-act="trackDesc" data-f="sh-desc"${dis}>${esc(t.description || '')}</textarea></label>
        <ul class="cm-group"><li class="cm-row cs-sw"><span class="cm-rb"><span class="cm-tx"><span class="cm-tt" id="${tid}-on">Open for applications</span></span>${switchBtn(`track-on:${id}`, t.active !== false, !a.tracks, `${tid}-on`, 'sh-on')}</span></li>${move}</ul>
        <section class="cs-psec" aria-labelledby="${tid}-g">${cap(`${tid}-g`, 'Groups')}${sizeControl(id, a.tracks)}${sizeProb.length ? `<p class="cs-err cs-p-err" role="alert">${esc(sizeProb[0].message)}</p>` : ''}${list(['visitorCap', 'facilitatorsPerGroup'].map((k) => setRow(k, { lvl: id })))}</section>
        <section class="cs-psec" aria-labelledby="${tid}-c">${cap(`${tid}-c`, 'Certificate')}${list(CERT_KEYS.map((k) => setRow(k, { lvl: id })))}</section>
        <section class="cs-psec" aria-labelledby="${tid}-ch">${cap(`${tid}-ch`, 'Different from all tracks')}${keys.length || add ? list([...changeRows, add]) : ''}${keys.length ? '' : '<p class="cm-foot">None. It uses the all tracks value for everything else.</p>'}</section>
        <p class="cm-foot">Curriculum weeks and their doc templates are set in Docs. Facilitators are added in People.</p>
        ${remove ? `<section class="cs-psec" aria-label="Remove">${remove}</section>` : ''}`,
    };
  }

  // ---------- test mode pages (G18) ----------

  function recipientsPage() {
    const c = S.draft;
    const t = testCan();
    const st = T.testState(c);
    const recErr = T.testProblems(c).find((p) => p.key === 'testRecipients');
    const team = S.org.teamEmails || [];
    const useTeam = t.edit && team.length > 0 && !same(team, st.recipients);
    const text = S.testText ?? st.recipients.join('\n');
    return {
      lead: esc(`${T.RECIPIENTS_HELP} One address a line.`),
      body: `<label class="cm-field"><span class="cm-vh">Team addresses for test emails</span><textarea id="tm-rec" rows="5" spellcheck="false" autocomplete="off" data-act="testRecipients" data-f="tm-rec"${recErr ? ' aria-invalid="true" aria-describedby="tm-rec-e"' : ''}${t.edit ? '' : ' disabled'}>${esc(text)}</textarea></label>
        ${recErr ? `<p class="cs-err cs-p-err" id="tm-rec-e">${esc(recErr.message)}</p>` : ''}
        ${useTeam ? `<div class="cm-acts"><button type="button" class="cm-btn plain cs-sm" data-act="useTeam" data-f="tm-team">Use the ${team.length} team ${team.length === 1 ? 'address' : 'addresses'} from Settings</button></div>` : ''}
        ${noteIf(!t.edit, 'Changing them needs the Run automations power.')}`,
    };
  }

  // the plain warning before test mode goes off; resolves true to go on
  function offDialog() {
    return new Promise((resolve) => {
      const w = T.offWarning(S.draft, meta().people);
      const dlg = modal('cs-off', w.title);
      dlg.querySelector('.cs-dl-b').innerHTML = w.lines.map((l) => `<p>${esc(l)}</p>`).join('');
      dlg.querySelector('.cs-dl-f').innerHTML = `<button type="button" class="cm-btn plain" value="no">Keep test mode on</button><button type="button" class="cm-btn fill" value="yes">${esc(w.confirm)}</button>`;
      dlg.addEventListener('click', (ev) => {
        const b = ev.target.closest('button[value]');
        if (!b) return;
        dlg.close();
        dropDialog(dlg);
        resolve(b.value === 'yes');
      });
      dlg.addEventListener('cancel', () => {
        dropDialog(dlg);
        resolve(false);
      });
      openDialog(dlg);
      dlg.querySelector('button[value="no"]').focus();
    });
  }

  // ---------- moving between the two pages (Cohorts and a cohort); Back returns ----------

  function go(sec, { push = true } = {}) {
    if (!TABS.some(([k]) => k === sec)) return;
    S.landing = LANDING[sec] || null;
    S.sec = LANDING[sec] ? 'cohort' : sec;
    S.navFocus = true;
    S.msg = `${titleOf(S.sec)} open`;
    if (push) {
      const u = new URL(location.href);
      u.searchParams.set('sec', S.sec);
      try {
        history.pushState({ csSec: S.sec }, '', u);
      } catch {
        /* a sandboxed frame: the page still moves */
      }
    }
    render();
  }
  window.addEventListener('popstate', () => {
    const sec = new URLSearchParams(location.search).get('sec') || 'cohorts';
    if (sec !== S.sec) go(sec, { push: false });
  });
  // a tap anywhere else closes the More menu
  document.addEventListener('click', (ev) => {
    for (const d of root.querySelectorAll('details.cm-more[open]')) if (!d.contains(ev.target)) d.removeAttribute('open');
  });

  // ---------- edits: each one saves in place, then offers Undo ----------

  function apply(fn, { now = false } = {}) {
    try {
      S.draft = fn(S.draft);
      S.error = '';
    } catch (e) {
      S.error = plainMsg(e.message, 'That change did not work. Try again.');
      if (!S.panel) toastMsg(S.error);
    }
    render();
    if (!S.error) schedule(now);
  }
  // lvl '*' sets every track at once (a track only value changed from the cohort page)
  const setKey = (key, lvl, value, opts) =>
    apply((c) => (lvl === '*' ? tracks().reduce((x, t) => L.setValue(x, t.id, key, value), c) : L.setValue(c, lvl || null, key, value)), opts);

  // a run of stepper taps saves once, a moment after the last tap; picks and switches save straight away
  function schedule(now) {
    clearTimeout(timer);
    if (now) return commit();
    timer = setTimeout(() => commit(), 700);
  }
  async function flush({ closing = false } = {}) {
    clearTimeout(timer);
    await commit({ closing });
  }

  // write what changed. Problems keep it unsaved (shown on the row); closing a panel with a problem puts the last
  // saved values back.
  async function commit({ closing = false, undo = false } = {}) {
    if (!S.draft) return;
    if (S.busy) {
      S.again = true;
      return;
    }
    const list = L.changes(S.saved, S.draft);
    const tlist = T.testChanges(S.saved, S.draft);
    if (!list.length && !tlist.length) return;
    const probs = [...L.problems(S.draft), ...T.testProblems(S.draft)];
    if (probs.length) {
      if (closing) {
        S.draft = S.saved;
        S.testText = undefined;
        toastMsg(`Not saved: ${probs[0].message}`);
        render();
      } else S.msg = `Not saved yet: ${probs[0].message}`;
      return;
    }
    let recomputePast = false;
    if (list.length && L.needsRunningGuard(S.draft, list)) {
      const r = await guardDialog(list);
      if (!r) {
        S.draft = S.saved;
        S.msg = 'Not saved. Nothing changed.';
        render();
        return;
      }
      recomputePast = r.recomputePast;
    }
    const before = S.saved;
    const draft = S.draft;
    const live = T.goesLive(before, draft);
    const what = [list.length ? `${L.describe(list.slice(0, 2), draft)}${list.length > 2 ? ' and more' : ''}` : '', tlist.length ? T.describeTest(tlist, draft) : ''].filter(Boolean).join(', ');
    S.busy = true;
    try {
      if (list.length) await store.save(S.id, L.patchFor(before, draft), { changes: list, reason: L.describe(list, draft), recomputePast });
      if (tlist.length) await store.saveTest(S.id, T.testPatch(before, draft), { changes: tlist, reason: T.describeTest(tlist, draft) });
      const c = S.cohorts.find((x) => x.id === S.id);
      Object.assign(c, JSON.parse(JSON.stringify(draft)));
      for (const k of Object.keys(c)) if (!(k in draft) && !META.includes(k)) delete c[k];
      S.saved = draft;
      const text = undo ? 'Undone. Back as it was.' : live ? 'Test mode is off: real emails from now on.' : `Saved: ${what}.`;
      // Undo never goes live by itself (turning test mode off needs its warning)
      toastMsg(text, undo || T.goesLive(draft, before) ? null : () => {
        S.draft = before;
        S.testText = undefined;
        render();
        commit({ undo: true });
      });
    } catch (e) {
      S.draft = S.saved;
      S.testText = undefined;
      toastMsg(plainMsg(e.message, 'The save did not go through. Nothing changed. Try again.'));
    }
    S.busy = false;
    render();
    if (S.again) {
      S.again = false;
      if (dirty()) commit();
    }
  }

  // saved in place, then Undo: one toast on <body>, outside the redrawn page
  let undoFn = null;
  let undoTimer = 0;
  function toastMsg(text, fn = null) {
    let t = document.getElementById('cs-undo');
    if (!t) {
      t = document.createElement('div');
      t.id = 'cs-undo';
      t.className = 'cm-undo cs-undo';
      t.setAttribute('role', 'status');
      t.innerHTML = '<span class="cs-undo-t"></span><button type="button" class="cm-btn plain" data-undo>Undo</button>';
      t.addEventListener('click', (ev) => {
        if (!ev.target.closest('[data-undo]') || !undoFn) return;
        const f = undoFn;
        undoFn = null;
        t.hidden = true;
        f();
      });
      document.body.append(t);
    }
    // inside an open panel the toast sits in the panel's top layer
    const dlg = document.getElementById('cs-panel');
    if (dlg?.open && t.parentNode !== dlg) dlg.append(t);
    else if (!dlg?.open && t.parentNode !== document.body) document.body.append(t);
    t.querySelector('.cs-undo-t').textContent = text;
    t.querySelector('[data-undo]').hidden = !fn;
    undoFn = fn;
    t.hidden = false;
    S.msg = text;
    clearTimeout(undoTimer);
    undoTimer = setTimeout(() => {
      t.hidden = true;
      undoFn = null;
    }, 8000);
  }

  function onClick(ev) {
    const b = ev.target.closest('[data-act]');
    if (!b || b.disabled) return;
    b.closest('details[open]')?.removeAttribute('open'); // a More menu item closes the menu
    const act = b.dataset.act;
    const v = b.dataset.v;
    if (act === 'tab') go(v);
    else if (act === 'panel') {
      if (b.closest('#cs-panel')) return; // never a panel from a panel
      if (S.sec !== 'cohort' && S.draft) go('cohort');
      openPanel(v, { level: b.dataset.level !== undefined ? b.dataset.level || null : undefined });
    } else if (act === 'pclose') closePanel(true);
    else if (act === 'area') {
      if (S.open.has(v)) S.open.delete(v);
      else S.open.add(v);
      render();
    } else if (act === 'cohort') {
      if (v !== S.id) {
        if (dirty() && !confirm('Leave this cohort without saving your changes?')) return;
        pick(v);
        window.dispatchEvent(new CustomEvent('admin:cohort-picked', { detail: { cohortId: v } }));
      }
      go('cohort');
    } else if (act === 'cview') {
      S.view = v === 'timeline' ? 'timeline' : 'list';
      render();
    } else if (act === 'showAll') {
      S.showAll = true;
      S.msg = 'Past cohorts shown';
      render();
      root.querySelector('#cs-past')?.scrollIntoView?.({ block: 'nearest' });
    } else if (act === 'switch') {
      const s = b.dataset.s;
      const turnOn = b.getAttribute('aria-checked') !== 'true';
      if (s === 'test-on') {
        if (turnOn) return apply((c) => T.setTestMode(c, true), { now: true });
        offDialog().then((yes) => {
          if (!yes) return document.getElementById('tm-on')?.focus();
          apply((c) => T.setTestMode(c, false), { now: true });
        });
        return;
      }
      if (s.startsWith('dry:')) return apply((c) => T.setDryRun(c, s.slice(4), turnOn), { now: true });
      if (s.startsWith('track-on:')) apply((c) => L.updateTrack(c, s.slice(9), { active: turnOn }), { now: true });
      else if (s.startsWith('set:')) {
        const [, key, t] = s.split(':');
        setKey(key, t, turnOn, { now: true });
      }
    } else if (act === 'step') {
      if (b.getAttribute('aria-disabled') === 'true') return;
      const key = b.dataset.k;
      const t = b.dataset.t || null;
      const spec = L.specOf(key).allowed;
      const cur = valueAt(key, t);
      const d = Number(b.dataset.d);
      const def = L.specOf(key).default;
      let next;
      // Off sits below the smallest value; coming back from Off starts at the default
      if (cur === 'off') next = d > 0 ? (typeof def === 'number' ? def : spec.min) : 'off';
      else if (d < 0 && cur <= spec.min) next = spec.off ? 'off' : spec.min;
      else next = Math.min(spec.max, Math.max(spec.min, cur + d));
      if (next === 'off' || L.valueOk(key, next)) setKey(key, t, next);
    } else if (act === 'reset') {
      const t = b.dataset.t || null;
      apply((c) => b.dataset.k.split(',').reduce((x, key) => (L.editableAt(key, t) ? L.setValue(x, t, key, undefined) : x), c), { now: true });
    } else if (act === 'move') {
      apply((c) => L.moveTrack(c, v, Number(b.dataset.d)), { now: true });
    } else if (act === 'addTrack') {
      const name = prompt('Name of the new track');
      if (!name) return;
      try {
        const r = L.addTrack(S.draft, name);
        S.draft = r.cohort;
        render();
        schedule(true);
        openPanel(`track:${r.id}`);
      } catch (e) {
        toastMsg(plainMsg(e.message, 'That did not work. Try again.'));
      }
    } else if (act === 'removeTrack') {
      S.panel = null;
      document.getElementById('cs-panel')?.close();
      S.draft = L.removeTrack(S.draft, v, meta().people?.[v] ?? 0);
      render();
      schedule(true);
      root.querySelector('[data-f="add"]')?.focus();
    } else if (act === 'dialog') createDialog(v === 'duplicate');
    else if (act === 'useTeam') {
      S.testText = undefined;
      apply((c) => T.setRecipients(c, S.org.teamEmails || []), { now: true });
    }
  }

  function onChange(ev) {
    const el = ev.target.closest('[data-act]');
    if (!el) return;
    const act = el.dataset.act;
    if (act === 'radio') {
      if (el.dataset.s === 'size-track') {
        S.level = el.value;
        drawPanel();
      }
      return;
    }
    if (act === 'range') {
      setKey(el.dataset.k, el.dataset.t || null, Number(el.value));
      return;
    }
    if (act === 'set') {
      const key = el.dataset.k;
      const t = el.dataset.t || null;
      let value = el.value;
      if (el.dataset.kind === 'int') value = Number(el.value);
      else if (el.dataset.kind === 'json') {
        if (!el.value) return;
        value = JSON.parse(el.value);
      }
      if (value !== 'off' && !L.valueOk(key, value)) {
        toastMsg(`${L.labelOf(key)}: that value is not allowed.`);
        render();
        return;
      }
      setKey(key, t, value, { now: el.dataset.kind !== 'int' });
    } else if (act === 'format') apply((c) => ({ ...c, format: el.value }), { now: true });
    else if (act === 'trackAdd') {
      if (!el.value) return;
      S.trackAdd.add(el.value);
      drawPanel();
      document.getElementById(idOf(el.value, el.dataset.v))?.focus();
    } else if (act === 'testRecipients') {
      const r = T.parseRecipients(el.value);
      S.testText = el.value;
      if (r.bad.length) {
        S.error = `Not an email address: ${r.bad.slice(0, 3).join(', ')}`;
        render();
        return;
      }
      S.testText = undefined;
      apply((c) => T.setRecipients(c, r.emails), { now: true });
    } else if (act === 'name') apply((c) => ({ ...c, name: el.value.trim() }), { now: true });
    else if (act === 'date') apply((c) => L.setDates(c, { [el.dataset.v]: el.value, homeZone: zone() }), { now: true });
    else if (act === 'trackName') apply((c) => L.updateTrack(c, splitPage(S.panel)[1], { name: el.value }), { now: true });
    else if (act === 'trackDesc') apply((c) => L.updateTrack(c, splitPage(S.panel)[1], { description: el.value }), { now: true });
  }

  // the search field filters as you type; Escape clears it
  function onInput(ev) {
    if (ev.target.id !== 'cs-q') return;
    S.query = ev.target.value;
    renderBody();
    const n = root.querySelectorAll('.cs-body .cm-row').length;
    S.msg = S.query ? `${plural(n, 'setting')} found` : '';
    const sr = root.querySelector('.cs-sr');
    if (sr) sr.textContent = S.msg;
  }
  function onKey(ev) {
    if (ev.key === 'Escape' && ev.target.id === 'cs-q' && ev.target.value) {
      ev.preventDefault();
      ev.target.value = '';
      onInput(ev);
    }
  }

  // G-R1: who the change affects today, and from when it applies
  function guardDialog(list) {
    return new Promise((resolve) => {
      const dlg = modal('cs-guard', 'Change rules while the cohort runs');
      const keys = [...new Set(list.filter((x) => L.GUARDED_KEYS.includes(x.key)).map((x) => L.labelOf(x.key)))];
      dlg.querySelector('.cs-dl-b').innerHTML = `<p>You are changing: ${esc(keys.join(', '))}.</p>
        <div class="cs-prev" aria-live="polite"><p class="cs-meta">Working out who this affects</p></div>
        <fieldset class="cs-fs"><legend>From when</legend>
          <label><input type="radio" name="cs-when" value="next" checked> From the next session (recommended)</label>
          <label><input type="radio" name="cs-when" value="past"> Also count again the sessions already held</label></fieldset>`;
      dlg.querySelector('.cs-dl-f').innerHTML = '<button type="button" class="cm-btn plain" value="no">Cancel</button><button type="button" class="cm-btn fill" value="yes">Save changes</button>';
      const draft = S.draft;
      store
        .preview(S.id, { record: draft, maxMissedFor: (t) => L.valueOf(draft, t, 'maxMissed') })
        .then((p) => {
          const box = dlg.querySelector('.cs-prev');
          if (!box) return;
          box.innerHTML = p
            ? `<p class="cs-meta">With these rules, today</p><ul class="cs-plist"><li><span class="cs-chip ok">On track</span> ${p.onTrack} ${p.onTrack === 1 ? 'person' : 'people'}</li><li><span class="cs-chip warn">At risk</span> ${p.atRisk} ${p.atRisk === 1 ? 'person' : 'people'}</li><li><span class="cs-chip red">Out of reach</span> ${p.outOfReach} ${p.outOfReach === 1 ? 'person' : 'people'}</li></ul>`
            : '<p class="cs-meta">The preview needs the server, which is not ready yet. The change still applies from the next session only.</p>';
        })
        .catch(() => {});
      dlg.addEventListener('click', (ev) => {
        const b = ev.target.closest('button[value]');
        if (!b) return;
        const yes = b.value === 'yes';
        const past = dlg.querySelector('input[name="cs-when"]:checked')?.value === 'past';
        dlg.close();
        dropDialog(dlg);
        resolve(yes ? { recomputePast: past } : null);
      });
      dlg.addEventListener('cancel', () => {
        dropDialog(dlg);
        resolve(null);
      });
      openDialog(dlg);
      dlg.querySelector('button[value="no"]').focus();
    });
  }

  function modal(id, title) {
    document.getElementById(id)?.remove();
    const dlg = document.createElement('dialog');
    dlg.id = id;
    dlg.className = 'cs-dialog cm-sheet';
    dlg.setAttribute('aria-labelledby', `${id}-h`);
    dlg.innerHTML = `<div class="cs-sh-h"><h2 id="${id}-h">${esc(title)}</h2></div><div class="cs-dl-b"></div><div class="cs-sh-f cs-dl-f"></div>`;
    document.body.appendChild(dlg);
    return dlg;
  }

  // New cohort, or a duplicate of one (E1)
  function createDialog(dup) {
    const n = L.nextNumber(S.cohorts);
    const sources = [...S.cohorts].sort((a, b) => (b.number || 0) - (a.number || 0)).filter((c) => c.system === 'v2');
    const dlg = modal('cs-dialog', dup ? 'Duplicate a cohort' : 'New cohort');
    const z = zone();
    const st = { dup: dup && sources.length > 0, src: (sources.find((c) => c.id === S.id) || sources[0])?.id || '' };
    const draw = () => {
      const copy = L.COPY_LIST;
      dlg.querySelector('.cs-dl-b').innerHTML = `
        <div class="cs-group">
          <div class="cs-row cs-col"><label class="cs-lab" for="nc-name">Name</label><input id="nc-name" class="cs-in" maxlength="80" value="${esc(dlg.querySelector('#nc-name')?.value ?? `Cohort ${n}`)}"></div>
          ${sources.length ? `<div class="cs-row"><span class="cs-lab" id="nc-from">Start from</span><div class="cs-seg" role="group" aria-labelledby="nc-from"><button type="button" data-nc="fresh" aria-pressed="${!st.dup}">The defaults</button><button type="button" data-nc="dup" aria-pressed="${st.dup}">A copy of a cohort</button></div></div>` : ''}
          ${st.dup ? `<div class="cs-row"><label class="cs-lab" for="nc-src">Copy</label>${selectHtml({ id: 'nc-src', cls: 'cs-in', value: st.src || '', options: sources.map((c) => [c.id, c.name]) })}</div>` : ''}
          ${
            z
              ? `<div class="cs-row"><label class="cs-lab" for="nc-open">Applications open, 9:00 am ${esc(zoneAbbr(Date.now(), z))}</label>${dateHtml({ id: 'nc-open', cls: 'cs-in', value: dlg.querySelector('#nc-open')?.value ?? '', label: 'Applications open' })}</div>
                 <div class="cs-row"><label class="cs-lab" for="nc-close">Applications close, 11:59 pm ${esc(zoneAbbr(Date.now(), z))}</label>${dateHtml({ id: 'nc-close', cls: 'cs-in', value: dlg.querySelector('#nc-close')?.value ?? '', label: 'Applications close' })}</div>`
              : '<p class="cs-help cs-pad">Dates can be set later, once the home zone is set.</p>'
          }
        </div>
        ${
          st.dup
            ? `<div class="cs-copy"><h3 class="cs-cap">What the copy takes</h3><ul>${copy.copied.map((x) => `<li class="y">${esc(x)}</li>`).join('')}${copy.cleared.map((x) => `<li class="w">${esc(x)}</li>`).join('')}${copy.notCopied.map((x) => `<li class="n">Not copied: ${esc(x)}</li>`).join('')}</ul><p class="cs-help">Change anything in the new cohort afterwards; the one you copy stays as it was.</p></div>`
            : '<p class="cs-help">Starts with Technical AI Safety and AI Governance and every default. You can rename, add or turn off tracks next.</p>'
        }
        <p class="cs-err" role="alert" id="nc-err"></p>`;
    };
    draw();
    dlg.querySelector('.cs-dl-f').innerHTML = '<button type="button" class="cm-btn plain" value="no">Cancel</button><button type="button" class="cm-btn fill" value="yes">Create cohort</button>';
    dlg.addEventListener('click', async (ev) => {
      const t = ev.target.closest('[data-nc]');
      if (t && !t.disabled) {
        st.dup = t.dataset.nc === 'dup';
        draw();
        dlg.querySelector(`[data-nc="${t.dataset.nc}"]`).focus();
        return;
      }
      const b = ev.target.closest('button[value]:not(.pt-pick)');
      if (!b) return;
      if (b.value === 'no') {
        dlg.close();
        dropDialog(dlg);
        return;
      }
      const err = dlg.querySelector('#nc-err');
      try {
        const name = dlg.querySelector('#nc-name').value;
        const source = st.dup ? stripMeta(S.cohorts.find((c) => c.id === (dlg.querySelector('#nc-src')?.value || st.src))) : null;
        if (source) source.id = dlg.querySelector('#nc-src')?.value || st.src;
        const record = L.newCohort({ name, number: n, source, openDate: dlg.querySelector('#nc-open')?.value || '', closeDate: dlg.querySelector('#nc-close')?.value || '', homeZone: z, actorUid: S.actor?.uid });
        const id = L.cohortIdFor(record.name, S.cohorts.map((c) => c.id));
        b.disabled = true;
        b.textContent = 'Creating';
        await store.create(id, record);
        S.cohorts.unshift({ ...record, id, people: {} });
        dlg.close();
        dropDialog(dlg);
        pick(id);
        S.sec = 'cohort';
        S.landing = LANDING.tracks;
        S.navFocus = true;
        S.msg = `${record.name} created, in Planning`;
        window.dispatchEvent(new CustomEvent('admin:cohort-created', { detail: { cohortId: id } }));
        render();
      } catch (e) {
        err.textContent = plainMsg(e.message, 'Could not create the cohort. Try again.');
        b.disabled = false;
        b.textContent = 'Create cohort';
      }
    });
    dlg.addEventListener('change', (ev) => {
      if (ev.target.id === 'nc-src') st.src = ev.target.value;
    });
    dlg.addEventListener('cancel', () => dropDialog(dlg));
    openDialog(dlg);
    dlg.querySelector('#nc-name').select();
  }

  root.addEventListener('click', onClick);
  root.addEventListener('change', onChange);
  root.addEventListener('input', onInput);
  root.addEventListener('keydown', onKey);

  // the first view: an older panel link lands where its setting lives now
  let startPanel = q.get('sheet') && tracks().some((t) => t.id === q.get('sheet')) ? `track:${q.get('sheet')}` : q.get('panel') || null;
  if (startPanel && !pageOk(startPanel)) {
    const land = landFor(startPanel);
    startPanel = land?.panel || null;
    if (land) {
      S.sec = 'cohort';
      S.landing = { group: land.group };
      for (const x of land.open || []) S.open.add(x);
    }
  }
  S.navFocus = !!S.landing;
  render();
  if (startPanel && S.draft && S.sec === 'cohort') openPanel(startPanel);
  if (q.get('dialog') === 'new' || q.get('dialog') === 'duplicate') createDialog(q.get('dialog') === 'duplicate');
}

// fields the list carries that are not part of the record the screens edit
const META = ['id', 'people', 'misses', 'createdAt', 'updatedAt', 'createdBy'];
function stripMeta(c) {
  if (!c) return null;
  const x = JSON.parse(JSON.stringify(c));
  for (const k of META) delete x[k];
  return x;
}
