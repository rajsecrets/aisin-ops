// The new Admin (v3), Groups: the taps. The same data and the same callables as admin v2 Times and groups
// (admin-v2/groups.api.js live, admin-v2/groups.mock.js for ?mock=1) and the same rules (admin-v2/groups.model.js:
// moveMember, groupChanges, the versions of LOGIC 4.4). admin-v2/groups.js is the v2 page's own entry (it mounts on
// import), so the few lines that pick the source are repeated here, the same way.
//
// Review states (off on aisafetyindia.org, as every admin page): ?mock=1 &state=published|empty|early|clashes
// &as=operator|viewer &cohortstatus=Onboarding|Running|... (the sample cohort in that status, for the Next tag).
// Cohort: ?cohort=<id>, else the frame's cohort (v2:ready, v2:cohort).
//
// Publish groups (nextstep.js words): the crimson toolbar button opens a confirm that says how many people are told; Tell
// calls the real publish (cohortGroupsPublish, one call per track) and the toast holds Undo for the seconds the server
// returns (cohortGroupsUndo). A guard that blocks it is said in plain words; no size or clash is confirmed on the way.
//
// A person moves by drag (onto another card) or by click (Move to), so nothing needs dragging (WCAG 2.2, 2.5.7).

import { groupChanges, moveMember } from '../admin-v2/groups.model.js';
import * as K from '../admin-v2/inbox.kit.js';
import { needPower } from './plain.js';
import { isRunning } from './sample.story.js';
import * as NS from './nextstep.js';
import { upgradeFaces } from './parts/face.js';
import { bindLinkMenu, bindMenu, copyWithToast, openMenu } from '../ui/ctx.js';
import { PHONE_MEDIA } from '../ui/phone.js';
import { closeSheet, openSheet } from '../ui/sheet.js';
import { mountPeek } from '../ui/peek.js';
import { makeSheet, makeToast } from './sessions.kit.js';
import { afterDraw, classesHref, DRAG_TYPE, dropUid, groupsVm, peekHtml, phoneSheetHtml, publishSheetHtml, renderGroups, renderLoading, renderMessage, useEscape } from './groups.view.js';

const ERRORS = {
  'other-track': 'Groups keep one track. Move people only between groups of their own track.',
  published: 'These groups are published. Changes now are switches and placements, on the People page.',
  full: 'That group is full.',
  'unknown-group': 'That group is gone. The page has the latest groups now.',
  'unknown-person': 'That person is no longer on the board.',
  'not-on-board': 'That person is not on the board.',
};

export function boot({ esc, root = document.getElementById('groups-v3'), loc = location } = {}) {
  if (!root) return;
  useEscape(esc);
  const Q = new URLSearchParams(loc.search);
  if (K.LIVE_HOST.test(loc.hostname)) ['mock', 'state', 'as'].forEach((k) => Q.delete(k));
  const MOCK = Q.get('mock') === '1';
  const doc = root.ownerDocument;
  const toast = makeToast(doc);
  const sheet = makeSheet(doc);
  // review mode only: look at the sample cohort in another status (?cohortstatus=Onboarding), as nextstep.js explains
  const REVIEW_STATUS = NS.reviewStatus(loc.search, loc.hostname);

  const st = { api: null, data: null, board: null, cohortId: '', open: new Set(), menu: null, msg: '', busy: false, seq: 0, gated: false };
  const vm = (over = {}) => groupsVm(st.data, st.board, { ...st, ...over, mock: MOCK, cohortId: MOCK ? '' : st.cohortId, status: NS.statusNow(globalThis.aisinShell?.cohort, REVIEW_STATUS), shell: globalThis.aisinShell ?? null });
  const names = () => new Map(st.board.groups.map((g) => [g.id, g.name]));
  const live = (text) => {
    const r = doc.getElementById('v2-live');
    if (r) r.textContent = text;
  };
  const say = (text) => {
    st.msg = text;
    live(text);
  };

  // draw, then put focus back where it was (or where the tap asked for)
  function draw(focus = null) {
    if (!st.data) return;
    const a = doc.activeElement;
    const keep = focus || (a && root.contains(a) ? (a.dataset.uid ? `[data-uid="${CSS.escape(a.dataset.uid)}"]` : a.dataset.more ? `[data-more="${CSS.escape(a.dataset.more)}"]` : null) : null);
    const m = vm();
    root.innerHTML = renderGroups(m);
    upgradeFaces(root);
    afterDraw(m, root);
    if (peek.isOpen) peek.refresh();
    if (keep) root.querySelector(keep)?.focus();
  }

  async function load() {
    const mine = ++st.seq;
    st.data = null;
    root.innerHTML = renderLoading();
    // the same power as the sidebar row (Groups and times), read before anything is drawn or fetched: the page is
    // built only for someone who holds it in this cohort (the live server still decides)
    const shell = await K.waitShell();
    if (mine !== st.seq) return;
    if (!K.allowed(globalThis.aisinShell || shell, ['groups'])) {
      st.gated = true;
      const bar = doc.getElementById('ax-gp-bar');
      if (bar) bar.innerHTML = ''; // no Suggest button for someone who may not use the page
      root.innerHTML = renderMessage(needPower('Groups and times'), false);
      return;
    }
    st.gated = false;
    try {
      let data;
      if (MOCK) {
        const { mockApi, mockData } = await import('../admin-v2/groups.mock.js');
        let d = mockData({ now: Date.now(), state: Q.get('state') || '' });
        // the running cohort (Cohort 2) has its groups published, A to F (admin-v3/groups.mock.js); the one still being set up shows the suggestion
        if (!Q.get('state') && isRunning((globalThis.aisinShell || shell)?.cohort)) d = (await import('./groups.mock.js')).runningGroups(d);
        // who the sample is: the frame's person (as=owner|operator|...), then this page's own read only state (as=viewer)
        const me = (globalThis.aisinShell || shell)?.me;
        if (me && me.role !== 'admin') d.me = { ...d.me, admin: false, powers: ['groups'] };
        if (Q.get('as') === 'viewer') d.me = { ...d.me, admin: false, powers: ['people'] };
        st.api = mockApi(d);
        data = await st.api.load({ cohortId: d.cohort.id });
        data.me = d.me;
        st.cohortId = d.cohort.id;
      } else {
        if (!st.cohortId) {
          root.innerHTML = renderMessage('Pick a cohort first.');
          return;
        }
        if (!st.api) ({ api: st.api } = await (await import('../admin-v2/groups.api.js')).liveApi());
        data = await st.api.load({ cohortId: st.cohortId });
      }
      if (mine !== st.seq) return;
      st.data = data;
      st.board = { groups: data.groups };
      draw();
    } catch (e) {
      if (mine !== st.seq) return;
      const denied = e?.code === 'permission-denied' || e?.code === 'unauthenticated';
      root.innerHTML = renderMessage(denied ? needPower('Groups and times') : 'Could not load the groups. Check your connection and try again.', !denied);
    }
  }

  async function reload() {
    const fresh = await st.api.load({ cohortId: st.cohortId });
    if (MOCK) fresh.me = st.data.me;
    st.data = fresh;
    st.board = { groups: fresh.groups };
  }

  // back: this move is an Undo (it says where the person is again, and offers no second Undo)
  async function move(uid, toGroupId, { back = false } = {}) {
    st.menu = null;
    const res = moveMember(st.board, uid, toGroupId, st.data.people);
    if (res.error) {
      say(ERRORS[res.error] || 'That move is not possible.');
      return draw(`[data-uid="${CSS.escape(uid)}"]`);
    }
    const changes = groupChanges(st.board, res.board);
    if (!changes.length) return draw(`[data-uid="${CSS.escape(uid)}"]`);
    const before = st.board;
    const person = st.data.people.find((p) => p.uid === uid);
    const fromId = before.groups.find((g) => g.memberUids?.includes(uid))?.id || null;
    st.board = res.board;
    st.open.add(toGroupId); // the card they went to shows everyone, so the moved name can be seen and moved back
    st.msg = '';
    draw(`[data-uid="${CSS.escape(uid)}"]`);
    try {
      const r = await st.api.saveGroups({ cohortId: st.cohortId, changes });
      st.board = { ...st.board, groups: st.board.groups.map((g) => (r?.versions?.[g.id] != null ? { ...g, version: r.versions[g.id] } : g)) };
      // one line at the foot, with Undo (the same toast Classes uses); it replaces the line at the top of the page
      const who = person?.name || 'They';
      const text = back ? `${who} is back in ${names().get(toGroupId)}.` : `${who} moved to ${names().get(toGroupId)}.`;
      live(text);
      toast.show(text, back || !fromId ? {} : { seconds: 10, undo: () => move(uid, fromId, { back: true }) });
    } catch (e) {
      st.board = before;
      say(e?.code === 'aborted' ? 'Someone else changed these groups just now. The page shows the latest.' : 'Could not save that move. Try again.');
      if (e?.code === 'aborted') await reload().catch(() => {});
      draw();
    }
  }

  async function suggest() {
    const m = vm();
    if (!m.suggest || st.busy) return;
    st.busy = true;
    draw();
    try {
      let fresh = null;
      for (const t of m.suggest.tracks) fresh = await st.api.suggestAgain({ cohortId: st.cohortId, trackId: t });
      if (fresh) {
        if (MOCK) fresh.me = st.data.me;
        st.data = fresh;
        st.board = { groups: fresh.groups };
      }
      st.open.clear();
      say('New groups suggested. Nothing is sent until they are published.');
    } catch {
      say('Could not suggest groups. Try again in a minute.');
    } finally {
      st.busy = false;
      draw();
    }
  }

  // Publish groups: the confirm (sheet), then the real publish call per track, then 10 seconds of Undo (the server holds it)
  function publishOpen() {
    const p = vm().publish;
    if (!p || st.pubBusy) return;
    sheet.set(publishSheetHtml(p), '[data-autofocus]');
  }
  async function publishGo() {
    const p = vm().publish;
    if (!p || !p.ok || st.pubBusy) return;
    sheet.close();
    st.pubBusy = true;
    st.menu = null;
    draw();
    const held = []; // one undo token per track published
    let seconds = NS.UNDO_SECONDS;
    let failed = null;
    let told = 0; // people of the tracks whose publish call succeeded: the words never say more than was done
    try {
      for (const t of p.tracks) {
        const r = await st.api.publish({ cohortId: st.cohortId, trackId: t.id, typedTrackName: t.name, sizesConfirmed: false, clashesConfirmed: false });
        told += t.told;
        if (r?.undoToken) held.push(r.undoToken);
        if (Number.isFinite(r?.seconds) && r.seconds > 0) seconds = r.seconds;
      }
    } catch (e) {
      failed = e;
    }
    try {
      await reload();
    } catch {
      /* the page keeps what it had; the next load gets the latest */
    }
    st.pubBusy = false;
    st.open.clear();
    if (failed) say(NS.publishFailed(failed?.message));
    draw();
    if (!held.length) return;
    const w = NS.publishWords({ groups: p.groups, told });
    // what was published can be taken back until the time is up (cohortGroupsUndo, as admin v2 does)
    const text = failed ? `${w.toast} Some groups could not be published.` : w.toast;
    live(text);
    toast.show(text, {
      seconds,
      done: failed ? w.done + ' Some groups could not be published.' : w.done,
      undo: async () => {
        try {
          for (const tok of held) await st.api.undo({ cohortId: st.cohortId, undoToken: tok });
          say(w.undone);
          toast.show(w.undone);
        } catch {
          say('Could not undo. Check the groups, then try again.');
        }
        try {
          await reload();
        } catch {
          /* as above */
        }
        draw();
      },
    });
  }

  // the side peek of a group (ui/peek.js): the group's name opens it; J and K step through the groups
  const peek = mountPeek({
    label: 'Group',
    keys: () => (st.data ? vm().cards.map((c) => c.id) : []),
    render: (id) => peekHtml(vm(), id),
    onShow: () => upgradeFaces(peek.el),
    rowSelector: '[data-row]',
    doc,
  });
  // Move to: on the desktop a panel under the card's people; on a phone (no room beside the card) the kit menu, which is
  // a bottom sheet there, with the same groups (one item each: the name, its time and size)
  const openMove = (uid, el) => {
    peek.close();
    const phone = globalThis.matchMedia?.(PHONE_MEDIA).matches;
    const m = phone ? vm({ menu: uid }).menu : null;
    if (m) {
      const items = m.to.length ? m.to.map((g) => ({ key: g.id, label: `${g.name}, ${g.time}, ${g.n} people` })) : [{ key: '', label: 'No other group of this track takes changes', disabled: true }];
      const r = el?.getBoundingClientRect?.();
      return void openMenu(r ? r.left : 0, r ? r.bottom : 0, items, (to) => to && move(uid, to), { back: el, doc });
    }
    st.menu = uid;
    draw('.ax-gc-menu button');
  };

  // right click (owner rule 9). Bound card first, then names: a right-click on a name opens the name's menu over the card's.
  bindMenu(
    root,
    '[data-ctx="group"]',
    () => [{ key: 'open', label: 'Open' }, { key: 'class', label: 'Open the class' }, '-', { key: 'copy', label: 'Copy group name' }],
    (key, el) => {
      const card = el.closest('[data-group]');
      const id = card?.dataset.group;
      if (!id) return;
      if (key === 'open') peek.open(id, card.querySelector('[data-row]'));
      else if (key === 'class') loc.assign?.(classesHref({ mock: MOCK }));
      else if (key === 'copy') copyWithToast(st.board?.groups.find((g) => g.id === id)?.name || '', 'Copied the group name');
    },
  );
  // a name: Open, Open in a new tab, Copy link, and Move to another group while the group takes changes
  const nameMenu = { extra: (el) => (el.dataset.uid ? [{ key: 'move', label: 'Move to another group' }] : []), onExtra: (key, el) => key === 'move' && openMove(el.dataset.uid, el) };
  bindLinkMenu(root, '[data-ctx="member"]', nameMenu);
  bindLinkMenu(peek.el, '[data-ctx="member"]', nameMenu);

  root.addEventListener('click', (e) => {
    const t = e.target instanceof Element ? e.target : null;
    if (!t) return;
    if (t.closest('[data-retry]')) return void load();
    // the phone: a tap on a face (or Place for someone waiting) opens Move to as a sheet
    const face = t.closest('[data-pface]');
    if (face) {
      const sh = phoneSheetHtml(vm(), face.dataset.pface);
      if (!sh) return;
      const s = openSheet({ title: sh.title, html: sh.html, back: face, doc });
      upgradeFaces(s.el);
      return;
    }
    const open = t.closest('[data-row]');
    if (open) return void peek.open(open.dataset.row, open);
    const to = t.closest('[data-to]');
    if (to && st.menu) return void move(st.menu, to.dataset.to);
    if (t.closest('[data-menu-close]')) {
      const uid = st.menu;
      st.menu = null;
      return draw(uid ? `[data-uid="${CSS.escape(uid)}"]` : null);
    }
    const more = t.closest('[data-more]');
    if (more) {
      const id = more.dataset.more;
      if (st.open.has(id)) st.open.delete(id);
      else st.open.add(id);
      draw(`[data-more="${CSS.escape(id)}"]`);
    }
  });
  // the button in the frame's toolbar, and a group picked in the phone's Move to sheet
  doc.addEventListener('click', (e) => {
    if (!(e.target instanceof Element)) return;
    const pick = e.target.closest('.pt-bs [data-pto]');
    if (pick) {
      closeSheet();
      move(pick.dataset.pwho, pick.dataset.pto);
      return;
    }
    if (e.target.closest('#ax-gp-bar [data-suggest]')) suggest();
    else if (e.target.closest('#ax-gp-bar [data-publish]')) publishOpen();
    else if (e.target.closest('dialog.ax-sh [data-publish-go]')) publishGo();
  });
  doc.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || !st.menu) return;
    const uid = st.menu;
    st.menu = null;
    draw(`[data-uid="${CSS.escape(uid)}"]`);
  });

  // drag a name onto another card. Only a drag that started on this page counts: the name goes in a private type
  // (DRAG_TYPE), and the page remembers whose drag it is; text dragged in from outside is ignored (security review).
  let dragging = '';
  root.addEventListener('dragstart', (e) => {
    const p = e.target instanceof Element ? e.target.closest('[data-uid]') : null;
    if (!p || !e.dataTransfer) return;
    dragging = p.dataset.uid || '';
    e.dataTransfer.setData(DRAG_TYPE, dragging);
    e.dataTransfer.effectAllowed = 'move';
  });
  root.addEventListener('dragend', () => {
    dragging = '';
    root.querySelectorAll('.ax-gcard.over').forEach((c) => c.classList.remove('over'));
  });
  const cardOf = (e) => (e.target instanceof Element ? e.target.closest('.ax-gcard.drop') : null);
  root.addEventListener('dragover', (e) => {
    const c = cardOf(e);
    if (!c || !dragging) return; // not ours: the browser refuses the drop
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
    c.classList.add('over');
  });
  root.addEventListener('dragleave', (e) => {
    const c = cardOf(e);
    if (c && !c.contains(e.relatedTarget)) c.classList.remove('over');
  });
  root.addEventListener('drop', (e) => {
    const c = cardOf(e);
    if (!c) return;
    e.preventDefault();
    c.classList.remove('over');
    const uid = dropUid(e.dataTransfer, dragging);
    dragging = '';
    if (uid) move(uid, c.dataset.group);
  });

  // the cohort: the address, else the frame's choice (and again when it changes)
  const fromShell = (e) => {
    if (MOCK) {
      // the sample has one cohort of groups; only the power can change with the sidebar's cohort
      if (e?.type === 'v2:cohort' && K.allowed(globalThis.aisinShell, ['groups']) === st.gated) load();
      return;
    }
    const id = e?.detail?.cohort?.id || doc.documentElement.dataset.cohort || globalThis.aisinShell?.cohort?.id || '';
    if (!id) {
      if (!st.cohortId) root.innerHTML = renderMessage('Pick a cohort first.');
      return;
    }
    if (id === st.cohortId && !st.gated) return;
    st.cohortId = id;
    st.open.clear();
    st.menu = null;
    st.msg = '';
    load();
  };
  doc.addEventListener('v2:ready', fromShell);
  doc.addEventListener('v2:cohort', fromShell);
  st.cohortId = Q.get('cohort') || doc.documentElement.dataset.cohort || globalThis.aisinShell?.cohort?.id || '';
  if (MOCK || st.cohortId) load();
  return { state: st, load };
}
