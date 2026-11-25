// The new Admin (v3), Library: the browser part. Mounts into <div id="library-v3"> (library.astro). The plan:
// docs/build/LIBRARY-PLAN.md; the drawing is library.view.js; this file asks a source for the data and listens.
//
// The source (the shape is at the top of library.view.js):
//   review mode (?mock=1 on a test host, K.reviewOf)   library.mock.js: Cohort 2's Group D in session 3
//   live                                               liveSource(): only what the app already has
//       the units    the cohort's own Library when the shell's cohort record carries one (cohort.library), else the
//                    units in library.units.json (titles, authors and links only, with the credit line)
//       progress     nothing stores read marks or answers yet, so known is false: the participant view keeps them on
//                    this page only, and the facilitator view says nothing is stored yet
// Nothing is written anywhere from this page. In the sample, reminders and the class doc change the sample's memory only.
//
// Review states: ?mock=1 the sample; &view=class the facilitator view; &state=loading|empty|error the plain states.
// Power: the Classes power (sessions or attendance), the same as the Classes row.

import * as K from '../admin-v2/inbox.kit.js';
import * as V from './library.view.js';
import UNITS from './library.units.json';
import { mockSource } from './library.mock.js';
import { needPower, wrapTab } from './plain.js';
import { upgradeFaces } from './parts/face.js';
import { bindMenu, openMenu, closeMenu, copyWithToast } from '../ui/ctx.js';
import { mountRichText } from '../ui/richtext.js';
import { showToast } from '../ui/toast.js';

export const POWERS = Object.freeze(['sessions', 'attendance']);

/** Is this a Library track the view can draw: a name and at least one unit with a number and a title. */
export function okTrack(t) {
  return !!t && typeof t === 'object' && typeof t.name === 'string' && Array.isArray(t.units) && t.units.length > 0 && t.units.every((u) => u && Number.isInteger(u.n) && typeof u.title === 'string');
}

/** The live source: the cohort's own Library when it has one, else the local units. known is false (nothing stored). */
export function liveSource({ shell = () => globalThis.window?.aisinShell, units = UNITS } = {}) {
  return {
    mock: false,
    canRemind: false,
    canSend: false,
    async load() {
      const c = shell()?.cohort || null;
      const own = c?.library && okTrack(c.library) ? c.library : null;
      const track = own || units.tracks.find((t) => t.id === c?.trackId) || units.tracks[0];
      const now = Number.isInteger(c?.library?.now) ? c.library.now : track.units[0].n;
      return { track, now, when: '', facilitator: null, group: null, me: null, known: false, progress: {}, mock: false };
    },
  };
}

export async function boot({ esc, root = document.getElementById('library-v3'), loc = location } = {}) {
  if (!root) return;
  V.useEscape(esc);
  const doc = root.ownerDocument;
  const R = K.reviewOf(loc.search, loc.hostname);
  const $ = (id) => doc.getElementById(id);

  root.innerHTML = V.renderLoading();
  if (R.mock && R.state === 'loading') return;
  const shell = await K.waitShell();
  if (!K.allowed(shell, POWERS)) {
    root.innerHTML = V.renderMessage(needPower('Classes'));
    return;
  }

  const source = R.mock ? mockSource({ units: UNITS, state: R.state }) : liveSource();
  let data;
  try {
    data = await source.load();
  } catch {
    root.innerHTML = V.renderError();
    return;
  }
  if (!data?.track) {
    root.innerHTML = V.renderMessage('No Library for this cohort yet.');
    return;
  }

  const mine = data.progress?.[data.me] || {};
  const S = {
    view: R.q?.get?.('view') === 'class' ? 'class' : 'me',
    unit: data.now,
    q: 0,
    read: new Set(mine.read || []),
    hard: new Set(mine.hard || []),
    answers: { ...(mine.answers || {}) },
    sent: false,
  };
  const vmNow = () => V.build(data, S);

  // ---------- the toolbar: the two views and the session picker, beside the frame's own tools ----------
  const setBar = (vm) => {
    const tools = $('v2-topr');
    if (!tools) return;
    let slot = $('lb-bar');
    if (!slot) {
      slot = doc.createElement('div');
      slot.id = 'lb-bar';
      slot.className = 'lb-bar';
      tools.before(slot);
      slot.addEventListener('click', onBar);
    }
    const html = V.barHtml(vm);
    if (slot.innerHTML !== html) slot.innerHTML = html;
  };

  function draw(focus = null) {
    const vm = vmNow();
    root.innerHTML = V.renderPage(vm);
    upgradeFaces(root);
    setBar(vm);
    const box = root.querySelector('.pt-rt');
    if (box) {
      const q = vm.questions[vm.q];
      mountRichText(box, {
        onInput: (md) => {
          S.answers[q.id] = md;
          refreshReady();
        },
        doc,
      });
    }
    if (focus) root.querySelector(focus)?.focus({ preventScroll: true });
  }

  // the ring, the time left and the dots change in place while someone types, so the caret never jumps
  function refreshReady() {
    const vm = vmNow();
    const old = root.querySelector('.lb-ready');
    if (old) old.outerHTML = V.readyHtml(vm);
    upgradeFaces(root);
    root.querySelectorAll('.lb-dot').forEach((d, i) => d.classList.toggle('done', vm.answeredIds.includes(vm.questions[i]?.id)));
  }

  // ---------- the sheet: one reading, or one person's answers ----------
  const sheet = doc.createElement('div');
  sheet.className = 'lb-sheet';
  sheet.hidden = true;
  doc.body.append(sheet);
  let back = null;
  const openSheet = (html, from) => {
    if (!html) return;
    back = from || doc.activeElement;
    sheet.innerHTML = html;
    upgradeFaces(sheet);
    sheet.hidden = false;
    requestAnimationFrame(() => sheet.classList.add('lb-in'));
    sheet.querySelector('.lb-main, [data-close]')?.focus();
  };
  const closeSheet = () => {
    if (sheet.hidden) return;
    sheet.classList.remove('lb-in');
    sheet.hidden = true;
    sheet.innerHTML = '';
    if (back && doc.contains(back)) back.focus();
    back = null;
  };
  sheet.addEventListener('click', (e) => {
    if (e.target === sheet || e.target.closest('[data-close]')) return closeSheet();
    const t = e.target.closest('[data-tick]');
    if (t) {
      closeSheet();
      toggleRead(t.dataset.tick);
    }
  });
  sheet.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      closeSheet();
    } else if (e.key === 'Tab') {
      const items = [...sheet.querySelectorAll('button, a[href]')];
      const next = wrapTab(items, doc.activeElement, e.shiftKey);
      if (next) {
        e.preventDefault();
        next.focus();
      }
    }
  });
  const openReading = (id, from) => openSheet(V.sheetHtml(vmNow(), id), from);
  const openAnswers = (uid, from) => {
    const p = data.group?.people?.find((x) => x.uid === uid);
    const answers = uid === data.me ? S.answers : data.progress?.[uid]?.answers || {};
    openSheet(V.answersSheetHtml(vmNow(), p, answers), from);
  };

  // ---------- the actions ----------
  const mark = (id) => `[data-open="${CSS.escape(id)}"]`;
  function toggleRead(id) {
    const was = S.read.has(id);
    if (was) S.read.delete(id);
    else S.read.add(id);
    draw(mark(id));
    showToast(was ? 'Marked as not read' : 'Marked as read', {
      undo: () => {
        if (was) S.read.add(id);
        else S.read.delete(id);
        draw(mark(id));
      },
    });
  }
  function toggleHard(id) {
    const was = S.hard.has(id);
    if (was) S.hard.delete(id);
    else S.hard.add(id);
    draw(mark(id));
    showToast(was ? 'Not marked hard' : 'Marked as hard. Your facilitator sees it before class');
  }
  function remind(uid) {
    const p = data.group?.people?.find((x) => x.uid === uid);
    if (!p || !source.canRemind) return;
    showToast(`Maithili will remind ${p.name}. In the sample nothing is sent`);
  }
  function sendDoc() {
    if (!source.canSend || S.sent) return;
    S.sent = true;
    draw('#lb-send');
    showToast('Answers added to the class doc. In the sample nothing leaves the page', {
      undo: () => {
        S.sent = false;
        draw('#lb-send');
      },
    });
  }
  function setView(v) {
    if (S.view === v) return;
    S.view = v;
    closeSheet();
    draw('.lb-h1');
  }
  function setUnit(n) {
    S.unit = n;
    S.q = 0;
    draw('.lb-h1');
  }

  function onBar(e) {
    const v = e.target.closest('[data-view]');
    if (v) return setView(v.dataset.view);
    const pick = e.target.closest('#lb-pick');
    if (pick) {
      const r = pick.getBoundingClientRect();
      pick.setAttribute('aria-expanded', 'true');
      openMenu(r.left, r.bottom + 4, V.unitItems(vmNow()), (k) => setUnit(Number(k)), { back: pick, doc });
    }
  }

  root.addEventListener('click', (e) => {
    const o = e.target.closest('[data-open]');
    if (o) return openReading(o.dataset.open, o);
    const d = e.target.closest('[data-qi]');
    if (d) {
      S.q = Number(d.dataset.qi);
      return draw(`[data-qi="${S.q}"]`);
    }
    if (e.target.closest('[data-qnext]')) {
      const vm = vmNow();
      if (vm.q < vm.questions.length - 1) {
        S.q = vm.q + 1;
        return draw('.lb-qt');
      }
      const left = vm.questions.length - vm.answeredIds.length;
      showToast(left ? `${V.plural(left, 'question')} still open` : source.mock ? 'Answers saved for class' : 'Answers kept on this page. Nothing is saved yet');
      const first = vm.questions.findIndex((q) => !vm.answeredIds.includes(q.id));
      if (first >= 0 && first !== vm.q) {
        S.q = first;
        draw('.lb-qt');
      }
      return;
    }
    if (e.target.closest('#lb-send')) return sendDoc();
    const p = e.target.closest('[data-person]');
    if (p) return openAnswers(p.dataset.person, p);
  });
  root.addEventListener('keydown', (e) => {
    const p = e.target.closest?.('tr[data-person]');
    if (p && (e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault();
      openAnswers(p.dataset.person, p);
    }
  });
  root.addEventListener('change', (e) => {
    const c = e.target.closest('[data-check]');
    if (!c) return;
    S.answers[c.dataset.check] = Number(c.value);
    draw(`[data-check="${CSS.escape(c.dataset.check)}"][value="${Number(c.value)}"]`);
  });

  // right click on a reading or a person (ui/ctx.js: also the menu key and a long press)
  bindMenu(
    root,
    '[data-ctx]',
    (t) => (t.dataset.ctx === 'person' ? V.personItems(vmNow(), t.dataset.person) : t.dataset.ctx === 'question' ? V.questionItems(vmNow()) : V.readingItems(vmNow(), t.dataset.open)),
    (k, t) => {
      closeMenu();
      const id = t.dataset.open;
      if (k === 'qcopy') { const vm = vmNow(); return copyWithToast(vm.questions[vm.q]?.text || '', 'Question copied'); }
      if (k === 'qread') return openReading(t.dataset.builds, t);
      if (k === 'qnext') { const vm = vmNow(); S.q = Math.min(vm.q + 1, vm.questions.length - 1); return draw('.lb-qt'); }
      if (k === 'open') openReading(id, t);
      else if (k === 'orig') {
        const r = vmNow().readings.find((x) => x.id === id);
        if (r?.href) globalThis.open(r.href, '_blank', 'noopener,noreferrer');
      } else if (k === 'tick') toggleRead(id);
      else if (k === 'hard') toggleHard(id);
      else if (k === 'answers') openAnswers(t.dataset.person, t);
      else if (k === 'remind') remind(t.dataset.person);
    },
    { doc },
  );

  draw();
}
