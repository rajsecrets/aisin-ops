// The new Admin (v3), Applications on a phone, "Your ladder" in the browser (docs/build/PHONE-PLAN.md section 13,
// mockups/m28-phone-innovation/reading-v2.html variation B). A focus screen over the page (the tab bar hides under it),
// four screens drawn by applications.ladder.js; the saves, the queue and the order by applications.ladder.core.js.
//   tap a sentence, or Enter or Space on it: keep it as your reason (again: let it go), with Undo
//   Place: the four steps; tap one, or drag the person's card onto one; then, when the step has someone, side by side
//   Close or Esc: back to Applications, the place in the ten kept on this phone
// Review mode only (?mock=1): a sample second read (Tara Bose) once a read is sent, and the sample's no signal switch
// (sessionStorage aisin:sample:nosignal, the one attendance uses).

import { esc } from '../../static/esc.js';
import * as L from './applications.ladder.js';
import { makeLadderCore, ladderStore } from './applications.ladder.core.js';
import { makeQueue, onReconnect } from '../ui/queue.js';
import { upgradeFaces } from './parts/face.js';
import { registerSampleSeeds } from './sample.cast.js';
import { showToast } from './applications.ui.js';
import * as V from './applications.view.js';

const SAMPLE_KEY = 'aisin:sample:nosignal';
const safe = (v) => String(v ?? '').replace(/[^A-Za-z0-9_.-]/g, '_').slice(0, 90);
const first = (n) => String(n || '').trim().split(/\s+/)[0] || 'This person';
const hash = (s) => [...String(s)].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);

/**
 * o: { doc, api, me, queue: () => { todo, done, all } (ids), cohort: () => id, cohortName: () => '', closedOf(a), onClose() }
 */
export function mountLadder(o) {
  L.useEscape(esc);
  V.useEscape(esc);
  const { doc, api, me } = o;
  const win = doc.defaultView || globalThis;
  const sampleOff = () => {
    if (!api.mock) return false;
    try {
      return win.sessionStorage.getItem(SAMPLE_KEY) === '1';
    } catch {
      return false;
    }
  };
  const online = () => win.navigator?.onLine !== false && !sampleOff();
  if (api.mock) registerSampleSeeds(api.apps.map((a) => [a.uid || a.id, a.name])); // faces that fit the names
  const who = safe(me?.uid || (api.mock ? 'sample' : 'me'));
  const queue = makeQueue(`reads:${who}`);
  const stores = new Map();
  const cores = new Map();
  // the review sample has one more reviewer read once yours is sent, so the end of ten can be seen (never on the site)
  const sampleRead = api.mock
    ? (a) => {
        if (Object.keys(a.R || {}).some((u) => u !== me.uid && L.stepOf(a.R[u]) >= 0)) return;
        const mineStep = L.stepOf(a.R?.[me.uid]);
        if (mineStep < 0) return;
        const off = hash(a.id) % 4 === 0 ? (mineStep === 3 ? -1 : 1) : 0;
        const s = L.STEPS[mineStep + off];
        const p = L.patchFor(mineStep + off);
        a.R.tb = { scores: p.scores, rec: p.recommendation, notes: '', name: 'Tara Bose', verdict: s.key, conflict: false };
      }
    : null;
  const coreFor = (cohort) => {
    if (!cores.has(cohort)) {
      const store = ladderStore(`${who}:${cohort}`);
      stores.set(cohort, store);
      cores.set(cohort, makeLadderCore({ api, me, queue, store, online, apps: () => api.apps, cohort: () => cohort, sampleRead, onChange: () => sayState() }));
    }
    return cores.get(cohort);
  };
  const ui = { el: null, screen: 'read', a: null, anchor: null, back: null, want: null };
  const core = () => coreFor(o.cohort());

  const keptMap = () => Object.fromEntries(api.apps.map((a) => [a.id, L.keptOf(a.R?.[me.uid]?.notes)]).filter(([, k]) => k));
  const sentMap = () => Object.fromEntries(core().inBatch().map((a) => [a.id, core().sent(a)]));
  const counts = (list) => [0, 1, 2, 3].map((s) => list.filter((a) => L.stepOf(a.R?.[me.uid]) === s).length);
  const position = () => {
    const b = core().batch();
    const placed = core().placedInBatch().length;
    return { n: Math.min(b?.ids.length || 1, placed + 1), of: b?.ids.length || 1 };
  };
  function sayState() {
    const el = ui.el?.querySelector('.ldr-state');
    if (!el) return;
    const t = core().stateWords();
    if (el.textContent !== t) el.textContent = t;
    el.hidden = !t;
  }

  function paint(focus = true) {
    const el = ui.el;
    if (!el) return;
    const c = core();
    const a = ui.a;
    const state = c.stateWords();
    let html = '';
    if (ui.screen === 'ladder' || !a) {
      ui.screen = 'ladder';
      const ten = c.inBatch();
      const steps = [0, 1, 2, 3].map((s) => c.stepIds(s).filter((id) => ten.some((x) => x.id === id)).map((id) => ten.find((x) => x.id === id)));
      const q = o.queue();
      html = L.ladderScreenHtml({ batch: c.batch() || { no: 1, of: 1 }, steps, sent: sentMap(), me, more: q.todo.some((id) => !ten.some((x) => x.id === id)), state });
    } else if (ui.screen === 'place') {
      html = L.placeScreenHtml(a, { cohortName: o.cohortName(), steps: c.stepsNow(o.cohort()), kept: keptMap(), on: L.stepOf(a.R?.[me.uid]), line: L.keptOf(a.R?.[me.uid]?.notes), state });
    } else if (ui.screen === 'compare' && ui.anchor) {
      html = L.compareScreenHtml(a, ui.anchor, { step: L.stepOf(a.R?.[me.uid]), kept: keptMap(), state });
    } else {
      ui.screen = 'read';
      const p = position();
      const step = L.stepOf(a.R?.[me.uid]);
      html = L.readScreenHtml(a, { n: p.n, of: p.of, kept: L.keptOf(a.R?.[me.uid]?.notes), placed: c.placedInBatch(), counts: counts(c.placedInBatch()), closed: o.closedOf(a), sent: c.locked(a), step, state });
    }
    el.innerHTML = html;
    el.dataset.screen = ui.screen;
    doc.documentElement.dataset.ldr = ui.screen; // the toast sits above the screen's own dock
    el.querySelector('.apr-body')?.scrollTo?.(0, 0);
    upgradeFaces(el);
    if (focus) el.querySelector('#apr-nm')?.focus({ preventScroll: true });
    if (ui.screen === 'place') bindDrag();
  }

  const go = (screen, a = ui.a) => {
    ui.screen = screen;
    ui.a = a;
    paint();
  };
  /** The next person of the ten, or the ladder when the ten are placed. */
  const next = () => {
    const a = core().current();
    if (a) go('read', a);
    else go('ladder', null);
  };

  function open(id = null, back = null) {
    const q = o.queue();
    const c = core();
    c.ensureBatch({ todo: q.todo, done: q.done, all: q.all, want: id });
    const a = id ? api.apps.find((x) => x.id === id) : c.current();
    ui.back = back || doc.activeElement;
    if (!ui.el) {
      const el = doc.createElement('div');
      el.className = 'apr ldr';
      el.setAttribute('role', 'dialog');
      el.setAttribute('aria-modal', 'true');
      el.setAttribute('aria-labelledby', 'apr-nm');
      doc.body.append(el);
      ui.el = el;
      doc.documentElement.classList.add('apr-open');
      el.addEventListener('keydown', onKey);
      el.addEventListener('click', onClick);
    }
    ui.anchor = null;
    if (a) go('read', a);
    else go('ladder', null);
    c.flush();
  }
  function close() {
    if (!ui.el) return;
    ui.el.remove();
    ui.el = null;
    doc.documentElement.classList.remove('apr-open');
    delete doc.documentElement.dataset.ldr;
    const t = doc.getElementById('ap-toast');
    if (t) t.hidden = true;
    o.onClose?.();
    ui.back?.focus?.({ preventScroll: true });
  }

  // ----- keeping a line -----
  function keepAt(span) {
    const a = ui.a;
    if (!a || o.closedOf(a) || core().locked(a)) return;
    const line = span.textContent;
    const was = L.keptOf(a.R?.[me.uid]?.notes);
    const now = was === line ? '' : line;
    core().keep(a, now);
    paint(false);
    ui.el?.querySelector(`[data-ldr-s="${CSS.escape(span.dataset.ldrS)}"]`)?.focus({ preventScroll: true });
    showToast(V.toastHtml(now ? 'Kept as your reason' : 'Line let go', true), () => {
      core().keep(a, was);
      if (ui.a === a && ui.screen === 'read') paint(false);
    });
  }

  // ----- placing -----
  function placeOn(step) {
    const a = ui.a;
    if (!a || o.closedOf(a)) return;
    const r = core().place(a, step);
    if (!r) {
      showToast(V.toastHtml(`${first(a.name)} is sent already, so the read stays.`));
      return;
    }
    const s = L.STEPS[step].label;
    const where = online() ? '' : ' Kept on this phone until it returns.';
    showToast(V.toastHtml(`${first(a.name)} in ${s}.${where}`, true), () => {
      if (!r.undo()) return showToast(V.toastHtml('Sent already. A read cannot change once it is sent.'));
      if (ui.el) go('read', a);
    });
    if (r.anchor) {
      ui.anchor = r.anchor;
      go('compare', a);
    } else next();
  }
  function compare(cmp) {
    const a = ui.a;
    const b = ui.anchor;
    if (!a || !b) return next();
    core().order(a, b, cmp);
    const words = { higher: `above ${first(b.name)}`, same: `next to ${first(b.name)}`, lower: `below ${first(b.name)}` }[cmp];
    showToast(V.toastHtml(`${first(a.name)} ${words}, on this phone only.`));
    ui.anchor = null;
    next();
  }

  // drag the card onto a step: pointer events, the card follows the finger, the step under it lights
  function bindDrag() {
    const card = ui.el?.querySelector('[data-ldr-card]');
    if (!card) return;
    const still = win.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    let start = null;
    let over = null;
    const bandAt = (x, y) => {
      card.style.pointerEvents = 'none';
      const b = doc.elementFromPoint(x, y)?.closest?.('[data-ldr-step]') || null;
      card.style.pointerEvents = '';
      return b;
    };
    const light = (b) => {
      if (b === over) return;
      over?.classList.remove('drop');
      over = b;
      over?.classList.add('drop');
    };
    card.addEventListener('pointerdown', (e) => {
      if (e.button > 0) return;
      start = { x: e.clientX, y: e.clientY, moved: false, id: e.pointerId };
      card.setPointerCapture?.(e.pointerId);
    });
    card.addEventListener('pointermove', (e) => {
      if (!start || e.pointerId !== start.id) return;
      const dx = e.clientX - start.x;
      const dy = e.clientY - start.y;
      if (!start.moved && Math.hypot(dx, dy) < 8) return;
      start.moved = true;
      card.classList.add('dragging');
      card.style.transform = `translate(${dx}px, ${dy}px)${still ? '' : ' scale(1.02)'}`;
      light(bandAt(e.clientX, e.clientY));
    });
    const end = (e, drop) => {
      if (!start || e.pointerId !== start.id) return;
      const moved = start.moved;
      start = null;
      card.classList.remove('dragging');
      card.style.transform = '';
      const b = drop && moved ? bandAt(e.clientX, e.clientY) : null;
      light(null);
      if (b) placeOn(Number(b.dataset.ldrStep));
    };
    card.addEventListener('pointerup', (e) => end(e, true));
    card.addEventListener('pointercancel', (e) => end(e, false));
  }

  function onKey(e) {
    if (e.key === 'Escape') {
      e.preventDefault();
      return close();
    }
    const s = e.target.closest?.('[data-ldr-s]');
    if (s && (e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault();
      keepAt(s);
    }
  }
  function onClick(e) {
    const t = e.target;
    if (t.closest('[data-read-close]')) return close();
    const s = t.closest('[data-ldr-s]');
    if (s) return keepAt(s);
    if (t.closest('[data-ldr-later]')) {
      core().putLater(ui.a);
      showToast(V.toastHtml(`${first(ui.a.name)} moves to the end of this ten.`));
      return next();
    }
    if (t.closest('[data-ldr-place]')) return go('place');
    if (t.closest('[data-ldr-next]')) return next();
    const back = t.closest('[data-ldr-back]');
    if (back) return go(back.dataset.ldrBack === 'place' ? 'place' : 'read');
    const step = t.closest('[data-ldr-step]');
    if (step) return placeOn(Number(step.dataset.ldrStep));
    const cmp = t.closest('[data-ldr-cmp]');
    if (cmp) return compare(cmp.dataset.ldrCmp);
    const say = t.closest('[data-ldr-say]');
    if (say) return showToast(V.toastHtml(say.dataset.ldrSay));
    if (t.closest('[data-ldr-nextten]')) {
      const q = o.queue();
      core().ensureBatch({ todo: q.todo, done: q.done, all: q.all, fresh: true });
      return next();
    }
  }

  // the signal back, the page shown again, the sample switch: send what waits, and say so
  onReconnect(() => core().flush(), { win, doc });
  win.addEventListener('offline', sayState);
  win.addEventListener('storage', (e) => {
    if (e.key === null || e.key === SAMPLE_KEY) core().flush();
  });
  core().flush(); // what the last visit kept goes now, if there is a signal

  return {
    open,
    close,
    get isOpen() {
      return !!ui.el;
    },
    /** The review sample's no signal switch (?mock=1 only). */
    setSampleOff(off) {
      if (!api.mock) return;
      try {
        win.sessionStorage.setItem(SAMPLE_KEY, off ? '1' : '0');
      } catch {
        /* sample only */
      }
      if (!off) core().flush();
      sayState();
    },
    core,
  };
}
