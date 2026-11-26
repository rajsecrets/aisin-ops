// The new Admin (v3), Hackathons: the browser part. Mounts into <div id="hackathons-v3"> (pages/admin-v3/hackathons.astro).
// The plan: docs/build/ADMIN-V3-HACKATHONS-PLAN.md. The drawing is hackathons.view.js; this file asks a source for the
// data, listens, and does the work only a browser can: the pointer on the strip, the drag of a row, the keyboard.
//
// The source is one small object (the calls are listed at the top of hackathons.view.js and in the plan):
//   review mode (?mock=1 on a test host, K.reviewOf)   hackathons.mock.js: the playbook's three events, every change in memory
//   live                                               liveSource() below: no events and no store, so nothing that needs
//                                                      a store is drawn (no tick, no add a step, no move, no create)
// Hackathon emails stay in Luma: nothing here sends email. Nothing here writes to a server.
//
// Review states: ?mock=1 the sample; &state=loading|empty|error the plain states.

import * as K from '../admin-v2/inbox.kit.js';
import * as T from './hackathons.timeline.js';
import * as V from './hackathons.view.js';
import { bindMenu } from './parts/ctx.js';
import { bindSwipe, bindSwipeRight } from '../ui/swipe.js';
import { closeSheet, openSheet } from '../ui/sheet.js';
import { openDatePicker } from './parts/datepick.js';
import { openCalendar } from '../ui/calendar.js';
import { setSelect } from '../ui/select.js';
import { upgradeFaces } from './parts/face.js';
import { openPeoplePicker } from './parts/people.js';

const H = V.H;
const SAVE_FAILED = 'That could not be saved. The page was drawn again.';
const MESSAGES = { load: 'Hackathons could not load. Check your connection and try again.', power: 'This page needs the Analytics power. Ask an admin.' };

/** The live source: there are no hackathon events or steps stored anywhere yet, so it has none and cannot store. */
export function liveSource({ today = () => K.istKey(new Date()) } = {}) {
  const no = async () => {
    throw new Error('Storing a step needs a server that does not exist yet');
  };
  return {
    mock: false,
    canEdit: false,
    today,
    async events() {
      return [];
    },
    async steps() {
      return [];
    },
    // Luma's events (the source of truth for event days); none here until hackathon events are stored
    async luma() {
      return [];
    },
    setDone: no,
    rename: no,
    setRole: no,
    setDate: no,
    addStep: no,
    removeStep: no,
    restoreStep: no,
    reorder: no,
    setPhases: no,
    setGates: no,
    setEventDay: no,
    setWho: no,
    setWhen: no,
    moveSteps: no,
  };
}

export async function boot({ esc, root = typeof document === 'undefined' ? null : document.getElementById('hackathons-v3'), loc = typeof location === 'undefined' ? null : location } = {}) {
  if (!root) return;
  V.useEscape(esc);
  const doc = root.ownerDocument;
  const win = doc.defaultView;
  const R = K.reviewOf(loc.search, loc.hostname);
  const $ = (s, r = root) => r.querySelector(s);
  const $$ = (s, r = root) => [...r.querySelectorAll(s)];
  const byId = (id) => doc.getElementById(id);

  root.innerHTML = V.renderLoading();
  if (R.mock && R.state === 'loading') return;
  const shell = await K.waitShell();
  // an org-wide page, as Impact is: an admin, or an operator whose Analytics power covers all cohorts
  if (!V.orgWide(shell?.me)) {
    root.innerHTML = V.renderMessage(MESSAGES.power);
    return;
  }

  const source = R.mock ? (await import('./hackathons.mock.js')).mockSource({ state: R.state }) : liveSource();
  const S = { view: 'pipeline', eventId: '', stage: null, week: '', syncWeek: '', openKey: null, syncOpen: null, kept: new Set(), syncDone: new Set(), steps: Object.create(null), model: null, draft: null, newSig: '', newStart: '' };
  const edit = () => !!source.canEdit;
  const today = () => S.model.today;
  const thisWeek = () => V.monOf(today());

  // ---------- the toolbar's part: the four views as one capsule (the frame's title is hidden, the capsule starts on the text line) ----------
  const bar = doc.querySelector('.ax-bar');
  const setBar = (on) => {
    let slot = byId('hk-bar');
    if (!on) {
      slot?.remove();
      return;
    }
    if (!slot && bar) {
      slot = doc.createElement('div');
      slot.id = 'hk-bar';
      slot.className = 'hk-bar';
      const tools = byId('v2-topr');
      if (tools) tools.before(slot);
      else bar.append(slot);
      slot.innerHTML = V.barHtml(S.view);
    }
  };

  // ---------- the note with Undo: ink, white words, gone after 6 seconds ----------
  const flashEl = doc.createElement('div');
  flashEl.className = 'hk-flash';
  flashEl.setAttribute('role', 'status');
  flashEl.hidden = true;
  doc.body.append(flashEl);
  let flashT;
  const flash = (msg, undo) => {
    flashEl.innerHTML = V.flashHtml(msg, !!undo);
    flashEl.hidden = false;
    const b = flashEl.querySelector('button');
    if (b)
      b.addEventListener('click', () => {
        flashEl.hidden = true;
        undo();
      });
    clearTimeout(flashT);
    flashT = setTimeout(() => {
      flashEl.hidden = true;
    }, undo ? 6000 : 2600);
  };

  // ---------- the data: events and their steps, drawn from a copy the page keeps ----------
  const rebuild = () => {
    S.model = V.modelOf({ events: S.events, steps: S.steps, today: S.today });
  };
  const evOf = () => V.byId(S.model, S.eventId);
  /** send a change to the source; if it says no, say so and read everything again */
  const send = (p) =>
    Promise.resolve(p).catch((e) => {
      console.warn('Hackathons: a change was not saved', e?.code || e?.message || e);
      flash(SAVE_FAILED);
      load(true);
    });

  // ---------- popovers (a gate, the team) ----------
  const main = doc.querySelector('.ax-main') || doc.body;
  let popFrom = null;
  const closePop = () => {
    main.querySelector(':scope > .hk-pop')?.remove();
    popFrom?.setAttribute('aria-expanded', 'false');
    popFrom = null;
  };
  function openPop(anchor, html) {
    const same = popFrom === anchor;
    closePop();
    if (same) return;
    const p = doc.createElement('div');
    p.className = 'hk-pop';
    p.setAttribute('role', 'dialog');
    p.innerHTML = html;
    main.appendChild(p);
    const a = anchor.getBoundingClientRect();
    const w = main.getBoundingClientRect();
    const left = Math.max(12, Math.min(a.left - w.left - 8, w.width - p.offsetWidth - 12));
    p.style.left = left + 'px';
    p.style.top = a.bottom - w.top + 8 + 'px';
    p.style.transformOrigin = `${a.left - w.left + a.width / 2 - left}px 0`;
    popFrom = anchor;
    anchor.setAttribute('aria-expanded', 'true');
  }

  // ---------- labels on the strip that would run into the Today line or each other ----------
  function fitLabels(scope) {
    $$('.grid', scope).forEach((g) => {
      const W = g.getBoundingClientRect().width;
      const t = $('.today', g);
      const tx = t ? (parseFloat(t.style.left) / 100) * W : -99;
      const range = doc.createRange();
      $$('.sp .lbl', g).forEach((l) => {
        l.style.visibility = '';
        l.style.paddingLeft = '';
        range.selectNodeContents(l);
        const tw = range.getBoundingClientRect().width;
        const x0 = (parseFloat(l.parentElement.style.left) / 100) * W + 10;
        if (tx > x0 - 6 && tx < x0 + tw + 6) l.style.paddingLeft = (tx - x0 + 10 + 9).toFixed(1) + 'px';
        l.style.visibility = l.scrollWidth > l.clientWidth + 1 ? 'hidden' : '';
      });
      // a phase too short for its name: the name sits just after the bar when the next day is free, else it hides
      // (the bar's title and its right click still name it)
      const bars = $$('.lane.phases .ph', g).sort((x, y) => parseFloat(x.style.left) - parseFloat(y.style.left));
      bars.forEach((bar, i) => {
        bar.classList.toggle('out', false);
        bar.classList.toggle('mute', false);
        const l = $('.lbl', bar);
        if (!l || l.scrollWidth <= l.clientWidth + 1) return;
        const next = bars[i + 1];
        const room = next ? (parseFloat(next.style.left) / 100) * W - ((parseFloat(bar.style.left) + parseFloat(bar.style.width)) / 100) * W : W;
        bar.classList.toggle(room > l.scrollWidth + 48 ? 'out' : 'mute', true);
      });
      // the dates under the phases: a label that would run into the one before it drops to a second line
      let lastEnd = -1;
      let low = false;
      $$('.phds .phd', g)
        .sort((x, y) => parseFloat(x.style.left) - parseFloat(y.style.left))
        .forEach((d) => {
          d.classList.toggle('lo', false);
          const x0 = (parseFloat(d.style.left) / 100) * W;
          if (x0 < lastEnd + 8 && !low) {
            d.classList.toggle('lo', true);
            low = true;
          } else {
            lastEnd = x0 + d.offsetWidth;
            low = false;
          }
        });
      $$('.phds', g).forEach((r) => r.classList.toggle('two', !!r.querySelector('.lo')));
      $$('.gates .hk-gate', g).forEach((b) => {
        const c = (parseFloat(b.style.left) / 100) * W;
        b.classList.toggle('flip', tx > c + 6 && tx < c + b.offsetWidth - 6);
      });
    });
  }

  // ---------- the pointer on a strip: drag the week marker (Event, Weekly sync) or pick a day (New event) ----------
  function bindStrip(el, o) {
    let down = false;
    let w = 0;
    const grid = () => $('.grid', el);
    const dayAt = (x) => {
      const g = grid();
      const r = g.getBoundingClientRect();
      const N = +g.dataset.n;
      return { N, d: Math.max(0, Math.min(N - 0.001, ((x - r.left) / r.width) * N)) };
    };
    const free = (x) => {
      const { N, d } = dayAt(x);
      const a = Math.max(0, Math.min(N - 7, d - 3.5));
      const l = $('.lens', el);
      if (l) l.style.left = ((a / N) * 100).toFixed(3) + '%';
      return Math.round(a / 7);
    };
    el.addEventListener('pointerdown', (x) => {
      if (!x.target.closest('.grid') || x.target.closest('button, input, .hk-setup')) return;
      down = true;
      try {
        grid().setPointerCapture(x.pointerId);
      } catch (_) {
        /* a pointer that cannot be captured still drags */
      }
      if (o.onDay) o.onDay(Math.floor(dayAt(x.clientX).d));
      else {
        w = free(x.clientX);
        el.classList.add('dragging');
      }
    });
    el.addEventListener('pointermove', (x) => {
      if (!down) return;
      if (o.onDay) o.onDay(Math.floor(dayAt(x.clientX).d));
      else {
        $('.lens', el)?.classList.add('grab');
        w = free(x.clientX);
      }
    });
    ['pointerup', 'pointercancel'].forEach((n) =>
      el.addEventListener(n, () => {
        if (!down) return;
        down = false;
        if (o.onWeek) {
          $('.lens', el)?.classList.remove('grab');
          el.classList.remove('dragging');
          o.onWeek(w);
        }
      }),
    );
  }
  function moveLens(el, w, start) {
    const l = $('.lens', el);
    if (!l) return;
    const N = +$('.grid', el).dataset.n;
    l.style.left = (((w * 7) / N) * 100).toFixed(3) + '%';
    l.setAttribute('aria-valuenow', w);
    l.setAttribute('aria-valuetext', `Week of ${H.fmt(H.addDays(start, w * 7))}`);
  }
  const lensKeys = (el, get, set) =>
    el.addEventListener('keydown', (x) => {
      if (!x.target.classList.contains('lens')) return;
      const d = x.key === 'ArrowLeft' ? -1 : x.key === 'ArrowRight' ? 1 : 0;
      if (d) {
        x.preventDefault();
        set(get() + d);
      }
    });

  // ================= the week sheet: open a row, tick it, reword it, drag it, remove it =================
  // o: { edit, tick, addLabel, label(items) -> html, empty() -> html, openKey, onOpen(key), setDone(it, on), refresh(it),
  //      onRename(it, v), onMove(items), onAdd(title), onRemove(it), sortable }
  function mountStack(host, items, o) {
    const q = items.slice();
    let openIt = (o.openKey != null && q.find((it) => it.key === o.openKey)) || q.find((it) => !it.done) || null;
    if (!o.quiet) {
      host.classList.remove('swap');
      void host.offsetWidth;
      host.classList.add('swap');
    }
    const typedSel = '.extra input, .extra .pt-pick, .nin';
    const fieldKey = (f) => (f.closest('.row').dataset.k || '') + '|' + f.tagName + (f.id || f.className);
    const draw = () => {
      // text typed in an open row (the lesson, a half-typed new step) survives the redraw
      const typed = $$(typedSel, host).map((f) => [fieldKey(f), f.value]);
      host.innerHTML = V.sheetHtml({ items: q, labelHtml: o.label(q), openKey: openIt ? openIt.key : null, edit: o.edit, tick: o.tick, addLabel: o.addLabel || '', emptyHtml: o.empty() });
      typed.forEach(([k, v]) => {
        const f = v && $$(typedSel, host).find((n) => fieldKey(n) === k);
        if (f && f.matches('.pt-pick')) setSelect(f, v, { quiet: true });
        else if (f) f.value = v;
      });
      upgradeFaces(host);
    };
    const rows = () => $$('.row[data-i]', host);
    const pick = (it) => {
      openIt = it;
      if (o.onOpen) o.onOpen(it ? it.key : null);
    };
    function setOpen(it) {
      pick(it);
      rows().forEach((r) => {
        const on = q[+r.dataset.i] === it;
        r.classList.toggle('open', on);
        $('.rt', r).setAttribute('aria-expanded', String(on));
      });
    }
    function remove(row, it) {
      row.inert = true;
      row.style.height = row.offsetHeight + 'px';
      void row.offsetWidth;
      row.style.height = '0px';
      row.style.opacity = '0';
      setTimeout(() => o.onRemove(it), 260);
    }
    function move(from, to, focus) {
      if (to === from || to < 0 || to >= q.length) return;
      q.splice(to, 0, q.splice(from, 1)[0]);
      if (o.onMove) o.onMove(q);
      draw();
      if (focus) {
        const b = $(`.row[data-i="${to}"] ${focus}`, host);
        if (b) b.focus({ preventScroll: true });
      }
    }
    let drag = null;
    let dragged = false;
    host.onclick = (x) => {
      if (dragged) return;
      const b = x.target.closest('[data-act]');
      if (!b) return;
      const row = b.closest('.row');
      if (!row) return;
      const i = +row.dataset.i;
      const it = q[i];
      if (b.dataset.act === 'open') return setOpen(it === openIt ? null : it);
      if (b.dataset.act === 'remove') return remove(row, it);
      const on = !it.done;
      if (o.setDone) o.setDone(it, on);
      it.done = on;
      row.classList.toggle('done', on);
      b.setAttribute('aria-pressed', String(on));
      $('.hk-lab', host).innerHTML = o.label(q);
      if (on && it === openIt) setOpen(q.slice(i + 1).find((y) => !y.done) || null);
      if (o.refresh)
        setTimeout(() => {
          if (!host.isConnected || q[i] !== it || drag) return;
          const had = host.contains(doc.activeElement) && doc.activeElement.classList.contains('hk-tick');
          o.refresh(it);
          draw();
          if (had) {
            const t = $(`.row[data-i="${i}"] .hk-tick`, host);
            if (t) t.focus({ preventScroll: true });
          }
        }, 300);
    };
    host.onpointerdown = (x) => {
      if (x.button || !(o.onMove || o.sortable) || q.length < 2) return;
      const row = x.target.closest('.row[data-i]');
      if (!row || x.target.closest('.hk-tick, .tin, .fld, .p-button, .extra, input, select, textarea')) return;
      drag = { row, y0: x.clientY, id: x.pointerId, on: false };
    };
    host.onpointermove = (x) => {
      if (!drag || x.pointerId !== drag.id) return;
      let dy = x.clientY - drag.y0;
      if (!drag.on) {
        if (Math.abs(dy) < 6) return;
        drag.on = true;
        drag.all = rows();
        drag.from = drag.all.indexOf(drag.row);
        drag.to = drag.from;
        drag.rc = drag.all.map((r) => {
          const b = r.getBoundingClientRect();
          return { top: b.top, h: b.height };
        });
        try {
          host.setPointerCapture(drag.id);
        } catch (_) {
          /* a pointer that cannot be captured still drags */
        }
        drag.row.classList.add('lift');
        drag.row.parentNode.classList.add('sorting');
      }
      const rc = drag.rc;
      const me = rc[drag.from];
      const lastR = rc[rc.length - 1];
      dy = Math.max(rc[0].top - me.top, Math.min(lastR.top + lastR.h - me.top - me.h, dy));
      drag.row.style.transform = `translateY(${dy}px)`;
      const mid = me.top + me.h / 2 + dy;
      let to = drag.from;
      rc.forEach((r, j) => {
        const m = r.top + r.h / 2;
        if (j < drag.from && mid < m) to = Math.min(to, j);
        if (j > drag.from && mid > m) to = Math.max(to, j);
      });
      drag.to = to;
      drag.all.forEach((r, j) => {
        if (j !== drag.from) r.style.transform = j >= to && j < drag.from ? `translateY(${me.h}px)` : j > drag.from && j <= to ? `translateY(${-me.h}px)` : '';
      });
    };
    const drop = (x) => {
      if (!drag || (x && x.pointerId !== drag.id)) return;
      const d = drag;
      drag = null;
      if (!d.on) return;
      dragged = true;
      setTimeout(() => {
        dragged = false;
      }, 0);
      const me = d.rc[d.from];
      const t = d.rc[d.to];
      const off = d.to < d.from ? t.top - me.top : d.to > d.from ? t.top + t.h - me.top - me.h : 0;
      d.row.classList.add('drop');
      d.row.style.transform = `translateY(${off}px)`;
      setTimeout(() => {
        if (!host.isConnected) return;
        if (d.to === d.from) draw();
        else move(d.from, d.to);
      }, 190);
    };
    host.onpointerup = drop;
    host.onpointercancel = drop;
    host.onkeydown = (x) => {
      const el = x.target;
      if (x.altKey && (x.key === 'ArrowUp' || x.key === 'ArrowDown') && (o.onMove || o.sortable)) {
        const row = el.closest('.row[data-i]');
        if (!row || el.classList.contains('tin')) return;
        x.preventDefault();
        const i = +row.dataset.i;
        return move(i, i + (x.key === 'ArrowUp' ? -1 : 1), el.classList.contains('hk-tick') ? '.hk-tick' : '.rt');
      }
      if (el.classList.contains('nin')) {
        const title = V.cut(el.value, V.LIMITS.step).trim();
        if (x.key === 'Enter' && !x.isComposing && !el.disabled && title) {
          x.preventDefault();
          el.disabled = true; // one add at a time: the box wakes up when the source has answered
          Promise.resolve(o.onAdd(title)).then(() => {
            if (el.isConnected) {
              el.disabled = false;
              el.value = '';
            }
          });
        } else if (x.key === 'Escape') {
          el.value = '';
          el.blur();
        }
      } else if (el.classList.contains('tin')) {
        const row = el.closest('.row');
        if (x.key === 'Enter' || x.key === 'Escape') {
          x.preventDefault();
          el.blur();
        } else if (x.key === 'Backspace' && el.value === '' && o.onRemove) {
          x.preventDefault();
          remove(row, q[+row.dataset.i]);
        }
      }
    };
    host.oninput = (x) => {
      const el = x.target;
      if (!el.classList.contains('tin')) return;
      const row = el.closest('.row');
      const it = q[+row.dataset.i];
      const v = V.cut(el.value.replace(/\s*\n\s*/g, ' '), V.LIMITS.step);
      if (v !== el.value) el.value = v;
      if (!v.trim()) return;
      it.title = v.trim();
      o.onRename(it, it.title);
      $('.ti', row).textContent = it.title;
      $('.hk-tick', row).setAttribute('aria-label', 'Done: ' + it.title);
    };
    host.onfocusout = (x) => {
      const el = x.target;
      if (!el.classList || !el.classList.contains('tin')) return;
      const row = el.closest('.row');
      if (!row || row.inert) return;
      const it = q[+row.dataset.i];
      if (!el.value.trim()) el.value = it.title;
      else if (o.onRenamed) o.onRenamed(it);
    };
    draw();
  }

  // ---------- 1. Pipeline ----------
  const renderPipeline = () => {
    $('#hk-v-pipeline').innerHTML = V.renderPipeline(S.model);
    upgradeFaces($('#hk-v-pipeline'));
  };

  // ---------- 2. Event ----------
  let evRange = null;
  const redrawEvent = () => {
    rebuild();
    renderEvent(true);
    fitLabels($('#hk-v-event'));
  };
  function eventStack(quiet) {
    const e = evOf();
    const ev = e.ev;
    const now = S.week === thisWeek();
    const ph = S.stage ? e.phases.find((p) => p.id === S.stage) : null;
    const items = (ph ? V.phaseSteps(e, ph) : V.weekSteps(e, { week: S.week, thisWeek: thisWeek(), today: today(), kept: S.kept })).map((t) => V.eventItem(e, t, { range: evRange, canEdit: edit(), today: today() }));
    const wk = ph ? `in ${ph.name}` : now ? 'this week' : `week of ${H.fmt(S.week)}`;
    const cache = () => S.steps[ev.id];
    const stepOf = (it) => cache().find((t) => t.id === it.key);
    const dot = (id, done) => {
      const d = $(`#hk-v-event .dt[data-t="${CSS.escape(id)}"]`);
      if (d) d.classList.toggle('done', done);
    };
    const host = byId('hk-evsheet');
    mountStack(host, items, {
      quiet,
      edit: edit(),
      tick: edit(),
      addLabel: edit() ? 'New step' : '',
      openKey: S.openKey,
      onOpen: (k) => {
        S.openKey = k;
      },
      label: (list) => V.leftLabel(list, wk),
      empty: () => (ph ? `<h2 class="big">Nothing planned in ${esc(ph.name)}</h2>` : V.eventEmptyHtml(now, true)),
      setDone: (it, on) => {
        const t = stepOf(it);
        if (!t) return;
        if (on && it.step.state === 'over') S.kept.add(t.id);
        t.done = on;
        dot(t.id, on);
        send(source.setDone(ev.id, t.id, on));
        paintPhone();
      },
      refresh: (it) => {
        rebuild();
        const e2 = evOf();
        const t2 = e2.tasks.find((t) => t.id === it.key);
        if (t2) Object.assign(it, V.eventItem(e2, t2, { range: evRange, canEdit: edit(), today: today() }));
      },
      onRename: (it, v) => {
        const t = stepOf(it);
        if (t) t.title = v;
      },
      onRenamed: (it) => {
        const t = stepOf(it);
        if (t) send(source.rename(ev.id, t.id, t.title));
      },
      onMove: (order) => {
        const shown = order.map((it) => it.key);
        const set = new Set(shown);
        let k = 0;
        const cur = cache();
        const by = new Map(cur.map((t) => [t.id, t]));
        S.steps[ev.id] = cur.map((t) => (set.has(t.id) ? by.get(shown[k++]) : t));
        send(source.reorder(ev.id, S.steps[ev.id].map((t) => t.id)));
      },
      onAdd: async (title) => {
        const date = ph ? (today() >= ph.a && today() <= ph.b ? today() : ph.a) : now ? today() : S.week;
        let s;
        try {
          s = await source.addStep(ev.id, { title, date, role: 'Event owner' });
        } catch (err) {
          console.warn('Hackathons: a step was not added', err?.message || err);
          flash(SAVE_FAILED);
          return load(true);
        }
        cache().push(s);
        redrawEvent();
        const n = $('#hk-evfocus .nin');
        if (n) n.focus({ preventScroll: true });
      },
      onRemove: (it) => {
        const t = stepOf(it);
        if (!t) return;
        const at = cache().indexOf(t);
        cache().splice(at, 1);
        if (S.openKey === t.id) S.openKey = null;
        redrawEvent();
        send(source.removeStep(ev.id, t.id));
        flash('Removed. ' + it.title, () => {
          cache().splice(Math.min(at, cache().length), 0, t);
          S.openKey = t.id;
          send(source.restoreStep(ev.id, t, at));
          if (S.view === 'event' && S.eventId === ev.id) redrawEvent();
        });
      },
    });
  }
  function setWeek(w) {
    const max = evRange.weeks - 1;
    w = Math.max(0, Math.min(max, w));
    const mon = H.addDays(evRange.start, w * 7);
    if (S.stage) {
      S.stage = null;
      S.week = mon;
      S.openKey = null;
      renderEvent(true);
      fitLabels($('#hk-v-event'));
      return;
    }
    moveLens($('#hk-v-event'), w, evRange.start);
    if (mon === S.week) return;
    S.week = mon;
    eventStack();
    paintPhone();
  }
  /** the phone Event (hackathons.view.js phoneEventHtml), drawn again from the latest steps */
  function paintPhone() {
    const pe = byId('hk-pe');
    if (!pe || S.view !== 'event') return;
    rebuild();
    const t = doc.createElement('template');
    t.innerHTML = V.phoneEventHtml(S.model, evOf(), { week: S.week, all: S.peAll === S.week }, edit());
    pe.replaceWith(t.content.firstElementChild);
  }
  function renderEvent(quiet) {
    const e = evOf();
    evRange = V.eventRange(e.ev);
    let w = Math.round(H.daysBetween(evRange.start, S.week) / 7);
    w = Math.max(0, Math.min(evRange.weeks - 1, w));
    S.week = H.addDays(evRange.start, w * 7);
    const box = $('#hk-v-event');
    if (S.stage && !e.phases.some((p) => p.id === S.stage)) S.stage = null;
    box.innerHTML = V.renderEvent(S.model, e, { week: S.week, openKey: S.openKey, kept: S.kept, stage: S.stage, all: S.peAll === S.week }, edit());
    upgradeFaces(box);
    $('#hk-evsel').addEventListener('change', (x) => {
      S.eventId = x.target.value;
      S.stage = null;
      S.week = thisWeek();
      S.openKey = null;
      S.kept = new Set();
      renderEvent();
      fitLabels($('#hk-v-event'));
    });
    $('#hk-teambtn').addEventListener('click', (x) => openPop(x.currentTarget, V.teamPopHtml(e)));
    // the sheet was drawn by the view; mountStack takes it over (so it can be dragged and typed in)
    eventStack(quiet);
  }

  // ---------- 3. New event ----------
  const nEl = (id) => byId(id);
  function paintNew() {
    const d = S.draft;
    nEl('hk-fname').value = d.name;
    setSelect(nEl('hk-fcity'), d.city, { quiet: true });
    setSelect(nEl('hk-ftype'), d.type, { quiet: true });
    setSelect(nEl('hk-fsize'), d.size, { quiet: true });
    nEl('hk-dbtn').textContent = V.fmtY(d.d);
    $$('#hk-fmods .chip').forEach((b) => b.setAttribute('aria-pressed', String(d.modules.includes(b.dataset.m))));
    const p = V.newPlan(S.model, d);
    S.newStart = p.start;
    if (p.sig !== S.newSig || !$('#hk-nstrip [data-lane="new"]')) {
      S.newSig = p.sig;
      $('#hk-nstrip').innerHTML = p.strip;
    } else {
      // the same lanes: move the new plan's parts in place, so the bars glide
      const old = $('#hk-nstrip [data-lane="new"]');
      const t = doc.createElement('template');
      t.innerHTML = p.laneNew;
      const a = $$('[data-k]', t.content);
      const b = $$('[data-k]', old);
      if (a.length !== b.length || a.some((n, i) => n.dataset.k !== b[i].dataset.k)) old.replaceWith(t.content.firstElementChild);
      else
        a.forEach((n, i) => {
          b[i].style.cssText = n.style.cssText;
          b[i].className = n.className;
          b[i].innerHTML = n.innerHTML;
          b[i].setAttribute('aria-label', n.getAttribute('aria-label') || '');
          if (!n.hasAttribute('aria-label')) b[i].removeAttribute('aria-label');
        });
    }
    fitLabels($('#hk-nstrip'));
    nEl('hk-nsay').innerHTML = p.say;
    const btn = nEl('hk-create');
    if (btn) {
      btn.textContent = p.button;
      btn.classList.toggle('p-button-primary', p.ok);
    }
  }
  function renderNew() {
    const box = $('#hk-v-new');
    if (!box.dataset.built) {
      box.dataset.built = '1';
      S.draft = S.draft || V.newDraft(S.model);
      box.innerHTML = V.renderNew(S.model, S.draft, { canCreate: edit() });
      const read = () => {
        const d = S.draft;
        d.name = V.cut(nEl('hk-fname').value, V.LIMITS.name);
        d.city = V.cut(nEl('hk-fcity').value, V.LIMITS.name).trim() || d.city;
        d.owner = V.cut(nEl('hk-fowner').value, V.LIMITS.person).trim();
        d.onsite = V.cut(nEl('hk-fonsite').value, V.LIMITS.person).trim();
        d.size = nEl('hk-fsize').value;
        paintNew();
      };
      ['hk-fname', 'hk-fowner', 'hk-fonsite', 'hk-fcity', 'hk-fsize'].forEach((id) => nEl(id).addEventListener('input', read));
      // the day opens the kit calendar (never the browser's picker): from today up to the limit
      nEl('hk-dbtn').addEventListener('click', (x) => {
        const b = x.currentTarget;
        b.setAttribute('aria-expanded', 'true');
        openCalendar(b, {
          today: today(),
          start: S.draft.d,
          min: today(),
          max: V.maxNewDay(today()),
          label: 'Day of the event',
          onClose: () => b.setAttribute('aria-expanded', 'false'),
          onDone: ({ start }) => {
            // a day that is not a plain date, is before today or is past the limit is ignored: the last good day stays
            if (V.okIso(start) && start >= today() && start <= V.maxNewDay(today())) S.draft.d = start;
            paintNew();
          },
        });
      });
      nEl('hk-ftype').addEventListener('change', (x) => {
        const t = H.TYPES.find((y) => y.key === x.target.value);
        const cities = V.citiesOf(S.model).filter((c) => c !== 'Online');
        S.draft.type = t.key;
        S.draft.modules = [...t.modules];
        if (t.noVenue) S.draft.city = 'Online';
        else if (S.draft.city === 'Online') S.draft.city = cities[0] || 'Online';
        paintNew();
      });
      nEl('hk-fmods').addEventListener('click', (x) => {
        const b = x.target.closest('.chip');
        if (!b) return;
        const k = b.dataset.m;
        const d = S.draft;
        d.modules = d.modules.includes(k) ? d.modules.filter((m) => m !== k) : [...d.modules, k];
        paintNew();
      });
      nEl('hk-create')?.addEventListener('click', (x) =>
        flash(x.currentTarget.classList.contains('p-button-primary') ? 'Sample: the event would be created. Nothing is saved.' : 'Sample: this would be saved as a draft. Nothing is saved.'),
      );
      bindStrip(box, {
        onDay: (day) => {
          const d = H.addDays(S.newStart, day);
          S.draft.d = d < today() ? today() : d > V.maxNewDay(today()) ? V.maxNewDay(today()) : d;
          paintNew();
        },
      });
    }
    paintNew();
  }

  // ---------- 4. Weekly sync ----------
  let syncRange = null;
  function syncStack() {
    const mon = S.syncWeek;
    const now = mon === thisWeek();
    byId('hk-syncsub').textContent = V.syncSub(mon);
    const items = V.syncSheetHtml(S.model, mon, S.syncDone, null, true).items;
    mountStack(byId('hk-syfocus'), items, {
      sortable: true,
      tick: true,
      openKey: S.syncOpen,
      onOpen: (k) => {
        S.syncOpen = k;
      },
      setDone: (it, on) => {
        if (on) S.syncDone.add(it.key);
        else S.syncDone.delete(it.key);
      },
      label: (list) => V.syncLabel(list.filter((it) => !it.done).length, now, mon),
      empty: () => `<h2 class="big">That is the sync</h2><p class="why">Everything for the week has been talked through.</p><div class="acts">${now ? '' : '<button type="button" class="p-button" data-wk="0">Back to this week</button>'}</div>`,
    });
  }
  function setSyncWeek(w) {
    w = Math.max(0, Math.min(syncRange.weeks - 1, w));
    const mon = H.addDays(syncRange.start, w * 7);
    moveLens($('#hk-v-sync'), w, syncRange.start);
    if (mon === S.syncWeek) return;
    S.syncWeek = mon;
    S.syncDone = new Set();
    S.syncOpen = null;
    syncStack();
  }
  function renderSync() {
    syncRange = V.allRange(S.model);
    const w = Math.max(0, Math.min(syncRange.weeks - 1, H.daysBetween(syncRange.start, S.syncWeek) / 7));
    S.syncWeek = H.addDays(syncRange.start, w * 7);
    const box = $('#hk-v-sync');
    box.innerHTML = V.renderSync(S.model, { syncWeek: S.syncWeek, syncDone: S.syncDone }, true);
    syncStack();
  }

  // ================= the timeline the owner sets: phases, gates, the event day (mockups/m5-hackathon, PLAN-R3.md) =================
  // A drag moves a phase or one of its ends by whole days; a phase never runs into the next; moving a whole phase
  // carries its steps, changing its length does not. Every change says what it did, with Undo.
  const evNow = () => S.events.find((x) => x.id === S.eventId);
  const phasesNow = () => evOf().phases.map((p) => ({ ...p }));
  const gatesNow = () => T.gatesOfEv(evNow());
  /** keep the phases on the event (the first change turns the usual phases into the event's own), redraw, send */
  function savePhases(phases) {
    const ev = evNow();
    ev.phases = T.cleanPhases(phases);
    send(source.setPhases(ev.id, ev.phases));
  }
  function saveGates(gates) {
    const ev = evNow();
    ev.gates = T.gatesToStore(gates);
    send(source.setGates(ev.id, ev.gates));
  }
  /** the steps of this event moved by a whole-phase move (the source is told in one call) */
  function carrySteps(phase, by) {
    const ev = evNow();
    const before = S.steps[ev.id].map((t) => ({ ...t }));
    const moved = T.stepsInside(before, phase);
    if (!moved.length || !by) return { before, n: 0 };
    S.steps[ev.id] = T.followSteps(before, phase, by);
    send(source.moveSteps(ev.id, S.steps[ev.id].filter((t) => moved.includes(t.id)).map((t) => ({ id: t.id, date: t.date, ...(t.end ? { end: t.end } : {}) }))));
    return { before, n: moved.length };
  }
  const restore = (ev, phases, gates, steps, d) => {
    ev.phases = phases;
    if (gates) ev.gates = gates;
    if (d) ev.d = d;
    send(source.setPhases(ev.id, phases));
    if (gates) send(source.setGates(ev.id, gates));
    if (d) send(source.setEventDay(ev.id, d));
    if (steps) {
      const now = new Map(S.steps[ev.id].map((t) => [t.id, t]));
      const back = steps.filter((t) => now.has(t.id) && (now.get(t.id).date !== t.date || now.get(t.id).end !== t.end));
      S.steps[ev.id] = steps.map((t) => ({ ...(now.get(t.id) || t), date: t.date, ...(t.end ? { end: t.end } : {}) }));
      if (back.length) send(source.moveSteps(ev.id, back.map((t) => ({ id: t.id, date: t.date, ...(t.end ? { end: t.end } : {}) }))));
    }
    if (S.view === 'event' && S.eventId === ev.id) redrawEvent();
  };
  const days = (n) => `${n} ${Math.abs(n) === 1 ? 'day' : 'days'}`;
  function commitMove(id, by) {
    const ev = evNow();
    const old = phasesNow();
    const res = T.movePhase(old, id, by);
    if (!res.by) return redrawEvent();
    const ph = old.find((p) => p.id === id);
    const { before, n } = carrySteps(ph, res.by);
    savePhases(res.phases);
    redrawEvent();
    flash(`Moved ${ph.name} by ${days(Math.abs(res.by))}.${n ? ` Its ${n === 1 ? 'step' : `${n} steps`} moved too.` : ''}`, () => restore(ev, old, null, before));
  }
  function commitResize(id, edge, by) {
    const ev = evNow();
    const old = phasesNow();
    const res = T.resizePhase(old, id, edge, by);
    if (!res.by) return redrawEvent();
    savePhases(res.phases);
    redrawEvent();
    const p = res.phases.find((x) => x.id === id);
    flash(`${p.name} now runs ${H.fmt(p.a)} to ${H.fmt(p.b)}`, () => restore(ev, old));
  }
  function setPhaseDates(id, anchor) {
    const ph = phasesNow().find((p) => p.id === id);
    if (!ph) return;
    openDatePicker(anchor, {
      start: ph.a,
      end: ph.b > ph.a ? ph.b : null,
      today: today(),
      range: true,
      onDone: ({ start, end }) => {
        const ev = evNow();
        const old = phasesNow();
        const next = T.setPhaseDays(old, id, start, end || start);
        if (!next) return flash('Those days run into another phase. Pick days that are free.');
        savePhases(next);
        redrawEvent();
        flash(`${ph.name} now runs ${H.fmt(start)} to ${H.fmt(end || start)}`, () => restore(ev, old));
      },
    });
  }
  function renamePhase(id) {
    const bar = $(`#hk-v-event .ph[data-phase="${CSS.escape(id)}"]`);
    if (!bar) return;
    const ph = phasesNow().find((p) => p.id === id);
    const r = bar.getBoundingClientRect();
    const box = bar.closest('.grid').getBoundingClientRect();
    const inp = doc.createElement('input');
    inp.className = 'ph-in';
    inp.maxLength = T.NAME_MAX;
    inp.value = ph.name;
    inp.setAttribute('aria-label', 'Phase name');
    inp.autocomplete = 'off';
    inp.style.left = r.left - box.left + 'px';
    inp.style.top = r.top - box.top + 'px';
    inp.style.width = Math.max(120, r.width) + 'px';
    bar.closest('.grid').append(inp);
    inp.focus();
    inp.select();
    let done = false;
    const finish = (save) => {
      if (done) return;
      done = true;
      const v = T.cleanName(inp.value);
      inp.remove();
      if (!save || !v || v === ph.name) return redrawEvent();
      const ev = evNow();
      const old = phasesNow();
      savePhases(T.renamePhase(old, id, v));
      redrawEvent();
      flash(`Renamed to ${v}`, () => restore(ev, old));
    };
    inp.addEventListener('keydown', (x) => {
      if (x.key === 'Enter' && !x.isComposing) {
        x.preventDefault();
        finish(true);
      } else if (x.key === 'Escape') {
        x.preventDefault();
        x.stopPropagation();
        finish(false);
      }
    });
    inp.addEventListener('blur', () => finish(true));
  }
  function removePhase(id) {
    const ev = evNow();
    const old = phasesNow();
    const ph = old.find((p) => p.id === id);
    if (S.stage === id) S.stage = null;
    savePhases(T.removePhase(old, id));
    redrawEvent();
    flash(`Removed ${ph.name}. Its steps stay on their days.`, () => restore(ev, old));
  }
  function addPhaseAt(day) {
    const ev = evNow();
    const old = phasesNow();
    const res = T.addPhase(old, { day: day || (old.length ? null : today()) });
    if (!res) return flash('That day is already inside a phase.');
    savePhases(res.phases);
    redrawEvent();
    flash('Added a phase. Type its name.', () => restore(ev, old));
    renamePhase(res.id);
  }
  function useUsual() {
    const ev = evNow();
    const old = phasesNow();
    savePhases(T.usualPhases(ev));
    redrawEvent();
    flash('Added the usual phases. Drag any of them to change it.', () => restore(ev, old));
  }
  function setEventDay(anchor) {
    const ev = evNow();
    if (ev.dFrom === 'luma') return void flash('This day comes from Luma. Change it there.');
    openDatePicker(anchor, {
      start: ev.d,
      today: today(),
      range: false,
      onDone: ({ start }) => {
        if (!start || start === ev.d) return;
        const oldP = phasesNow();
        const oldG = T.gatesToStore(gatesNow());
        const oldD = ev.d;
        ev.phases = oldP; // the phases and gates stay where they are when the day moves
        ev.gates = oldG;
        ev.d = start;
        send(source.setEventDay(ev.id, start));
        redrawEvent();
        flash(`The event day is now ${H.fmt(start)}`, () => restore(ev, oldP, oldG, null, oldD));
      },
    });
  }
  function moveGateTo(key, date) {
    const ev = evNow();
    const old = gatesNow();
    const g = old.find((x) => x.key === key);
    if (!g || g.date === date) return redrawEvent();
    const oldStore = T.gatesToStore(old);
    saveGates(T.moveGate(old, key, date));
    redrawEvent();
    flash(`${g.name} gate moved to ${H.fmt(date)}`, () => restore(ev, phasesNow(), oldStore));
  }
  function setGateDate(key, anchor) {
    const g = gatesNow().find((x) => x.key === key);
    if (!g) return;
    openDatePicker(anchor, { start: g.date, today: today(), range: false, onDone: ({ start }) => moveGateTo(key, start) });
  }
  function removeGate(key) {
    const ev = evNow();
    const old = gatesNow();
    const g = old.find((x) => x.key === key);
    saveGates(T.removeGate(old, key));
    redrawEvent();
    flash(`Removed the ${g.name} gate`, () => restore(ev, phasesNow(), T.gatesToStore(old)));
  }
  function addGateAt(day) {
    const ev = evNow();
    const old = gatesNow();
    saveGates(T.addGate(old, day));
    redrawEvent();
    flash(`Added a check on ${H.fmt(day)}`, () => restore(ev, phasesNow(), T.gatesToStore(old)));
  }

  // ---------- a step: who does it (several people), and its day (start, an end, a time) ----------
  const stepNow = (sid) => S.steps[S.eventId].find((t) => t.id === sid);
  function assign(sid, anchor) {
    const ev = evNow();
    const t = stepNow(sid);
    if (!t) return;
    const team = V.teamOf(ev);
    const cur = V.whoOf(ev, t);
    // anyone named on the step who is not on the team is still shown, so nobody silently drops off
    cur.filter((n) => !team.some((p) => p.id === n)).forEach((n) => team.push({ id: n, name: n, short: n, role: '' }));
    openPeoplePicker(anchor, {
      team,
      selected: cur,
      onChange: (ids) => {
        const who = ids.filter((n) => team.some((p) => p.id === n));
        t.who = who;
        send(source.setWho(ev.id, t.id, who));
        const pill = $(`#hk-v-event [data-people="${CSS.escape(t.id)}"]`);
        if (pill) {
          rebuild();
          const e = evOf();
          const t2 = e.tasks.find((x) => x.id === t.id);
          const tmp = doc.createElement('template');
          tmp.innerHTML = V.stepSideHtml(e, t2, { late: t2.state === 'over' });
          const fresh = tmp.content.querySelector('.pt-pill');
          pill.replaceWith(fresh);
          upgradeFaces(fresh.parentElement);
        }
      },
    });
  }
  function changeWhen(sid, anchor) {
    const ev = evNow();
    const t = stepNow(sid);
    if (!t) return;
    openDatePicker(anchor, {
      start: t.date,
      end: t.end || null,
      time: t.at || '',
      today: today(),
      range: true,
      onDone: ({ start, end, time }) => {
        const was = { date: t.date, end: t.end, at: t.at };
        t.date = start;
        if (end && end > start) t.end = end;
        else delete t.end;
        if (time) t.at = time;
        else delete t.at;
        if (was.date === t.date && was.end === t.end && (was.at || '') === (t.at || '')) return;
        send(source.setWhen(ev.id, t.id, { date: t.date, end: t.end || null, at: t.at || '' }));
        S.openKey = t.id;
        if (t.date < S.week || t.date > H.addDays(S.week, 6)) S.kept.add(t.id);
        redrawEvent();
        flash(`Set to ${H.fmt(t.date)}${t.end ? ` to ${H.fmt(t.end)}` : ''}${t.at ? `, ${t.at}` : ''}. ${t.title}`, () => {
          t.date = was.date;
          if (was.end) t.end = was.end;
          else delete t.end;
          if (was.at) t.at = was.at;
          else delete t.at;
          send(source.setWhen(ev.id, t.id, { date: t.date, end: t.end || null, at: t.at || '' }));
          redrawEvent();
        });
      },
    });
  }

  // ---------- the pointer on a phase or a gate: drag by whole days; a press that does not move is a click ----------
  let drag = null;
  let justDragged = false;
  let phaseClickT = null;
  const tipEl = doc.createElement('div');
  tipEl.className = 'hk-tip';
  tipEl.hidden = true;
  doc.body.append(tipEl);
  const tip = (x, y, text) => {
    tipEl.textContent = text;
    tipEl.hidden = false;
    tipEl.style.left = x + 'px';
    tipEl.style.top = y - 36 + 'px';
  };
  function wireTimeline(box) {
    box.addEventListener('pointerdown', (x) => {
      if (!edit() || x.button) return;
      const bar = x.target.closest('.ph.ed');
      const gate = x.target.closest('.gates .hk-gate.ed');
      if (!bar && !gate) return;
      const grid = (bar || gate).closest('.grid');
      const N = +grid.dataset.n;
      drag = { el: bar || gate, kind: bar ? (x.target.closest('[data-edge]') ? 'edge' : 'move') : 'gate', edge: x.target.closest('[data-edge]')?.dataset.edge || '', x0: x.clientX, W: grid.getBoundingClientRect().width, N, by: 0, on: false, id: x.pointerId, key: bar ? bar.dataset.phase : gate.dataset.gate };
      try {
        drag.el.setPointerCapture(x.pointerId);
      } catch (_) {
        /* a pointer that cannot be captured still drags */
      }
    });
    box.addEventListener('pointermove', (x) => {
      if (!drag || x.pointerId !== drag.id) return;
      const dx = x.clientX - drag.x0;
      if (!drag.on && Math.abs(dx) < 4) return;
      drag.on = true;
      const want = Math.round((dx / drag.W) * drag.N);
      const pct = (n) => ((n / drag.N) * 100).toFixed(3) + '%';
      const range = V.eventRange(evNow());
      if (drag.kind === 'gate') {
        const g = gatesNow().find((y) => y.key === drag.key);
        const date = H.addDays(g.date, want);
        const i = H.daysBetween(range.start, date);
        if (i < 0 || i >= drag.N) return;
        drag.by = want;
        drag.el.style.left = pct(i + 0.5);
        drag.el.classList.add('drag');
        tip(x.clientX, drag.el.getBoundingClientRect().top, `${g.name} gate, ${H.fmt(date)}`);
        return;
      }
      const old = phasesNow();
      const res = drag.kind === 'move' ? T.movePhase(old, drag.key, want) : T.resizePhase(old, drag.key, drag.edge, want);
      drag.by = res.by;
      const p = res.phases.find((y) => y.id === drag.key);
      const i0 = H.daysBetween(range.start, p.a);
      const i1 = H.daysBetween(range.start, p.b) + 1;
      drag.el.style.left = pct(Math.max(0, i0));
      drag.el.style.width = pct(Math.max(1, i1 - Math.max(0, i0)));
      drag.el.classList.add('drag');
      tip(x.clientX, drag.el.getBoundingClientRect().top, `${p.name}, ${H.fmt(p.a)} to ${H.fmt(p.b)}`);
    });
    const end = (x) => {
      if (!drag || (x && x.pointerId !== drag.id)) return;
      const d = drag;
      drag = null;
      tipEl.hidden = true;
      if (!d.on) return;
      justDragged = true;
      setTimeout(() => {
        justDragged = false;
      }, 0);
      if (d.kind === 'gate') {
        const g = gatesNow().find((y) => y.key === d.key);
        return moveGateTo(d.key, H.addDays(g.date, d.by));
      }
      if (d.kind === 'move') commitMove(d.key, d.by);
      else commitResize(d.key, d.edge, d.by);
    };
    box.addEventListener('pointerup', end);
    box.addEventListener('pointercancel', end);

    // clicks: a phase shows its own span; the dates, the day, the people and the date of a step open their pickers
    box.addEventListener(
      'click',
      (x) => {
        if (justDragged) {
          x.stopPropagation();
          x.preventDefault();
          return;
        }
        const t = x.target;
        const b = t.closest('button');
        if (!b || !box.contains(b)) return;
        if (b.dataset.phase) {
          // a single click shows the phase; it waits a moment so a double click (rename) is not also a click
          const id = b.dataset.phase;
          clearTimeout(phaseClickT);
          if (x.detail > 1) return;
          phaseClickT = setTimeout(() => {
            S.stage = S.stage === id ? null : id;
            S.openKey = null;
            redrawEvent();
          }, x.detail === 0 ? 0 : 240);
          return;
        }
        if (!edit()) return;
        if (b.dataset.phdates) return setPhaseDates(b.dataset.phdates, b);
        if (b.dataset.addphase) return addPhaseAt(null);
        if (b.dataset.usual) return useUsual();
        if (b.dataset.evday) return setEventDay(b);
        if (b.dataset.people) return assign(b.dataset.people, b);
        if (b.dataset.when) return changeWhen(b.dataset.when, b);
      },
      true,
    );
    box.addEventListener('dblclick', (x) => {
      const bar = x.target.closest('.ph.ed');
      clearTimeout(phaseClickT);
      if (bar && edit()) renamePhase(bar.dataset.phase);
    });
    box.addEventListener('keydown', (x) => {
      const bar = x.target.closest?.('.ph.ed');
      if (!bar || !edit() || !(x.key === 'ArrowLeft' || x.key === 'ArrowRight')) return;
      x.preventDefault();
      const by = x.key === 'ArrowLeft' ? -1 : 1;
      const id = bar.dataset.phase;
      if (x.shiftKey) commitResize(id, 'b', by);
      else commitMove(id, by);
      $(`#hk-v-event .ph[data-phase="${CSS.escape(id)}"]`)?.focus({ preventScroll: true });
    });

    // right click: the menus (actions on the thing itself and here, never rows of buttons)
    const dayAt = (cx) => {
      const g = $('#hk-v-event .grid');
      const r = g.getBoundingClientRect();
      const range = V.eventRange(evNow());
      const i = Math.max(0, Math.min(+g.dataset.n - 1, Math.floor(((cx - r.left) / r.width) * +g.dataset.n)));
      return H.addDays(range.start, i);
    };
    let lastX = 0;
    box.addEventListener('contextmenu', (x) => (lastX = x.clientX), true);
    const planItems = (el) => {
      if (!edit()) return [];
      if (el.matches('[data-ctx="step"]')) {
        const t = stepNow(el.dataset.k);
        if (!t) return [];
        return [{ key: 'done', label: t.done ? 'Mark not done' : 'Mark done' }, '-', { key: 'assign', label: 'Assign people...' }, { key: 'when', label: 'Change date...' }, '-', { key: 'rm', label: 'Remove', danger: true }];
      }
      if (el.matches('.ph')) return [{ key: 'show', label: 'Show its steps' }, { key: 'rename', label: 'Rename' }, { key: 'dates', label: 'Change dates...' }, '-', { key: 'rmph', label: 'Remove', danger: true }];
      if (el.matches('.hk-gate')) return [{ key: 'gdate', label: 'Change date...' }, '-', { key: 'rmg', label: 'Remove', danger: true }];
      const day = dayAt(lastX);
      return [{ key: 'addph', label: `Add a phase on ${H.fmt(day)}`, disabled: !!T.phaseOn(evOf().phases, day) }, { key: 'addg', label: `Add a check on ${H.fmt(day)}` }];
    };
    const planPick = (k, el) => {
      if (k === 'done' || k === 'assign' || k === 'when' || k === 'rm') {
        const row = $(`#hk-evsheet .row[data-k="${CSS.escape(el.dataset.k)}"]`);
        if (!row) return;
        if (k === 'done') return $('.hk-tick', row)?.click();
        if (k === 'assign') return assign(el.dataset.k, $('.pt-pill', row));
        if (k === 'when') return changeWhen(el.dataset.k, $('.hk-when', row));
        return $('[data-act="remove"]', row)?.click();
      }
      if (k === 'show') {
        S.stage = el.dataset.phase;
        return redrawEvent();
      }
      if (k === 'rename') return renamePhase(el.dataset.phase);
      if (k === 'dates') return setPhaseDates(el.dataset.phase, $(`#hk-v-event [data-phdates="${CSS.escape(el.dataset.phase)}"]`) || el);
      if (k === 'rmph') return removePhase(el.dataset.phase);
      if (k === 'gdate') return setGateDate(el.dataset.gate, el);
      if (k === 'rmg') return removeGate(el.dataset.gate);
      const day = dayAt(lastX);
      if (k === 'addph') return addPhaseAt(day);
      if (k === 'addg') return addGateAt(day);
    };
    bindMenu(box, '[data-ctx="step"], .ph, .gates .hk-gate, .hk-strip.own .grid', planItems, planPick, { doc });
    // on a phone a swipe left on a step shows its first actions (Mark done, Assign people); the long press, the whole menu
    bindSwipe(box, '[data-ctx="step"]', planItems, planPick, { doc });
  }

  // ---------- the Event on a phone (PHONE-PLAN.md section 12): sheets, Done, the swipe right, the week ----------
  const peRow = (sid) => byId('hk-pe')?.querySelector(`[data-pk="${CSS.escape(sid)}"]`) || null;
  function switchEvent(id) {
    if (!S.model.items.some((x) => x.ev.id === id)) return;
    S.eventId = id;
    S.stage = null;
    S.week = thisWeek();
    S.openKey = null;
    S.kept = new Set();
    renderEvent();
    fitLabels($('#hk-v-event'));
  }
  function phoneDone(sid) {
    const ev = evNow();
    const t = stepNow(sid);
    const el = peRow(sid);
    if (!t || t.done || el?.classList.contains('out')) return;
    const finish = () => {
      t.done = true;
      if (t.date < today()) S.kept.add(t.id);
      send(source.setDone(ev.id, t.id, true));
      redrawEvent();
      flash('Done. ' + t.title, () => {
        t.done = false;
        send(source.setDone(ev.id, t.id, false));
        if (S.view === 'event' && S.eventId === ev.id) redrawEvent();
      });
    };
    const still = win.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (el && !still) {
      el.classList.add('out');
      setTimeout(finish, 220);
    } else finish();
  }
  function phoneRemove(sid) {
    const ev = evNow();
    const t = stepNow(sid);
    if (!t) return;
    const at = S.steps[ev.id].indexOf(t);
    S.steps[ev.id].splice(at, 1);
    redrawEvent();
    send(source.removeStep(ev.id, t.id));
    flash('Removed. ' + t.title, () => {
      const list = S.steps[ev.id];
      list.splice(Math.min(at, list.length), 0, t);
      send(source.restoreStep(ev.id, t, at));
      if (S.view === 'event' && S.eventId === ev.id) redrawEvent();
    });
  }
  async function phoneAdd(title) {
    const ev = evNow();
    const date = S.week === thisWeek() ? today() : S.week;
    let s;
    try {
      s = await source.addStep(ev.id, { title, date, role: 'Event owner' });
    } catch (err) {
      console.warn('Hackathons: a step was not added', err?.message || err);
      flash(SAVE_FAILED);
      return load(true);
    }
    S.steps[ev.id].push(s);
    redrawEvent();
    flash('Added. ' + s.title);
  }
  /** one action on a step, from its sheet or its long press menu */
  function phoneAct(k, sid) {
    closeSheet();
    const t = stepNow(sid);
    if (!t || !edit()) return;
    const at = peRow(sid) || byId('hk-pe');
    if (k === 'done') {
      if (t.done) {
        t.done = false;
        send(source.setDone(evNow().id, t.id, false));
        return redrawEvent();
      }
      return phoneDone(sid);
    }
    if (k === 'assign') return assign(sid, at);
    if (k === 'when') return changeWhen(sid, at);
    if (k === 'rm') return phoneRemove(sid);
  }
  function openStep(sid, back) {
    rebuild();
    const e = evOf();
    const t = e.tasks.find((x) => x.id === sid);
    if (!t) return;
    const sh = openSheet({ title: t.title, html: V.phoneStepSheetHtml(e, t, edit()), back, doc, win });
    sh.el.addEventListener('click', (x) => {
      const b = x.target.closest('[data-pact]');
      if (b) phoneAct(b.dataset.pact, sid);
    });
  }
  function wirePhone(box) {
    box.addEventListener('click', (x) => {
      const t = x.target instanceof Element ? x.target : null;
      if (!t || !t.closest('#hk-pe')) return;
      const b = t.closest('button');
      if (!b) return;
      const e = evOf();
      if (b.dataset.pe === 'event') {
        const sh = openSheet({ title: 'Events', html: V.phoneEventSheetHtml(S.model, e), back: b, doc, win });
        sh.el.addEventListener('click', (y) => {
          const r = y.target.closest('[data-pev]');
          if (!r) return;
          closeSheet();
          if (r.dataset.pev !== S.eventId) switchEvent(r.dataset.pev);
        });
        return;
      }
      if (b.dataset.pe === 'plan') return openSheet({ title: 'The plan', html: V.phonePlanSheetHtml(e, today(), edit()), back: b, doc, win });
      if (b.dataset.pewk) return setWeek(Math.round(H.daysBetween(evRange.start, S.week) / 7) + Number(b.dataset.pewk));
      if (b.dataset.pdone) return phoneDone(b.dataset.pdone);
      if (b.dataset.pmore) {
        S.peAll = S.week;
        return paintPhone();
      }
      if (b.dataset.pstep) return openStep(b.dataset.pstep, b);
      if (b.dataset.pnew && edit()) {
        const sh = openSheet({ title: 'New step', html: V.phoneNewStepHtml(), back: b, detent: 'large', doc, win });
        const f = sh.el.querySelector('[data-pnewf]');
        f.addEventListener('submit', (y) => {
          y.preventDefault();
          const v = V.cut(f.querySelector('input').value, V.LIMITS.step).trim();
          if (!v) return;
          closeSheet();
          phoneAdd(v);
        });
      }
    });
    // long press (and right click): the step's whole menu, Remove last in red
    bindMenu(
      box,
      '#hk-pe [data-pk]',
      (el) => {
        const t = edit() && stepNow(el.dataset.pk);
        return t ? [{ key: 'done', label: 'Mark done' }, '-', { key: 'assign', label: 'Assign people...' }, { key: 'when', label: 'Change date...' }, '-', { key: 'rm', label: 'Remove', danger: true }] : [];
      },
      (k, el) => phoneAct(k, el.dataset.pk),
      { doc },
    );
    // swipe right: done, with Undo (the same as the Done button and the menu's first line)
    bindSwipeRight(box, '#hk-pe [data-pk]', (row) => edit() && phoneDone(row.dataset.pk));
    // a sideways swipe on the week label: the week before or after
    let wx = null;
    box.addEventListener('pointerdown', (x) => {
      wx = x.target.closest?.('[data-pe-wk]') ? x.clientX : null;
    });
    box.addEventListener('pointerup', (x) => {
      if (wx === null) return;
      const dx = x.clientX - wx;
      wx = null;
      if (Math.abs(dx) >= 40 && evRange) setWeek(Math.round(H.daysBetween(evRange.start, S.week) / 7) + (dx < 0 ? 1 : -1));
    });
  }

  // ---------- switching view ----------
  function show(v) {
    S.view = v;
    $$('.hk-seg [data-v]', doc).forEach((b) => b.setAttribute('aria-selected', String(b.dataset.v === v)));
    // the Event view has Done as its one crimson thing, so no plus there (PHONE-PLAN section 12)
    $$('.hk-fab', doc).forEach((b) => { b.hidden = v === 'new' || v === 'event'; });
    $$('.hk-view').forEach((s) => {
      s.hidden = s.id !== 'hk-v-' + v;
    });
    closePop();
    flashEl.hidden = true;
    ({ pipeline: renderPipeline, event: renderEvent, new: renderNew, sync: renderSync })[v]();
    fitLabels($('#hk-v-' + v));
    const content = byId('v2-content');
    if (content) content.scrollTop = 0;
  }

  // ---------- the taps ----------
  const onGlobalClick = (x) => {
    const t = x.target instanceof Element ? x.target : null;
    if (!t) return;
    const seg = t.closest('.hk-seg [data-v]');
    if (seg) return show(seg.dataset.v);
    if (t.closest('.hk-fab')) return show('new');
    if (!root.isConnected) return;
    // a gate diamond on a lane shows what it needs; the rest of the lane opens the event
    const open = t.closest('.lane [data-gate]') ? null : t.closest('[data-open]');
    if (open && root.contains(open)) {
      S.eventId = open.dataset.open;
      S.stage = null;
      S.week = thisWeek();
      S.openKey = null;
      S.kept = new Set();
      return show('event');
    }
    const gd = t.closest('[data-gdate]');
    if (gd) {
      closePop();
      const gb = $(`#hk-v-event .gates [data-gate="${CSS.escape(gd.dataset.gdate)}"]`);
      return gb && setGateDate(gd.dataset.gdate, gb);
    }
    // a gate in the event's gate row, or a diamond on a pipeline lane (it names its event)
    const g = t.closest('.gates [data-gate], .lane [data-gate][data-ev]');
    if (g && root.contains(g)) return openPop(g, V.gatePopHtml(V.byId(S.model, g.dataset.ev), g.dataset.gate) + (edit() && S.view === 'event' ? `<p class="pq"><button type="button" class="hk-plain hk-gd" data-gdate="${esc(g.dataset.gate)}">Change date</button></p>` : ''));
    if (!t.closest('.hk-pop') && !t.closest('#hk-teambtn')) closePop();
  };
  doc.addEventListener('click', onGlobalClick);
  // the phone's Week before and Week after (hackathons.view.js weekStepsHtml): the same move as the strips' week marker
  root.addEventListener('click', (x) => {
    const b = x.target.closest?.('[data-wkstep]');
    if (b && evRange) setWeek(Math.round(H.daysBetween(evRange.start, S.week) / 7) + Number(b.dataset.wkstep));
    const c = x.target.closest?.('[data-syncstep]');
    if (c && syncRange) setSyncWeek(Math.round(H.daysBetween(syncRange.start, S.syncWeek) / 7) + Number(c.dataset.syncstep));
  });
  // right click on the pipeline (owner rule 9): open the event, or see what a check needs. The event view has its own menu.
  bindMenu(
    root,
    '[data-ctx="event"], [data-ctx="gate"]',
    (el) => {
      if (el.closest('#hk-v-event')) return [];
      return el.matches('[data-ctx="gate"]') ? [{ key: 'see', label: 'See what it needs' }, { key: 'open', label: 'Open event' }] : [{ key: 'open', label: 'Open event' }];
    },
    (k, el) => {
      if (k === 'see') return el.click();
      const id = el.dataset.open || el.dataset.ev;
      const opener = id && root.querySelector(`[data-open="${CSS.escape(id)}"]`);
      return (opener || el).click();
    },
  );
  doc.addEventListener('keydown', (x) => {
    if (x.key === 'Escape') closePop();
    if (x.key === 'Escape' && S.stage && S.view === 'event' && !x.target.closest?.('input, textarea, [contenteditable], .pt-pop, .pt-menu')) {
      S.stage = null;
      redrawEvent();
    }
  });
  win.addEventListener('resize', () => {
    if (S.model && root.querySelector('.hk-view:not([hidden])')) fitLabels($('.hk-view:not([hidden])'));
    closePop();
  });
  doc.querySelector('.ax-content')?.addEventListener('scroll', closePop, { passive: true });

  // ---------- the whole page ----------
  let wired = false;
  function wire() {
    if (wired) return;
    wired = true;
    const ev = $('#hk-v-event');
    wireTimeline(ev);
    wirePhone(ev);
    bindStrip(ev, { onWeek: setWeek });
    lensKeys(ev, () => H.daysBetween(evRange.start, S.week) / 7, setWeek);
    ev.addEventListener('click', (x) => {
      const b = x.target.closest('[data-wk]');
      if (b) setWeek(H.daysBetween(evRange.start, thisWeek()) / 7 + +b.dataset.wk);
    });
    const sy = $('#hk-v-sync');
    bindStrip(sy, { onWeek: setSyncWeek });
    lensKeys(sy, () => H.daysBetween(syncRange.start, S.syncWeek) / 7, setSyncWeek);
    sy.addEventListener('click', (x) => {
      const b = x.target.closest('[data-wk]');
      if (b) setSyncWeek(H.daysBetween(syncRange.start, thisWeek()) / 7);
    });
  }

  async function load(again = false) {
    try {
      if (!again) root.innerHTML = V.renderLoading();
      S.today = source.today();
      S.events = await source.events();
      // the event day comes from Luma when Luma has the event (SYSTEM-MAP gap 2); a Luma that does not answer changes nothing
      const luma = source.luma ? await source.luma().catch(() => []) : [];
      if (Array.isArray(S.events)) S.events = T.withLuma(S.events, luma);
      if (!Array.isArray(S.events) || !S.events.length) {
        setBar(false);
        root.innerHTML = V.renderEmptyLive();
        return;
      }
      S.steps = Object.create(null);
      await Promise.all(S.events.map(async (ev) => (S.steps[ev.id] = await source.steps(ev.id))));
      rebuild();
      if (!S.model.items.some((e) => e.ev.id === S.eventId)) S.eventId = V.firstEventId(S.model);
      if (!S.week) S.week = thisWeek();
      if (!S.syncWeek) S.syncWeek = thisWeek();
      root.innerHTML = V.VIEWS.map(([k]) => `<section class="hk-view" id="hk-v-${k}" ${k === S.view ? '' : 'hidden'}></section>`).join('');
      wired = false;
      setBar(true);
      wire();
      show(S.view);
      doc.fonts?.ready?.then(() => fitLabels($('.hk-view:not([hidden])')));
    } catch (e) {
      console.warn('Hackathons could not load', e?.code || e?.message || e);
      setBar(false);
      root.innerHTML = V.renderMessage(MESSAGES.load, true);
    }
  }
  root.addEventListener('click', (x) => {
    if (x.target.closest('[data-retry]')) load();
  });

  await load();
}
