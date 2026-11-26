// Admin v2 > People > Waitlist (T15, calm pass): the ranked list per track, Edit order (drag or arrow keys; Done saves
// in place, then Undo), offer status as one word, the person sheet (Withdraw offer, Put back, Remove, each with a
// reason), the rules sheet, and the Ask me first item as the one filled button. Vanilla module, no framework.
//
//   mountFromPage()  what waitlist.astro calls: review states from waitlist.mock.json, else live through the callables
//                    of firebase/functions/src/cohort/waitlist.js (cohortWaitlist*) and the shell's cohort (v2:cohort).
//   mountWaitlist(root, { data, api })
//     data  Review states: { mock: true, views: { [state]: { [trackId]: view } }, tracks: [...] }.
//           Live: { cohortId, tracks: [{ id, name }] }.
//     api   live only: { list, reorder, remove, putBack, withdraw, approve }, each (payload) => Promise.
//
// The view comes from the server (buildView): every time is already written in the viewer's zone with the zone name
// (shared/time.js), so this file formats no dates. Review states: ?mock=1 &state=open|ask|paused|before|closed|empty
// &track=<id> &sheet=remove|withdraw|putBack. Review states are off on the live host.

import { isLiveHost } from '../../../../shared/sites.js';
import { esc } from '../../static/esc.js';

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
import mockData from './waitlist.mock.json';
import { icon } from '../../static/vendor/lucide.js';

const LIVE_HOSTS = { test: (h) => isLiveHost(h) }; // the live hosts: the one list in shared/sites.js
const GRIP = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01" stroke-width="3"/></svg>';
const CHEV = icon('chevron-right', { size: 16, cls: 'cm-chev' });
const CLOSE = icon('x', { size: 16 });
const SETTINGS_HREF = '/admin-v2/settings';
// one status word per row (law 10): the tint follows the state, the word is always there
const TONE = { Joined: 'ok', Offered: 'info', Passed: 'warn', Waiting: 'plain', Closed: 'plain', Removed: 'plain', RolledOver: 'plain' };

const SHEETS = {
  remove: { h: (r) => `Remove ${r.name} from the waitlist?`, p: 'They stay out of every offer this cohort. They are not emailed.', ok: 'Remove' },
  withdraw: { h: (r) => `Withdraw the offer to ${r.name}?`, p: 'They get one short email. The place goes to the next person on the list at once.', ok: 'Withdraw offer' },
  putBack: { h: (r) => `Put ${r.name} back on the list?`, p: 'They return at their old rank and can be offered the next free place while offers are still open.', ok: 'Put back' },
};
const ACT_ORDER = ['withdraw', 'putBack', 'remove'];

export function mountWaitlist(root, { data: data0 = {}, api = null } = {}) {
  let data = data0;
  const $ = (s) => root.querySelector(s);
  const q = new URLSearchParams(location.search);
  const review = data.mock === true && q.get('mock') === '1' && !LIVE_HOSTS.test(location.hostname);
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  let tracks = data.tracks || [];
  const st = {
    track: tracks.some((t) => t.id === q.get('track')) ? q.get('track') : tracks[0]?.id,
    view: null,
    order: null, // the Waiting ids in the order on screen, when it differs from the saved one
    edit: false, // Edit order: handles show, rows do not open sheets
    all: false, // Show all: the list past its first few rows (law 4: a few pinned, then Show all)
    undo: null, // the order before the last save, for Undo
    sheet: null,
    busy: false,
  };
  const live = (msg) => {
    $('#wl-live').textContent = msg;
  };
  let undoTimer = 0;
  const toast = (msg, undoOrder) => {
    st.undo = undoOrder || null;
    $('#wl-undo-t').textContent = msg;
    $('#wl-undo').querySelector('button').hidden = !undoOrder;
    $('#wl-undo').hidden = false;
    clearTimeout(undoTimer);
    undoTimer = setTimeout(() => {
      $('#wl-undo').hidden = true;
      st.undo = null;
    }, 8000);
  };
  $('#wl-sheet-x').innerHTML = CLOSE;

  async function load() {
    if (review) {
      const state = q.get('state') || 'open';
      st.view = structuredClone(data.views?.[state]?.[st.track] || data.views?.open?.[st.track]);
    } else if (api) {
      st.view = await api.list({ cohortId: data.cohortId, trackId: st.track, zone });
    }
    st.order = null;
    render();
  }

  const waitingIds = () => st.view.rows.filter((r) => r.state === 'Waiting').map((r) => r.id);
  const canEdit = () => st.view && st.view.phase !== 'closed' && st.view.rows.filter((r) => r.actions.includes('move')).length > 1;
  const actsOf = (r) => ACT_ORDER.filter((a) => r.actions.includes(a) && !(a === 'putBack' && st.view.phase === 'closed'));
  const shownRows = () => {
    if (!st.order) return st.view.rows;
    // the Waiting rows in the new order, in the Waiting slots; every other row where it was
    const byId = new Map(st.view.rows.map((r) => [r.id, r]));
    const queue = st.order.map((id) => byId.get(id));
    return st.view.rows.map((r) => (r.state === 'Waiting' ? queue.shift() : r));
  };
  // the approval that asks for a decision now wins the one filled button; Close the list otherwise lives in More
  const asks = (v) => {
    const low = v.approvals.find((a) => a.kind === 'lowConfirmRate');
    const ask = v.approvals.find((a) => a.kind === 'waitlistOffer');
    const close = v.approvals.find((a) => a.kind === 'waitlistClose');
    return { main: low || ask || close || null, close: low || ask ? close : null };
  };

  function render() {
    const v = st.view;
    if (!v) return;
    const fk = focusKey(root);
    $('#wl-sub').hidden = true; // the segmented control names the track; how offers work is in the rules sheet
    $('#wl-tabs').innerHTML = tracks
      .map((t) => {
        const on = t.id === st.track;
        return `<button class="wl-tab" role="tab" type="button" id="wl-tab-${esc(t.id)}" aria-selected="${on}" tabindex="${on ? 0 : -1}" data-track="${esc(t.id)}">${esc(t.name)}</button>`;
      })
      .join('');
    $('#wl-tabs').hidden = tracks.length < 2;
    $('#wl-list').setAttribute('aria-labelledby', `wl-tab-${st.track}`);
    $('#wl-more').innerHTML = more(v);
    $('#wl-banner').innerHTML = banner(v);
    const rows = shownRows();
    // a few pinned, then Show all (law 4); Edit order always shows every row
    const cap = asks(v).main || v.phase === 'closed' || v.phase === 'before' ? 4 : 6;
    const cut = !st.edit && !st.all && rows.length > cap + 1;
    const more = cut ? `<li class="wl-row"><button class="cm-row is-link" type="button" data-act="all"><span class="cm-rb"><span class="cm-tx"><span class="cm-tt">Show all ${esc(rows.length)}</span></span>${CHEV}</span></button></li>` : '';
    $('#wl-list').innerHTML = rows.length
      ? (cut ? rows.slice(0, cap) : rows).map(row).join('') + more
      : '<li class="wl-empty"><p class="cm-small">Nobody is on this list yet.</p><a class="cm-btn plain" href="/admin-v2/decisions">Open decisions</a></li>';
    $('#wl-list').classList.toggle('is-edit', st.edit);
    $('#wl-help').hidden = !st.edit;
    $('#wl-list-h').textContent = st.edit ? 'Drag to change the order' : 'In rank order';
    $('#wl-list-h').classList.toggle('cm-vh', !st.edit);
    $('#wl-rules-row').innerHTML = `<button class="cm-row" type="button" data-act="rules" aria-haspopup="dialog"><span class="cm-rb"><span class="cm-tx"><span class="cm-tt">Rules</span><span class="cm-ts">${esc(`${v.mode}, ${v.replyHours} hours to reply, offers until ${v.lastOfferText || 'not set yet'}`)}</span></span>${CHEV}</span></button>`;
    refocus(root, fk);
  }

  function more(v) {
    if (st.edit) return '';
    const { close } = asks(v);
    const items = [];
    if (canEdit()) items.push(`<button class="cm-mi" type="button" role="menuitem" data-act="edit">${icon('pencil', { size: 16, cls: 'cm-ic' })}Edit order</button>`);
    if (close) items.push(`<button class="cm-mi" type="button" role="menuitem" data-act="approve" data-id="${esc(close.id)}">${icon('circle-x', { size: 16, cls: 'cm-ic' })}Close the list</button>`);
    items.push(`<a class="cm-mi" role="menuitem" href="${SETTINGS_HREF}">${icon('sliders-horizontal', { size: 16, cls: 'cm-ic' })}Waitlist settings</a>`);
    return `<details class="cm-more"><summary class="cm-circ" aria-label="More">${icon('ellipsis', { size: 20 })}</summary><div class="cm-menu" role="menu">${items.join('')}</div></details>`;
  }

  function banner(v) {
    if (st.edit) {
      return '<div class="cm-acts wl-acts"><button class="cm-btn fill" type="button" data-act="save-order">Done</button><button class="cm-btn plain" type="button" data-act="cancel-edit">Cancel</button></div>';
    }
    const { main } = asks(v);
    const say = (text, btn) => `<div class="wl-ask"><p class="cm-small">${text}</p>${btn ? `<div class="cm-acts">${btn}</div>` : ''}</div>`;
    const fill = (a, label) => `<button class="cm-btn fill" type="button" data-act="approve" data-id="${esc(a.id)}">${esc(label)}</button>`;
    if (main?.kind === 'lowConfirmRate') {
      const p = main.payload;
      return say(
        `Paused: ${esc(p.confirmedShare)} percent confirmed, ${esc(p.minShare)} needed${p.bounceShare > 10 ? `, ${esc(p.bounceShare)} percent bounced` : ''}. Check the emails reached people.`,
        fill(main, 'Release places'),
      );
    }
    if (main?.kind === 'waitlistOffer') {
      const n = main.payload.seats;
      return say(`${esc(n)} place${n === 1 ? ' is' : 's are'} free, ${esc(v.replyHours)} hours each to confirm.`, fill(main, n === 1 ? 'Offer the place' : `Offer ${n} places`));
    }
    if (main?.kind === 'waitlistClose') {
      return say(`Week 1 is over. ${esc(main.payload.waiting)} still waiting get the next cohort link.`, fill(main, 'Close the list'));
    }
    if (v.phase === 'closed') return say('Offers are closed. Offers already out stay valid.');
    if (v.phase === 'before') return say(`Offers start ${esc(v.firstOfferText)}.`);
    return '';
  }

  function row(r) {
    const done = ['Joined', 'Closed', 'Removed', 'RolledOver'].includes(r.state);
    const acts = actsOf(r);
    const note = r.note || r.zone || 'Zone not set';
    const word = `<span class="cm-word ${TONE[r.state] || 'plain'}">${esc(r.stateLabel)}</span>`;
    const pos = `<span class="wl-pos">${r.position ? esc(r.position) : ''}</span>`;
    const body = `<span class="cm-rb"><span class="cm-tx"><span class="cm-tt">${esc(r.name)}</span><span class="cm-ts">${esc(note)}</span></span>${word}${!st.edit && acts.length ? CHEV : ''}</span>`;
    const cls = `wl-row${done ? ' is-done' : ''}`;
    if (st.edit) {
      const handle = r.actions.includes('move')
        ? `<button class="wl-handle" type="button" data-act="grip" data-id="${esc(r.id)}" aria-label="Move ${esc(r.name)}, position ${esc(r.position)} of ${waitingIds().length}">${GRIP}</button>`
        : '<span class="wl-handle-gap"></span>';
      return `<li class="${cls}" data-id="${esc(r.id)}"><div class="cm-row">${handle}${body}</div></li>`;
    }
    if (!acts.length) return `<li class="${cls}" data-id="${esc(r.id)}"><div class="cm-row">${pos}${body}</div></li>`;
    return `<li class="${cls}" data-id="${esc(r.id)}"><button class="cm-row" type="button" data-act="person" data-id="${esc(r.id)}" aria-haspopup="dialog">${pos}${body}</button></li>`;
  }

  const closeBtn = `<div class="cm-grab" aria-hidden="true"></div><div class="cm-sheet-bar"><button class="cm-circ sm" type="button" data-act="close" aria-label="Close">${CLOSE}</button></div>`;
  const factRow = ([k, val, sub]) =>
    `<li class="cm-row"><span class="cm-rb"><span class="cm-tx"><span class="cm-tt">${esc(k)}</span>${sub ? `<span class="cm-ts">${esc(sub)}</span>` : ''}</span><span class="cm-val">${esc(val)}</span></span></li>`;

  // the person sheet: what is happening with them, and their action (each opens its reason sheet)
  function openPerson(id) {
    const r = st.view.rows.find((x) => x.id === id);
    if (!r) return;
    const o = r.offer;
    const lines = [
      ['Status', r.stateLabel],
      ['Zone', r.zone || 'Zone not set'],
      r.position ? ['Position', `${r.position} of ${waitingIds().length}`] : null,
      o?.sentText ? ['Offer sent', o.sentText] : null,
      o?.deadlineText ? ['Reply by', o.deadlineText] : null,
      o && Number.isInteger(o.remindersTotal) ? ['Reminders', `${o.remindersSent} of ${o.remindersTotal} sent`] : null,
    ].filter(Boolean);
    const d = $('#wl-person');
    d.innerHTML = `${closeBtn}
      <h2 id="wl-person-h" tabindex="-1">${esc(r.name)}</h2>
      ${r.note ? `<p class="cm-lead">${esc(r.note)}</p>` : ''}
      <ul class="cm-group">${lines.map(factRow).join('')}</ul>
      <div class="cm-stack">${actsOf(r)
        .map((a, i) => `<button class="cm-btn ${i === 0 ? 'fill' : 'plain'}" type="button" data-act="sheet" data-sheet="${a}" data-id="${esc(r.id)}">${esc(SHEETS[a].ok)}</button>`)
        .join('')}</div>`;
    d.showModal();
    d.querySelector('h2').focus();
  }

  function openRules() {
    const v = st.view;
    const lines = [
      ['Offer a place', v.mode, `Next in line: ${v.passOnMode}`],
      ['Reply window', `${v.replyHours} hours`, v.reminders ? `${v.reminders} reminder${v.reminders === 1 ? '' : 's'}, email and app notice` : 'No reminders'],
      ['Offers until', v.lastOfferText || 'Not set yet', 'End of week 1'],
      ['Seats', `${v.seats.taken} of ${v.seats.capacity} taken`, v.seats.free ? `${v.seats.free} free` : 'None free'],
    ];
    const d = $('#wl-rules');
    d.innerHTML = `${closeBtn}
      <h2 id="wl-rules-h" tabindex="-1">Waitlist rules</h2>
      <p class="cm-lead">${esc(v.trackName)}. The top person gets the next free place until the end of week 1. People never see their rank.</p>
      <ul class="cm-group">${lines.map(factRow).join('')}</ul>
      <p class="cm-small wl-how">Places not confirmed by the deadline go to this list; a declined place goes at once. After week 1 a free place stays empty, and an offer already out stays valid until its deadline.</p>
      <div class="cm-stack"><a class="cm-btn gray" href="${SETTINGS_HREF}">Change in Settings</a></div>`;
    d.showModal();
    d.querySelector('h2').focus();
  }

  // ----- reordering in Edit order: arrow keys on the handle, or pointer drag -----
  function move(id, delta) {
    const ids = st.order ? [...st.order] : waitingIds();
    const i = ids.indexOf(id);
    const j = i + delta;
    if (i < 0 || j < 0 || j >= ids.length) return;
    ids.splice(j, 0, ids.splice(i, 1)[0]);
    setOrder(ids);
    const name = st.view.rows.find((r) => r.id === id)?.name;
    live(`${name}, now position ${j + 1} of ${ids.length}. Press Done to keep it.`);
    root.querySelector(`.wl-handle[data-id="${CSS.escape(id)}"]`)?.focus();
  }
  function setOrder(ids) {
    const saved = waitingIds();
    st.order = ids.join() === saved.join() ? null : ids;
    render();
  }

  root.addEventListener('keydown', (e) => {
    const h = e.target.closest?.('.wl-handle');
    if (h && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
      e.preventDefault();
      move(h.dataset.id, e.key === 'ArrowUp' ? -1 : 1);
    }
    const tab = e.target.closest?.('.wl-tab');
    if (tab && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
      const i = tracks.findIndex((t) => t.id === tab.dataset.track);
      const next = tracks[(i + (e.key === 'ArrowRight' ? 1 : tracks.length - 1)) % tracks.length];
      switchTrack(next.id).then(() => root.querySelector(`#wl-tab-${CSS.escape(next.id)}`)?.focus());
    }
    if (e.key === 'Escape') root.querySelector('details.cm-more[open]')?.removeAttribute('open');
  });

  let drag = null;
  root.addEventListener('pointerdown', (e) => {
    const h = e.target.closest?.('.wl-handle');
    if (!h || e.button !== 0) return;
    const li = h.closest('.wl-row');
    drag = { id: h.dataset.id, li, y: e.clientY };
    li.classList.add('is-moving');
    h.setPointerCapture(e.pointerId);
  });
  root.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const rowsEls = [...root.querySelectorAll('.wl-row')].filter((el) => el !== drag.li && el.querySelector('.wl-handle'));
    const over = rowsEls.find((el) => {
      const b = el.getBoundingClientRect();
      return e.clientY > b.top && e.clientY < b.bottom;
    });
    if (!over) return;
    const ids = st.order ? [...st.order] : waitingIds();
    const to = ids.indexOf(over.dataset.id);
    const from = ids.indexOf(drag.id);
    if (to < 0 || from < 0 || to === from) return;
    ids.splice(to, 0, ids.splice(from, 1)[0]);
    setOrder(ids);
    drag.li = root.querySelector(`.wl-row[data-id="${CSS.escape(drag.id)}"]`);
    drag.li?.classList.add('is-moving');
  });
  const endDrag = () => {
    if (!drag) return;
    drag.li?.classList.remove('is-moving');
    const ids = st.order || waitingIds();
    const name = st.view.rows.find((r) => r.id === drag.id)?.name;
    live(`${name}, position ${ids.indexOf(drag.id) + 1} of ${ids.length}.`);
    drag = null;
  };
  root.addEventListener('pointerup', endDrag);
  root.addEventListener('pointercancel', endDrag);

  // ----- buttons -----
  async function switchTrack(id) {
    if (id === st.track) return;
    if (st.order && !confirm('The new order is not saved. Switch track and lose it?')) return;
    st.track = id;
    st.edit = false;
    st.all = false;
    await load();
  }

  async function run(fn, okMsg, { undoOrder = null } = {}) {
    if (st.busy) return;
    st.busy = true;
    try {
      if (!review) await fn();
      live(review ? `${okMsg} (sample page: nothing was saved).` : okMsg);
      await load();
      toast(okMsg, undoOrder);
      return null;
    } catch (err) {
      const msg = plainMsg(err?.message, 'That did not work. Try again.');
      live(msg);
      return msg;
    } finally {
      st.busy = false;
    }
  }
  const closeAll = () => {
    for (const d of root.querySelectorAll('dialog[open]')) d.close();
    root.querySelector('details.cm-more[open]')?.removeAttribute('open');
  };

  document.addEventListener('click', (e) => {
    const m = root.querySelector('details.cm-more[open]');
    if (m && !m.contains(e.target)) m.removeAttribute('open');
  });

  root.addEventListener('click', async (e) => {
    if (e.target.matches?.('dialog[open]')) return e.target.close(); // a tap on the backdrop
    const b = e.target.closest?.('[data-act], .wl-tab');
    if (!b) return;
    if (b.classList.contains('wl-tab')) return switchTrack(b.dataset.track);
    const act = b.dataset.act;
    if (act === 'edit') {
      closeAll();
      st.edit = true;
      render();
      root.querySelector('.wl-handle')?.focus();
      live('Edit order. Drag a person, or use the up and down arrow keys on the handle.');
    } else if (act === 'cancel-edit') {
      st.order = null;
      st.edit = false;
      render();
      live('Order changes undone.');
    } else if (act === 'undo-order') {
      // Undo after a save: the same reorder call, with the order from before
      const order = st.undo;
      $('#wl-undo').hidden = true;
      if (order) await run(() => api.reorder({ cohortId: data.cohortId, trackId: st.track, order }), 'The order is back as it was.');
    } else if (act === 'save-order') {
      const order = st.order;
      const before = waitingIds();
      st.edit = false;
      if (!order) {
        render();
        return;
      }
      await run(() => api.reorder({ cohortId: data.cohortId, trackId: st.track, order }), 'Order saved. The next free place goes to the new top person.', { undoOrder: before });
    } else if (act === 'approve') {
      closeAll();
      await run(() => api.approve({ approvalId: b.dataset.id }), 'Done.');
    } else if (act === 'all') {
      st.all = true;
      render();
      root.querySelectorAll('.wl-row .cm-row')[0]?.focus();
    } else if (act === 'person') {
      openPerson(b.dataset.id);
    } else if (act === 'rules') {
      openRules();
    } else if (act === 'sheet') {
      if ($('#wl-person').open) $('#wl-person').close();
      openSheet(b.dataset.sheet, b.dataset.id);
    } else if (act === 'sheet-cancel') {
      $('#wl-sheet').close();
    } else if (act === 'close') {
      b.closest('dialog')?.close();
    }
  });

  function openSheet(kind, id) {
    const r = st.view.rows.find((x) => x.id === id);
    const s = SHEETS[kind];
    if (!r || !s) return;
    st.sheet = { kind, row: r };
    $('#wl-sheet-h').textContent = s.h(r);
    $('#wl-sheet-p').textContent = s.p;
    $('#wl-sheet-ok').textContent = s.ok;
    $('#wl-reason').value = '';
    $('#wl-err').hidden = true;
    $('#wl-sheet').showModal();
    $('#wl-reason').focus();
  }

  $('#wl-sheet-f').addEventListener('submit', async (e) => {
    e.preventDefault();
    const reason = $('#wl-reason').value.trim();
    if (!reason) {
      $('#wl-err').textContent = 'Give a reason. It is kept in the log.';
      $('#wl-err').hidden = false;
      return;
    }
    const { kind, row: r } = st.sheet;
    const base = { cohortId: data.cohortId, trackId: st.track, entryId: r.id, reason };
    const call = { remove: () => api.remove(base), putBack: () => api.putBack(base), withdraw: () => api.withdraw({ offerId: r.offer?.id, reason }) }[kind];
    const err = await run(call, { remove: `${r.name} removed.`, putBack: `${r.name} is back on the list.`, withdraw: `Offer to ${r.name} withdrawn.` }[kind]);
    if (!err) $('#wl-sheet').close();
    else {
      $('#wl-err').textContent = err;
      $('#wl-err').hidden = false;
    }
  });

  load().then(() => {
    const sheet = review && q.get('sheet');
    if (sheet && SHEETS[sheet]) {
      const want = { remove: 'remove', withdraw: 'withdraw', putBack: 'putBack' }[sheet];
      const r = st.view.rows.find((x) => x.actions.includes(want));
      if (r) openSheet(sheet, r.id);
    }
  });
  return {
    reload: load,
    // the shell switched cohort: same listeners, new data
    setData(d) {
      data = d;
      tracks = d.tracks || [];
      st.track = tracks[0]?.id;
      st.view = null;
      st.edit = false;
      load();
    },
  };
}

// ---------- the page ----------

// The callables, loaded the way the other admin v2 screens load them (firebase/firebase-auth.js names the SDK)
function liveApi() {
  let call;
  const fn = async (name, data) => {
    if (!call) {
      const fb = await import('/firebase/firebase-auth.js');
      const { getFunctions, httpsCallable } = await import(`${fb.SDK}/firebase-functions.js`);
      const f = getFunctions(fb.app, 'asia-south1');
      call = (n, d) => httpsCallable(f, n, { timeout: 40000 })(d).then((r) => r.data);
    }
    return call(name, data);
  };
  return {
    list: (d) => fn('cohortWaitlistList', d),
    reorder: (d) => fn('cohortWaitlistReorder', d),
    remove: (d) => fn('cohortWaitlistRemove', d),
    putBack: (d) => fn('cohortWaitlistPutBack', d),
    withdraw: (d) => fn('cohortWaitlistWithdraw', d),
    approve: (d) => fn('cohortWaitlistApprove', d),
  };
}

export function mountFromPage(doc = document) {
  const root = doc.getElementById('wl');
  if (!root) return null;
  const q = new URLSearchParams(location.search);
  if (q.get('mock') === '1' && !LIVE_HOSTS.test(location.hostname)) return mountWaitlist(root, { data: mockData });
  const api = liveApi();
  let mounted = null;
  const start = (cohort) => {
    if (!cohort?.id) return;
    const tracks = (cohort.tracks || []).filter((t) => t && t.id && t.active !== false).map((t) => ({ id: t.id, name: t.name || t.id }));
    const data = { cohortId: cohort.id, tracks };
    if (mounted) mounted.setData(data);
    else mounted = mountWaitlist(root, { data, api });
  };
  const fixed = root.dataset.cohort;
  if (fixed) start({ id: fixed, tracks: window.aisinShell?.cohort?.tracks || [] });
  doc.addEventListener('v2:ready', (e) => !mounted && start(e.detail?.cohort));
  doc.addEventListener('v2:cohort', (e) => {
    if (!fixed) start(e.detail?.cohort);
  });
  if (!fixed && window.aisinShell?.cohort) start(window.aisinShell.cohort);
  return mounted;
}
