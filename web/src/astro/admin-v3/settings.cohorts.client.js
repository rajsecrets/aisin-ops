// The new Admin (v3), Settings: runs the three cohort sheets behind the row "Cohorts" (settings.cohorts.view.js draws
// them). The data, the rules and the saves are admin v2's cohort setup, used as they are: cohort-setup.data.js
// (mockStore for ?mock=1, liveStore otherwise), cohort-setup.logic.js and cohort-setup.testmode.js.
//
// The Settings page itself is drawn by admin v2's client (settings.client.js), which redraws the whole root and shows
// the sheet the hash names (#cohorts, #cohort, #cohort-new are in settings.view.js EXTRA_VIEWS). This module keeps its
// three sheets in a host of their own at the end of the page: after every redraw of the page it puts the host back,
// and when its own state changes it redraws only the host. The hash stays the one thing that says which sheet shows.
import * as D from '../admin-v2/cohort-setup.data.js';
import * as L from '../admin-v2/cohort-setup.logic.js';
import * as T from '../admin-v2/cohort-setup.testmode.js';
import * as V from './settings.cohorts.view.js';
import { atLocalTime } from '../../../../shared/time.js';
import { bindMenu, copyWithToast } from '../ui/ctx.js';

export const VIEWS = Object.freeze(['cohorts', 'cohort', 'cohort-new']);
const hashView = (loc = globalThis.location) => {
  const h = decodeURIComponent(String(loc?.hash || '').slice(1));
  return VIEWS.includes(h) ? h : 'main';
};
const clone = (x) => JSON.parse(JSON.stringify(x));

/** The record the sheet edits for one cohort, and its saved copy. */
export function pick(C, id) {
  const c = C.cohorts.find((x) => x.id === id);
  if (!c) return C;
  const rec = V.recordOf(c);
  return { ...C, id, saved: rec, draft: clone(rec), level: null, open: new Set(), msg: '', testText: undefined };
}

/** One change to the draft from a control, or the same state when the value is not allowed. Pure, for the tests. */
export function change(C, { k, kind, value, lvl = C.level ?? null }) {
  if (!C.draft) return C;
  let v = value;
  if (kind === 'json') {
    try {
      v = JSON.parse(value);
    } catch {
      return C;
    }
  } else if (kind === 'int') v = Number(value);
  if (!L.valueOk(k, v)) return { ...C, msg: 'That value is not allowed here.' };
  return { ...C, draft: L.setValue(C.draft, lvl, k, v), msg: '' };
}

/**
 * root: the Settings section. opts: { esc, mock (the review word), as, fail, store (tests), toast(text, undo),
 * eager (load the list at once: the Cohorts tile shows it), onLoad(cohorts) (after each load or save) }.
 */
export function mountCohorts(root, { esc, mock = null, as = 'admin', fail = false, store = null, toast = () => {}, eager = false, onLoad = () => {}, programs = () => [], seats = () => ({}) } = {}) {
  if (!root || typeof esc !== 'function') return null;
  V.useEscape(esc);
  const S = store || (mock ? D.mockStore(mock, { as, fail }) : D.liveStore());
  let C = { status: 'loading', cohorts: [], actor: null, actorFor: D.actorFor, open: new Set(), showAll: false };
  let host = null;
  let loaded = false;

  const draw = () => {
    if (!host) {
      host = document.createElement('div');
      host.className = 'co-host';
    }
    const f = document.activeElement;
    const key = host.contains(f) ? f?.getAttribute('data-key') : null;
    host.innerHTML = V.renderCohortSheets({ ...C, programs: programs() || [], seatsDefault: seats() || {} }, { view: hashView() });
    const place = root.querySelector('.ax-st');
    if (place && host.parentElement !== place) place.appendChild(host);
    if (key) host.querySelector(`[data-key="${CSS.escape(key)}"]`)?.focus();
  };
  const load = async () => {
    C = { ...C, status: 'loading' };
    draw();
    try {
      const r = await S.load();
      C = { ...C, status: 'ready', cohorts: r.cohorts || [], actor: r.actor || null, org: r.org || null };
    } catch (e) {
      C = { ...C, status: 'error', error: 'The cohorts did not load. Check the connection and try again.' };
    }
    draw();
    onLoad(C.status === 'ready' ? C.cohorts : null);
  };
  const ensure = () => {
    if (!loaded && (eager || hashView() !== 'main')) {
      loaded = true;
      load();
    }
  };

  // put the host back after admin v2 redraws the page (it replaces everything under root)
  new MutationObserver(() => {
    const place = root.querySelector('.ax-st');
    if (place && host && host.parentElement !== place) draw();
    else if (place && !host && hashView() !== 'main') draw();
  }).observe(root, { childList: true, subtree: true });
  addEventListener('hashchange', () => {
    ensure();
    if (host) draw();
  });

  // ---------- saving ----------
  const guard = (list) =>
    new Promise((resolve) => {
      const dlg = document.createElement('dialog');
      dlg.className = 'ap-alert co-alert';
      dlg.setAttribute('aria-labelledby', 'ap-alert-h');
      dlg.innerHTML = V.guardAlert(list.map((x) => L.specOf(x.key).label || x.key), null);
      document.body.appendChild(dlg);
      const done = (v) => {
        dlg.close();
        dlg.remove();
        resolve(v);
      };
      dlg.addEventListener('click', (e) => {
        const b = e.target.closest('[data-alert]');
        if (b) done(b.dataset.alert === 'ok' ? { recomputePast: !!dlg.querySelector('#co-past')?.checked } : null);
      });
      dlg.addEventListener('cancel', () => done(null));
      dlg.showModal();
    });
  async function save() {
    const prob = V.problemOf(C.draft);
    if (prob) {
      C = { ...C, msg: `Not saved yet: ${prob}` };
      return draw();
    }
    const before = C.saved;
    const draft = C.draft;
    const list = L.changes(before, draft);
    const tlist = T.testChanges(before, draft);
    if (!list.length && !tlist.length) return;
    let recomputePast = false;
    if (list.length && L.needsRunningGuard(draft, list)) {
      const r = await guard(list);
      if (!r) {
        C = { ...C, msg: 'Not saved. Nothing changed.' };
        return draw();
      }
      recomputePast = r.recomputePast;
    }
    C = { ...C, busy: true, msg: '' };
    draw();
    try {
      if (list.length) await S.save(C.id, L.patchFor(before, draft), { changes: list, reason: L.describe(list, draft), recomputePast });
      if (tlist.length) await S.saveTest(C.id, T.testPatch(before, draft), { changes: tlist, reason: T.describeTest(tlist, draft) });
      const cohorts = C.cohorts.map((c) => (c.id === C.id ? { ...c, ...clone(draft) } : c));
      C = { ...C, cohorts, saved: clone(draft), busy: false, testText: undefined };
      draw();
      onLoad(C.cohorts);
      toast(`Saved ${draft.name || 'the cohort'}`);
    } catch (e) {
      C = { ...C, busy: false, msg: String(e?.message || 'The save did not go through. Try again.') };
      draw();
    }
  }
  async function create(form) {
    const name = form.querySelector('#co-new-name')?.value || '';
    const src = form.querySelector('#co-new-src')?.value || '';
    const keep = newBits();
    if (!name.trim()) {
      C = { ...C, newForm: { ...keep, name, src, err: 'Give the cohort a name.' } };
      return draw();
    }
    const zone = C.org?.homeZone || null;
    const err = newCheck(keep, zone);
    if (err) {
      C = { ...C, newForm: { ...keep, name, src, err } };
      return draw();
    }
    C = { ...C, newForm: { ...keep, name, src, busy: true } };
    draw();
    try {
      const source = src ? V.recordOf(C.cohorts.find((c) => c.id === src)) : null;
      let record = L.newCohort({ name, number: L.nextNumber(C.cohorts), source, openDate: keep.openDate || undefined, closeDate: keep.closeDate || undefined, homeZone: zone, actorUid: C.actor?.uid || null });
      // the organisation's tracks with their seats (one source with Setup); a copy keeps the copied cohort's
      const own = source ? null : V.tracksFromPrograms(programs(), { ...(seats() || {}), ...(keep.seats || {}) });
      if (own) record = { ...record, tracks: own };
      if (keep.startDate) record = L.setValue(record, null, 'cohort.firstWeekStart', new Date(atLocalTime(keep.startDate, '00:00', zone)).toISOString());
      const id = L.cohortIdFor(record.name, C.cohorts.map((c) => c.id));
      await S.create(id, record);
      C = { ...C, cohorts: [{ ...record, id, people: {} }, ...C.cohorts], newForm: null };
      onLoad(C.cohorts);
      C = pick(C, id);
      location.hash = 'cohort';
      toast(`${record.name} created, in Planning`);
    } catch (e) {
      C = { ...C, newForm: { ...keep, name, src, err: String(e?.message || 'That did not work. Try again.') } };
      draw();
    }
  }

  // the New cohort sheet's dates and seats, as the sheet shows them now
  function newBits() {
    const f = host?.querySelector('form[data-coform="new"]');
    const out = { openDate: '', closeDate: '', startDate: '', seats: { ...(C.newForm?.seats || {}) } };
    if (!f) return { ...out, ...(C.newForm || {}) };
    for (const el of f.querySelectorAll('[data-co-nd]')) out[el.dataset.coNd] = /^\d{4}-\d\d-\d\d$/.test(el.value || '') ? el.value : '';
    for (const el of f.querySelectorAll('[data-co-new-seat]')) {
      const n = Number(el.value);
      if (Number.isInteger(n) && n >= 1 && n <= 500) out.seats[el.dataset.coNewSeat] = n;
    }
    return out;
  }
  // the words match the fields on the sheet; every date is optional, but when two are there they are in order
  function newCheck(d, zone) {
    if ((d.openDate || d.closeDate || d.startDate) && !zone) return 'Set the home time zone first, in Settings, Time.';
    if (d.openDate && d.closeDate && d.closeDate <= d.openDate) return 'Applications must close after they open.';
    if (d.startDate && d.closeDate && d.startDate <= d.closeDate) return 'The course must start after applications close.';
    return '';
  }

  // ---------- the controls (all inside the host) ----------
  // right click a cohort (owner rule 9): open it, or copy its name
  bindMenu(root, '[data-ctx="cohort"]', () => [{ key: 'open', label: 'Open' }, { key: 'name', label: 'Copy name' }], (k, el) =>
    k === 'open' ? el.click() : copyWithToast(el.querySelector('b')?.textContent || el.textContent.trim(), 'Copied the name'),
  );
  root.addEventListener('click', (e) => {
    if (!host?.contains(e.target)) return;
    const b = e.target.closest('[data-co], [data-co-level], [data-co-sw]');
    if (!b) return;
    if (b.dataset.coLevel !== undefined) {
      C = { ...C, level: b.dataset.coLevel || null };
      return draw();
    }
    if (b.dataset.coSw) {
      const s = b.dataset.coSw;
      const on = b.getAttribute('aria-checked') !== 'true';
      if (s === 'test') C = { ...C, draft: T.setTestMode(C.draft, on) };
      else if (s.startsWith('track:')) C = { ...C, draft: L.updateTrack(C.draft, s.slice(6), { active: on }) };
      else if (s.startsWith('set:')) C = change(C, { k: s.slice(4), kind: 'json', value: JSON.stringify(on) });
      return draw();
    }
    const act = b.dataset.co;
    if (act === 'open') C = pick(C, b.dataset.id); // the link's own hash opens the sheet
    else if (act === 'all') C = { ...C, showAll: true };
    else if (act === 'reload') return load();
    else if (act === 'new') C = { ...C, newForm: { name: '', src: '' } };
    else if (act === 'revert') C = { ...C, draft: clone(C.saved), testText: undefined, msg: '' };
    else if (act === 'add-track') {
      const name = host.querySelector('#co-track-name')?.value || '';
      if (!name.trim()) return;
      try {
        C = { ...C, draft: L.addTrack(C.draft, name).cohort, msg: '' };
      } catch (err) {
        C = { ...C, msg: String(err?.message || 'That track could not be added.') };
      }
    } else if (act === 'save') return save();
    draw();
  });
  root.addEventListener('change', (e) => {
    if (!host?.contains(e.target)) return;
    const el = e.target;
    if (el.dataset.coK) C = change(C, { k: el.dataset.coK, kind: el.dataset.coKind, value: el.value });
    else if (el.dataset.coF) C = { ...C, draft: { ...C.draft, [el.dataset.coF]: el.value } };
    else if (el.id === 'co-test-to') {
      const r = T.parseRecipients(el.value);
      C = r.bad.length ? { ...C, testText: el.value, msg: `Not an email address: ${r.bad.slice(0, 3).join(', ')}` } : { ...C, testText: undefined, draft: T.setRecipients(C.draft, r.emails), msg: '' };
    } else if (el.id === 'co-new-src') C = { ...C, newForm: { ...(C.newForm || {}), ...newBits(), src: el.value, name: host.querySelector('#co-new-name')?.value || '' } };
    else if (el.dataset.coNd || el.dataset.coNewSeat) C = { ...C, newForm: { ...(C.newForm || {}), ...newBits(), name: host.querySelector('#co-new-name')?.value || '', err: '' } };
    else return;
    draw();
  });
  root.addEventListener(
    'toggle',
    (e) => {
      const d = e.target;
      if (!host?.contains(d) || !d.dataset?.coFold) return;
      const open = new Set(C.open);
      if (d.open) open.add(d.dataset.coFold);
      else open.delete(d.dataset.coFold);
      C = { ...C, open };
    },
    true,
  );
  root.addEventListener('submit', (e) => {
    const f = e.target.closest('form[data-coform="new"]');
    if (!f || !host?.contains(f)) return;
    e.preventDefault();
    create(f);
  });

  ensure();
  draw();
  return { draw, state: () => C };
}
