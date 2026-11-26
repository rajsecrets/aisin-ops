// The new Admin (v3), People and one person: the taps. Everything is on the new Admin's own screens; nothing links to
// the old one. The data, the paging, the search, the cohort and the review states are the old Admin's
// (admin-v2/people.client.js: backendFor, reviewOf, paintRead; admin-v2/people.server.js behind them), and so are the
// send paths: cohortEmailSelected (held 10 seconds, with Undo), cohortAddFacilitator, attendanceCorrect and the
// cohortWaitlist* callables. Only the screen is new: people.view.js, people.waitlist.js, people.css.
//
//   the toolbar (the frame's #ax-sub): the tabs, the search field, one Filter menu, one "more" menu
//   the list: a row opens the person at #person-<uid> (the browser's Back returns); Show 25 more asks the server
//   choosing people ("more", Choose people to write to): a box on each row, then Write to n people opens a sheet
//   Waitlist: one track's ranked list; a row opens a sheet (Move up or down, Withdraw offer, Put back, Remove)
//   one person: Write to <name> (the same sheet), "more" (Correct a mark, Move group, Next cohort), older history
//
// Sample mode (?mock=1, never on the live host): the people come from the old Admin's sample (people.mock.js, the
// real handlers over an in-memory store) and the waitlist from waitlist.mock.json; nothing is written anywhere.

import { announce, keepFocus, liveRegion } from '../admin-v2/people.focus.js';
import { correctionProblem, emailProblem, facilitatorProblem, inviteWords, MAX_EMAIL, TABS } from '../admin-v2/people.logic.js';
import { backendFor, PAGE_SIZE, paintRead, pickFilter, requestId, reviewOf, shellContext, showHeld } from '../admin-v2/people.client.js';
import * as K from '../admin-v2/inbox.kit.js';
import { gateHtml, needPower, plain } from './plain.js';
import * as V from './people.view.js';
import * as W from './people.waitlist.js';
import { bindMenu as bindRowMenu } from './parts/ctx.js';
import { bindLinkMenu, closeMenu as closeKitMenu, openMenu as openKitMenu } from '../ui/ctx.js';
import { PHONE_MEDIA } from '../ui/phone.js';
import { upgradeFaces } from './parts/face.js';
import { showToast } from './parts/toast.js';

const WL_CALLS = Object.freeze({ list: 'cohortWaitlistList', reorder: 'cohortWaitlistReorder', remove: 'cohortWaitlistRemove', putBack: 'cohortWaitlistPutBack', withdraw: 'cohortWaitlistWithdraw', approve: 'cohortWaitlistApprove' });

/** The Waitlist's data source: the old Admin's callables, or its sample (which saves nothing). */
export function waitlistBackend(review) {
  if (review.mock) {
    let mock = null;
    const data = async () => (mock ||= (await import('../admin-v2/waitlist.mock.json')).default);
    const nothing = async () => ({ sample: true });
    return {
      mock: true,
      tracks: async () => (await data()).tracks || [],
      list: async ({ trackId }) => {
        const v = (await data()).views || {};
        const state = review.q.get('state');
        return structuredClone(v[state]?.[trackId] || v.open?.[trackId] || null);
      },
      reorder: nothing,
      remove: nothing,
      putBack: nothing,
      withdraw: nothing,
      approve: nothing,
    };
  }
  let call = null;
  const fn = async (name, data) => {
    if (!call) {
      const fb = await import(/* @vite-ignore */ '/firebase/firebase-auth.js');
      const F = await import(/* @vite-ignore */ `${fb.SDK}/firebase-functions.js`);
      const f = F.getFunctions(fb.app, 'asia-south1');
      call = (n, d) => F.httpsCallable(f, n, { timeout: 40000 })(d).then((r) => r.data);
    }
    try {
      return await call(name, data);
    } catch (e) {
      throw Object.assign(new Error(e?.message || 'Something went wrong. Try again.'), { code: e?.code });
    }
  };
  return { mock: false, tracks: null, ...Object.fromEntries(Object.entries(WL_CALLS).map(([k, name]) => [k, (d) => fn(name, d)])) };
}

// a server message is shown only when it is a plain sentence; codes and internals get the page's own words

// ---------- small pieces: a quiet line at the foot, a sheet, a menu ----------

/** Say a line: read out by the page's status region, and shown for a moment at the foot of the window. */
export function tell(text) {
  announce('pp-say', text);
  let t = document.querySelector('body > .pv-toast');
  if (!t) {
    t = document.createElement('p');
    t.className = 'pv-toast';
    t.setAttribute('aria-hidden', 'true'); // the status region says it; this is the same words for the eye
    document.body.append(t);
  }
  t.textContent = text;
  t.hidden = false;
  clearTimeout(t._k);
  t._k = setTimeout(() => (t.hidden = true), 6000);
}

/** A sheet: a modal <dialog>. Escape or a [data-close] button leaves (not while it is saving). */
export function openSheet(html, { onSubmit = null, onClick = null } = {}) {
  const back = document.activeElement;
  const el = document.createElement('dialog');
  el.className = 'pv-sheet';
  el.setAttribute('aria-labelledby', 'pv-sheet-h');
  el.innerHTML = html;
  document.body.append(el);
  const first = () => (el.querySelector('[data-autofocus]') || el.querySelector('input,select,textarea,button'))?.focus();
  const self = {
    el,
    busy: false,
    open: true,
    close() {
      if (!self.open) return;
      self.open = false;
      if (el.open) el.close();
      el.remove();
      if (back?.isConnected) back.focus({ preventScroll: true });
    },
    /** Redraw the inside; focus goes to sel, else to the sheet's first field. */
    set(h, sel = null) {
      el.innerHTML = h;
      const to = sel && el.querySelector(sel);
      if (to) to.focus();
      else first();
    },
  };
  el.addEventListener('cancel', (e) => {
    e.preventDefault();
    if (!self.busy) self.close();
  });
  el.addEventListener('click', (e) => {
    if (e.target.closest('[data-close]')) {
      if (!self.busy) self.close();
      return;
    }
    onClick?.(e, self);
  });
  el.addEventListener('submit', (e) => {
    e.preventDefault();
    if (!self.busy) onSubmit?.(e, self);
  });
  el.showModal();
  first();
  return self;
}

// the toolbar's menus (Filter, more, a person's more) are the kit's menu (ui/ctx.js): under its button on a computer, a
// bottom sheet on a phone (PHONE-PLAN.md phase 2). The views still write each menu as buttons (people.view.js
// filterMenu, moreMenu, personMenu); this reads them into the kit's items: the chosen one says "On", a count shows on
// the right, a link item opens its address.
let menu = null; // { btn }
function closeMenu() {
  if (!menu) return;
  menu.btn.setAttribute('aria-expanded', 'false');
  menu = null;
  closeKitMenu();
}
/** The kit's items from a view's menu HTML, and the elements behind them (their data-* say what a pick does). */
export function menuItems(html, doc = document) {
  const box = doc.createElement('div');
  box.innerHTML = html;
  const els = [];
  const items = [];
  for (const el of box.children) {
    if (el.matches('hr')) {
      if (items.length && items[items.length - 1] !== '-') items.push('-');
      continue;
    }
    if (!el.matches('.pv-mi')) continue;
    const value = el.querySelector('.pv-miv')?.textContent || '';
    const on = el.getAttribute('aria-checked') === 'true';
    items.push({ key: String(els.length), label: el.querySelector('span')?.textContent || el.textContent.trim(), kbd: on ? 'On' : value });
    els.push(el);
  }
  return { items, els };
}
/** A menu under a toolbar button. onPick(event, element) gets the pick, with the element's data-* as the view drew them. */
function openMenu(btn, html, onPick) {
  const again = menu?.btn === btn;
  closeMenu();
  if (again || !html) return;
  const { items, els } = menuItems(html);
  if (!items.length) return;
  const r = btn.getBoundingClientRect();
  menu = { btn };
  btn.setAttribute('aria-expanded', 'true');
  const el = openKitMenu(r.left, r.bottom + 4, items, (k) => {
    if (menu?.btn === btn) closeMenu();
    const item = els[Number(k)];
    if (!item) return;
    if (item.matches('a[href]')) return void (location.href = item.getAttribute('href'));
    onPick(null, item);
  }, { back: btn });
  el.setAttribute('aria-label', btn.getAttribute('aria-label') || btn.textContent.trim());
  // the kit closes its menu on Esc, a tap away or a scroll: the button no longer says it is open
  const watch = new MutationObserver(() => {
    if (el.isConnected) return;
    watch.disconnect();
    if (menu?.btn === btn) {
      menu = null;
      btn.setAttribute('aria-expanded', 'false');
    }
  });
  watch.observe(document.body, { childList: true });
}

const trackShort = (name) => String(name || '').replace(/\bAI\b/g, '').replace(/\bSafety\b/g, '').replace(/\s+/g, ' ').trim() || name;

// ---------- the page ----------

export function mountPeople(root, { api, review, wl = waitlistBackend(review) }) {
  const q0 = review.q;
  const firstTab = q0.get('tab');
  const st = {
    cohortId: null,
    zone: null,
    tab: firstTab === 'waitlist' || Object.hasOwn(TABS, firstTab) ? firstTab : 'participants',
    filter: pickFilter(q0.get('filter')) || pickFilter(review.filter),
    trackId: null,
    q: '',
    page: null,
    counts: null,
    tracks: null,
    picked: new Map(), // uid -> name, for Write to n people (kept across pages, cleared when the cohort changes)
    selecting: false, // the boxes beside each name show only while choosing people
    wl: { view: null, error: null, tracks: [], track: null, all: false },
    wlCounts: {}, // trackId -> people still on that list (Waiting and Offered), for the Waitlist tab's number (U44)
  };
  let person = null; // the open person: { uid, story, historyAll }
  let personSeq = 0;
  let fromList = false; // the person was opened from this list, so Back can go back in the browser history
  let seq = 0;
  let lastKey = null;
  liveRegion('pp-say');

  const page = document.createElement('div');
  const personBox = document.createElement('div');
  personBox.hidden = true;
  // on a phone (PHONE-PLAN.md phase 2) the list's toolbar sits in the page under the large title, not in the frame's bar:
  // the title, the search field, then the three tabs. On a computer this stays empty and hidden.
  const head = document.createElement('div');
  head.className = 'pv-phead';
  head.innerHTML = '<h1 class="pv-plt">People</h1><div class="pv-pbar" data-pbar></div>';
  const pbar = head.lastElementChild;
  root.replaceChildren(head, page, personBox);
  const sub = document.getElementById('ax-sub');
  const bar = sub?.closest('.ax-bar') || null;
  const phone = window.matchMedia?.(PHONE_MEDIA);
  const barHost = () => (phone?.matches ? pbar : sub);

  const zoneOf = (r) => st.zone || r?.homeZone;
  // the Waitlist tab says its number like the other two (U44): the sum over the tracks, once every track is known
  const wlTotal = () => {
    const ids = (st.wl.tracks || []).map((t) => t.id);
    return ids.length && ids.every((id) => Number.isInteger(st.wlCounts[id])) ? ids.reduce((n, id) => n + st.wlCounts[id], 0) : null;
  };
  const withWaitlist = (c) => {
    const n = wlTotal();
    return n == null ? c : { ...(c || {}), waitlist: n };
  };
  const stillOn = (view) => (view?.rows || []).filter((r) => r.state === 'Waiting' || r.state === 'Offered').length;
  const wlTracksOf = async () => (wl.tracks ? await wl.tracks() : (st.tracks || window.aisinShell?.cohort?.tracks || []).filter((t) => t && t.id && t.active !== false).map((t) => ({ id: t.id, name: t.name || t.id })));
  /** Each track's number: the sample's tracks carry it; otherwise the track's own list, read once per cohort and track. */
  async function countWaitlist() {
    const cohort = st.cohortId;
    if (!cohort) return;
    try {
      const tracks = await wlTracksOf();
      if (cohort !== st.cohortId) return;
      if (!st.wl.tracks.length) st.wl.tracks = tracks;
      const zone = st.zone || Intl.DateTimeFormat().resolvedOptions().timeZone;
      await Promise.all(tracks.filter((t) => !Number.isInteger(st.wlCounts[t.id])).map(async (t) => {
        const n = Number.isInteger(t.count) ? t.count : stillOn(await wl.list({ cohortId: cohort, trackId: t.id, zone }));
        if (cohort === st.cohortId) st.wlCounts[t.id] = n;
      }));
      if (cohort === st.cohortId && !person) drawBar();
    } catch {
      /* no number on the tab: the list itself says what went wrong when it is opened */
    }
  }
  const vm = () => {
    const p = st.page || { items: [], tracks: [] };
    const tracks = (p.tracks?.length ? p.tracks : st.tracks || []).map((t) => ({ ...t, short: trackShort(t.name) }));
    const a = st.tab === 'waitlist' ? W.asks(st.wl.view) : null;
    return {
      ...p,
      tab: st.tab,
      filter: st.filter,
      trackId: st.trackId,
      q: st.q,
      counts: withWaitlist(st.counts),
      total: st.counts ? (st.filter ? st.counts[st.filter] : st.counts[st.tab]) : null,
      pageSize: PAGE_SIZE,
      tracks,
      can: p.can || st.can || null,
      picked: st.picked,
      selecting: st.selecting,
      wlTracks: st.wl.tracks,
      wlTrack: st.wl.track,
      wlClose: a?.close?.id || null,
    };
  };

  // the toolbar: its frame is drawn once (so the search field keeps what is typed), the tabs and buttons each time
  function drawBar() {
    head.hidden = !!person;
    const host = barHost();
    if (!host || person) return;
    bar?.classList.remove('pv-person');
    const other = host === sub ? pbar : sub;
    if (other?.querySelector('[data-slot="seg"]')) other.innerHTML = '';
    if (!host.querySelector('[data-slot="seg"]')) host.innerHTML = V.barShell(st.q);
    const m = vm();
    keepFocus(host, () => {
      host.querySelector('[data-slot="seg"]').innerHTML = V.segHtml(m);
      host.querySelector('[data-slot="acts"]').innerHTML = V.actsHtml(m);
    });
    host.querySelector('[data-search]').hidden = st.tab === 'waitlist';
  }
  phone?.addEventListener?.('change', () => drawBar());
  // pull the list down at the top and the search field comes out from under the title (it stays out while it holds words)
  {
    const scroller = root.closest('.ax-content') || document.scrollingElement;
    let y0 = null;
    const reveal = () => {
      if (pbar.classList.contains('pv-sopen')) return;
      pbar.classList.add('pv-sopen');
    };
    scroller?.addEventListener('touchstart', (e) => (y0 = (scroller.scrollTop || 0) <= 0 ? e.touches[0].clientY : null), { passive: true });
    scroller?.addEventListener('touchmove', (e) => {
      if (y0 != null && e.touches[0].clientY - y0 > 48) reveal();
    }, { passive: true });
    scroller?.addEventListener('wheel', (e) => {
      if (e.deltaY < -20 && (scroller.scrollTop || 0) <= 0) reveal();
    }, { passive: true });
    if (st.q) reveal();
  }

  const body = () => {
    if (!st.cohortId) return V.renderLoading('Choose a cohort in the menu');
    if (st.tab === 'waitlist') return st.wl.error ? W.renderWaitlistFailure(st.wl.error) : W.renderWaitlist(st.wl.view, { all: st.wl.all });
    return st.page ? V.renderList(vm()) : V.renderLoading();
  };
  // every redraw keeps the focused control (a row, a box, Show more), else the page title
  const draw = () => {
    keepFocus(page, () => (page.innerHTML = V.renderPage(body(), { alumni: st.tab !== 'waitlist' && !!st.cohortId && V.mayFollowAlumni(window.aisinShell?.me, !!review.mock), mock: !!review.mock })), ['h1']);
    upgradeFaces(page);
    drawBar();
  };

  async function loadWaitlist() {
    const mine = ++seq;
    st.wl.view = null;
    st.wl.error = null;
    draw();
    try {
      const tracks = await wlTracksOf();
      if (mine !== seq) return;
      st.wl.tracks = tracks;
      if (!tracks.some((t) => t.id === st.wl.track)) st.wl.track = tracks.find((t) => t.id === st.trackId)?.id || tracks[0]?.id || null;
      const zone = st.zone || Intl.DateTimeFormat().resolvedOptions().timeZone;
      const view = st.wl.track ? await wl.list({ cohortId: st.cohortId, trackId: st.wl.track, zone }) : null;
      if (mine !== seq) return;
      st.wl.view = view || { rows: [], approvals: [] };
      if (view && st.wl.track) st.wlCounts[st.wl.track] = stillOn(view); // the number follows what the list now shows
    } catch (e) {
      if (mine !== seq) return;
      st.wl.error = e;
    }
    draw();
  }

  async function load(more = false) {
    closeMenu();
    if (!st.cohortId) return draw();
    if (st.tab === 'waitlist') return loadWaitlist();
    const before = more ? st.page?.items.length || 0 : 0;
    const mine = ++seq;
    if (!more) {
      st.page = null;
      draw();
    }
    try {
      const ask = () => api.listPeople({ cohortId: st.cohortId, tab: st.tab, filter: st.filter, trackId: st.trackId, view: 'checklist', q: st.q, cursor: more ? st.page?.next : null, limit: PAGE_SIZE });
      const keep = (d) => {
        if (d.counts) st.counts = d.counts;
        if (d.tracks) st.tracks = d.tracks;
        if (d.can) st.can = d.can;
      };
      let r;
      if (more || st.q) r = await ask();
      else {
        // the first page of a list: what this tab showed last time at once, then the fresh page
        const key = `people:${st.cohortId}:${st.tab}:${st.filter}:${st.trackId}:checklist`;
        const again = key === lastKey; // a reload after a change: the kept copy is older than the change, never shown
        lastKey = key;
        r = await paintRead(review, key, ask, (d) => {
          if (again || mine !== seq || st.page) return;
          keep(d);
          st.page = d;
          draw();
        });
      }
      if (mine !== seq) return;
      keep(r);
      st.page = more ? { ...r, items: [...st.page.items, ...r.items] } : r;
      draw();
      // show everyone (owner rule): keep reading pages until the list is complete, never a "Show more" button
      if (st.page?.next && !st.q) return load(true);
      if (more) page.querySelector('[data-body] .pp-li')?.querySelector('a');
      openFromHash();
    } catch (e) {
      if (mine !== seq) return;
      const box = page.querySelector('[data-body]');
      if (box) keepFocus(page, () => (box.innerHTML = V.renderFailure(e)), ['[data-retry]', 'h1']);
      else page.innerHTML = V.renderPage(V.renderFailure(e));
    }
  }

  // ---------- Write to people (cohortEmailSelected) ----------

  function openEmail(list, done = () => {}) {
    if (!list.length) return;
    if (list.length > MAX_EMAIL) return tell(`Choose at most ${MAX_EMAIL} people at a time. ${list.length} are chosen.`);
    const rid = requestId(); // one id per sheet, so a double tap or a retry never sends twice
    openSheet(V.emailSheet(list), {
      async onSubmit(e, sh) {
        const form = e.target;
        const values = { subject: form.subject.value.trim(), body: form.body.value.trim() };
        const problem = emailProblem(values);
        if (problem) return sh.set(V.emailSheet(list, { problem: problem.text, values, field: problem.field }), `[name=${problem.field}]`);
        sh.busy = true;
        sh.set(V.emailSheet(list, { values, busy: true }), '[type=submit]');
        try {
          const r = await api.emailSelected({ cohortId: st.cohortId, uids: list.map((p) => p.uid), subject: values.subject, body: values.body, requestId: rid });
          sh.busy = false;
          sh.close();
          if (!(await showHeld(api, r, `Sending to ${V.people(list.length)}`))) tell(V.sentWords(r, list.length));
          done();
        } catch (err) {
          sh.busy = false;
          const n = Array.isArray(err?.details?.problems) ? err.details.problems.length : 0;
          sh.set(V.emailSheet(list, { problem: `${plain(err?.message, 'Could not send. Try again.')}${n ? ` (${n})` : ''}`, values, field: 'body' }), '[name=body]');
        }
      },
    });
  }

  function emailPicked() {
    const list = [...st.picked].map(([uid, name]) => ({ uid, name }));
    openEmail(list, () => {
      st.picked.clear();
      st.selecting = false;
      draw();
    });
  }

  // ---------- Add a facilitator (cohortAddFacilitator) ----------

  function openAddFacilitator() {
    const tracks = (st.page?.tracks || st.tracks || []).map((t) => ({ id: t.id, name: t.name }));
    let values = { trackId: st.trackId || tracks[0]?.id || '' };
    const send = async (sh, confirmSpelling) => {
      sh.busy = true;
      sh.set(V.facilitatorSheet({ tracks, values, busy: true }), '[type=submit]');
      try {
        const r = await api.addFacilitator({ cohortId: st.cohortId, ...values, confirmSpelling });
        sh.busy = false;
        if (r?.state === 'checkSpelling') return sh.set(V.facilitatorSheet({ tracks, values, suggestion: r.suggestion }));
        sh.close();
        if (!(await showHeld(api, r, `Adding ${values.name} as a facilitator`))) {
          tell(r?.state === 'already' ? `${values.name} already has a facilitator place in this cohort.` : `Added ${values.name} as a facilitator. ${inviteWords(r?.invite)}`);
        }
        st.counts = null;
        load();
      } catch (err) {
        sh.busy = false;
        sh.set(V.facilitatorSheet({ tracks, values, problem: plain(err?.message, 'Could not add them. Try again.'), field: 'email' }), '[name=email]');
      }
    };
    openSheet(V.facilitatorSheet({ tracks, values }), {
      onSubmit(e, sh) {
        const f = e.target.elements;
        values = { name: f.name.value.trim(), email: f.email.value.trim(), trackId: f.trackId.value };
        const problem = facilitatorProblem(values, tracks);
        if (problem) return sh.set(V.facilitatorSheet({ tracks, values, problem: problem.text, field: problem.field }), `[name=${problem.field}]`);
        send(sh, false);
      },
      onClick(e, sh) {
        const t = e.target.closest('[data-act]');
        if (!t || sh.busy) return;
        if (t.dataset.act === 'useSuggestion') {
          values = { ...values, email: t.dataset.email };
          send(sh, false);
        } else if (t.dataset.act === 'keepSpelling') send(sh, true);
      },
    });
  }

  // ---------- the Waitlist's sheets ----------

  async function wlRun(fn, okWords) {
    await fn();
    tell(wl.mock ? `${okWords} This is the sample: nothing was saved.` : okWords);
    await loadWaitlist();
  }

  // after a sheet closes over a list that was drawn again: the keyboard goes back to that person's row
  const toRow = (id) => (page.querySelector(`[data-wl-row="${globalThis.CSS?.escape ? CSS.escape(id) : id}"]`) || page.querySelector('h1'))?.focus();

  function openWaitlistRow(id) {
    const view = st.wl.view;
    const r = view?.rows.find((x) => x.id === id);
    if (!r) return;
    let kind = null;
    openSheet(W.rowSheet(r, view), {
      async onClick(e, sh) {
        if (sh.busy) return;
        const ask = e.target.closest('[data-wl-ask]');
        if (ask && W.WL_ACTIONS.includes(ask.dataset.wlAsk)) {
          kind = ask.dataset.wlAsk;
          return sh.set(W.askSheet(kind, r));
        }
        const move = e.target.closest('[data-wl-move]');
        if (!move) return;
        const order = W.movedOrder(view, r.id, Number(move.dataset.wlMove));
        if (!order) return;
        sh.busy = true;
        move.disabled = true;
        try {
          await wlRun(() => wl.reorder({ cohortId: st.cohortId, trackId: st.wl.track, order }), `${r.name} is now number ${order.indexOf(r.id) + 1} of ${order.length}.`);
          sh.busy = false;
          sh.close();
          toRow(r.id);
        } catch (err) {
          sh.busy = false;
          sh.close();
          tell(plain(err?.message, 'Could not change the order. Try again.'));
        }
      },
      async onSubmit(e, sh) {
        if (!kind) return;
        const reason = e.target.reason.value.trim();
        if (!reason) return sh.set(W.askSheet(kind, r, { problem: 'Give a reason. It is kept in the log.' }));
        sh.busy = true;
        sh.set(W.askSheet(kind, r, { reason, busy: true }), '[type=submit]');
        const base = { cohortId: st.cohortId, trackId: st.wl.track, entryId: r.id, reason };
        const call = { remove: () => wl.remove(base), putBack: () => wl.putBack(base), withdraw: () => wl.withdraw({ offerId: r.offer?.id, reason }) }[kind];
        try {
          await wlRun(call, W.doneWords(kind, r));
          sh.busy = false;
          sh.close();
          toRow(r.id);
        } catch (err) {
          sh.busy = false;
          sh.set(W.askSheet(kind, r, { reason, problem: plain(err?.message, 'That did not work. Try again.') }));
        }
      },
    });
  }

  // Offer places, Release places and Close the list email people: one sheet says how many and who, and only its button
  // sends. wlBusy stops a second tap (the main button or the menu) while the first call runs.
  let wlBusy = false;
  const wlButtons = (off) => {
    for (const b of page.querySelectorAll('[data-wl-approve]')) b.disabled = off;
  };
  function wlApprove(approvalId) {
    closeMenu();
    if (wlBusy) return;
    const ask = W.approvalAsk(st.wl.view, approvalId);
    if (!ask) return;
    openSheet(W.approveSheet(ask), {
      async onSubmit(e, sh) {
        if (wlBusy) return;
        wlBusy = true;
        wlButtons(true);
        sh.busy = true;
        sh.set(W.approveSheet(ask, { busy: true }), '[type=submit]');
        try {
          await wlRun(() => wl.approve({ approvalId }), 'Done.');
          sh.busy = false;
          sh.close();
        } catch (err) {
          sh.busy = false;
          sh.set(W.approveSheet(ask, { problem: plain(err?.message, 'That did not work. Try again.') }), '[data-close]');
        } finally {
          wlBusy = false;
          wlButtons(false);
        }
      },
    });
  }

  // ---------- one person, a page of its own ----------

  const drawPerson = (fallback = ['h1']) => {
    if (!person?.story) return;
    keepFocus(personBox, () => (personBox.innerHTML = V.renderPersonPage(person.story, zoneOf(person.story), { historyAll: person.historyAll })), fallback);
    upgradeFaces(personBox);
  };
  function personBar(story) {
    if (!sub) return;
    bar?.classList.add('pv-person');
    keepFocus(sub, () => (sub.innerHTML = V.personBar(story)));
  }

  async function openPersonPage(uid) {
    closeMenu();
    const mine = ++personSeq;
    person = { uid, story: null, historyAll: false };
    page.hidden = true;
    personBox.hidden = false;
    personBox.innerHTML = V.renderPersonLoading();
    head.hidden = true;
    personBar(null);
    root.closest?.('.ax-content')?.scrollTo?.(0, 0);
    try {
      const story = await api.personStory({ cohortId: st.cohortId, uid });
      if (mine !== personSeq) return;
      person.story = story;
      personBox.innerHTML = V.renderPersonPage(story, zoneOf(story));
      upgradeFaces(personBox);
      personBar(story);
    } catch (e) {
      if (mine !== personSeq) return;
      personBox.innerHTML = V.renderPersonFailure(e);
    }
    personBox.querySelector('h1')?.focus();
    // Today's "Correct a mark" arrives here with ?correct=1: the sheet opens once, then the mark leaves the address
    if (new URLSearchParams(location.search).get('correct') === '1' && person?.uid === uid && person.story) {
      const next = new URLSearchParams(location.search);
      next.delete('correct');
      history.replaceState(null, '', `${location.pathname}${next.size ? `?${next}` : ''}${location.hash}`);
      openCorrect();
    }
  }

  function closePersonPage() {
    if (!person) return;
    closeMenu();
    const uid = person.uid;
    personSeq += 1;
    person = null;
    personBox.hidden = true;
    personBox.innerHTML = '';
    page.hidden = false;
    if (sub) sub.innerHTML = '';
    drawBar();
    const id = globalThis.CSS?.escape ? CSS.escape(uid) : uid.replace(/["\\]/g, '\\$&');
    (page.querySelector(`[data-person="${id}"]`) || page.querySelector('h1'))?.focus();
  }

  /** The person's story again after a change (their page stays open, the fold as it was). */
  async function refreshPerson() {
    if (!person) return;
    const mine = personSeq;
    const uid = person.uid;
    const story = await api.personStory({ cohortId: st.cohortId, uid });
    if (mine !== personSeq || person?.uid !== uid) return;
    person.story = story;
    drawPerson();
    personBar(story);
  }

  async function olderHistory(btn) {
    const story = person?.story;
    if (!story) return;
    if (!person.historyAll && story.timeline.items.length > V.HISTORY_SHOWN) {
      person.historyAll = true;
      return drawPerson();
    }
    if (!story.timeline.next) return;
    btn.disabled = true;
    btn.textContent = 'Loading';
    const mine = personSeq;
    try {
      const r = await api.personStory({ cohortId: st.cohortId, uid: person.uid, cursor: story.timeline.next });
      if (mine !== personSeq) return;
      person.story = { ...story, timeline: { items: [...story.timeline.items, ...r.timeline.items], next: r.timeline.next } };
      person.historyAll = true;
      drawPerson();
    } catch {
      if (mine !== personSeq) return;
      drawPerson();
      tell('Could not load older history. Try again.');
    }
  }

  function openCorrect() {
    const story = person?.story;
    if (!story || !V.correctable(story).length) return;
    const zone = zoneOf(story);
    const uid = person.uid;
    openSheet(V.correctSheet(story, zone), {
      async onSubmit(e, sh) {
        const f = e.target;
        const values = { number: Number(f.number.value), to: f.to.value, reason: f.reason.value.trim() };
        const problem = correctionProblem({ ...values, sessionCount: story.sessions.length });
        if (problem) return sh.set(V.correctSheet(story, zone, { problem: V.classWords(problem), values }), '[name=reason]');
        sh.busy = true;
        sh.set(V.correctSheet(story, zone, { values, busy: true }), '[type=submit]');
        try {
          const version = story.sessions[values.number - 1]?.mark?.version ?? null;
          await api.correctMark({ cohortId: st.cohortId, uid, ...values, version });
          sh.busy = false;
          sh.close();
          tell(`Class ${values.number} corrected. It is in the log, and ${story.person.name} gets one short email.`);
          refreshPerson().catch(() => {});
          load();
        } catch (err) {
          sh.busy = false;
          sh.set(V.correctSheet(story, zone, { problem: V.classWords(plain(err?.message, 'Could not save the correction. Try again.')), values }), '[name=reason]');
        }
      },
    });
  }

  function openFromHash() {
    const m = /^#person-([A-Za-z0-9_-]{1,128})$/.exec(location.hash);
    if (!m) closePersonPage();
    else if (person?.uid !== m[1]) openPersonPage(m[1]);
  }

  // ---------- taps ----------

  function act(name, t) {
    if (name === 'email') return emailPicked();
    if (name === 'addFacilitator') return openAddFacilitator();
    if (name === 'select') {
      st.selecting = true;
      draw();
      return (page.querySelector('[data-pick-all]') || page.querySelector('[data-pick]'))?.focus();
    }
    if (name === 'selectDone') {
      st.selecting = false;
      st.picked.clear();
      return draw();
    }
    if (name === 'write' && person?.story) return openEmail([{ uid: person.uid, name: person.story.person.name }]);
    if (name === 'correct') return openCorrect();
    if (name === 'history') return olderHistory(t);
    // the member gallery's consent, read only (people-consent.js)
    if (name === 'consent') return import('./people-consent.js').then((C) => C.openConsent(openSheet, { mock: !!review.mock }));
    return null;
  }

  // the people chosen for Write to n people belong to the list they were chosen in: a new tab, filter, track or search clears them
  const dropPicks = () => st.picked.clear();

  // a choice that changes which people the list asks for (a tab, a filter, a track)
  function choose(t) {
    dropPicks();
    if (t.hasAttribute('data-filter-clear')) st.filter = null;
    else if (t.dataset.tab) {
      if (t.dataset.tab !== st.tab) st.wl.all = false;
      st.tab = t.dataset.tab;
      st.filter = null;
      st.counts = st.tab === 'waitlist' ? st.counts : null;
    } else if (t.dataset.filter) {
      st.filter = st.filter === t.dataset.filter ? null : pickFilter(t.dataset.filter);
      if (st.tab === 'waitlist') st.tab = 'participants';
    } else if (t.dataset.track !== undefined) {
      st.trackId = t.dataset.track || null;
      st.counts = null;
    } else if (t.dataset.wlTrack) {
      st.wl.track = t.dataset.wlTrack;
      st.wl.all = false;
    } else return false;
    load();
    return true;
  }

  const menuHtml = { filter: () => V.filterMenu(vm()), more: () => V.moreMenu(vm()), person: () => V.personMenu(person?.story) };
  const onPick = (e, item) => {
    if (item.dataset.act) return act(item.dataset.act, item);
    if (item.dataset.wlApprove) return wlApprove(item.dataset.wlApprove);
    return choose(item);
  };

  const onClick = (e) => {
    const m = e.target.closest('[data-menu]');
    if (m && menuHtml[m.dataset.menu]) return openMenu(m, menuHtml[m.dataset.menu](), onPick);
    const back = e.target.closest('[data-back]');
    if (back) {
      e.preventDefault();
      if (fromList && history.length > 1) history.back();
      else {
        history.pushState(null, '', location.pathname + location.search);
        closePersonPage();
      }
      fromList = false;
      return;
    }
    const a = e.target.closest('[data-act]');
    if (a) return act(a.dataset.act, a);
    const again = e.target.closest('[data-retry]');
    if (again) return person && personBox.contains(again) ? openPersonPage(person.uid) : load();
    if (e.target.closest('[data-person]')) {
      // the link's own #person-<uid> opens the page (hashchange), so the browser's Back returns here
      fromList = true;
      return;
    }
    const more = e.target.closest('[data-more]');
    if (more) {
      more.disabled = true;
      more.textContent = 'Loading';
      return load(true);
    }
    const row = e.target.closest('[data-wl-row]');
    if (row) return openWaitlistRow(row.dataset.wlRow);
    const ok = e.target.closest('[data-wl-approve]');
    if (ok) return wlApprove(ok.dataset.wlApprove);
    if (e.target.closest('[data-wl-all]')) {
      st.wl.all = true;
      draw();
      return page.querySelectorAll('.pp-li')[W.SHOWN]?.querySelector('button')?.focus();
    }
    const t = e.target.closest('[data-tab]');
    if (t) choose(t);
  };
  root.addEventListener('click', onClick);
  sub?.addEventListener('click', onClick);
  // right-click a row: Open, and Copy email when the row carries one (the People power). Names never copy on click.
  bindLinkMenu(page, '[data-ctx="row"]'); // the person page's rows: Open, a new tab, Copy link, Copy email
  bindRowMenu(
    page,
    '[data-person]',
    (el) => [{ key: 'open', label: 'Open' }, ...(el.getAttribute('data-email') ? [{ key: 'email', label: 'Copy email' }] : [])],
    async (key, el) => {
      if (key === 'open') return el.click();
      try {
        await navigator.clipboard.writeText(el.getAttribute('data-email'));
        showToast('Copied the email');
      } catch {
        showToast('Could not copy. Select the text and copy it yourself');
      }
    },
  );

  page.addEventListener('change', (e) => {
    const box = e.target.closest('[data-pick],[data-pick-all]');
    if (!box) return;
    const rows = st.page?.items || [];
    const pick = (p, on) => (on ? st.picked.set(p.uid, p.name) : st.picked.delete(p.uid));
    if (box.hasAttribute('data-pick-all')) for (const p of rows) pick(p, box.checked);
    else {
      const p = rows.find((x) => x.uid === box.dataset.pick);
      if (p) pick(p, box.checked);
    }
    draw();
    announce('pp-say', `${st.picked.size} chosen.`);
  });

  // typing narrows the list after a short pause (Enter answers at once)
  let typing = null;
  const search = (value) => {
    clearTimeout(typing);
    const q = String(value || '').trim().slice(0, 80);
    if (q === st.q) return;
    st.q = q;
    dropPicks();
    load();
  };
  for (const el of [sub, pbar]) el?.addEventListener('input', (e) => {
    if (!e.target.matches('[data-search] input')) return;
    clearTimeout(typing);
    typing = setTimeout(() => search(e.target.value), 250);
  });
  for (const el of [sub, pbar]) el?.addEventListener('submit', (e) => {
    if (!e.target.matches('[data-search]')) return;
    e.preventDefault();
    search(e.target.q.value);
  });

  // a new cohort or a search from the frame goes back to the list (the person's page belongs to the old one)
  const toList = () => {
    if (!person) return;
    history.replaceState(null, '', location.pathname + location.search);
    fromList = false;
    closePersonPage();
  };
  const fromShell = (e) => {
    const d = e?.detail || {};
    const id = root.dataset.cohort || d.cohort?.id || st.cohortId;
    const zone = d.zone || st.zone;
    if (id !== st.cohortId) {
      if (st.cohortId) toList();
      st.cohortId = id;
      st.counts = null;
      st.tracks = null;
      st.can = null;
      st.picked.clear();
      st.selecting = false;
      st.wl = { view: null, error: null, tracks: [], track: null, all: false };
      st.wlCounts = {};
      st.zone = zone;
      load();
      countWaitlist();
    } else if (zone !== st.zone) {
      st.zone = zone;
      if (person) drawPerson();
      else draw();
    }
  };
  document.addEventListener('v2:ready', fromShell);
  document.addEventListener('v2:cohort', fromShell);
  document.addEventListener('v2:zone', fromShell);
  document.addEventListener('v2:search', (e) => {
    toList();
    dropPicks();
    st.q = String(e.detail?.query || '').slice(0, 80);
    if (st.tab === 'waitlist') st.tab = 'participants';
    const field = barHost()?.querySelector('#pv-q');
    if (field) field.value = st.q;
    if (st.q) pbar.classList.add('pv-sopen');
    load();
  });
  window.addEventListener('hashchange', openFromHash);

  const ctx = shellContext(root, review);
  st.cohortId = ctx.cohortId;
  st.zone = ctx.zone;
  load();
  countWaitlist();
  return { state: st, reload: load };
}

export async function mountFromPage(id = 'people-v3') {
  const root = document.getElementById(id);
  if (!root) return;
  const review = reviewOf();
  // the sidebar's People row asks for See people (admin-v2/shell.js PAGES: people); so does the page, before it reads
  // anything. The cohort switch gives the page again, or takes it away, the same way.
  const shell = await K.waitShell();
  const may = () => K.allowed(window.aisinShell || shell, ['peopleView']);
  const ok = may();
  document.addEventListener('v2:cohort', () => may() !== ok && location.reload());
  if (!ok) {
    root.innerHTML = gateHtml('People', needPower('People'));
    return;
  }
  try {
    const api = await backendFor(review);
    mountPeople(root, { api, review });
  } catch (e) {
    root.innerHTML = V.renderPage(V.renderFailure(e));
  }
}
