// The new Admin (v3), Team: the browser module (the drawing is team.view.js, the styles team.css).
//
// Data and saves, exactly as today:
//   operators   admin v2's callables listOperators, setOperatorPowers, removeOperator, through the same liveApi and
//               mockApi as admin v2 Team (admin-v2/team.client.js), and its pure rules (admin-v2/team.logic.js)
//   owner, admins, reviewers, invites   firebase/firebase-team.js (whoAmI, listTeam, invite, revokeInvite, setRole,
//               setCanShortlist, removeMember), read and changed only when the server says the viewer is an admin
// Nothing is decided here: the server and firestore.rules judge every change; the screen only leaves out what they
// would refuse.
// Review states (never on the live host): ?mock=1 &as=operator &uid=<uid> &view=add (opens Invite someone)|powers &gate=no-access|two-step
//   &empty=1 &fail=1 (the next operator save is refused) &cohort=<id>
// The cohort: the root's data-cohort, else ?cohort=, else the frame's (v2:ready, v2:cohort), else the first open one.

import { formatDateTime } from '../../../../shared/time.js';
import * as K from '../admin-v2/inbox.kit.js';
import { liveApi, mockApi } from '../admin-v2/team.client.js';
import { reviewAllowed } from '../suite/review.js';
import { ALL, FUTURE, canGrant, changedNote, changesFor, describeResult, nearestPreset, presetChoices, viewOf } from '../admin-v2/team.logic.js';
import { gateHtml, needPower, plain } from './plain.js';
import { makeSheet } from './team.sheet.js';
import staffMock from './team.mock.js';
import * as V from './team.view.js';
import { upgradeFaces } from './parts/face.js';
import { bindMenu, copyWithToast } from '../ui/ctx.js';
import { bindSwipe } from '../ui/swipe.js';
import { PHONE_MEDIA } from '../ui/phone.js';
import { showToast } from '../ui/toast.js';
import { deliverLink, liveInviteLink, mockInviteLink } from './team.invitelink.js';

// a server message is shown only when it is a plain sentence: the one filter of every Admin v3 page (plain.js)
const plainMsg = (m, fb) => plain(m, fb);
const FALLBACK = 'That did not work. Try again, or reload the page.';
// firebase-team.js and firestore.rules refusals, in plain words
const STAFF_WORDS = {
  'team/self': 'You can not change yourself. Someone else on the team must do it.',
  'team/last-admin': 'The team needs one admin. Make someone else an admin first.',
  'team/owner': 'Only the owner script changes an owner.',
  'team/invalid-email': 'Type their email address first.',
  'team/invalid-role': 'Pick a role first.',
  'team/not-a-member': 'They are not on the team any more. Reload the page.',
  'permission-denied': 'The server said no. Sign in again, then try once more.',
};
const staffMsg = (e) => STAFF_WORDS[e?.code] || STAFF_WORDS[e?.message] || FALLBACK;
const okEmail = (e) => /^[^@ /,;]+@[^@ /,;]+[.][^@ /,;]+$/.test(e) && e.length <= 254; // firebase-team.js okEmail
const millis = (x) => (typeof x === 'number' ? x : typeof x?.toMillis === 'function' ? x.toMillis() : null);

function liveStaff() {
  let T = null;
  const mod = async () => (T ||= await import('/firebase/firebase-team.js'));
  return {
    who: async () => (await mod()).whoAmI(),
    ownerFromStaff: async () => (await mod()).OWNER_FROM_STAFF === true,
    list: async () => (await mod()).listTeam(),
    invite: async (email, o) => (await mod()).invite(email, o),
    revokeInvite: async (email) => (await mod()).revokeInvite(email),
    setRole: async (uid, role) => (await mod()).setRole(uid, role),
    setCanShortlist: async (uid, v) => (await mod()).setCanShortlist(uid, v),
    removeMember: async (uid) => (await mod()).removeMember(uid),
    inviteLink: liveInviteLink(), // the server makes the one-time link (functions/src/invite-link.js inviteLinkCreate)
  };
}

// The mock follows firebase-team.js: no change to yourself, never the last admin, owners untouched.
function mockStaff() {
  const day = 86400000;
  const now = Date.now();
  const d = structuredClone(staffMock);
  let members = d.members.map((m) => ({ ...m, at: now + m.atDays * day }));
  let invites = d.invites.map((i) => ({ ...i, at: now + i.atDays * day }));
  const err = (code) => Object.assign(new Error(code), { code });
  const wait = () => new Promise((r) => setTimeout(r, 30)); // the sample answers at once, so the review build is not slow
  const member = (uid) => {
    const m = members.find((x) => x.uid === uid);
    if (!m) throw err('team/not-a-member');
    return m;
  };
  const admins = () => members.filter((m) => m.role === 'admin').length;
  return {
    who: async () => d.who,
    ownerFromStaff: async () => false,
    inviteLink: mockInviteLink((email) => invites.some((i) => i.email === email)), // a fake link on example.org
    list: async () => (await wait(), { members: structuredClone(members), invites: structuredClone(invites) }),
    async invite(email, { role, canShortlist, name }) {
      await wait();
      const e = String(email).trim().toLowerCase();
      if (!okEmail(e)) throw err('team/invalid-email');
      if (e === d.who.email) throw err('team/self');
      invites = invites.filter((i) => i.email !== e).concat({ email: e, role, canShortlist: canShortlist === true, name, invitedBy: d.who.uid, at: Date.now() });
    },
    async revokeInvite(email) {
      await wait();
      invites = invites.filter((i) => i.email !== email);
    },
    async setRole(uid, role) {
      await wait();
      if (uid === d.who.uid) throw err('team/self');
      const m = member(uid);
      if (m.role === 'admin' && admins() <= 1) throw err('team/last-admin');
      m.role = role;
    },
    async setCanShortlist(uid, v) {
      await wait();
      if (uid === d.who.uid) throw err('team/self');
      member(uid).canShortlist = v === true;
    },
    async removeMember(uid) {
      await wait();
      if (uid === d.who.uid) throw err('team/self');
      const m = member(uid);
      if (m.role === 'admin' && admins() <= 1) throw err('team/last-admin');
      members = members.filter((x) => x.uid !== uid);
    },
  };
}

export function mountTeam(root, opts = {}) {
  const doc = root.ownerDocument;
  const q = new URLSearchParams(location.search);
  if (!reviewAllowed(location.hostname)) for (const k of ['mock', 'as', 'view', 'uid', 'gate', 'empty', 'fail']) q.delete(k);
  const mock = q.get('mock') === '1';
  const api = opts.api || (mock ? mockApi(q) : liveApi());
  const staffApi = opts.staff || (mock ? mockStaff() : liveStaff());
  const homeZone = opts.homeZone || root.dataset.homeZone || 'Asia/Kolkata';
  const S = {
    data: null, staff: null, who: null, ownerFromStaff: false,
    cohortId: root.dataset.cohort || q.get('cohort') || globalThis.aisinShell?.cohort?.id || '',
    sel: '', view: 'loading', draft: null, busy: false, error: '', log: null, sheet: null, about: false, group: undefined, allFaces: false,
    linkBusy: false,
  };

  const when = (ms) => (ms ? formatDateTime(ms, homeZone) : 'Not yet');
  const day = (ms) => (ms ? new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: homeZone }).format(ms) : '');
  const me = () => S.data?.me || {};
  const cohorts = () => S.data?.cohorts || [];
  const cohort = () => cohorts().find((c) => c.id === S.cohortId) || { id: S.cohortId, name: S.cohortId || 'this cohort', open: false };
  const faces = () =>
    S.data
      ? V.facesOf({
          me: me(),
          who: S.who,
          operators: S.data.operators,
          members: (S.staff?.members || []).map((m) => ({ ...m, at: millis(m.at) })),
          invites: (S.staff?.invites || []).map((i) => ({ ...i, at: millis(i.at) })),
        })
      : [];
  const face = () => faces().find((f) => f.key === S.sel) || null;
  const roles = () => (me().admin ? ['operator', 'reviewer', 'admin'] : ['operator']);
  const opDraft = (powers) => {
    const v = viewOf(powers, S.cohortId, cohorts());
    const near = nearestPreset(v.choices);
    return { choices: { ...v.choices }, future: v.future, preset: near?.diffs.length === 0 ? near.id : '' };
  };

  function dirty(f) {
    if (!f || !S.draft) return false;
    if (f.kind === 'operator') return changesFor(f.powers, S.draft.choices, S.draft.future, S.cohortId, cohorts()).length > 0;
    if (f.kind === 'staff' && f.role === 'reviewer') return S.draft.canShortlist !== f.canShortlist;
    return false;
  }

  function vm() {
    const f = face();
    const all = faces();
    const nameBy = (uid) => all.find((x) => x.uid === uid)?.name || '';
    const members = S.staff?.members || [];
    return {
      view: S.view,
      faces: all,
      face: f,
      me: me(),
      cohort: cohort(),
      cohorts: cohorts(),
      draft: S.draft || { choices: {} },
      about: S.about,
      group: S.group,
      allFaces: S.allFaces,
      sheet: S.sheet,
      starts: V.inviteStarts(me(), S.cohortId),
      can: f ? V.staffCan(me().admin === true, f, members, S.ownerFromStaff) : {},
      removable: Boolean(f && f.kind === 'operator' && !f.you && (me().admin || Object.values(f.grants || {}).some((g) => g.mine))),
      addedBy: f ? nameBy(f.addedBy) || f.addedBy || '' : '',
      since: f ? day(f.at) : '',
      lastActive: f ? when(f.lastActiveAt) : '',
      error: S.error,
      log: S.log ? { line: S.log.line, when: when(S.log.at), revoked: S.log.revoked } : null,
      busy: S.busy,
      linkBusy: S.linkBusy,
      // only someone the server lets invite sees the Invite face (security check note): an admin, or an operator
      // holding Invite operators for the future cohorts (v2's canGrant)
      canInvite: me().admin === true || canGrant(me(), 'inviteOperators', FUTURE),
      roles: roles(),
      dirty: dirty(f),
      note: dirty(f) && S.draft?.choices ? changedNote(S.draft.choices, cohort().name) : '',
    };
  }

  // ---------- drawing ----------

  function bar() {
    const sub = doc.getElementById('ax-sub');
    const v = vm();
    if (sub) sub.innerHTML = S.data ? V.subHtml(v) : '';
    const tools = doc.getElementById('v2-topr');
    let slot = doc.getElementById('tm-bar');
    if (!slot && tools) {
      slot = doc.createElement('div');
      slot.id = 'tm-bar';
      slot.className = 'tm-bar';
      tools.before(slot);
    }
    if (slot) slot.innerHTML = S.data ? V.barHtml(v) : '';
  }

  // on a phone the person is a screen of its own, pushed over the list (PHONE-PLAN.md phase 2); Back or the phone's own
  // back gesture returns to the list. Above the phone width the list and the person sit side by side, as before.
  const phone = () => !!globalThis.matchMedia?.(PHONE_MEDIA).matches;
  let pushed = false;
  const push = (on) => {
    pushed = on;
    root.querySelector('.tm-split')?.classList.toggle('tm-push', pushed);
    doc.scrollingElement?.scrollTo?.(0, 0);
    root.closest('.ax-content, main')?.scrollTo?.(0, 0);
  };
  globalThis.addEventListener?.('popstate', () => {
    if (!pushed) return;
    const k = S.sel;
    push(false);
    if (k) root.querySelector(`[data-face="${CSS.escape(k)}"]`)?.focus();
  });

  function render(focus) {
    root.innerHTML = V.renderPage(vm());
    root.querySelector('.tm-split')?.classList.toggle('tm-push', pushed && S.view === 'person');
    upgradeFaces(root);
    bar();
    drawSheet();
    if (focus && !sheet.open) (doc.querySelector(focus) || root.querySelector('#tm-h'))?.focus();
  }

  // the one dialog: Invite someone, Role, and the question before access ends
  function drawSheet(focus) {
    const html = S.sheet ? V.sheetHtml(vm()) : '';
    if (!html) return sheet.close();
    const keep = sheet.el?.querySelector(':focus')?.id;
    sheet.set(html, focus || (keep ? '#' + keep : null));
  }

  function open(key, { keepLog = false } = {}) {
    S.sel = key;
    S.view = 'person';
    S.error = '';
    S.sheet = null;
    S.about = false;
    S.group = undefined;
    if (!keepLog) S.log = null;
    const f = face();
    if (f?.kind === 'operator') S.draft = opDraft(f.powers);
    else if (f?.kind === 'staff') S.draft = { canShortlist: f.canShortlist };
    else S.draft = { choices: {} };
  }

  function firstKey() {
    const all = faces();
    const want = q.get('uid');
    return (want && all.find((f) => f.uid === want)?.key) || all.find((f) => f.kind === 'operator' && !f.you)?.key || all.find((f) => !f.you)?.key || all[0]?.key || '';
  }

  // ---------- data ----------

  async function fetchAll() {
    const data = await api.list();
    let staff = null, who = null, ownerFromStaff = false;
    if (data?.me?.admin) {
      try {
        [staff, who, ownerFromStaff] = await Promise.all([staffApi.list(), staffApi.who(), staffApi.ownerFromStaff()]);
      } catch (e) {
        console.warn('[TEAM v3] staff', e?.code);
        staff = null;
      }
    }
    S.data = data;
    S.staff = staff;
    S.who = who;
    S.ownerFromStaff = ownerFromStaff;
    if (!cohorts().some((c) => c.id === S.cohortId)) S.cohortId = cohorts().find((c) => c.open)?.id || cohorts()[0]?.id || '';
  }

  async function load() {
    S.view = 'loading';
    render();
    try {
      await fetchAll();
    } catch (e) {
      S.data = null;
      S.error = plainMsg(e?.message, FALLBACK);
      S.view = 'message';
      render('#tm-h');
      return;
    }
    const view = q.get('view');
    open(firstKey());
    if (view === 'powers' && face()?.kind === 'operator') S.view = 'powers';
    render();
    if (view === 'add' && vm().canInvite) openInvite();
  }

  // after a change: read the team again and stay on the same face (or the list's first when it is gone)
  async function settle(line, at, revoked, keyAfter) {
    await fetchAll();
    const key = faces().some((f) => f.key === keyAfter) ? keyAfter : firstKey();
    open(key);
    S.log = { line, at: at || Date.now(), revoked: revoked === true };
  }

  async function run(fn, errWords) {
    S.busy = true;
    S.error = '';
    render();
    try {
      await fn();
    } catch (e) {
      S.error = errWords(e);
    }
    S.busy = false;
    render(S.error ? '.tm-err' : '#tm-h');
  }

  async function save() {
    const f = face();
    if (!f) return;
    if (f.kind === 'staff' && f.role === 'reviewer') {
      const v = S.draft.canShortlist === true;
      const nm = f.name || f.email;
      return run(async () => {
        await staffApi.setCanShortlist(f.uid, v);
        await settle(`You ${v ? 'let' : 'stopped'} ${nm} ${v ? 'shortlist' : 'shortlisting'} applications`, Date.now(), false, f.key);
      }, staffMsg);
    }
    if (f.kind !== 'operator') return;
    const changes = changesFor(f.powers, S.draft.choices, S.draft.future, S.cohortId, cohorts());
    if (!changes.length) { S.error = 'Nothing has changed yet.'; render('.tm-err'); return; }
    return run(async () => {
      const r = await api.setPowers({ uid: f.uid, changes });
      const line = `You ${describeResult(r, cohort().name, cohorts())}`;
      await settle(line, r.at, r.tokensRevoked, `op:${r.uid || f.uid}`);
    }, (e) => plainMsg(e?.message, FALLBACK));
  }

  // ---------- the sheets ----------

  function openInvite() {
    const role = roles()[0];
    const starts = V.inviteStarts(me(), S.cohortId);
    S.sheet = { kind: 'invite', role, email: '', name: '', canShortlist: false, start: starts[0]?.id || '', error: '', busy: false };
    drawSheet('#tm-email');
  }
  function openRole() {
    const f = face();
    if (!f) return;
    S.sheet = { kind: 'role', role: f.role === 'admin' ? 'admin' : 'reviewer', canShortlist: f.canShortlist === true, error: '', busy: false };
    drawSheet();
  }
  function openRemove() {
    if (!face()) return;
    S.sheet = { kind: 'remove', reason: '', error: '', busy: false };
    drawSheet();
  }
  const closeSheet = () => {
    S.sheet = null;
    sheet.close();
  };
  const sheetErr = (text, focus) => {
    S.sheet.error = text;
    drawSheet(focus);
  };

  /** Run a save from a sheet: the sheet shows Working, an error stays in the sheet, success closes it. */
  async function sheetRun(fn, errWords, focus = '.tm-err') {
    S.sheet.busy = true;
    S.sheet.error = '';
    drawSheet();
    try {
      await fn();
      S.sheet = null;
      sheet.close();
      render('#tm-h');
    } catch (e) {
      if (!S.sheet) return;
      S.sheet.busy = false;
      S.sheet.error = errWords(e);
      drawSheet(focus);
    }
  }

  async function inviteGo() {
    const s = S.sheet;
    const email = String(s.email || '').trim().toLowerCase();
    if (!okEmail(email)) return sheetErr('Type their email address first.', '#tm-email');
    const mine = String(S.who?.email || '').toLowerCase();
    if (mine && email === mine) return sheetErr('You can not invite yourself.', '#tm-email');
    if (s.role === 'operator') {
      const start = V.inviteStarts(me(), S.cohortId).find((p) => p.id === s.start);
      const changes = start ? changesFor({}, start.choices, false, S.cohortId, cohorts()) : [];
      if (!changes.length) return sheetErr('You hold no power to hand out in this cohort.', '.tm-err');
      return sheetRun(async () => {
        const r = await api.setPowers({ email, changes });
        await settle(`You added ${email} and ${describeResult(r, cohort().name, cohorts())}`, r.at, r.tokensRevoked, `op:${r.uid}`);
      }, (e) => plainMsg(e?.message, FALLBACK));
    }
    if (!me().admin || !['admin', 'reviewer'].includes(s.role)) return sheetErr('Only an admin invites admins and reviewers.', '.tm-err');
    return sheetRun(async () => {
      await staffApi.invite(email, { role: s.role, canShortlist: s.role === 'reviewer' && s.canShortlist === true, name: String(s.name || '').trim() });
      await settle(`You invited ${email} as ${V.ROLE_WORDS[s.role].toLowerCase()}. Copy their invite link to send it`, Date.now(), false, `inv:${email}`);
    }, staffMsg);
  }

  async function roleGo() {
    const f = face();
    const s = S.sheet;
    const nm = f.name || f.email;
    const can = V.staffCan(me().admin === true, f, S.staff?.members || [], S.ownerFromStaff);
    if (f.kind === 'invite') {
      if (!can.withdraw) return closeSheet();
      return sheetRun(async () => {
        await staffApi.invite(f.email, { role: s.role, canShortlist: s.role === 'reviewer' && s.canShortlist === true, name: f.name || '' });
        await settle(`You changed the invite for ${f.email} to ${V.ROLE_WORDS[s.role].toLowerCase()}`, Date.now(), false, f.key);
      }, staffMsg);
    }
    if (s.role === f.role) return closeSheet();
    const ok = s.role === 'admin' ? can.makeAdmin : can.makeReviewer;
    if (!ok) return sheetErr(can.why || 'Only an admin changes this.', '.tm-err');
    return sheetRun(async () => {
      await staffApi.setRole(f.uid, s.role);
      await settle(`You made ${nm} ${s.role === 'admin' ? 'an admin' : 'a reviewer'}`, Date.now(), false, f.key);
    }, staffMsg);
  }

  async function removeGo() {
    const f = face();
    const nm = f.name || f.email;
    if (f.kind === 'operator') {
      const reason = S.sheet.reason || '';
      return sheetRun(async () => {
        const r = await api.remove({ uid: f.uid, reason });
        await fetchAll();
        const still = faces().find((x) => x.key === f.key);
        open(still ? still.key : firstKey());
        S.log = { line: still ? `You removed the grants you made for ${nm}, grants by others stay` : `You removed ${nm} from the team`, at: r.at || Date.now(), revoked: true };
      }, (e) => plainMsg(e?.message, FALLBACK));
    }
    const can = V.staffCan(me().admin === true, f, S.staff?.members || [], S.ownerFromStaff);
    if (f.kind === 'invite') {
      if (!can.withdraw) return closeSheet();
      return sheetRun(async () => {
        await staffApi.revokeInvite(f.email);
        await settle(`You cancelled the invite for ${f.email}`, Date.now(), false, '');
      }, staffMsg);
    }
    if (!can.remove) return sheetErr(can.why || 'Only an admin removes people.', '.tm-err');
    return sheetRun(async () => {
      await staffApi.removeMember(f.uid);
      await settle(`You removed ${nm} from the team`, Date.now(), false, '');
    }, staffMsg);
  }

  // Copy invite link: the server makes a one-time link for this invite; it is copied (or shared from a phone) and
  // never kept on the page. Only an admin reaches this (the invites are read for admins only; the server checks again).
  async function copyLink() {
    const f = face();
    if (!f || f.kind !== 'invite' || S.linkBusy || !me().admin || typeof staffApi.inviteLink !== 'function') return;
    S.linkBusy = true;
    render('[data-act="copy-link"]');
    try {
      await deliverLink(() => staffApi.inviteLink(f.email), { share: phone(), toast: showToast, zone: homeZone });
    } finally {
      S.linkBusy = false;
      render('[data-act="copy-link"]');
    }
  }

  // ---------- taps ----------

  const focusOf = (b) => {
    const p = b.dataset.power ? `[data-power="${b.dataset.power}"]` : '';
    const s = b.dataset.scope ? `[data-scope="${b.dataset.scope}"]` : '';
    return `[data-act="${b.dataset.act}"]${p}${s}`;
  };

  function onClick(ev) {
    const b = ev.target.closest('[data-act], [data-face]');
    if (!b || b.disabled || S.busy || (!S.data && b.dataset.act !== 'retry')) return;
    if (b.dataset.face) {
      open(b.dataset.face);
      if (phone()) {
        if (!pushed) history.pushState({ tmPerson: 1 }, '');
        pushed = true;
        render('#tm-h');
        push(true);
        return;
      }
      render(`[data-face="${CSS.escape(b.dataset.face)}"]`);
      return;
    }
    const act = b.dataset.act;
    if (act === 'list') {
      if (history.state?.tmPerson) history.back();
      else push(false);
      return;
    }
    if (act !== 'retry' && (!S.data || !S.draft || !face())) return;
    if (act === 'retry') load();
    else if (act === 'powers') { S.view = 'powers'; S.error = ''; render('#tm-h'); }
    else if (act === 'back') { S.view = 'person'; S.error = ''; render('[data-act="powers"]'); }
    else if (act === 'cancel') { const k = S.sel; S.view = 'person'; open(k); render('#tm-h'); }
    else if (act === 'save') save();
    else if (act === 'toggle') {
      const pw = b.dataset.power;
      S.draft.choices[pw] = (S.draft.choices[pw] || 'off') === 'off' ? 'cohort' : 'off';
      S.draft.preset = '';
      render(focusOf(b));
    } else if (act === 'scope') {
      S.draft.choices[b.dataset.power] = b.dataset.scope;
      S.draft.preset = '';
      render(focusOf(b));
    } else if (act === 'future') {
      S.draft.future = !S.draft.future;
      render(focusOf(b));
    } else if (act === 'shortlist') {
      S.draft.canShortlist = !S.draft.canShortlist;
      render(focusOf(b));
    }
    else if (act === 'invite') openInvite();
    else if (act === 'ask-role') openRole();
    else if (act === 'copy-link') copyLink();
    else if (act === 'ask-remove') openRemove();
    else if (act === 'about') { S.about = !S.about; render('[data-act="about"]'); }
    else if (act === 'group') { const g = b.dataset.group; S.group = V.openGroup(vm()) === g ? '' : g; render(`[data-group="${CSS.escape(g)}"]`); }
    else if (act === 'all-faces') { S.allFaces = true; render('.tm-faces .tm-face'); }
  }

  // the sheet's own taps and fields
  function onSheetClick(ev) {
    const b = ev.target.closest('[data-act]');
    if (!b || !S.sheet || S.sheet.busy) return;
    const act = b.dataset.act;
    if (act === 'sheet-close') closeSheet();
    else if (act === 'sheet-shortlist') { S.sheet.canShortlist = !S.sheet.canShortlist; drawSheet('[data-act="sheet-shortlist"]'); }
    else if (act === 'invite-go') inviteGo();
    else if (act === 'role-go') roleGo();
    else if (act === 'remove-go') removeGo();
  }
  function onSheetChange(ev) {
    const t = ev.target;
    if (!S.sheet) return;
    const allowed = S.sheet.kind === 'invite' ? roles() : ['admin', 'reviewer'];
    if (t.dataset.in === 'role' && allowed.includes(t.value)) { S.sheet.role = t.value; drawSheet(`input[data-in="role"][value="${t.value}"]`); }
    else if (t.dataset.in === 'start') S.sheet.start = t.value;
  }
  function onSheetInput(ev) {
    const k = ev.target.dataset.in;
    if (S.sheet && (k === 'email' || k === 'name' || k === 'reason')) S.sheet[k] = ev.target.value;
  }
  const sheet = makeSheet(doc, { cls: 'tm-sheet', labelId: 'tm-sheet-h', busy: () => S.busy || S.sheet?.busy === true, onClose: () => { S.sheet = null; }, on: { click: onSheetClick, change: onSheetChange, input: onSheetInput } });

  function onChange(ev) {
    const t = ev.target;
    if (!S.draft) return;
    if (t.dataset.in === 'preset') {
      // a preset only pre-ticks what the viewer may hand out (admin v2 team.client.js)
      if (t.value) {
        const want = presetChoices(t.value);
        for (const [pw, c] of Object.entries(want)) {
          if (c === 'off' || canGrant(me(), pw, c === 'all' ? (S.draft.future ? FUTURE : ALL) : S.cohortId)) S.draft.choices[pw] = c;
        }
      }
      S.draft.preset = t.value;
      render('#tm-preset');
    } else if (t.dataset.in === 'scope' && t.dataset.power && ['cohort', 'all'].includes(t.value)) {
      // the kit menu beside a switched on power: where it reaches
      if ((S.draft.choices[t.dataset.power] || 'off') === 'off') return;
      S.draft.choices[t.dataset.power] = t.value;
      S.draft.preset = '';
      render(`[data-in="scope"][data-power="${CSS.escape(t.dataset.power)}"]`);
    }
  }

  const mine = (ev) => root.contains(ev.target) || ev.target.closest?.('#ax-sub, #tm-bar');
  doc.addEventListener('click', (ev) => { if (mine(ev)) onClick(ev); });
  // right click a person in the team table (owner rule 9): open them, their powers, their role, copy the email, remove.
  // Each action picks the person first and then uses the page's own button, so the menu never offers more than the
  // rules allow: a step the person's page does not offer says why instead.
  const act = (el, which, words) => {
    if (!el.classList.contains('on')) el.click();
    const b = root.querySelector(`[data-act="${which}"]`);
    if (b) b.click();
    else showToast(words);
  };
  const personItems = (el) => {
    const kind = el.getAttribute('data-kind');
    const you = el.hasAttribute('data-you');
    const items = [{ key: 'open', label: 'Open' }];
    if (kind === 'operator' && !you) items.push({ key: 'powers', label: 'All powers' });
    if (kind === 'invite' && me().admin) items.push({ key: 'link', label: 'Copy invite link' });
    if ((kind === 'staff' || kind === 'invite') && !you) items.push({ key: 'role', label: 'Change role' });
    if (el.getAttribute('data-email')) items.push({ key: 'email', label: 'Copy email' });
    if (!you) items.push('-', { key: 'remove', label: kind === 'invite' ? 'Cancel the invite' : 'Remove access', danger: true });
    return items;
  };
  const personPick = (key, el) => {
    if (key === 'open') return el.classList.contains('on') ? root.querySelector('#tm-h')?.focus() : el.click();
    if (key === 'email') return copyWithToast(el.getAttribute('data-email'), 'Copied the email');
    if (key === 'link') return act(el, 'copy-link', 'Only an admin can copy an invite link.');
    if (key === 'powers') return act(el, 'powers', 'Their powers are not yours to change here.');
    if (key === 'role') return act(el, 'ask-role', 'You can not change this role. Only an admin changes admins and reviewers.');
    if (key === 'remove') return act(el, 'ask-remove', 'You can not remove this person. Ask an admin.');
  };
  bindMenu(root, '[data-ctx="person"]', personItems, personPick);
  // swipe a person left on a phone: the menu's first actions after Open (a tap already opens them)
  // (on the list item, so the swiped buttons never sit inside the row's own button)
  const rowOf = (li) => li.querySelector('[data-ctx="person"]');
  bindSwipe(root, '.tm-faces > li', (li) => (rowOf(li) ? personItems(rowOf(li)).filter((it) => it.key !== 'open') : []), (key, li) => rowOf(li) && personPick(key, rowOf(li)));
  // right click an action row (All powers, About, a power group): open it, as a click does
  bindMenu(
    root,
    'li.tm-actrow',
    (row) => {
      const b = row.querySelector('.tm-act');
      if (!b) return [];
      const ex = b.getAttribute('aria-expanded');
      return [{ key: 'open', label: ex === 'true' ? 'Fold' : ex === 'false' ? 'Unfold' : 'Open' }];
    },
    (key, row) => row.querySelector('.tm-act')?.click(),
  );
  // right click a power row (audit 25 Nov): turn it on or off (the same switch, so the same rules and draft), or copy
  // its name and what it allows; a locked power offers only the copy
  bindMenu(
    root,
    'li.tm-pw',
    (row) => {
      const sw = row.querySelector('.tm-sw');
      const on = sw?.getAttribute('aria-checked') === 'true';
      const items = sw && !sw.disabled ? [{ key: 'on', label: 'Turn on', disabled: on }, { key: 'off', label: 'Turn off', disabled: !on }, '-'] : [];
      return [...items, { key: 'copy', label: 'Copy' }];
    },
    (key, row) => {
      const sw = row.querySelector('.tm-sw');
      if ((key === 'on' || key === 'off') && sw && !sw.disabled && (sw.getAttribute('aria-checked') === 'true') !== (key === 'on')) return sw.click();
      if (key === 'copy') {
        const name = row.querySelector('b')?.textContent.trim() || '';
        const help = row.querySelector('p')?.textContent.trim() || '';
        copyWithToast(help ? `${name}: ${help}` : name, 'Copied');
      }
    },
  );
  root.addEventListener('change', onChange);

  // the frame's cohort switch: the operator's switches follow it
  const fromShell = (ev) => {
    const id = ev?.detail?.cohort?.id || ev?.detail?.id || '';
    if (id && id !== S.cohortId && S.data) {
      S.cohortId = id;
      if (S.sel && S.view !== 'loading') {
        const sh = S.sheet;
        open(S.sel, { keepLog: true });
        if (sh?.kind === 'invite') S.sheet = { ...sh, start: V.inviteStarts(me(), S.cohortId).find((p) => p.id === sh.start)?.id || V.inviteStarts(me(), S.cohortId)[0]?.id || '' };
      }
      render();
    } else if (id && !S.data) S.cohortId = id;
    else bar();
  };
  doc.addEventListener('v2:ready', fromShell);
  doc.addEventListener('v2:cohort', fromShell);
  globalThis.addEventListener?.('aisin:cohort', fromShell);

  load();
  return { reload: load };
}

// The powers the sidebar's Team entry asks for (admin-v2/shell.js PAGES: team). Read before anything is fetched or drawn.
export const TEAM_POWERS = Object.freeze(['inviteOperators', 'auditRead', 'settings']);

export async function boot({ esc }) {
  V.useEscape(esc);
  const root = document.getElementById('team-v3');
  if (!root) return;
  const shell = await K.waitShell();
  if (!K.allowed(window.aisinShell || shell, TEAM_POWERS)) {
    root.innerHTML = gateHtml('Team', needPower('Invite operators'));
    return;
  }
  mountTeam(root);
}
