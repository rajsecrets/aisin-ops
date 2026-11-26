// The new Admin (v3), Advising: the browser part. Mounts into <div id="advising-v3"> (pages/admin-v3/advising.astro).
// The drawing and the rules are advising.view.js; this file asks a source for the cases and listens.
//
//   review mode (?mock=1 on a test host, K.reviewOf)   advising.mock.js, loaded only then: the sample, every change in memory
//   live                                               liveSource() below: reads advisingCases only if the collection
//                                                      exists and the rules let this person read it; else a calm empty page.
//                                                      Nothing is written live until the backend row in
//                                                      docs/build/ADMIN-V3-BACKEND-PLAN.md (Advising) is built.
// Nothing here sends email: the check-in is a preview of what Maithili (the voice setting) will send.
// Review states: ?mock=1 the sample; &state=loading|empty|error the plain states.

import * as K from '../admin-v2/inbox.kit.js';
import * as V from './advising.view.js';
import { mountTable, nextSort } from '../ui/table.js';
import { mountPeek } from '../ui/peek.js';
import { bindMenu, openMenu } from '../ui/ctx.js';
import { bindSwipe } from '../ui/swipe.js';
import { showToast } from '../ui/toast.js';
import { openCalendar } from '../ui/calendar.js';
import { upgradeFaces } from '../ui/face.js';
import { loadVoice } from './settings.voice.js';

const MESSAGES = { load: 'Advising could not load. Check your connection and try again.', power: 'Advising needs the Inbox power for all cohorts. Ask an admin.' };
const SAVE_FAILED = 'That could not be saved.';

/** The live source: reads the cases when the collection is there; writes nothing yet. */
export function liveSource({ read = null } = {}) {
  const no = () => {
    throw new Error('Saving needs the Advising backend, which is not built yet');
  };
  return {
    mock: false,
    canEdit: false,
    advisors: [],
    async cases() {
      if (!read) return [];
      try {
        return (await read()) || [];
      } catch {
        return []; // no collection yet, or no read access: the calm empty page
      }
    },
    accept: no, decline: no, refer: no, setStage: no, setNext: no, setNotes: no, setStep: no, addMilestone: no, markSeen: no,
  };
}

export async function boot({ root = typeof document === 'undefined' ? null : document.getElementById('advising-v3'), loc = typeof location === 'undefined' ? null : location } = {}) {
  if (!root) return;
  const doc = root.ownerDocument;
  const R = K.reviewOf(loc.search, loc.hostname);
  root.innerHTML = V.renderLoading();
  if (R.mock && R.state === 'loading') return;
  const shell = await K.waitShell();
  if (!V.canOpen(shell?.me)) {
    root.innerHTML = V.renderMessage(MESSAGES.power);
    return;
  }
  const today = K.istKey(new Date());
  const source = R.mock ? (await import('./advising.mock.js')).mockSource({ state: R.state, today }) : liveSource();
  let cases;
  try {
    cases = await source.cases();
  } catch {
    root.innerHTML = V.renderMessage(MESSAGES.load);
    return;
  }
  const S = { view: V.VIEWS.includes(new URLSearchParams(loc.search).get('view')) ? new URLSearchParams(loc.search).get('view') : 'caseload', sort: { key: 'next', dir: 'asc' }, open: null, preview: null, showClosed: false };
  const model = () => ({ cases, today, view: S.view, sort: S.sort, open: S.open, preview: S.preview, showClosed: S.showClosed, voice: loadVoice() });
  const find = (id) => cases.find((c) => c.id === id);

  const peek = mountPeek({
    label: 'Person',
    doc,
    top: 'calc(var(--ax-bar-h, 52px) + 8px)',
    rowSelector: '[data-row]',
    keys: () => [...root.querySelectorAll('[data-row]')].map((r) => r.getAttribute('data-row')),
    render: (id) => V.panelHtml(find(id), model()),
    onShow: (id) => {
      S.open = id;
      upgradeFaces(peek.el);
    },
    onClose: () => {
      S.open = null;
      S.preview = null;
    },
  });

  function draw() {
    root.innerHTML = V.renderPage(model());
    upgradeFaces(root);
  }

  /** Runs one change through the source with an Undo; draws again either way. */
  function act(text, fn) {
    let undo;
    try {
      undo = fn();
    } catch {
      showToast(source.mock ? SAVE_FAILED : 'Saving opens when the Advising backend is built.', { doc });
      return;
    }
    draw();
    if (peek.isOpen) peek.refresh();
    showToast(text, {
      doc,
      undo: typeof undo === 'function' ? () => {
        undo();
        draw();
        if (peek.isOpen) peek.refresh();
      } : null,
    });
  }

  function scheduleFollowUp(id, anchor) {
    const c = find(id);
    if (!c) return;
    openCalendar(anchor, {
      today,
      min: today,
      start: c.next && c.next >= today ? c.next : null,
      label: `Follow up with ${c.person.name}`,
      chips: [['In 2 weeks', V.addDays(today, 14)], ['In 3 months', V.addDays(today, 91)]],
      doc,
      onDone: ({ start }) => {
        if (!V.isIso(start)) return;
        S.preview = id;
        act(`Follow-up set for ${V.dayName(start)}`, () => source.setNext(id, start));
      },
    });
  }

  function pickMilestone(id, x, y, anchor) {
    const items = V.MILESTONES.map((k) => ({ key: k, label: k }));
    openMenu(x, y, items, (k) => act(`${k} added`, () => source.addMilestone(id, k)), { back: anchor, doc });
  }

  // Move to: the stages this person can move to, as a second menu where the first one was (as Add a milestone does)
  function pickStage(id, x, y, anchor) {
    const c = find(id);
    const items = V.STAGES.filter((s) => s.key !== c?.stage && s.key !== 'requested').map((s) => ({ key: s.key, label: s.label }));
    openMenu(x, y, items, (k) => act(`Moved to ${V.stageLabel(k)}`, () => source.setStage(id, k)), { back: anchor, doc });
  }

  const menuFor = (id) => {
    const c = find(id);
    if (!c) return [];
    const items = [{ key: 'open', label: 'Open' }, { key: 'followup', label: 'Schedule a follow-up' }, { key: 'milestone', label: 'Add a milestone' }, '-'];
    if (c.stage === 'requested') items.push({ key: 'accept', label: 'Accept' }, { key: 'decline', label: 'Decline kindly' });
    else if (V.STAGES.some((s) => s.key !== c.stage && s.key !== 'requested')) items.push({ key: 'move', label: 'Move to' }); // one item; the stages open next (U93)
    items.push('-', { key: 'copy', label: 'Copy name' });
    return items;
  };
  function onMenu(k, id, el) {
    const c = find(id);
    if (!c) return;
    const r = el.getBoundingClientRect();
    if (k === 'open') peek.open(id, el);
    else if (k === 'followup') scheduleFollowUp(id, el);
    else if (k === 'milestone') pickMilestone(id, r.left + 24, r.bottom, el);
    else if (k === 'move') pickStage(id, r.left + 24, r.bottom, el);
    else if (k === 'accept') act(`${c.person.name} accepted`, () => source.accept(id, source.advisors?.[0]));
    else if (k === 'decline') act(`${c.person.name} declined kindly`, () => source.decline(id));
    else if (k.startsWith('stage:')) act(`Moved to ${V.stageLabel(k.slice(6))}`, () => source.setStage(id, k.slice(6)));
    else if (k === 'copy') navigator.clipboard?.writeText(c.person.name).then(() => showToast('Name copied', { doc }), () => {});
  }

  mountTable(root, {
    onRow: (id, el) => peek.open(id, el),
    onSort: (key) => {
      S.sort = nextSort(S.sort, key);
      draw();
    },
    onView: (v) => {
      if (!V.VIEWS.includes(v)) return;
      S.view = v;
      peek.close();
      draw();
    },
    menu: (id) => menuFor(id),
    onMenu,
  });
  // on a phone a swipe left on a person shows the menu's first actions after Open (a tap opens them); the long press
  // opens the whole menu as a sheet (ui/swipe.js, ui/ctx.js)
  bindSwipe(root, '[data-row]', (el) => menuFor(el.getAttribute('data-row')).filter((it) => it.key !== 'open'), (k, el) => onMenu(k, el.getAttribute('data-row'), el), { doc });
  // the desk rows and triage cards are not table rows: their own right-click and open
  bindMenu(root, 'li[data-row]', (el) => menuFor(el.getAttribute('data-row')), (k, el) => onMenu(k, el.getAttribute('data-row'), el), { doc });
  root.addEventListener('click', (e) => {
    const b = e.target.closest('[data-act]');
    if (b && root.contains(b)) return onAct(b);
    if (e.target.closest('a, button, input, label')) return;
    const li = e.target.closest('li[data-row]');
    if (li && root.contains(li)) peek.open(li.getAttribute('data-row'), li);
  });
  root.addEventListener('keydown', (e) => {
    const li = e.target.closest?.('li[data-row]');
    if (li && e.target === li && (e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault();
      peek.open(li.getAttribute('data-row'), li);
    }
  });

  function onAct(b) {
    const id = b.getAttribute('data-id');
    const a = b.getAttribute('data-act');
    const c = find(id);
    if (!c) return;
    if (a === 'accept') act(`${c.person.name} accepted`, () => source.accept(id, source.advisors?.[0]));
    else if (a === 'decline') act(`${c.person.name} declined kindly`, () => source.decline(id));
    else if (a === 'refer') {
      const r = b.getBoundingClientRect();
      const items = (source.advisors || []).map((p) => ({ key: p.uid, label: `Refer to ${p.name}` }));
      if (!items.length) return showToast('No advisors to refer to yet.', { doc });
      openMenu(r.left, r.bottom + 4, items, (k) => {
        const p = source.advisors.find((x) => x.uid === k);
        if (p) act(`Referred to ${p.name}`, () => source.refer(id, p));
      }, { back: b, doc });
    } else if (a === 'followup') scheduleFollowUp(id, b);
    else if (a === 'milestone') {
      const r = b.getBoundingClientRect();
      pickMilestone(id, r.left, r.bottom + 4, b);
    } else if (a === 'notes-doc') act('Notes started from our template', () => source.setNotes(id, { kind: 'doc', href: V.NOTES_TEMPLATE_HREF }));
  }

  // inside the panel: next steps, the notes link, its buttons
  peek.el.addEventListener('click', (e) => {
    const b = e.target.closest('[data-act]');
    if (b) onAct(b);
  });
  peek.el.addEventListener('change', (e) => {
    const t = e.target;
    if (t.matches?.('input[data-step]')) act(t.checked ? 'Step done' : 'Step open again', () => source.setStep(t.getAttribute('data-id'), t.getAttribute('data-step'), t.checked));
  });
  peek.el.addEventListener('keydown', (e) => {
    const t = e.target;
    if (!t.matches?.('input[data-notes-link]') || e.key !== 'Enter') return;
    e.preventDefault();
    const v = V.notesFrom(t.value);
    const err = peek.el.querySelector('[data-notes-err]');
    if (!v.ok) {
      err.textContent = v.error;
      err.hidden = false;
      t.setAttribute('aria-invalid', 'true');
      return;
    }
    act('Notes link saved', () => source.setNotes(t.getAttribute('data-notes-link'), v.notes));
  });

  draw();
}
