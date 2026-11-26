// The new Admin (v3), Calendar with Meet: the browser part. Mounts into <div id="calendar-v3"> (pages/admin-v3/calendar.astro).
// The drawing and the rules are calendar.view.js and ../meet/*.js; this file asks a source for the events and listens.
//
//   review mode (?mock=1 on a test host, K.reviewOf)   calendar.mock.js, loaded only then: the sample, every change in memory
//   live                                               liveSource() below: the cohort's classes from the Groups board (the
//                                                      callable the Groups page already uses) and our own events when a
//                                                      reader for that collection is given. Nothing is written live until
//                                                      the Calendar backend (docs/build/CALENDAR-PLAN.md section 7) is built.
// Nothing here sends email or talks to Google: what Maithili (the voice setting) will send is said in the toast.
// Review states: ?mock=1 the sample; &state=loading|empty|error the plain states; &go=meet opens Find a time.

import * as K from '../admin-v2/inbox.kit.js';
import * as V from './calendar.view.js';
import * as T from '../meet/time.js';
import * as P from '../meet/poll.js';
import { bindMenu, openMenu, closeMenu } from '../ui/ctx.js';
import { showToast } from '../ui/toast.js';
import { PHONE_MEDIA } from '../ui/phone.js';
import { openSheet as openKitSheet, closeSheet as closeKitSheet } from '../ui/sheet.js';
import { openCalendar } from '../ui/calendar.js';
import { openPeoplePicker } from '../ui/people.js';
import { normaliseLink, LINK_HINT } from '../ui/link.js';
import { upgradeFaces } from '../ui/face.js';
import { esc } from '../../static/esc.js';
import { loadVoice, voiceName } from './settings.voice.js';
import { canOpen as mayAdvise } from './advising.view.js';
import { isTeam } from '../admin-v2/shell.js';

const MESSAGES = { load: 'The calendar could not load. Check your connection and try again.', power: 'Calendar is for the team. Ask an admin.' };

/** May this person open Calendar: anyone on the team (an admin or an operator), the same people the menu shows it to. */
export const mayOpen = (me) => isTeam(me);
/** The events this person may see: Advising meetings (kind adv) only with the Advising gate (advising.view.js canOpen),
 * since advisor data is for admins and the Inbox or Advising power (night security S16). The server does the same. */
export const eventsFor = (list, me) => (mayAdvise(me) ? list : (list || []).filter((e) => e?.kind !== 'adv'));
const NOT_YET = 'Saving opens when the Calendar backend is built.';
const MIN = T.MIN;

/** The cohort's classes from the Groups board: one event per session of each group that has a time. M: groups.model.js. */
export function classesFromBoard(board, M) {
  if (!board || !Array.isArray(board.groups)) return [];
  const ctx = M.makeCtx(board);
  const tracks = new Map((board.cohort?.tracks || []).map((t) => [t.id, t.name || t.id]));
  const people = new Map((board.people || []).map((p) => [p.uid, p]));
  const out = [];
  for (const g of board.groups) {
    if (!g.schedule) continue;
    const len = Number(g.schedule.durationMin) > 0 ? Number(g.schedule.durationMin) : 90;
    const fac = people.get((g.facilitatorUids || [])[0]);
    M.sessionStarts(g.schedule, ctx, g.trackId).forEach((start, i) => {
      if (!Number.isFinite(start)) return;
      out.push({ id: `c-${g.id}-${i}`, kind: 'class', start, end: start + len * MIN, title: `${g.name}, ${tracks.get(g.trackId) || ''}`.replace(/, $/, ''), group: g.name, track: tracks.get(g.trackId) || '', fac: fac ? { uid: fac.uid, name: fac.name } : null, session: i + 1, size: (g.memberUids || []).length, links: { page: '/admin-v3/sessions' } });
    });
  }
  return out;
}

/** The live source: reads the classes (and our own events when there is a reader); writes nothing yet. */
export function liveSource({ me = null, loadBoard = null, readOwn = null } = {}) {
  const no = () => {
    throw new Error(NOT_YET);
  };
  return {
    mock: false,
    canEdit: false,
    me: me ? { uid: me.uid, name: me.name || '' } : { uid: '', name: '' },
    team: [],
    docs: [],
    google: { connected: false, setup: false },
    async events() {
      const out = [];
      if (loadBoard) {
        try {
          out.push(...(await loadBoard()));
        } catch {
          /* no cohort, no access or offline: the classes are left out, the page still opens */
        }
      }
      if (readOwn) {
        try {
          out.push(...((await readOwn()) || []));
        } catch {
          /* no collection yet */
        }
      }
      return out;
    },
    async busy() {
      return [];
    },
    ownerBusy: () => [],
    polls: [],
    newCode: () => '',
    add: no, move: no, remove: no, addPoll: no, setPoll: no, removePoll: no, removeAnswer: no,
  };
}

const isTyping = (t) => !!t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName || ''));
const narrowNow = (win) => (win.innerWidth || 1024) < 720;

export async function boot({ root = typeof document === 'undefined' ? null : document.getElementById('calendar-v3'), loc = typeof location === 'undefined' ? null : location } = {}) {
  if (!root) return;
  const doc = root.ownerDocument;
  const win = doc.defaultView || globalThis;
  const R = K.reviewOf(loc.search, loc.hostname);
  root.innerHTML = V.renderLoading();
  if (R.mock && R.state === 'loading') return;
  const shell = await K.waitShell();
  if (!mayOpen(shell?.me)) {
    root.innerHTML = V.renderMessage(MESSAGES.power);
    return;
  }
  const today = K.istKey(new Date());
  const nowMs = Date.now();
  let source;
  if (R.mock) source = (await import('./calendar.mock.js')).mockSource({ state: R.state || '', today, nowMs, me: shell?.me });
  else {
    const cohortId = shell?.cohort?.id || '';
    const loadBoard = cohortId
      ? async () => {
          const [{ liveApi }, M] = await Promise.all([import('../admin-v2/groups.api.js'), import('../admin-v2/groups.model.js')]);
          const { api } = await liveApi();
          return classesFromBoard(await api.load({ cohortId }), M);
        }
      : null;
    source = liveSource({ me: shell?.me, loadBoard });
  }
  let events;
  try {
    events = eventsFor(await source.events(), shell?.me);
  } catch {
    root.innerHTML = V.renderMessage(MESSAGES.load);
    return;
  }
  const Q = new URLSearchParams(loc.search);
  const me = source.me;
  const S = {
    v: Q.get('go') === 'meet' ? 'meet' : 'cal',
    pollId: null,
    mode: V.MODES.includes(Q.get('cal')) ? Q.get('cal') : 'week',
    anchor: today,
    narrow: narrowNow(win),
    phone: !!win.matchMedia?.(PHONE_MEDIA).matches, // under 760 px: the week strip and the day as a time line (V.phoneHtml)
    people: { on: false, team: source.team, pick: source.team.slice(0, 4).map((p) => p.uid), busy: [] },
    meet: { filter: 'all', open: null, tab: 'all', hidden: [], hover: null },
    scroll: null,
  };
  const voice = () => voiceName(loadVoice()) || 'We';
  const model = () => ({
    zone: T.HOME_ZONE, today, nowMs: Date.now(), mode: S.phone ? 'day' : S.mode, anchor: S.anchor, narrow: S.narrow, phone: S.phone, events, people: S.people,
    mock: source.mock, canEdit: source.canEdit, team: source.team, google: source.google, polls: source.polls,
    ownerBusy: source.ownerBusy(), meet: S.meet, voiceName: voice(), origin: loc.origin && /^https?:/.test(loc.origin) ? loc.origin : 'https://apps.aisafetyindia.org',
  });
  const find = (id) => events.find((e) => e.id === id);
  const pollBy = (id) => source.polls.find((p) => p.id === id);

  // ---------- drawing ----------
  function draw({ keepScroll = true } = {}) {
    closePop();
    closeSheet();
    const sc = root.querySelector('#cl-scroll');
    const meetSc = root.querySelector('.cl-meet');
    const was = keepScroll && sc ? sc.scrollTop : null;
    const wasMeet = keepScroll && meetSc ? meetSc.scrollTop : null;
    const m = model();
    if (S.v === 'poll' && pollBy(S.pollId)) {
      const p = pollBy(S.pollId);
      p.fresh = false;
      root.innerHTML = V.pollResultsHtml(p, m);
    } else if (S.v === 'meet' || S.v === 'poll') {
      S.v = 'meet';
      root.innerHTML = V.pollHomeHtml(m);
    } else root.innerHTML = S.phone ? V.phoneHtml(m) : V.calendarHtml(m);
    upgradeFaces(root);
    fitEvents();
    const sc2 = root.querySelector('#cl-scroll');
    if (sc2) {
      const now = T.localParts(T.HOME_ZONE, Date.now());
      // open with the first event whole (and the current hour whole on today's week): V.openTop
      sc2.scrollTop = was ?? V.openTop(m, { date: now.date, min: now.min }, sc2.clientHeight || 600);
    }
    const m2 = root.querySelector('.cl-meet');
    if (m2 && wasMeet != null) m2.scrollTop = wasMeet;
  }
  /**
   * A title cut while its event has room (U25): an event two lines tall or more lets its title wrap onto two lines (the
   * time line steps out when there is no room for both: the event's place on the grid says it); a narrow one drops its
   * "Now" word (the red line says it). Measured once after each draw.
   */
  function fitEvents() {
    for (const ev of root.querySelectorAll('.cl-ev')) {
      const b = ev.querySelector(':scope > b');
      if (!b) continue;
      if (ev.clientWidth < 96) ev.classList.add('cl-narrow');
      const room = ev.clientHeight - 8; // 4 px padding top and bottom
      const sm = ev.querySelector(':scope > small');
      let used = 16;
      if (b.scrollWidth > b.clientWidth + 1 && room >= 32) {
        ev.classList.add('cl-wrap'); // one line tall keeps the ellipsis: the full name is in the card and read out
        used = 32;
      }
      if (!sm) continue;
      if (room < used + 16) ev.classList.add('cl-notime');
      else if (sm.scrollWidth > sm.clientWidth + 1 && room >= used + 32) ev.classList.add('cl-wrap2'); // the line under it too
    }
  }
  /** One change through the source, with Undo; draws again either way. */
  function act(text, fn, { after = null } = {}) {
    let undo;
    try {
      undo = fn();
    } catch {
      showToast(source.mock ? 'That could not be saved.' : NOT_YET, { doc });
      return false;
    }
    events = source.list || events;
    draw();
    after?.();
    showToast(text, {
      doc,
      undo: typeof undo === 'function' ? () => {
        undo();
        events = source.list || events;
        draw();
      } : null,
    });
    return true;
  }
  async function loadBusy() {
    try {
      S.people.busy = await source.busy();
    } catch {
      S.people.busy = [];
    }
  }

  // ---------- one popover at a time, beside what opened it ----------
  let POP = null;
  const LAYERS = '.cl-pop, .pt-pop, .pt-menu, .pt-cal, .pt-people, .cl-sheet';
  function closePop() {
    for (const g of root.querySelectorAll('.cl-ghost')) g.remove();
    root.querySelector('.cl-making')?.classList.remove('cl-making');
    if (!POP) return;
    const { el, back } = POP;
    POP = null;
    el.remove();
    back?.isConnected && back.focus?.({ preventScroll: true });
  }
  function place(el, r) {
    const w = el.offsetWidth || 320;
    const h = el.offsetHeight || 300;
    const vw = win.innerWidth || 1024;
    const vh = win.innerHeight || 768;
    let x = r.right + 8;
    if (x + w > vw - 8) x = r.left - w - 8;
    if (x < 8) x = Math.max(8, Math.min(r.left, vw - w - 8));
    let y = r.top;
    if (y + h > vh - 8) y = Math.max(8, vh - h - 8);
    el.style.left = `${Math.round(x)}px`;
    el.style.top = `${Math.round(y)}px`;
  }
  function openPop(html, rect, { cls = '', label = 'Event', back = null, data = {} } = {}) {
    closePop();
    closeMenu();
    const el = doc.createElement('div');
    el.className = `cl-pop${cls ? ` ${cls}` : ''}`;
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-label', label);
    for (const [k, v] of Object.entries(data)) el.dataset[k] = v;
    el.innerHTML = html;
    doc.body.appendChild(el);
    upgradeFaces(el);
    place(el, rect);
    POP = { el, back, rect };
    return el;
  }
  doc.addEventListener('pointerdown', (e) => {
    if (!POP && !SHEET) return;
    if (e.target.closest?.(LAYERS)) return;
    if (POP && e.target.closest?.('.cl-ev, .cl-col, [data-ev], [data-make], [data-newpoll], [data-new]')) return; // the click itself decides
    closePop();
    closeSheet();
  }, true);

  // ---------- the event card ----------
  function openEvent(e, anchor) {
    if (!e) return;
    const el = openPop(V.eventCardHtml(e, model()), anchor.getBoundingClientRect(), { label: e.title || 'Event', back: anchor, data: { ev: e.id } });
    el.querySelector('.cl-row, .cl-px')?.focus({ preventScroll: true });
  }

  // ---------- the create card ----------
  function openCreate(seed, rect, back = null) {
    const st = { title: '', date: seed.date, min: seed.min, len: 60, people: me.uid ? [me.uid] : [], link: '', doc: '', docTitle: '', meet: false, note: '', err: '', ...seed };
    const el = openPop('', rect, { cls: 'cl-create', label: 'New event', back });
    // the ghost: a block in the clicked slot with its time, sized by the length; the card points at it (Cancel removes it)
    const ghost = () => {
      const col = root.querySelector(`.cl-col[data-day="${st.date}"]`);
      let g = root.querySelector('.cl-ghost');
      if (!col) { g?.remove(); return null; }
      if (!g || g.parentElement !== col) { g?.remove(); g = doc.createElement('div'); g.className = 'cl-ev cl-ghost'; g.setAttribute('aria-hidden', 'true'); col.appendChild(g); }
      const at = V.ghostOf(st.min, st.len);
      g.style.top = `${at.top}px`;
      g.style.height = `${at.height}px`;
      g.style.left = '3px';
      g.style.right = '3px';
      g.classList.toggle('cl-short', at.height < 32);
      g.innerHTML = `<b>${esc(st.title.trim() || 'New event')}</b><small>${esc(at.words)}</small>`;
      return g;
    };
    const paint = (focus = false) => {
      el.innerHTML = V.createCardHtml(st, model());
      upgradeFaces(el);
      const ti = el.querySelector('#cl-ctitle');
      ti.addEventListener('input', () => {
        st.title = ti.value;
        ghost();
      });
      ti.addEventListener('keydown', (k) => {
        if (k.key === 'Enter') {
          k.preventDefault();
          save();
        }
      });
      const ln = el.querySelector('#cl-clink');
      ln.addEventListener('input', () => {
        st.link = ln.value;
      });
      ln.addEventListener('blur', () => {
        const n = normaliseLink(ln.value);
        if (ln.value.trim() && n.ok && /^\S+$/.test(ln.value.trim())) ln.value = st.link = n.url;
      });
      if (focus) ti.focus({ preventScroll: true });
      ghost();
    };
    paint(true);
    const g0 = root.querySelector('.cl-ghost');
    // on a phone the card is a sheet at the foot: bring the ghost to the top of the grid so it stays in sight
    const sc = root.querySelector('#cl-scroll');
    if (g0 && sc && (win.innerWidth || 1024) < 720) {
      sc.classList.add('cl-making'); // room under the grid, so a late slot can still rise above the sheet
      sc.scrollTop = Math.max(0, g0.offsetTop - 16);
    }
    const gr = g0 ? g0.getBoundingClientRect() : null;
    // beside the ghost; on a phone, under it, so both stay in sight
    place(el, gr ? ((win.innerWidth || 1024) < 720 ? { left: gr.left, right: gr.right, top: gr.bottom + 8, bottom: gr.bottom + 8 } : gr) : rect);
    const save = () => {
      const title = st.title.trim() || 'New event';
      const raw = st.link.trim();
      const looksLink = raw && /^\S+$/.test(raw) && /[.:/]/.test(raw);
      const link = looksLink ? normaliseLink(raw) : null;
      if (looksLink && !link.ok) {
        st.err = LINK_HINT;
        paint();
        return;
      }
      const start = T.localToUtc(T.HOME_ZONE, st.date, st.min);
      if (start === null) {
        st.err = 'That time does not exist on that day. Pick another.';
        paint();
        return;
      }
      const ppl = st.people.map((u) => source.team.find((p) => p.uid === u)).filter(Boolean);
      const docLink = source.docs.find((d) => d.id === st.doc);
      const ev = { kind: 'own', start, end: start + st.len * MIN, title, people: ppl, place: link ? '' : raw, docTitle: docLink?.title || '', links: { call: link?.url || '', doc: docLink?.href || '' } };
      closePop();
      if (seed.onSave) return seed.onSave(ev);
      act(`Added ${title}`, () => source.add(ev));
    };
    el.addEventListener('click', (k) => {
      const b = k.target.closest('button');
      if (!b || b.disabled) return;
      if (b.dataset.pclose) return closePop();
      if (b.dataset.csave) return save();
      if (b.dataset.cend) {
        const r = b.getBoundingClientRect();
        return openMenu(r.left, r.bottom + 4, V.endItems(st.min, st.len), (v) => {
          st.len = Number(v);
          paint();
        }, { back: b, doc });
      }
      if (b.dataset.cmeet) {
        st.meet = !st.meet;
        return b.setAttribute('aria-checked', String(st.meet));
      }
      if (b.dataset.cdate) {
        return openCalendar(b, { today, start: st.date, label: 'Day of the event', doc, win, onDone: ({ start }) => {
          if (start) st.date = start;
          paint();
        } });
      }
      if (b.dataset.ctime) {
        const r = b.getBoundingClientRect();
        const items = [];
        for (let x = V.H0; x <= V.H1 - 30; x += 30) items.push({ key: String(x), label: T.clock(x) });
        return openMenu(r.left, r.bottom + 4, items, (v) => {
          st.min = Number(v);
          st.len = Math.min(st.len, V.H1 - st.min);
          paint();
        }, { back: b, doc });
      }
      if (b.dataset.cpeople) {
        return openPeoplePicker(b, { team: source.team.map((p) => ({ id: p.uid, name: p.name, role: p.role })), selected: st.people, doc, win, onChange: (ids) => {
          st.people = ids;
          paint();
        } });
      }
      if (b.dataset.cdoc) {
        const r = b.getBoundingClientRect();
        const items = source.docs.map((d) => ({ key: d.id, label: d.title }));
        if (!items.length) return showToast('No docs to link yet.', { doc });
        return openMenu(r.left, r.bottom + 4, items, (id) => {
          st.doc = id;
          st.docTitle = source.docs.find((d) => d.id === id)?.title || '';
          paint();
        }, { back: b, doc });
      }
    });
  }
  const createAt = (date, min, rect, back) => openCreate({ date, min }, rect, back);
  function createNext(anchorEl) {
    const m = model();
    const sl = V.nextSlot(m);
    if (S.mode === 'month' || S.mode === 'agenda' || !V.daysOf(m).includes(sl.date)) {
      if (S.mode !== 'day') S.mode = 'week'; // the free hour may be on a later day: the view moves to it
      S.anchor = sl.date;
      draw({ keepScroll: false });
    }
    const col = root.querySelector(`.cl-col[data-day="${sl.date}"]`);
    const sc = root.querySelector('#cl-scroll');
    if (col && sc) sc.scrollTop = Math.max(0, (sl.min - V.H0) * V.PPM - sc.clientHeight / 3);
    const r = col ? col.getBoundingClientRect() : anchorEl.getBoundingClientRect();
    const y = col ? r.top + (sl.min - V.H0) * V.PPM : r.bottom;
    createAt(sl.date, sl.min, { left: r.left, right: r.right, top: y, bottom: y + 44 }, anchorEl);
  }

  // ---------- moving (own events and advising, with Undo) ----------
  function moveTo(e, date, min) {
    const to = V.movedTo(e, T.HOME_ZONE, date, min);
    if (!to || (to.start === e.start && to.end === e.end)) return false;
    const tell = e.kind === 'adv' ? `. ${voice()} tells ${String(e.who?.name || '').split(/\s+/)[0]}` : '';
    return act(`Moved to ${T.dayWords(T.HOME_ZONE, to.start)}, ${T.timeWords(T.HOME_ZONE, to.start)}${tell}`, () => source.move(e.id, to.start, to.end));
  }
  let drag = null;
  root.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    const cell = e.target.closest('[data-mcell]:not([disabled])');
    if (cell) return startPaint(e, cell);
    const ev = e.target.closest('.cl-ev');
    const col = e.target.closest('.cl-col');
    if (!col) return;
    if (POP && !ev) {
      // a click on the grid while a card is open only closes the card
      closePop();
      drag = { closed: true };
      return;
    }
    drag = { ev, col, x0: e.clientX, y0: e.clientY, moved: false, id: ev?.dataset.ev, warned: false, pid: e.pointerId };
  });
  root.addEventListener('pointermove', (e) => {
    if (paintS) return stepPaint(e);
    if (!drag) return hoverSlot(e);
    if (!drag.ev || drag.closed) return;
    const dx = e.clientX - drag.x0;
    const dy = e.clientY - drag.y0;
    if (!drag.moved && Math.hypot(dx, dy) > 6) {
      const x = find(drag.id);
      if (!drag.ev.dataset.move) {
        if (!drag.warned) showToast(V.whyNotMove(x), { doc });
        drag.warned = true;
        return;
      }
      drag.moved = true;
      closePop();
      drag.ev.classList.add('cl-drag');
      try {
        drag.ev.setPointerCapture(drag.pid);
      } catch {
        /* the element was redrawn */
      }
    }
    if (drag.moved) drag.ev.style.transform = `translate(${dx}px, ${dy}px)`;
  });
  root.addEventListener('pointerup', (e) => {
    if (paintS) return endPaint();
    if (!drag) return;
    const d = drag;
    drag = null;
    if (d.closed) return;
    if (d.ev && d.moved) {
      const x = find(d.id);
      d.ev.style.visibility = 'hidden';
      const under = doc.elementFromPoint(e.clientX, e.clientY);
      d.ev.style.visibility = '';
      const tgt = under?.closest?.('.cl-col') || d.col;
      const p0 = V.piecesOn([x], T.HOME_ZONE, d.col.dataset.day)[0];
      const from = p0 ? p0.from : T.localParts(T.HOME_ZONE, x.start).min;
      const s = V.dropStart(from, e.clientY - d.y0, Math.round((x.end - x.start) / MIN));
      if (!moveTo(x, tgt.dataset.day, s)) draw();
      return;
    }
    if (d.ev) {
      if (!d.warned) openEvent(find(d.id), d.ev);
      return;
    }
    if (e.target.closest('.cl-free, .cl-busy')) return;
    const r = d.col.getBoundingClientRect();
    const min = V.minuteAt(e.clientY - r.top);
    createAt(d.col.dataset.day, min, { left: r.left, right: r.right, top: e.clientY - 20, bottom: e.clientY }, d.col);
  });
  root.addEventListener('pointercancel', () => {
    if (drag?.ev) {
      drag.ev.style.transform = '';
      drag.ev.classList.remove('cl-drag');
    }
    drag = null;
    paintS = null;
  });

  // ---------- Meet: paint your own times (You, Manual), on desktop and phone ----------
  let paintS = null;
  function startPaint(e, cell) {
    const p = pollBy(S.pollId);
    if (!p) return;
    const t = Number(cell.dataset.mcell);
    const base = new Set(P.mySlots(p, source.ownerBusy()));
    paintS = { p, on: !base.has(t), base, a: t, col: V.colOf(p, cell.dataset.date), last: null };
    paintS.last = P.paintCol(base, paintS.col, t, t, paintS.on);
    showMine(paintS.last);
    e.preventDefault();
  }
  function stepPaint(e) {
    const c = doc.elementFromPoint(e.clientX, e.clientY)?.closest?.('[data-mcell]');
    if (!c || !paintS.col.includes(Number(c.dataset.mcell))) return;
    paintS.last = P.paintCol(paintS.base, paintS.col, paintS.a, Number(c.dataset.mcell), paintS.on);
    showMine(paintS.last);
  }
  function endPaint() {
    const { p, last } = paintS;
    paintS = null;
    try {
      source.setPoll(p, { me: { mode: 'manual', slots: last } });
    } catch {
      showToast(NOT_YET, { doc });
    }
    draw();
  }
  const showMine = (set) => root.querySelectorAll('[data-mcell]').forEach((c) => {
    const on = set.has(Number(c.dataset.mcell));
    c.classList.toggle('cl-mine', on);
    c.setAttribute('aria-pressed', String(on));
  });
  // point at a time to see who is free (a short wait over the gaps so it does not flicker)
  let away = 0;
  function hoverSlot(e) {
    if (S.v !== 'poll' || S.meet.tab !== 'all' || e.pointerType === 'touch' || S.narrow) return;
    const p = pollBy(S.pollId);
    if (!p) return;
    const c = e.target.closest?.('.cl-res [data-slot]');
    clearTimeout(away);
    if (!c) {
      if (S.meet.hover != null) away = setTimeout(() => {
        S.meet.hover = null;
        paintHover(p);
      }, 120);
      return;
    }
    const t = Number(c.dataset.slot);
    if (S.meet.hover === t) return;
    S.meet.hover = t;
    paintHover(p);
  }
  function paintHover(p) {
    const html = V.pollResultsHtml(p, model());
    const tmp = doc.createElement('div');
    tmp.innerHTML = html;
    const who = root.querySelector('#cl-who');
    const fresh = tmp.querySelector('#cl-who');
    if (who && fresh) {
      who.innerHTML = fresh.innerHTML;
      upgradeFaces(who);
    }
    root.querySelectorAll('.cl-res [data-slot]').forEach((c) => c.classList.toggle('cl-hv', Number(c.dataset.slot) === S.meet.hover));
  }
  // the phone: a tapped time opens a sheet with the same lists
  let SHEET = null;
  function closeSheet() {
    SHEET?.remove();
    SHEET = null;
  }
  function openSheet(p, t) {
    closeSheet();
    const shown = P.peopleOf(p, source.ownerBusy()).filter((x) => !S.meet.hidden.includes(x.id));
    SHEET = doc.createElement('div');
    SHEET.className = 'cl-sheet';
    SHEET.setAttribute('role', 'dialog');
    SHEET.setAttribute('aria-label', 'Who is free');
    SHEET.innerHTML = `<button type="button" class="cl-px" aria-label="Close" data-sclose="1">${V.ic('close')}</button>${V.freeAtHtml(p, shown, t)}`;
    SHEET.addEventListener('click', (k) => {
      if (k.target.closest('[data-sclose]')) closeSheet();
    });
    doc.body.appendChild(SHEET);
    upgradeFaces(SHEET);
    SHEET.querySelector('.cl-px').focus();
  }

  // ---------- Meet: New poll ----------
  function openNewPoll(rect, back, pre = {}) {
    const st = { title: '', dates: pre.date && pre.date >= today ? [pre.date] : [], month: (pre.date || today).slice(0, 7), startMin: 600, endMin: 1080, lengthMin: 60, made: null, err: '' };
    const el = openPop('', rect, { cls: 'cl-np', label: 'New poll', back });
    const paint = (focus = false) => {
      el.innerHTML = V.newPollHtml(st, model());
      const ti = el.querySelector('#cl-ntitle');
      ti.addEventListener('input', () => {
        st.title = ti.value;
        if (st.err) {
          st.err = '';
          el.querySelector('.cl-nerr').textContent = '';
        }
      });
      ti.addEventListener('keydown', (k) => {
        if (k.key === 'Enter') {
          k.preventDefault();
          make();
        }
      });
      if (focus) ti.focus({ preventScroll: true });
    };
    const make = () => {
      if (st.made) {
        closePop();
        return draw();
      }
      const why = P.pollProblem(st, today);
      if (why) {
        st.err = why;
        return paint();
      }
      const p = { id: `p${Date.now().toString(36)}`, code: source.newCode(), title: st.title.trim(), dates: st.dates.slice(), startMin: st.startMin, endMin: st.endMin, stepMin: 30, lengthMin: st.lengthMin, zone: T.HOME_ZONE, owner: { uid: me.uid, name: me.name }, status: 'open', booked: null, me: { mode: 'auto', slots: null }, answers: [] };
      try {
        source.addPoll(p);
      } catch {
        st.err = NOT_YET;
        return paint();
      }
      st.made = p;
      paint();
      el.querySelector('[data-ncopy]')?.focus();
    };
    paint(true);
    place(el, rect);
    el.addEventListener('click', (k) => {
      const b = k.target.closest('button');
      if (!b || b.disabled) return;
      if (b.dataset.pclose) {
        closePop();
        if (st.made) draw();
        return;
      }
      if (b.dataset.nday) {
        st.dates = T.toggleDate(st.dates, b.dataset.nday);
        st.err = '';
        return paint();
      }
      if (b.dataset.nmon) {
        const [y, mo] = st.month.split('-').map(Number);
        st.month = new Date(Date.UTC(y, mo - 1 + Number(b.dataset.nmon), 1)).toISOString().slice(0, 7);
        return paint();
      }
      if (b.dataset.nlen) {
        st.lengthMin = Number(b.dataset.nlen);
        return paint();
      }
      if (b.dataset.nhr) {
        const r = b.getBoundingClientRect();
        const k2 = b.dataset.nhr;
        const items = [];
        // the whole day: a start from 12:00 am, an end up to midnight (people in other zones answer at their own hours)
        const [h0, h1] = k2 === 'endMin' ? [1, 24] : [0, 23];
        for (let h = h0; h <= h1; h++) items.push({ key: String(h * 60), label: h === 24 ? '12:00 am, midnight' : T.clock(h * 60) });
        return openMenu(r.left, r.bottom + 4, items, (v) => {
          st[k2] = Number(v);
          if (st.endMin <= st.startMin) st.endMin = Math.min(24 * 60, st.startMin + 60);
          paint();
        }, { back: b, doc });
      }
      if (b.dataset.ndone) return make();
      if (b.dataset.ncopy) return copy(V.pollLink(st.made, model().origin), 'Link copied');
    });
  }
  async function copy(text, done) {
    try {
      await win.navigator.clipboard.writeText(text);
      showToast(done, { doc });
    } catch {
      showToast('Copy did not work here. Select the link and copy it.', { doc });
    }
  }
  function makeEvent(p, start, anchor) {
    const lp = T.localParts(T.HOME_ZONE, start);
    const team = P.peopleOf(p, source.ownerBusy()).map((x) => (x.owner ? me.uid : x.uid)).filter((u) => source.team.some((t) => t.uid === u));
    openCreate({ date: lp.date, min: lp.min, title: p.title, len: p.lengthMin, people: team, meet: true, note: `From the poll. ${voice()} sends the invite to ${team.length} ${team.length === 1 ? 'person' : 'people'}.`, onSave: (ev) => {
      if (!P.inPoll(p, ev.start)) {
        act('The event is in your calendar. Its time is not one of the poll times, so the poll stays open.', () => source.add(ev));
        return;
      }
      let undoPoll = null;
      act(`Booked. ${voice()} sent the invite to ${ev.people.length} ${ev.people.length === 1 ? 'person' : 'people'}`, () => {
        const undoEv = source.add(ev);
        undoPoll = source.setPoll(p, { status: 'booked', booked: { start: ev.start, end: ev.end } });
        S.meet.open = ev.start;
        return () => {
          undoPoll();
          undoEv();
        };
      });
    } }, anchor.getBoundingClientRect(), anchor);
  }
  function pollMenu(p, x, y, back) {
    const items = [{ key: 'copy', label: 'Copy link' }, { key: 'email', label: 'Email the link' }, p.status === 'open' ? { key: 'close', label: 'Close poll' } : { key: 'reopen', label: 'Reopen poll' }, '-', { key: 'del', label: 'Delete poll', danger: true }];
    openMenu(x, y, items, (k) => pollAct(k, p), { back, doc });
  }
  function pollAct(k, p) {
    if (k === 'open') {
      S.v = 'poll';
      S.pollId = p.id;
      return draw({ keepScroll: false });
    }
    if (k === 'copy') return copy(V.pollLink(p, model().origin), 'Link copied');
    if (k === 'email') return showToast(`${voice()} will email the link for ${p.title} once sending is set up`, { doc });
    if (k === 'close') return act('Poll closed', () => source.setPoll(p, { status: 'closed' }));
    if (k === 'reopen') return act('Poll open again', () => source.setPoll(p, { status: 'open', booked: null }));
    if (k === 'del') {
      const was = S.v;
      S.v = 'meet';
      if (!act('Poll deleted. Its link stops working', () => source.removePoll(p))) S.v = was;
    }
  }

  // ---------- clicks ----------
  root.addEventListener('click', async (e) => {
    const card = e.target.closest('.cl-pcard');
    if (card) return pollAct('open', pollBy(card.dataset.poll));
    const blk = e.target.closest('.cl-pblk');
    if (blk) return openEvent(find(blk.dataset.ev), blk);
    const b = e.target.closest('button, [data-slot]');
    if (!b || !root.contains(b) || b.disabled) return;
    const ds = b.dataset;
    if (ds.pday) {
      if (S.swiped) return;
      S.anchor = ds.pday;
      return draw({ keepScroll: false });
    }
    if (ds.mode) {
      S.mode = ds.mode;
      return draw({ keepScroll: false });
    }
    if (ds.today) {
      S.anchor = today;
      return draw({ keepScroll: false });
    }
    if (ds.step) {
      S.anchor = V.stepAnchor(model(), Number(ds.step));
      return draw();
    }
    if (ds.dayhead) {
      S.mode = 'day';
      S.anchor = ds.dayhead;
      return draw({ keepScroll: false });
    }
    if (ds.pmenu) {
      // one People menu beside its button: who is free on the grid, or Find a time
      const r = b.getBoundingClientRect();
      return openMenu(r.left, r.bottom + 4, V.peopleMenuItems(model()), async (k) => {
        if (k === 'meet') {
          S.v = 'meet';
          return draw({ keepScroll: false });
        }
        S.people.on = !S.people.on;
        if (S.people.on && !S.people.busy.length) await loadBusy();
        if (!S.people.team.length) showToast('Free and busy needs the team list and Google Calendar. Classes and advising still show.', { doc });
        return draw();
      }, { back: b, doc });
    }
    if (ds.pick) {
      const id = ds.pick;
      const on = S.people.pick.includes(id);
      if (on && S.people.pick.length === 1) return;
      S.people.pick = S.people.team.map((p) => p.uid).filter((u) => (u === id ? !on : S.people.pick.includes(u)));
      return draw();
    }
    if (ds.bookfree) {
      const f = V.firstFree(model());
      if (!f) return;
      const r = b.getBoundingClientRect();
      return openCreate({ date: f.date, min: f.from, len: f.to - f.from, people: S.people.pick.slice(), title: '' }, r, b);
    }
    if (ds.new) return createNext(b);
    if (ds.go === 'meet') {
      S.v = 'meet';
      return draw({ keepScroll: false });
    }
    if (ds.go === 'cal') {
      S.v = 'cal';
      return draw({ keepScroll: false });
    }
    if (ds.ev && !b.closest('.cl-col')) return openEvent(find(ds.ev), b);
    if (ds.mfilter) {
      S.meet.filter = ds.mfilter;
      return draw();
    }
    if (ds.newpoll) return openNewPoll(b.getBoundingClientRect(), b);
    if (ds.copylink) return copy(V.pollLink(pollBy(ds.copylink), model().origin), 'Link copied');
    if (ds.pmore) {
      const r = b.getBoundingClientRect();
      return pollMenu(pollBy(ds.pmore), r.right - 200, r.bottom + 4, b);
    }
    if (ds.best) {
      const t = Number(ds.best);
      S.meet.open = S.meet.open === t ? null : t;
      return draw();
    }
    if (ds.make) return makeEvent(pollBy(S.pollId), Number(ds.make), b);
    if (ds.hide) {
      const id = ds.hide;
      S.meet.hidden = S.meet.hidden.includes(id) ? S.meet.hidden.filter((x) => x !== id) : [...S.meet.hidden, id];
      return draw();
    }
    if (ds.showall) {
      S.meet.hidden = [];
      return draw();
    }
    if (ds.rtab) {
      S.meet.tab = ds.rtab;
      S.meet.hover = null;
      return draw();
    }
    if (ds.mmode) {
      const p = pollBy(S.pollId);
      try {
        source.setPoll(p, { me: ds.mmode === 'manual' ? { mode: 'manual', slots: new Set(P.autoOf(p, source.ownerBusy())) } : { mode: 'auto', slots: null } });
      } catch {
        showToast(NOT_YET, { doc });
      }
      return draw();
    }
    if (ds.slot && S.narrow) return openSheet(pollBy(S.pollId), Number(ds.slot));
  });
  // the event card's own buttons
  doc.addEventListener('click', (e) => {
    if (!POP || !POP.el.contains(e.target)) return;
    const mv = e.target.closest('[data-movecls]');
    if (mv) return openMove(find(mv.dataset.movecls), POP.back);
    if (e.target.closest('[data-pclose]') && !POP.el.classList.contains('cl-create') && !POP.el.classList.contains('cl-np')) closePop();
  });

  // ---------- right-click ----------
  const evItems = (x) => {
    if (!x) return [];
    const L = x.links || {};
    const has = (k) => !!V.safeHref(L[k]);
    const open = { key: 'open', label: 'Open' };
    if (x.kind === 'class') return [open, ...(has('doc') ? [{ key: 'l:doc', label: 'Open the class doc' }] : []), ...(has('slides') ? [{ key: 'l:slides', label: 'Open slides' }] : []), '-', ...(has('page') ? [{ key: 'l:page', label: 'Change on the class page' }] : [])].filter((it, i, a) => !(it === '-' && (i === a.length - 1)));
    if (x.kind === 'luma') return [open, ...(has('hack') ? [{ key: 'l:hack', label: 'Open the hackathon page' }] : []), ...(has('luma') ? [{ key: 'l:luma', label: 'Open on Luma' }] : [])];
    if (x.kind === 'phase' || x.kind === 'gate') return [open, ...(has('hack') ? [{ key: 'l:hack', label: 'Open the hackathon page' }] : [])];
    if (x.kind === 'deadline') return [open, ...(has('form') ? [{ key: 'l:form', label: 'Open the form' }] : [])];
    if (x.kind === 'checkin') return [open, ...(has('notes') ? [{ key: 'l:notes', label: 'Open advising notes' }] : [])];
    if (x.kind === 'adv') return [open, ...(has('notes') ? [{ key: 'l:notes', label: 'Open advising notes' }] : []), '-', { key: 'remove', label: 'Cancel the meeting', danger: true }];
    return [open, { key: 'dup', label: 'Duplicate' }, '-', { key: 'remove', label: 'Delete', danger: true }];
  };
  const go = (href) => {
    const h = V.safeHref(href, source.mock && !/^https:/i.test(String(href)));
    if (!h) return;
    if (/^https:/i.test(h)) win.open(h, '_blank', 'noopener,noreferrer');
    else win.location.assign(h);
  };
  function removeEv(x) {
    const text = x.kind === 'adv' ? `Cancelled. ${voice()} tells ${String(x.who?.name || '').split(/\s+/)[0]}` : 'Deleted';
    act(text, () => source.remove(x.id));
  }
  bindMenu(root, '[data-ctx="ev"]', (t) => evItems(find(t.dataset.ev)), (k, t) => {
    const x = find(t.dataset.ev);
    if (!x) return;
    if (k === 'open') return openEvent(x, t.isConnected ? t : root);
    if (k.startsWith('l:')) return go(x.links?.[k.slice(2)]);
    if (k === 'dup') {
      const len = x.end - x.start;
      return act('Duplicated', () => source.add({ ...x, id: undefined, start: x.end, end: x.end + len, people: (x.people || []).slice() }));
    }
    if (k === 'remove') return removeEv(x);
  }, { doc });
  bindMenu(root, '.cl-col', (t) => [{ key: 'new', label: 'New event here' }, { key: 'find', label: 'Find a time from this day' }], (k, t) => {
    const r = t.getBoundingClientRect();
    if (k === 'new') return createAt(t.dataset.day, 10 * 60, { left: r.left, right: r.right, top: r.top + (10 * 60 - V.H0) * V.PPM - (root.querySelector('#cl-scroll')?.scrollTop || 0), bottom: r.top + 40 }, t);
    S.v = 'meet';
    draw({ keepScroll: false });
    const nb = root.querySelector('[data-newpoll]');
    if (nb) openNewPoll(nb.getBoundingClientRect(), nb, { date: t.dataset.day });
  }, { doc });
  bindMenu(root, '.cl-pcard', (t) => {
    const p = pollBy(t.dataset.poll);
    return p ? [{ key: 'open', label: 'Open results' }, { key: 'copy', label: 'Copy link' }, '-', { key: 'del', label: 'Delete poll', danger: true }] : [];
  }, (k, t) => pollAct(k, pollBy(t.dataset.poll)), { doc });
  bindMenu(root, '.cl-wr[data-who]', (t) => {
    const p = pollBy(S.pollId);
    const a = p?.answers.find((x) => x.id === t.dataset.who);
    return a ? [{ key: 'rm', label: `Remove ${a.name.split(/\s+/)[0]}'s answer`, danger: true }] : [];
  }, (k, t) => {
    const p = pollBy(S.pollId);
    const a = p?.answers.find((x) => x.id === t.dataset.who);
    if (a) act(`Removed ${a.name.split(/\s+/)[0]}'s answer. They can answer again from the link`, () => source.removeAnswer(p, a));
  }, { doc });

  // ---------- keys (Focus Dial calpage.jsx: D W M T C and the arrows) ----------
  doc.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (SHEET) return closeSheet();
      if (POP && !doc.querySelector('.pt-menu, .pt-cal, .pt-people')) return closePop();
    }
    if ((e.key === 'Delete' || e.key === 'Backspace') && POP?.el.dataset.ev && !isTyping(e.target)) {
      const x = find(POP.el.dataset.ev);
      if (x && V.MOVABLE.includes(x.kind)) {
        e.preventDefault();
        closePop();
        return removeEv(x);
      }
    }
    if (isTyping(e.target) || e.ctrlKey || e.metaKey || e.altKey || POP || S.v !== 'cal') return;
    const k = e.key.toLowerCase();
    if (k === 't') {
      S.anchor = today;
      draw({ keepScroll: false });
    } else if (k === 'w' || k === 'd' || k === 'm' || k === 'a') {
      S.mode = { w: 'week', d: 'day', m: 'month', a: 'agenda' }[k];
      draw({ keepScroll: false });
    } else if (k === 'c') {
      e.preventDefault();
      createNext(root.querySelector('[data-new]') || root);
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      if (e.target.closest?.('.cl-seg, .pt-menu, .pt-bs')) return;
      const n = e.key === 'ArrowLeft' ? -1 : 1;
      const back = e.target.closest?.('.cl-wk') ? '.cl-wd.on' : null;
      S.anchor = S.phone ? T.addDays(S.anchor, n) : V.stepAnchor(model(), n);
      draw();
      if (back) root.querySelector(back)?.focus();
    } else if ((e.key === 'Enter' || e.key === ' ') && e.target.matches?.('.cl-ev, .cl-pblk')) {
      e.preventDefault();
      openEvent(find(e.target.dataset.ev), e.target);
    }
  });
  win.addEventListener('resize', () => {
    closePop();
    const n = narrowNow(win);
    const ph = !!win.matchMedia?.(PHONE_MEDIA).matches;
    if (n !== S.narrow || ph !== S.phone) {
      S.narrow = n;
      S.phone = ph;
      draw({ keepScroll: false });
    }
  });

  // ---------- the phone: swipe the week strip for another week ----------
  let sw = null;
  root.addEventListener('pointerdown', (e) => {
    const strip = e.target.closest?.('.cl-v-phone .cl-wk');
    sw = strip ? { x: e.clientX, y: e.clientY } : null;
    S.swiped = false;
  });
  root.addEventListener('pointerup', (e) => {
    if (!sw) return;
    const dx = e.clientX - sw.x;
    const dy = e.clientY - sw.y;
    sw = null;
    if (Math.abs(dx) < 48 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
    S.swiped = true; // the click that ends the swipe does not pick a day
    S.anchor = T.addDays(S.anchor, dx < 0 ? 7 : -7);
    draw({ keepScroll: false });
    setTimeout(() => (S.swiped = false), 0);
  });

  // ---------- the phone: move a class (mockups/m26-phone/screens-3.html "Sheet: move a class") ----------
  function openMove(e, back) {
    if (!e || e.kind !== 'class') return;
    closePop();
    const p0 = T.localParts(T.HOME_ZONE, e.start);
    const st = { date: p0.date < today ? today : p0.date, min: p0.min, other: false };
    const startOf = () => T.localToUtc(T.HOME_ZONE, st.date, st.min);
    const check = () => {
      const t = startOf();
      return t !== null && typeof source.moveCheck === 'function' ? source.moveCheck(e, t) : null;
    };
    const body = () => V.moveSheetHtml(e, model(), st, check()) + (st.other ? otherHtml() : '');
    // Other: every half hour of the day as chips in the sheet (a menu over a sheet would take the focus from it)
    const otherHtml = () => {
      let h = '';
      for (let x = V.H0; x <= V.H1 - 30; x += 30) h += `<button type="button" class="cl-mvt${x === st.min ? ' on' : ''}" data-mvmin="${x}" aria-pressed="${x === st.min}">${esc(T.clock(x))}</button>`;
      return `<div class="cl-mvall" role="group" aria-label="Every time of the day">${h}</div>`;
    };
    const sheet = openKitSheet({ id: 'cl-move', title: `Move class ${e.session || ''}`.trim(), html: body(), back, doc, win });
    sheet.el.classList.add('cl-mvs');
    const paint = (focusSel = null) => {
      const b = sheet.el.querySelector('.pt-bs-b');
      b.innerHTML = body();
      if (focusSel) b.querySelector(focusSel)?.focus({ preventScroll: true });
    };
    sheet.el.addEventListener('click', (k) => {
      const b = k.target.closest('button');
      if (!b || b.disabled || !sheet.el.contains(b)) return;
      if (b.dataset.mvday) {
        st.date = b.dataset.mvday;
        return paint(`[data-mvday="${st.date}"]`);
      }
      if (b.dataset.mvmin) {
        st.min = Number(b.dataset.mvmin);
        st.other = false;
        return paint(V.moveTimes(p0.min).includes(st.min) ? `[data-mvmin="${st.min}"]` : '[data-mvother]');
      }
      if (b.dataset.mvother) {
        st.other = !st.other;
        return paint(st.other ? '.cl-mvall .on, .cl-mvall button' : '[data-mvother]');
      }
      if (b.dataset.mvgo) {
        const start = startOf();
        if (start === null) return;
        const words = `${T.dayWords(T.HOME_ZONE, start)}, ${T.timeWords(T.HOME_ZONE, start)}`;
        const n = (Number(e.size) || 0) + (e.fac ? 1 : 0);
        closeKitSheet();
        act(`Moved to ${words}. ${voice()} ${voice() === 'We' ? 'email' : 'emails'} the ${n} of them`, () => source.move(e.id, start, start + (e.end - e.start)));
      }
    });
  }

  draw({ keepScroll: false });
}
