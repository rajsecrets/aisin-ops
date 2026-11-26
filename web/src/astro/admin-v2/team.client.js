// Settings > Team (admin v2, task T10): the browser module. Approved design: roles slide 65 ("Granting powers to an
// operator") and 66 ("Safe by design"), mockups/cohort-admin/slides.
//
//   List      every operator the viewer may see: avatar, name, email, powers in this cohort, last active. Add operator.
//   Person    the person card (added by, 2-step, last active, Remove access now), Start from a preset, then the powers
//             in seven groups: per power a switch and "All cohorts | <Cohort> only"; one "and future cohorts" tick.
//             Cancel and Save changes on top. After a save, "Changes are logged" with the line and the time.
// An operator viewer (inviteOperators) sees the powers they can not hand out locked, with the reason.
//
// Data: LIVE through the callables in firebase/functions/src/cohort/team.js (listOperators, setOperatorPowers,
// removeOperator), via firebase/firebase-auth.js and the Firebase SDK it names. Nothing is written from the browser.
// Review states (never on the live host): ?mock=1  &as=operator  &view=person&uid=mock-neha  &view=add
//   &gate=no-access|two-step  &empty=1  &cohort=<id>  &fail=1 (the next save is refused)
// The cohort: root data-cohort, else ?cohort=, else the first open one; the shell's switcher sends
// document event 'v2:cohort' {detail: {cohort: {id}}} (task T05; the old window 'aisin:cohort' {detail: {id}} too).

import { isLiveHost } from '../../../../shared/sites.js';
import { formatDateTime } from '../../../../shared/time.js';
import { esc } from '../../static/esc.js';
import mockData from './team.mock.js';
import {
  ALL,
  FUTURE,
  POWER_GROUPS,
  POWER_INFO,
  PRESETS,
  canGrant,
  canRemove,
  changedNote,
  changesFor,
  countIn,
  describeResult,
  initials,
  nearestPreset,
  presetChoices,
  viewOf,
} from './team.logic.js';

// a server or code message is shown only when it is a plain sentence; codes and internals get the page's own words
const plainMsg = (m, fb) => (typeof m === 'string' && /\s/.test(m) && /[.!?]$/.test(m.trim()) && !/\b(function|undefined|TypeError|firebase|functions\/)/i.test(m) ? m : fb);

export const LIVE_HOST = { test: (h) => isLiveHost(h) }; // the live hosts: the one list in shared/sites.js

// Lucide icons (ISC licence, https://lucide.dev): clock, user-plus, chevron-right, lock
const icon = (paths) =>
  `<svg class="t2-ic" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;
const IC = {
  clock: icon('<circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/>'),
  userPlus: icon('<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M19 8v6"/><path d="M22 11h-6"/>'),
  chevron: icon('<path d="m9 18 6-6-6-6"/>'),
  lock: icon('<rect width="18" height="11" x="3" y="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>'),
};

// ---------- the two data sources, one interface ----------

// exported for the new Admin (v3) Team, which sends the same calls; v2 itself is unchanged
export function liveApi() {
  let call;
  const fn = async (name, data) => {
    if (!call) {
      const fb = await import('/firebase/firebase-auth.js');
      const { getFunctions, httpsCallable } = await import(`${fb.SDK}/firebase-functions.js`);
      const f = getFunctions(fb.app, 'asia-south1');
      call = (n, d) => httpsCallable(f, n, { timeout: 40000 })(d).then((r) => r.data);
    }
    try {
      return await call(name, data);
    } catch (e) {
      // HttpsError: the server's plain words are the message; the reason key is not sent, so keep the words
      throw Object.assign(new Error(e?.message || 'Something went wrong. Try again.'), { code: e?.code });
    }
  };
  return {
    list: () => fn('listOperators', {}),
    setPowers: (req) => fn('setOperatorPowers', req),
    remove: (req) => fn('removeOperator', req),
  };
}

// The mock follows the server's set rule (team.js planChanges): removals first, then grants; 'all' = every open cohort.
export function mockApi(q) {
  const asOperator = q.get('as') === 'operator';
  const now = Date.now();
  const data = structuredClone(mockData);
  const me = asOperator ? data.operatorMe : data.me;
  let operators = data.operators.map((o) => ({ ...o, lastActiveAt: now + o.lastActiveMin * 60000, at: now - 30 * 86400000 }));
  if (q.get('empty') === '1') operators = [];
  let failNext = q.get('fail') === '1';
  const open = data.cohorts.filter((c) => c.open).map((c) => c.id);
  const apply = (powers, changes) => {
    const before = new Set(Object.entries(powers).flatMap(([s, l]) => l.map((p) => `${s}~${p}`)));
    const after = new Set(before);
    for (const c of changes.filter((x) => !x.on)) {
      if (c.scope === ALL) for (const k of before) { if (k.endsWith(`~${c.power}`)) after.delete(k); }
      else after.delete(`${c.scope}~${c.power}`);
    }
    for (const c of changes.filter((x) => x.on)) for (const s of c.scope === ALL ? open : [c.scope]) after.add(`${s}~${c.power}`);
    const split = (k) => ({ scope: k.slice(0, k.lastIndexOf('~')), power: k.slice(k.lastIndexOf('~') + 1) });
    const out = {};
    for (const k of after) { const { scope, power } = split(k); (out[scope] ||= []).push(power); }
    return { powers: out, added: [...after].filter((k) => !before.has(k)).map(split), removed: [...before].filter((k) => !after.has(k)).map(split) };
  };
  const wait = () => new Promise((r) => setTimeout(r, 250));
  return {
    async list() {
      await wait();
      const gate = q.get('gate');
      if (gate === 'no-access') throw Object.assign(new Error('Only an admin, or an operator with Invite operators, can change powers.'), { code: 'permission-denied' });
      if (gate === 'two-step') throw Object.assign(new Error('Turn on 2-step sign-in first. No 2-step, no team screens.'), { code: 'permission-denied' });
      return { me, cohorts: data.cohorts, operators: structuredClone(operators), at: Date.now() };
    },
    async setPowers(req) {
      await wait();
      if (failNext) { failNext = false; throw Object.assign(new Error('You can only grant powers you hold, in cohorts you cover.'), { code: 'permission-denied' }); }
      let row = operators.find((o) => o.uid === req.uid || (req.email && o.email === req.email));
      if (!row) {
        row = { uid: `mock-${operators.length + 1}`, name: '', email: req.email, addedBy: me.name, twoStep: 'none', lastActiveAt: null, powers: {}, grants: {}, at: Date.now() };
        operators.push(row);
      }
      const r = apply(row.powers, req.changes);
      row.powers = r.powers;
      for (const a of r.added) row.grants[`${a.scope}~${a.power}`] = { mine: true };
      if (!Object.keys(row.powers).length) operators = operators.filter((o) => o !== row);
      return { uid: row.uid, ...r, at: Date.now(), tokensRevoked: r.removed.length > 0 };
    },
    async remove(req) {
      await wait();
      const row = operators.find((o) => o.uid === req.uid);
      const removed = row ? Object.entries(row.powers).flatMap(([scope, l]) => l.map((power) => ({ scope, power }))) : [];
      operators = operators.filter((o) => o.uid !== req.uid);
      return { uid: req.uid, powers: {}, added: [], removed, deleted: true, at: Date.now(), tokensRevoked: true };
    },
  };
}

// ---------- the screen ----------

export function mountTeam(root, opts = {}) {
  const q = new URLSearchParams(location.search);
  if (LIVE_HOST.test(location.hostname)) for (const k of ['mock', 'as', 'view', 'uid', 'gate', 'empty', 'fail']) q.delete(k);
  const api = opts.api || (q.get('mock') === '1' ? mockApi(q) : liveApi());
  const homeZone = opts.homeZone || root.dataset.homeZone || 'Asia/Kolkata';
  const S = { data: null, cohortId: root.dataset.cohort || q.get('cohort') || '', view: 'list', person: null, draft: null, busy: false, error: '', log: null, confirm: false };

  const when = (ms) => (ms ? formatDateTime(ms, homeZone) : 'Not yet');
  const cohort = () => S.data?.cohorts.find((c) => c.id === S.cohortId) || { id: S.cohortId, name: S.cohortId, open: false };
  const me = () => S.data?.me || {};

  function openPerson(uid) {
    const p = S.data.operators.find((o) => o.uid === uid);
    if (!p) return;
    const v = viewOf(p.powers, S.cohortId, S.data.cohorts);
    S.view = 'person';
    S.person = p;
    S.draft = { choices: { ...v.choices }, future: v.future, preset: nearestPreset(v.choices)?.diffs.length === 0 ? nearestPreset(v.choices).id : '' };
    S.error = '';
    S.log = null;
    S.confirm = false;
    render();
    root.querySelector('#t2-person-h')?.focus();
  }
  function openAdd() {
    S.view = 'person';
    S.person = { uid: '', name: '', email: '', powers: {}, grants: {}, isNew: true };
    S.draft = { choices: presetChoices(''), future: false, preset: '', email: '' };
    S.error = '';
    S.log = null;
    render();
    root.querySelector('#t2-email')?.focus();
  }
  function backToList() {
    S.view = 'list';
    S.person = null;
    S.error = '';
    render();
    root.querySelector('#t2-title')?.focus();
  }

  async function load() {
    S.busy = true;
    render();
    try {
      S.data = await api.list();
      if (!S.data.cohorts.some((c) => c.id === S.cohortId)) S.cohortId = S.data.cohorts.find((c) => c.open)?.id || S.data.cohorts[0]?.id || '';
      S.error = '';
    } catch (e) {
      S.data = null;
      S.error = plainMsg(e.message, 'That did not work. Try again, or reload the page.');
    }
    S.busy = false;
    render();
    const view = q.get('view');
    if (S.data && view === 'person' && q.get('uid')) openPerson(q.get('uid'));
    else if (S.data && view === 'add') openAdd();
  }

  async function save() {
    const changes = changesFor(S.person.powers, S.draft.choices, S.draft.future, S.cohortId, S.data.cohorts);
    if (!changes.length) { S.error = 'Nothing has changed yet.'; render(); return; }
    const target = S.person.isNew ? { email: String(S.draft.email || '').trim().toLowerCase() } : { uid: S.person.uid };
    if (S.person.isNew && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(target.email)) { S.error = 'Type their email address first.'; render(); root.querySelector('#t2-email')?.focus(); return; }
    S.busy = true;
    S.error = '';
    render();
    try {
      const r = await api.setPowers({ ...target, changes });
      const at = r.at || Date.now();
      S.data = await api.list();
      const p = S.data.operators.find((o) => o.uid === r.uid);
      const line = `You ${describeResult(r, cohort().name, S.data.cohorts)}`;
      if (p) openPerson(p.uid);
      else backToList();
      S.log = { line, at, revoked: r.tokensRevoked === true };
    } catch (e) {
      S.error = plainMsg(e.message, 'That did not work. Try again, or reload the page.');
    }
    S.busy = false;
    render();
  }

  async function removeAll() {
    S.busy = true;
    render();
    try {
      const reason = root.querySelector('#t2-reason')?.value || '';
      const r = await api.remove({ uid: S.person.uid, reason });
      S.data = await api.list();
      const name = S.person.name || S.person.email;
      const still = S.data.operators.find((o) => o.uid === r.uid);
      if (still) openPerson(still.uid);
      else backToList();
      S.log = { line: still ? `You removed the grants you made for ${name}. Grants by others stay.` : `You removed ${name} from the team. Their sign-ins ended at once.`, at: r.at || Date.now(), revoked: true };
    } catch (e) {
      S.error = plainMsg(e.message, 'That did not work. Try again, or reload the page.');
    }
    S.busy = false;
    S.confirm = false;
    render();
  }

  // ---------- markup ----------

  const status = () => (S.error ? `<p class="t2-err" role="alert">${esc(S.error)}</p>` : '');
  const logBox = () =>
    S.log
      ? `<div class="t2-card t2-log" role="status">${IC.clock}<div><p class="t2-log-h">Changes are logged</p><p class="t2-meta">${esc(S.log.line)} · ${esc(when(S.log.at))}${S.log.revoked ? '. Sign-ins for the powers taken away ended at once.' : ''}</p></div></div>`
      : '';

  function listView() {
    const c = cohort();
    const ops = S.data.operators;
    const rows = ops
      .map((o) => {
        const n = countIn(o.powers, c.id);
        return `<li><button type="button" class="t2-row" data-act="open" data-uid="${esc(o.uid)}">
          <span class="t2-av" aria-hidden="true">${esc(initials(o.name, o.email))}</span>
          <span class="t2-who"><span class="t2-name">${esc(o.name || o.email)}</span><span class="t2-meta">${esc(o.email)}</span></span>
          <span class="t2-count">${n ? `${n} ${n === 1 ? 'power' : 'powers'} in ${esc(c.name)}` : `None in ${esc(c.name)}`}</span>
          <span class="t2-meta t2-last">Last active ${esc(when(o.lastActiveAt))}</span>${IC.chevron}</button></li>`;
      })
      .join('');
    return `<header class="t2-top"><div><p class="t2-crumb">Settings › Team</p><h1 id="t2-title" tabindex="-1">Team</h1>
        <p class="t2-meta">Operators and their powers. Off means they cannot do it.</p></div>
        <div class="t2-acts"><button type="button" class="t2-btn t2-primary" data-act="add">${IC.userPlus}<span>Add operator</span></button></div></header>
      ${status()}${logBox()}
      ${ops.length ? `<ul class="t2-card t2-list" aria-label="Operators">${rows}</ul>` : `<div class="t2-card t2-empty"><p class="t2-name">No operators yet</p><p class="t2-meta">Add someone and switch on only the powers they need.</p></div>`}`;
  }

  function personCard(p) {
    if (p.isNew) {
      return `<section class="t2-card t2-pcard" aria-labelledby="t2-person-h"><h2 id="t2-person-h" tabindex="-1">Add an operator</h2>
        <label class="t2-label" for="t2-email">Their email</label>
        <input class="t2-input" id="t2-email" type="email" autocomplete="off" spellcheck="false" value="${esc(S.draft.email)}" data-act="email">
        <p class="t2-meta">They need an account with this email, verified, before you add them.</p></section>`;
    }
    const removable = me().admin || Object.values(p.grants || {}).some((g) => g.mine);
    return `<section class="t2-card t2-pcard" aria-labelledby="t2-person-h">
      <span class="t2-av t2-av-lg" aria-hidden="true">${esc(initials(p.name, p.email))}</span>
      <h2 id="t2-person-h" tabindex="-1">${esc(p.name || p.email)}</h2><p class="t2-meta">${esc(p.email)}</p><span class="t2-chip">Operator</span>
      <dl class="t2-facts"><div><dt>Added by</dt><dd>${esc(p.addedBy || 'Not known')}</dd></div>
        <div><dt>2-step sign-in</dt><dd>${p.twoStep === 'secondFactor' ? 'On' : 'Not set up'}</dd></div>
        <div><dt>Last active</dt><dd>${esc(when(p.lastActiveAt))}</dd></div></dl>
      ${removable ? `<button type="button" class="t2-btn t2-ghost" data-act="ask-remove">Remove access now</button>` : ''}
      ${S.confirm ? `<div class="t2-confirm" role="group" aria-labelledby="t2-confirm-h"><p id="t2-confirm-h" class="t2-name">Remove ${esc(p.name || p.email)}?</p>
        <p class="t2-meta">${me().admin ? 'Every power goes and their sign-ins end at once. Their past actions stay in the log.' : 'The grants you made go and their sign-ins end at once. Grants by others stay.'}</p>
        <label class="t2-label" for="t2-reason">Reason (kept in the log)</label><input class="t2-input" id="t2-reason" type="text" maxlength="1000">
        <div class="t2-acts"><button type="button" class="t2-btn" data-act="cancel-remove">Keep</button><button type="button" class="t2-btn t2-primary" data-act="remove">Remove access</button></div></div>` : ''}
    </section>`;
  }

  function presetCard() {
    const note = changedNote(S.draft.choices, cohort().name);
    const items = PRESETS.map(
      (p) => `<label class="t2-preset${S.draft.preset === p.id ? ' is-on' : ''}"><input type="radio" name="t2-preset" value="${p.id}" data-act="preset"${S.draft.preset === p.id ? ' checked' : ''}>
        <span><span class="t2-name">${esc(p.label)}</span><span class="t2-meta">${esc(p.help)}</span></span></label>`,
    ).join('');
    return `<fieldset class="t2-card t2-presets"><legend class="t2-group-h">Start from a preset</legend>${items}
      ${note ? `<p class="t2-meta">${esc(note)}</p>` : ''}
      <label class="t2-future"><input type="checkbox" data-act="future"${S.draft.future ? ' checked' : ''}${canGrant(me(), 'inviteOperators', FUTURE) ? '' : ' disabled'}>
        <span>All cohorts also covers future cohorts</span></label></fieldset>`;
  }

  function lockReason(p, power) {
    const choice = S.draft.choices[power];
    const was = viewOf(p.powers, S.cohortId, S.data.cohorts).choices[power];
    if (!cohort().open) return "This cohort's team access has ended.";
    if (was !== 'off' && !canRemove(me(), p, power, was === 'all' ? FUTURE : S.cohortId) && !me().admin) return 'Granted by someone else. Ask an admin.';
    if (choice === 'off' && !canGrant(me(), power, S.cohortId)) return 'You do not hold this power';
    return '';
  }

  function powerRow(p, power) {
    const info = POWER_INFO[power];
    const choice = S.draft.choices[power] || 'off';
    const on = choice !== 'off';
    const lock = lockReason(p, power);
    const allOk = canGrant(me(), power, S.draft.future ? FUTURE : ALL) && S.data.cohorts.filter((c) => c.open).length > 0;
    const id = `t2-p-${power}`;
    const seg = on
      ? `<div class="t2-seg" role="group" aria-label="${esc(info.label)}: where">
          <button type="button" data-act="scope" data-power="${power}" data-scope="all" aria-pressed="${choice === 'all'}"${lock || !allOk ? ' disabled' : ''}>All cohorts</button>
          <button type="button" data-act="scope" data-power="${power}" data-scope="cohort" aria-pressed="${choice === 'cohort'}"${lock ? ' disabled' : ''}>${esc(cohort().name)} only</button></div>`
      : `<span class="t2-meta t2-not">${lock ? `${IC.lock}${esc(lock)}` : 'Not given'}</span>`;
    return `<li class="t2-prow"><div class="t2-pl"><span class="t2-name" id="${id}">${esc(info.label)}</span><span class="t2-meta">${esc(info.help)}</span></div>
      ${seg}<button type="button" class="t2-switch" role="switch" aria-checked="${on}" aria-labelledby="${id}" data-act="toggle" data-power="${power}"${lock ? ' disabled' : ''}><span></span></button></li>`;
  }

  function personView() {
    const p = S.person;
    const groups = POWER_GROUPS.map(
      (g) => `<section class="t2-group" aria-labelledby="t2-g-${g.id}"><h3 class="t2-group-h" id="t2-g-${g.id}">${esc(g.label)}</h3>
        <ul class="t2-card t2-plist">${g.powers.map((pw) => powerRow(p, pw)).join('')}</ul></section>`,
    ).join('');
    return `<header class="t2-top"><div><nav class="t2-crumb" aria-label="Breadcrumb"><button type="button" class="t2-link" data-act="back">Settings › Team</button> › ${esc(p.isNew ? 'Add operator' : p.name || p.email)}</nav></div>
        <div class="t2-acts"><button type="button" class="t2-btn" data-act="back">Cancel</button><button type="button" class="t2-btn t2-primary" data-act="save"${S.busy ? ' disabled' : ''}>${S.busy ? 'Saving' : 'Save changes'}</button></div></header>
      ${status()}
      <div class="t2-grid"><div class="t2-side">${personCard(p)}${presetCard()}</div><div class="t2-powers">${groups}${logBox()}</div></div>`;
  }

  function render() {
    if (!S.data) {
      root.innerHTML = S.busy
        ? '<p class="t2-meta" role="status">Loading the team</p>'
        : `<div class="t2-card t2-empty"><h1 id="t2-title" tabindex="-1">Team</h1><p role="alert">${esc(S.error || 'Something went wrong. Try again.')}</p></div>`;
      return;
    }
    root.dataset.view = S.view;
    root.innerHTML = S.view === 'person' ? personView() : listView();
  }

  // ---------- events ----------

  root.addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-act]');
    if (!b || b.disabled || !root.contains(b)) return;
    const act = b.dataset.act;
    if (act === 'open') openPerson(b.dataset.uid);
    else if (act === 'add') openAdd();
    else if (act === 'back') backToList();
    else if (act === 'save') save();
    else if (act === 'ask-remove') { S.confirm = true; render(); root.querySelector('#t2-reason')?.focus(); }
    else if (act === 'cancel-remove') { S.confirm = false; render(); }
    else if (act === 'remove') removeAll();
    else if (act === 'toggle') {
      const pw = b.dataset.power;
      S.draft.choices[pw] = S.draft.choices[pw] === 'off' ? 'cohort' : 'off';
      S.draft.preset = '';
      render();
      root.querySelector(`[data-act="toggle"][data-power="${pw}"]`)?.focus();
    } else if (act === 'scope') {
      S.draft.choices[b.dataset.power] = b.dataset.scope;
      S.draft.preset = '';
      render();
      root.querySelector(`[data-act="scope"][data-power="${b.dataset.power}"][data-scope="${b.dataset.scope}"]`)?.focus();
    }
  });
  root.addEventListener('change', (ev) => {
    const t = ev.target;
    if (t.dataset.act === 'preset') {
      const want = presetChoices(t.value);
      // a preset only pre-ticks what the viewer may hand out
      for (const [pw, c] of Object.entries(want)) {
        if (c === 'off' || canGrant(me(), pw, c === 'all' ? (S.draft.future ? FUTURE : ALL) : S.cohortId)) S.draft.choices[pw] = c;
      }
      S.draft.preset = t.value;
      render();
      root.querySelector(`input[name="t2-preset"][value="${t.value}"]`)?.focus();
    } else if (t.dataset.act === 'future') {
      S.draft.future = t.checked;
      render();
      root.querySelector('[data-act="future"]')?.focus();
    }
  });
  root.addEventListener('input', (ev) => {
    if (ev.target.dataset.act === 'email') S.draft.email = ev.target.value;
  });
  // the shell (T05) fires v2:cohort on document with the shell state (detail.cohort.id); aisin:cohort is the old name
  const onCohort = (ev) => {
    const id = ev.detail?.cohort?.id || ev.detail?.id;
    if (!id || id === S.cohortId) return;
    S.cohortId = id;
    if (S.view === 'person' && S.person && !S.person.isNew) openPerson(S.person.uid);
    else render();
  };
  document.addEventListener('v2:cohort', onCohort);
  window.addEventListener('aisin:cohort', onCohort);

  load();
  return { reload: load };
}

export function mountFromPage() {
  const root = document.getElementById('team-v2');
  if (root) mountTeam(root);
}
