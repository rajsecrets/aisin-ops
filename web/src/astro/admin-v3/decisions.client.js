// The new Admin (v3), Decisions, in the browser (M8 variation C, Large title, owner 24 Nov 2026). Mounts into
// <div id="decisions"> (decisions.astro) inside the Apple frame.
//   the applications: admin v2's data, unchanged (admin-v2/applications.client.js mockApi and liveApi: watchApplications,
//     watchReviews, moveSteps; the status machine pathTo decides every move), drawn as the shared compact table
//   a click on a row opens the side peek; J and K move; keys 1 to 4 decide and open the next one, with Undo
//   right click on a row: Open, Copy email, and the decisions
//   the title is the track (a menu switches track, or All tracks); the seats number changes with a double click
//     (saved on the cohort's track, cohortSetup save; Undo)
//   the letters: decisionsOverview, previewDecisionBatch, sendDecisionBatch, undoDecisionBatch (asia-south1) and admin
//     v2's sample (admin-v2/decisions.mock.json), as before: Send n letters... opens the send alert of the next ready
//     track, the batch is held for the track's undo seconds, with Undo in the toast
//
// Review states (never on the live host): ?mock=1 &state=ready|blocked|held|sent|off|over &sheet=preview &typed=1
//   &gate=signed-out|no-access|no-cohort|error &track=<id>|all &f=<filter> &peek=<application id>

import { esc } from '../../static/esc.js';
import { errorText } from '../admin-v2/decisions.view.js';
import * as K from '../admin-v2/inbox.kit.js';
import { liveApi as liveAppsApi, mockApi as mockAppsApi } from '../admin-v2/applications.client.js';
import { pathTo } from '../admin-v2/applications.view.js';
import { liveCall, openAlert, openMenu as openApMenu, showToast } from './applications.ui.js';
import { tapGuard as V2tapGuard, toastHtml, useEscape as useEscapeApps } from './applications.view.js';
import { bindMenu, openMenu } from './parts/ctx.js';
import { bindSwipe } from '../ui/swipe.js';
import { PHONE_MEDIA } from '../ui/phone.js';
import { closeSheet, openSheet } from '../ui/sheet.js';
import { upgradeFaces } from './parts/face.js';
import { mountPeek } from './parts/peek.js';
import { mountTable, nextSort } from './parts/table.js';
import { showToast as toast } from './parts/toast.js';
import { COHORT2, isRunning } from './sample.story.js';
import * as V from './decisions.view.js';

// The sample answers at once (a few ms), so the review build does not look slow; the live page waits for the server.
const SAMPLE_WAIT = 30;

export function mockDecisionsApi(D, state = 'ready', clock = () => Date.now(), { canSend = true } = {}) {
  const M = JSON.parse(JSON.stringify(D));
  const tr = M.tracks[0];
  if (state === 'blocked') tr.blocks = [{ code: 'unscored', n: 4 }];
  if (state === 'off') {
    tr.mode = 'off';
    tr.blocks = [{ code: 'off', n: 1 }];
  }
  if (state === 'over') tr.blocks = [{ code: 'overSeats', n: 2 }];
  if (state === 'sent') {
    tr.total = 0;
    tr.counts = M.empty;
    tr.blocks = [{ code: 'empty', n: 1 }];
    tr.lastSent = M.lastSent;
  }
  // the running cohort's story (sample.story.js): every one of its applications was decided and every letter sent, so nothing
  // waits to be sent and the one thing the page says is how many went out. The review states above show the other steps.
  if (state === 'done') {
    for (const t of M.tracks) {
      t.total = 0;
      t.counts = M.empty;
      t.blocks = [{ code: 'empty', n: 1 }];
      t.warnings = [];
      t.lastSent = null;
    }
    // the whole cohort's decisions are the first track's counts (the page adds the tracks together)
    M.tracks[0].counts = {
      participant: { accepted: COHORT2.participants, waitlisted: COHORT2.waitlisted, rejected: COHORT2.declined, interview: 0 },
      facilitator: { accepted: COHORT2.facilitators, waitlisted: 0, rejected: 0, interview: 0 },
    };
    M.tracks[0].lastSent = { ...M.lastSent, total: COHORT2.decided, done: COHORT2.decided };
  }
  if (state === 'held') tr.held = { batchId: 'mock-batch', runAt: clock() + 8000, by: { name: 'You' } };
  const wait = (ms = SAMPLE_WAIT) => new Promise((r) => setTimeout(r, Math.min(ms, SAMPLE_WAIT)));
  return {
    async overview() {
      await wait();
      return { cohort: M.cohort, tracks: M.tracks.map(({ people, ...t }) => t), canSend };
    },
    async preview(trackId) {
      await wait();
      return { ...M.tracks.find((t) => t.track.id === trackId), cohort: M.cohort };
    },
    async send(d) {
      await wait(450);
      const t = M.tracks.find((x) => x.track.id === d.trackId);
      const runAt = clock() + t.undoSeconds * 1000;
      t.held = { batchId: `mock-${d.trackId}`, runAt };
      setTimeout(() => {
        if (t.held) {
          t.lastSent = { ...M.lastSent, total: t.total };
          t.held = null;
          t.total = 0;
          t.counts = M.empty;
          t.blocks = [{ code: 'empty', n: 1 }];
        }
      }, t.undoSeconds * 1000 + 1500)?.unref?.(); // unref: a node test never waits for it
      return { batchId: t.held.batchId, runAt, undoSeconds: t.undoSeconds, total: t.total };
    },
    async undo(batchId) {
      await wait(200);
      const t = M.tracks.find((x) => x.held?.batchId === batchId);
      if (t) t.held = null;
      return { state: 'Undone' };
    },
  };
}

export function liveDecisionsApi(cohortId) {
  return {
    overview: () => liveCall('decisionsOverview', { cohortId }),
    preview: (trackId) => liveCall('previewDecisionBatch', { cohortId, trackId }),
    send: (d) => liveCall('sendDecisionBatch', { cohortId, ...d }),
    undo: (batchId) => liveCall('undoDecisionBatch', { batchId }),
  };
}


const gateOf = (e) => e?.gate || (e?.code === 'functions/permission-denied' ? 'no-access' : e?.code === 'functions/unauthenticated' ? 'signed-out' : 'error');
const TRACK_KEY = 'aisin.decisions.track';
const remember = {
  get: (k) => {
    try {
      return localStorage.getItem(k);
    } catch {
      return null;
    }
  },
  set: (k, v) => {
    try {
      localStorage.setItem(k, v);
    } catch {}
  },
};
/** The keys 1 to 4 and J/K never act while someone types. */
export const typing = (el) => !!(el?.isContentEditable || el?.closest?.('input, textarea, select, [contenteditable], [role="textbox"]'));
/** Key 1 to 4 into a decision (null for any other key). */
export const decisionOfKey = (key) => (/^[1-4]$/.test(String(key)) ? V.DECIDE[Number(key) - 1][0] : null);
/** Keys in the peek: 1 to 4 give your read, Shift with 1 to 4 decides (e.code, since Shift+1 types '!'). */
export const keyOf = (e) => {
  const n = /^Digit([1-4])$/.exec(e?.code || '')?.[1] || /^Numpad([1-4])$/.exec(e?.code || '')?.[1] || (!e?.code && /^[1-4]$/.test(e?.key) ? e.key : null);
  if (!n) return null;
  return e.shiftKey ? { decide: decisionOfKey(n) } : { verdict: V.VERDICTS[Number(n) - 1][0] };
};

export async function boot({ root = document.getElementById('decisions') } = {}) {
  V.useEscape(esc);
  useEscapeApps(esc);
  const R = K.reviewOf(location.search, location.hostname);
  root.innerHTML = V.renderLoading();
  const shell = await K.waitShell();
  const doc = root.ownerDocument;
  const sub = doc.getElementById('ax-sub');
  let bar = doc.getElementById('ap-bar');
  if (!bar) {
    bar = doc.createElement('div');
    bar.id = 'ap-bar';
    bar.className = 'ap-bar dk-bar';
    (sub || doc.querySelector('.ax-bar'))?.after(bar);
  }
  const cohortNow = () => window.aisinShell?.cohort || shell?.cohort || null;
  const gate = (kind) => {
    root.innerHTML = V.renderGate(kind);
    bar.innerHTML = V.gateBarHtml(kind);
    bar.hidden = true;
  };
  // the page asks for the same powers as its row in the sidebar (Decide places or Approve); the server still decides
  const holds = (p) => K.allowed(window.aisinShell || shell, [p]);
  if (!holds('decide') && !holds('approve')) {
    doc.addEventListener('v2:cohort', () => location.reload(), { once: true });
    return gate('no-access');
  }
  const g = R.mock ? R.q.get('gate') : null;
  if (g) return gate(g);

  // ----- the letters (as before) -----
  let API;
  if (R.mock) API = mockDecisionsApi((await import('../admin-v2/decisions.mock.json')).default, R.state || (isRunning(cohortNow()) ? 'done' : 'ready'), undefined, { canSend: holds('decide') && holds('approve') });
  else if (!shell?.cohort?.id) return gate('no-cohort');
  else API = liveDecisionsApi(shell.cohort.id);

  // ----- the applications (admin v2's data) -----
  let apps = null;
  let appsNote = '';
  try {
    apps = R.mock ? await mockAppsApi(R, shell) : await liveAppsApi();
    if (R.mock) V.sampleVerdicts(apps.apps);
  } catch (e) {
    appsNote = e?.code === 'no-access' ? 'Reading applications needs an admin or reviewer account. Ask an admin.' : 'The applications could not load. Try again in a minute.';
  }
  const me = apps?.me || null;
  const team = apps?.team || [];
  const zone = shell?.org?.homeZone || K.TZ;
  const now = () => (apps?.mock ? +apps.now : Date.now());
  // the cohort chosen in the sidebar; the review sample has its own cohorts, so its open one stands in there
  const openCohort = () => Object.entries(apps?.cohorts || {}).find(([, c]) => c.status === 'open')?.[0] || 'all';
  const cohortId = () => {
    const c = cohortNow();
    return c?.id && (!apps?.mock || apps.apps.some((a) => a.cohort === c.id)) ? c.id : openCohort();
  };
  const closedNow = () => apps?.cohorts?.[cohortId()]?.status === 'closed';
  const appsHere = () => (apps?.apps || []).filter((a) => cohortId() === 'all' || a.cohort === cohortId());
  const findApp = (id) => (apps?.apps || []).find((a) => a.id === id) || null;

  const q0 = new URLSearchParams(location.search);
  const ui = { overview: null, held: null, send: null, opening: false, undoing: false, track: (R.mock && q0.get('track')) || remember.get(TRACK_KEY) || '', f: (R.mock && q0.get('f')) || 'all', q: '', sort: null, seats: {}, note: appsNote };
  if (!V.FILTERS.some(([k]) => k === ui.f)) ui.f = 'all';
  const tracks = () => V.withSeats(V.tracksOf(cohortNow()), ui.seats);
  const phoneNow = () => !!globalThis.matchMedia?.(PHONE_MEDIA).matches;
  const trackId = () => {
    const t = tracks();
    if (ui.track === 'all') return phoneNow() && t[0] ? t[0].id : 'all'; // a phone shows one track at a time
    return t.some((x) => x.id === ui.track) ? ui.track : t[0]?.id || 'all';
  };
  const model = () => V.deskModel({ apps: appsHere(), tracks: tracks(), track: trackId(), f: ui.f, q: ui.q, me, closeAt: cohortNow()?.closeAt ?? null, zone });
  const letters = () => (ui.overview ? V.buildModel(ui.overview, { now: Date.now(), cohort: cohortNow()?.name || '' }) : null);
  // the order to walk in: the table's rows, or on a phone its list (the reads far apart first, then the agreed)
  const keys = () => (phoneNow() ? [...root.querySelectorAll('.dk-ph [data-open]')].map((r) => r.dataset.open) : [...root.querySelectorAll('tr[data-row]')].map((r) => r.getAttribute('data-row')));
  // on a phone the person screen says how many seats are left in their track
  const seatsLine = () => {
    const m = model();
    const st = m.seats?.[0];
    if (!st || st.seats == null || !m.track) return '';
    const left = Math.max(0, st.seats - st.accepted);
    return `${left} ${left === 1 ? 'seat' : 'seats'} left in ${String(m.track.name || '').replace(/ AI Safety$/, '').replace(/^AI /, '')}.`;
  };

  // ----- the side peek: one render function (peekHtml), easy to swap -----
  const peek = mountPeek({
    label: 'Application',
    keys,
    // a phone draws the one person screen (decide.html); a computer the side peek
    render: (id) => (phoneNow() ? V.phonePeekHtml(findApp(id), { me, team, closed: closedNow(), seats: seatsLine() }) : V.peekHtml(findApp(id), { me, team, zone, closed: closedNow() })),
    onShow: () => upgradeFaces(peek.el),
    doc,
    top: 'calc(var(--ax-bar-h) + 8px)', // opens under the toolbar, so Search and Send stay usable
  });
  peek.el.classList.add('dk-peek');

  const draw = () => {
    const m = model();
    const ae = doc.activeElement;
    const focus = { f: ae?.dataset?.f, act: ae?.dataset?.act, row: ae?.matches?.('tr[data-row]') ? ae.getAttribute('data-row') : null, q: ae?.id === 'dk-q' ? [ae.selectionStart, ae.selectionEnd] : null };
    const phone = phoneNow() ? { here: appsHere().filter((a) => V.inTrack(a, m.track)), closed: closedNow() } : null;
    root.innerHTML = V.renderDesk(m, { zone, sort: ui.sort, active: peek.isOpen ? peek.current : null, team, now: now(), note: ui.note, letters: letters(), phone });
    if (sub) sub.innerHTML = V.cohortBtnHtml(cohortNow()?.name || '');
    bar.hidden = false;
    bar.innerHTML = V.actsHtml(letters(), { q: ui.q });
    upgradeFaces(root);
    if (focus.f) root.querySelector(`[data-f="${CSS.escape(focus.f)}"]`)?.focus({ preventScroll: true });
    else if (focus.act === 'track') root.querySelector('[data-act="track"]')?.focus({ preventScroll: true });
    else if (focus.row) root.querySelector(`tr[data-row="${CSS.escape(focus.row)}"]`)?.focus({ preventScroll: true });
    else if (focus.q) {
      const q = bar.querySelector('#dk-q');
      if (q) {
        q.focus({ preventScroll: true });
        try {
          q.setSelectionRange(focus.q[0], focus.q[1]);
        } catch {}
      }
    }
    if (peek.isOpen) peek.refresh();
  };

  // ----- a decision (admin v2's move, step by step through the status machine), then the next one, with Undo -----
  const guard = V2tapGuard();
  const runSteps = async (a, from, to) => {
    const steps = pathTo(from, to, me);
    if (!steps) return false;
    let prev = a.raw || from;
    for (const s of steps) {
      const r = await apps.move([{ id: a.id, from: prev, to: s }]).catch((e) => ({ failed: [{ code: e?.code || 'error' }] }));
      if (r?.failed?.length) {
        toast(`Not moved (${r.failed[0].code}).`);
        return false;
      }
      prev = s;
    }
    return true;
  };
  const decide = async (id, to) => {
    const a = findApp(id);
    if (!a || !V.canDecide(a, to, me, closedNow())) return;
    if (!guard.start()) return;
    try {
      const k = keys();
      const i = k.indexOf(id);
      const next = k[i + 1] ?? k[i - 1] ?? null;
      const from = a.status;
      a.status = to;
      draw();
      if (!(await runSteps(a, from, to))) {
        a.status = from;
        return draw();
      }
      a.raw = to;
      if (peek.isOpen && next != null && findApp(next)) peek.open(next);
      else if (peek.isOpen && phoneNow()) peek.close(); // the last one on a phone: back to the list
      const back = !!pathTo(to, from, me);
      toast(`${a.name} ${V.DONE_WORD[to] || 'moved'}. No letter goes until you press Send.`, {
        undo: back
          ? async () => {
              a.status = from;
              draw();
              if (await runSteps(a, to, from)) a.raw = from;
              else {
                a.status = to;
                draw();
              }
            }
          : null,
      });
    } finally {
      guard.end();
    }
  };

  // ----- the seats: double click the number, type, Enter; Undo -----
  // the cohort is read again right before the save, so a track changed in Settings meanwhile is never written over;
  // only this one track's seats change (n null takes the seats away)
  const saveSeats = async (tid, n) => {
    if (R.mock) return true;
    const c = cohortNow();
    if (!c?.id) return false;
    const { liveStore } = await import('../admin-v2/cohort-setup.data.js');
    const store = liveStore();
    const fresh = (await store.load()).cohorts.find((x) => x.id === c.id);
    if (!fresh || !Array.isArray(fresh.tracks) || !fresh.tracks.some((t) => String(t?.id || t?.name) === tid)) return false;
    const next = V.tracksWithSeats(fresh.tracks, tid, n);
    await store.save(c.id, { tracks: next }, { reason: 'Seats changed on Decisions' });
    c.tracks = next;
    return true;
  };
  const setSeats = async (tid, n, was) => {
    ui.seats[tid] = n;
    draw();
    try {
      if (!(await saveSeats(tid, n))) throw new Error('no-cohort');
    } catch (e) {
      ui.seats[tid] = was;
      draw();
      toast(e?.code === 'not-deployed' ? e.message : 'The seats were not saved. Try again, or change them in Settings.');
      return false;
    }
    return true;
  };
  const editSeat = (b) => {
    if (!V.canEditSeats(me)) return; // only an admin changes the seats
    const tid = b.dataset.seat;
    const t = tracks().find((x) => x.id === tid);
    if (!t) return;
    const was = t.seats;
    const i = doc.createElement('input');
    i.type = 'number';
    i.min = '0';
    i.max = '500'; i.min = '1';
    i.inputMode = 'numeric';
    i.className = 'dk-seatin';
    i.value = was == null ? '' : String(was);
    i.setAttribute('aria-label', `${t.name} seats`);
    b.replaceWith(i);
    i.focus();
    i.select();
    let done = false;
    const finish = async (save) => {
      if (done) return;
      done = true;
      const n = Math.round(Number(i.value));
      if (!save || i.value.trim() === '' || !Number.isInteger(n) || n < 1 || n > 500 || n === was) return draw();
      if (await setSeats(tid, n, was)) {
        toast(`${t.name}: ${n} seats.`, {
          undo: () => setSeats(tid, was ?? null, n), // "not set" before: the seats field is taken away again
        });
      }
    };
    i.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        finish(true);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        finish(false);
      }
    });
    i.addEventListener('blur', () => finish(true));
  };

  // ----- menus: the track, the cohort, right click on a row, "more" -----
  const below = (el) => {
    const r = el.getBoundingClientRect();
    return [r.left, r.bottom + 6];
  };
  const trackMenu = (b) => {
    const t = tracks();
    const cur = trackId();
    const [x, y] = below(b);
    openMenu(
      x,
      y,
      [...t.map((tr) => ({ key: tr.id, label: tr.name, kbd: cur === tr.id ? 'Shown' : '' })), '-', { key: 'all', label: 'All tracks', kbd: cur === 'all' ? 'Shown' : '' }],
      (k) => {
        ui.track = k;
        remember.set(TRACK_KEY, k);
        ui.f = 'all';
        ui.sort = null;
        peek.close();
        draw();
        root.querySelector('[data-act="track"]')?.focus();
      },
      { back: b, doc },
    );
  };
  const cohortMenu = (b) => {
    const list = window.aisinShell?.cohorts || shell?.cohorts || [];
    if (!list.length) return;
    const [x, y] = below(b);
    openMenu(
      x,
      y,
      list.map((c) => ({ key: c.id, label: c.name, kbd: c.id === cohortNow()?.id ? 'Shown' : '' })),
      (id) => {
        if (id === cohortNow()?.id) return;
        // the frame's own cohort switch makes the change (it tells every page with v2:cohort)
        const btn = doc.querySelector(`#v2-layer [data-cohort="${CSS.escape(id)}"]`);
        if (btn) btn.click();
        else toast('Use the cohort switch in the sidebar.');
      },
      { back: b, doc },
    );
  };
  const copyEmail = async (a) => {
    if (!a?.email) return;
    try {
      await navigator.clipboard.writeText(a.email);
      toast(`Copied ${a.email}`);
    } catch {
      toast('Could not copy. Open the application and select the address.');
    }
  };
  bindMenu(
    root,
    'tr[data-row]',
    (t) => {
      const a = findApp(t.getAttribute('data-row'));
      if (!a) return [];
      return [{ key: 'open', label: 'Open' }, { key: 'copy', label: 'Copy email', disabled: !a.email }, '-', ...V.DECIDE.map(([to, l], i) => ({ key: to, label: l, kbd: String(i + 1), disabled: !V.canDecide(a, to, me, closedNow()) }))];
    },
    (k, t) => {
      const id = t.getAttribute('data-row');
      if (k === 'open') return peek.open(id, t);
      if (k === 'copy') return copyEmail(findApp(id));
      decide(id, k);
    },
    { doc },
  );

  // ----- the phone: a track segment, Accept the agreed ones, rows that open the peek and swipe for Accept or Waitlist -----
  const acceptAgreed = async () => {
    const m = model();
    const here = appsHere().filter((a) => V.inTrack(a, m.track));
    const list = V.agreedOf(here, me, closedNow()).slice(0, V.acceptCount(V.agreedOf(here, me, closedNow()), m.seats[0]));
    if (!list.length || !guard.start()) return;
    const done = [];
    try {
      for (const a of list) {
        const from = a.status;
        a.status = 'accepted';
        if (await runSteps(a, from, 'accepted')) {
          a.raw = 'accepted';
          done.push([a, from]);
        } else a.status = from;
      }
    } finally {
      guard.end();
      draw();
    }
    if (!done.length) return;
    const back = done.every(([, from]) => !!pathTo('accepted', from, me));
    toast(`Accepted ${done.length}. No letter goes until you press Send.`, {
      undo: back
        ? async () => {
            for (const [a, from] of done) {
              a.status = from;
              if (await runSteps(a, 'accepted', from)) a.raw = from;
              else a.status = 'accepted';
            }
            draw();
          }
        : null,
    });
  };
  root.addEventListener('click', (e) => {
    const sg = e.target.closest('[data-ptrack]');
    if (sg) {
      ui.track = sg.dataset.ptrack;
      remember.set?.(TRACK_KEY, ui.track);
      draw();
      return root.querySelector(`[data-ptrack="${CSS.escape(ui.track)}"]`)?.focus({ preventScroll: true });
    }
    if (e.target.closest('[data-act="accept-agreed"]')) return void acceptAgreed();
    const r = e.target.closest('.dk-pr[data-open]');
    if (r) peek.open(r.dataset.open, r);
  });
  const phoneItems = (t) => {
    const a = findApp(t.dataset.open || t.dataset.pid);
    if (!a) return [];
    return [
      { key: 'accepted', label: 'Accept', disabled: !V.canDecide(a, 'accepted', me, closedNow()) },
      { key: 'waitlist', label: 'Waitlist', disabled: !V.canDecide(a, 'waitlist', me, closedNow()) },
      '-',
      { key: 'open', label: 'Open' },
      { key: 'copy', label: 'Copy email', disabled: !a.email },
    ];
  };
  const phonePick = (k, t) => {
    const id = t.dataset.open || t.dataset.pid;
    if (k === 'open') return peek.open(id, t);
    if (k === 'copy') return copyEmail(findApp(id));
    decide(id, k);
  };
  bindMenu(root, '.dk-pr[data-ctx="row"]', phoneItems, phonePick, { doc });
  bindSwipe(root, '.dk-pli', phoneItems, phonePick, { doc }); // the row's list item: the swiped buttons sit beside the row's button
  globalThis.matchMedia?.(PHONE_MEDIA).addEventListener?.('change', () => draw());

  mountTable(root, {
    onRow: (id, el) => peek.open(id, el),
    onSort: (k) => {
      ui.sort = nextSort(ui.sort, k);
      draw();
      root.querySelector(`[data-sort="${CSS.escape(k)}"]`)?.focus();
    },
  });
  root.addEventListener('click', (e) => {
    const f = e.target.closest('[data-f]');
    if (f) {
      ui.f = f.dataset.f;
      return draw();
    }
    const t = e.target.closest('[data-act="track"]');
    if (t) trackMenu(t);
  });
  root.addEventListener('click', (e) => { // one click opens the seats field (a double click still lands here)
    const s = e.target.closest('.dk-seat');
    if (s) editSeat(s);
  });
  root.addEventListener('keydown', (e) => {
    const s = e.target.closest?.('.dk-seat');
    if (s && e.key === 'Enter') {
      e.preventDefault();
      editSeat(s);
    }
  });
  sub?.addEventListener('click', (e) => {
    const c = e.target.closest('[data-act="cohort"]');
    if (c) cohortMenu(c);
  });
  // ----- Your read: a verdict (keys 1 to 4, given once), then the other reads open; a one-line note -----
  const saveRead = async (id, patch) => {
    const a = findApp(id);
    if (!a || !me?.uid || !['admin', 'reviewer'].includes(me.role)) return;
    const was = a.R?.[me.uid] ? { ...a.R[me.uid] } : null;
    if ('verdict' in patch && (was?.verdict || was?.conflict)) return;
    a.R ||= {};
    const r = (a.R[me.uid] ||= { scores: {}, rec: '', notes: '', name: me.name || 'You', verdict: '', conflict: false });
    Object.assign(r, patch);
    draw();
    try {
      await apps.save(a, patch);
      if ('verdict' in patch) {
        if (apps.reads) await apps.reads(a).catch(() => {});
        draw();
        toast(`Your read: ${V.verdictWord(patch.verdict)}.${V.readersOf(a).length > 1 ? ' The other reads show now.' : ''}`);
      }
    } catch (e) {
      if (was) a.R[me.uid] = was;
      else delete a.R[me.uid];
      draw();
      toast(`Not saved (${e?.code || 'error'}).`);
    }
  };
  // the phone's person screen: Back to Decisions, and More (Shortlist, Decline, your read, a note, the CV)
  const phoneMore = (btn) => {
    const id = peek.current;
    const a = findApp(id);
    const r = btn.getBoundingClientRect();
    openMenu(r.right, r.bottom, V.phoneMoreItems(a, { me, closed: closedNow() }), (k) => {
      if (k === 'shortlisted' || k === 'rejected') return decide(id, k);
      if (k === 'cv' && /^https:\/\//i.test(a?.link || '')) return void globalThis.open(a.link, '_blank', 'noopener,noreferrer');
      if (k === 'read') {
        const sh = openSheet({ title: 'Your read', html: V.phoneReadHtml(), back: btn, doc });
        sh.el.addEventListener('click', (e) => {
          const v = e.target.closest('[data-pverdict]');
          if (!v) return;
          closeSheet();
          saveRead(id, { verdict: v.dataset.pverdict });
        });
      }
      if (k === 'note') {
        const sh = openSheet({ title: 'A note for the next reader', html: V.phoneNoteHtml(a, me), back: btn, detent: 'large', doc });
        const save = () => {
          const v = sh.el.querySelector('#dk-pnote')?.value.trim().slice(0, 300) ?? '';
          closeSheet();
          if ((findApp(id)?.R?.[me?.uid]?.notes || '') !== v) saveRead(id, { notes: v });
        };
        sh.el.addEventListener('click', (e) => e.target.closest('[data-pnote-save]') && save());
        sh.el.addEventListener('keydown', (e) => {
          if (e.target.id === 'dk-pnote' && e.key === 'Enter') {
            e.preventDefault();
            save();
          }
        });
      }
    }, { back: btn, doc });
  };
  peek.el.addEventListener('click', (e) => {
    if (e.target.closest('[data-pk-back]')) return peek.close();
    const more = e.target.closest('[data-act="pk-more"]');
    if (more) return phoneMore(more);
  });
  peek.el.addEventListener('click', (e) => {
    const d = e.target.closest('[data-dec]');
    if (d && !d.disabled && peek.current) return decide(peek.current, d.dataset.dec);
    const v = e.target.closest('[data-verdict]');
    if (v && !v.disabled && peek.current) saveRead(peek.current, { verdict: v.dataset.verdict });
  });
  const saveNote = (el) => {
    const id = peek.current;
    const a = findApp(id);
    const v = el.value.trim().slice(0, 300);
    if (!a || (a.R?.[me?.uid]?.notes || '') === v) return;
    saveRead(id, { notes: v });
  };
  peek.el.addEventListener('keydown', (e) => {
    if (e.target.id === 'dk-vnote' && e.key === 'Enter') {
      e.preventDefault();
      saveNote(e.target);
      e.target.blur();
    }
  });
  peek.el.addEventListener('focusout', (e) => {
    if (e.target.id === 'dk-vnote') saveNote(e.target);
  });
  doc.addEventListener('keydown', (e) => {
    if (!peek.isOpen || e.altKey || e.ctrlKey || e.metaKey || typing(e.target) || doc.querySelector('.pt-menu, dialog[open]')) return;
    const k = keyOf(e);
    if (!k) return;
    e.preventDefault();
    if (k.decide) decide(peek.current, k.decide);
    else saveRead(peek.current, { verdict: k.verdict });
  });

  // ----- the toolbar: search, Send, more -----
  let qT = 0;
  bar.addEventListener('input', (e) => {
    if (e.target.id !== 'dk-q') return;
    ui.q = e.target.value;
    clearTimeout(qT);
    qT = setTimeout(draw, 160);
  });

  // ----- the letters: the held toast, the send alert, Undo (as before) -----
  const toastHeld = () => {
    if (!ui.held || ui.undoing) return;
    const left = Math.max(0, Math.ceil((ui.held.runAt - Date.now()) / 1000));
    showToast(toastHtml(V.heldText({ ...ui.held, left }), true), () => undoNow(ui.held?.batchId), 60000);
  };
  const load = async () => {
    try {
      ui.overview = await API.overview();
    } catch (e) {
      if (!apps) return gate(gateOf(e));
      ui.overview = null;
    }
    const held = ui.overview?.tracks?.find((t) => t.held && t.held.runAt > Date.now());
    if (held && !ui.held) {
      ui.held = { batchId: held.held.batchId, runAt: held.held.runAt, total: held.total, trackName: held.track.name };
      toastHeld();
    }
    draw();
  };
  const sendAlert = async (trackIdToSend) => {
    if (ui.opening || ui.send) return;
    ui.opening = true;
    let p;
    try {
      p = await API.preview(trackIdToSend);
    } catch (e) {
      return showToast(toastHtml(errorText(e)));
    } finally {
      ui.opening = false;
    }
    const s = (ui.send = { p, cohort: cohortNow()?.name || '', typed: R.mock && R.q.get('typed') === '1' ? p.track.name : '', overSeatsConfirmed: false, busy: false, error: '' });
    const al = openAlert(V.sendHtml(p, s), async (answer) => {
      if (answer === 'cancel') {
        ui.send = null;
        return;
      }
      if (answer === 'send') sendNow(al);
    });
    const redraw = () => {
      const f = doc.activeElement?.id;
      const pos = doc.activeElement?.selectionStart;
      al.set(V.sendHtml(p, s));
      const el = f && al.el.querySelector(`#${CSS.escape(f)}`);
      if (el) {
        el.focus();
        if (pos != null && el.setSelectionRange) el.setSelectionRange(pos, pos);
      }
    };
    s.redraw = redraw;
    al.el.addEventListener('input', (e) => {
      if (e.target.id !== 'dc-typed') return;
      s.typed = e.target.value;
      s.error = '';
      redraw();
    });
    al.el.addEventListener('change', (e) => {
      if (e.target.id !== 'dc-over') return;
      s.overSeatsConfirmed = e.target.checked;
      redraw();
    });
    al.el.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && e.target.id === 'dc-typed') {
        e.preventDefault();
        sendNow(al);
      }
    });
    al.el.querySelector('#dc-typed')?.focus();
  };
  const sendNow = async (al) => {
    const s = ui.send;
    if (!s || s.busy) return;
    const { p } = s;
    if (!al.el.querySelector('[data-alert="send"]:not([disabled])')) return;
    s.busy = true;
    s.redraw();
    try {
      const r = await API.send({ trackId: p.track.id, typedTrackName: s.typed, previewKey: p.previewKey, overSeatsConfirmed: s.overSeatsConfirmed });
      ui.held = { batchId: r.batchId, runAt: r.runAt, total: r.total ?? p.total, trackName: p.track.name };
      ui.send = null;
      al.close();
      toastHeld();
      await load();
    } catch (e) {
      s.busy = false;
      s.error = errorText(e);
      s.redraw();
    }
  };
  const undoNow = async (batchId) => {
    if (!batchId || ui.undoing) return;
    ui.undoing = true;
    showToast(toastHtml('Undoing'));
    try {
      await API.undo(batchId);
      ui.held = null;
      showToast(toastHtml('Undone. Nothing was sent.'));
    } catch (e) {
      showToast(toastHtml(errorText(e)));
    } finally {
      ui.undoing = false;
    }
    await load();
  };
  bar.addEventListener('click', (e) => {
    const b = e.target.closest('[data-act]');
    if (!b || b.disabled) return;
    if (b.dataset.act === 'send-open' && b.dataset.track) return sendAlert(b.dataset.track);
    if (b.dataset.act === 'more') {
      const m = letters();
      openApMenu(b, `<button type="button" role="menuitem" data-menu="letters" aria-haspopup="dialog"${m?.letters ? '' : ' disabled aria-disabled="true"'}>Preview the letters</button>`, (key) => {
        if (key === 'letters' && m) openAlert(V.lettersHtml(m));
      });
    }
  });
  setInterval(() => {
    if (!ui.held) return;
    if (Date.now() >= ui.held.runAt) {
      ui.held = null;
      const t = doc.getElementById('ap-toast');
      if (t) t.hidden = true;
      load();
      return;
    }
    toastHeld();
  }, 1000);

  // the cohort switch (the sidebar's, or the pop up beside the title): the page follows it
  doc.addEventListener('v2:cohort', () => {
    if (!holds('decide') && !holds('approve')) return location.reload();
    peek.close();
    Object.assign(ui, { seats: {}, sort: null, f: 'all' });
    if (!R.mock && window.aisinShell?.cohort?.id) {
      API = liveDecisionsApi(window.aisinShell.cohort.id);
      Object.assign(ui, { overview: null, held: null });
      load();
    } else draw();
  });

  draw();
  apps?.watch?.(
    () => draw(),
    (e) => {
      ui.note = e?.code === 'permission-denied' ? 'Reading applications needs an admin or reviewer account. Ask an admin.' : 'The applications could not load. Try again in a minute.';
      draw();
    },
  );
  await load();
  if (R.mock && R.q.get('peek')) peek.open(R.q.get('peek'));
  if (R.mock && R.q.get('sheet') === 'preview') {
    const next = letters()?.next;
    if (next) sendAlert(next.track.id);
  }
}
