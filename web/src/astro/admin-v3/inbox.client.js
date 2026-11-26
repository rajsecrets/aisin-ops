// The new Admin (v3), Inbox, in the browser. Mounts into <div id="inbox3"> (inbox.astro), inside the Apple frame
// (layouts/AdminApple.astro). Two sources in one Mail layout:
//   Email: the organisation's mailbox through the adminMail callable (inbox.mail.js). Only owners and admins ask for it
//     (the server checks again); everyone else never calls it and sees only the form mailboxes.
//   Website forms: admin v2's data and saves, unchanged (admin-v2/inbox.client.js mockApi and liveApi: watchSubmissions,
//     setSubmission, sendSubReply, deleteSubmission). Gate as admin v2: an admin, or an operator with the Inbox power.
// Only the drawing (inbox.view.js over split.view.js) and the taps are new:
//   the mailbox picker at the top of the list; a row opens in the reading pane; the arrow keys move up and down
//   the toolbar: one main action (Reply; Put back in Archive and Trash; Forward in Sent) and a More menu with the rest:
//   Reply all, Forward (a sheet over the pane; Cmd or Ctrl+Enter sends, Escape keeps the draft), Mark done (mail: to
//   Archive; forms: Done, with Undo), Mark unread, Flag, Delete (mail: to Trash; forms: admins, asked first)
//   Search (the field at the top of the list: this mailbox; for forms every form, as admin v2), attachments saved
//   as files on a click, New email (the round pen button beside the picker; a sheet like Reply)
//   A conversation also shows the team's own replies, read from Sent (the list's sentUids and sentV), in date order.
//   Until the mailbox is connected (status: NOT_SET_UP, NOT_HOSTINGER, NEEDS_PASSWORD; or no adminMail function yet,
//   NOT_LIVE) the page opens on the form messages with a calm note on how the mailbox gets connected.
//
// Review states (localhost and the test host only, as admin v2): ?mock=1 the sample (nothing written or sent)
//   &box=m:inbox|m:sent|m:archive|m:trash|f:all|f:advising|...|f:done   that mailbox
//   &state=thread   the conversation open     &state=compose   its reply sheet     &state=forms   the form mailboxes
//   &state=empty    no form messages          &state=new  the New email sheet
//   &mail=off|password|hostinger|missing|denied|down   the mailbox in that state (missing: adminMail not deployed)
//   &as=operator    the shell's operator (no mail at all)

import { esc } from '../../static/esc.js';
import { liveApi, mockApi } from '../admin-v2/inbox.client.js';
import * as K from '../admin-v2/inbox.kit.js';
import { liveMail, makeMail, mailError, newRequestId, NOT_LIVE, saveAttachment } from './inbox.mail.js';
import * as SX from './split.view.js';
import * as V from './inbox.view.js';
import * as F from './inbox.format.js';
import { bindMenu } from './parts/ctx.js';
import { mountCopy } from './parts/copy.js';
import { upgradeFaces } from './parts/face.js';
import { loadVoice, voiceBooking, voiceFrom, voiceName, voiceSign } from './settings.voice.js';
import { normaliseLink } from '../ui/link.js';
import { setSelect } from '../ui/select.js';
import { advisingHref, isCareerAdvice, isQueued, queueRequest } from './advising.request.js';

const PHONE = '(max-width: 760px)'; // ui/phone.js PHONE_MEDIA: the one phone width

export async function boot({ root = document.getElementById('inbox3') } = {}) {
  V.useEscape(esc);
  const R = K.reviewOf(location.search, location.hostname);
  const doc = root.ownerDocument;
  root.innerHTML = V.renderLoading();
  const shell = await K.waitShell();
  const formsOk = K.allowed(shell, ['inbox']);
  const mailOk = shell?.me?.role === 'admin';
  if (!formsOk && !mailOk) {
    root.innerHTML = V.renderGate('You need the Inbox power for this. Ask an admin.');
    return;
  }
  const q0 = new URLSearchParams(location.search);

  // ----- the two sources -----
  let api = null;
  let formsErr = '';
  if (formsOk) {
    try {
      api = R.mock ? await mockApi(R) : await liveApi();
    } catch (e) {
      formsErr = e?.code === 'no-access' ? 'The form messages need an admin or reviewer account.' : 'The form messages could not load. Try again in a minute.';
    }
  }
  const subs = () => (api ? api.subs : []);
  const now = () => (R.mock && api ? api.now : new Date());
  const tz = undefined; // the viewer's own zone, as Mail shows times
  let mail = null;
  if (mailOk) {
    if (R.mock) {
      const { mockMailCall } = await import('./inbox.mock.js');
      mail = makeMail(mockMailCall(now(), { mail: R.q.get('mail') || '', hostile: R.state === 'hostile' }));
    } else mail = await liveMail().catch(() => null);
  }

  // ----- state -----
  const M = { status: null, statusErr: null, f: {}, msgs: new Map(), open: new Map() };
  const ui = { box: null, sel: null, q: '', compose: null, busy: false, menu: false, drafts: new Map(), dock: '', pushed: false };
  // on a phone the list is one screen and the conversation its own (Back to the list); the reply is one field at the foot
  const mq = doc.defaultView?.matchMedia?.(PHONE);
  const phone = () => !!mq?.matches;
  const mailOn = () => !!(mail && M.status?.connected);
  // why the mailbox cannot be read yet (a calm state, never an alarm), or null
  const offReason = () => (mail && M.status && !M.status.connected ? M.status.reason || 'NOT_SET_UP' : null);
  const canSend = () => mailOn() && M.status?.can?.send !== false;
  const boxes = () => (api ? V.formBoxes(subs()) : []);
  const firstBox = () => (mailOn() ? 'm:inbox' : api ? 'f:all' : mail ? 'm:inbox' : 'f:all');
  const want = q0.get('box') || (R.state === 'forms' || R.state === 'empty' ? 'f:all' : '');
  const B = () => V.parseBox(ui.box) || V.parseBox(firstBox());
  const fd = (folder) => (M.f[folder] ||= { v: null, sentV: 0, threads: [], total: 0, unread: 0, nextBefore: null, loaded: false, loading: false, more: false, err: null });

  // the toolbar's part: after the title (the frame's #ax-sub stays empty: the picker says how many are unread)
  const sub = doc.getElementById('ax-sub');
  let bar = doc.getElementById('ib3-bar');
  if (!bar) {
    bar = doc.createElement('div');
    bar.id = 'ib3-bar';
    bar.className = 'ib3-bar';
    (sub || doc.querySelector('.ax-bar'))?.after(bar);
  }

  // ----- what the list shows -----
  const rowsNow = () => {
    const b = B();
    if (b.kind === 'form') return V.formRows(subs(), b.box, ui.q, api?.me).map((s) => ({ key: `s:${s.id}`, s }));
    return V.mailRows(fd(b.folder).threads, ui.q).map((t) => ({ key: `t:${t.id}`, t }));
  };
  const current = () => {
    const l = rowsNow();
    return l.find((r) => r.key === ui.sel) || null;
  };

  const mailFolders = () => {
    const f = M.status?.folders || [];
    return V.MAIL_FOLDERS.map(([k, label]) => ({ key: k, label, unread: k === 'inbox' ? (M.f[k]?.loaded ? M.f[k].unread : f.find((x) => x.key === k)?.unread || 0) : 0 }));
  };

  const paneFor = (r) => {
    const b = B();
    if (ui.compose?.mode === 'new') return V.composerHtml(ui.compose);
    const inline = ui.compose && r && ui.compose.key === r.key ? V.composerHtml(ui.compose) : '';
    return paneOf(r, b, inline) + inline;
  };
  const firstName = (n) => String(n || '').trim().split(/\s+/)[0] || '';
  const paneOf = (r, b, inline) => {
    if (b.kind === 'mail') {
      if (!mail) return V.emptyPaneHtml('The mailbox could not be reached. Reload the page to try again.');
      if (M.statusErr) return V.emptyPaneHtml(V.errorLine(M.statusErr));
      if (!M.status) return V.emptyPaneHtml('Opening the mailbox');
      if (offReason()) return V.offHtml(offReason());
      if (!r) return V.emptyPaneHtml(fd(b.folder).threads.length ? 'Pick a message to read it here.' : '');
      const got = M.msgs.get(r.t.id);
      if (!got || got.loading) return V.emptyPaneHtml('Opening the message');
      if (got.err) return V.emptyPaneHtml(V.errorLine(got.err));
      const theirs = [...got.messages].filter((m) => !m.sent).sort((x, y) => Date.parse(y.date) - Date.parse(x.date))[0];
      const reply = !inline && canSend() && theirs && b.folder !== 'trash' ? { name: firstName(theirs.from?.name || theirs.from?.address), chips: V.mailChips(theirs.text || '') } : null;
      return V.threadPaneHtml(r.t, got.messages, { now: now(), tz, address: M.status.address, open: M.open.get(r.t.id) ?? null, note: got.note || '', reply, fold: phone() });
    }
    if (!api) return V.emptyPaneHtml(formsErr || 'Only owners and admins see the mailbox here; the form messages need the Inbox power.');
    if (!r) return V.emptyPaneHtml(subs().length ? 'Pick a message to read it here.' : 'No messages yet. They appear here as soon as someone sends a form on the site.');
    const reply = !inline && r.s.email ? { name: firstName(r.s.name), chips: V.repliesFor(r.s.type).slice(0, 3).map((t) => ({ key: t.id, label: t.name })) } : null;
    const advising = R.mock && isCareerAdvice(r.s) && isQueued(r.s.id) ? advisingHref(location.search) : '';
    return V.formPaneHtml(r.s, { now: now(), tz, team: api.team, me: api.me, reply, advising });
  };

  const columnFor = (rows) => {
    const b = B();
    // the Email mailboxes stay in the picker when the mailbox is not set up, so an admin can open Inbox and read why
    const mailShown = !!mail && !['NOT_ALLOWED', 'SIGN_IN'].includes(M.statusErr?.reason);
    const picker = V.pickerHtml({ mail: mailShown ? { folders: mailOn() ? mailFolders() : [{ key: 'inbox', label: 'Inbox', unread: 0 }] } : null, forms: api ? boxes() : null, cur: ui.box });
    // nothing to search while the mailbox is not connected
    const search = b.kind === 'mail' && !mailOn() ? '' : V.searchHtml(ui.q);
    const newBtn = canSend() ? V.newButtonHtml(ui.compose?.mode === 'new') : '';
    let note = '';
    let empty = 'Nothing here.';
    let more = false;
    if (b.kind === 'mail') {
      const f = fd(b.folder);
      if (f.err) note = V.noteHtml(V.errorLine(f.err), true);
      else if (f.loading && f.loaded) note = V.noteHtml('Checking for new mail');
      empty = !mailOn() ? '' : !f.loaded ? 'Loading the mail' : ui.q ? 'Nothing matches.' : `No mail in ${V.MAIL_FOLDERS.find(([k]) => k === b.folder)[1]}.`;
      more = mailOn() && !ui.q && f.nextBefore != null;
    } else {
      if (formsErr) note = V.noteHtml(formsErr);
      else if (offReason()) note = V.offHtml(offReason(), { small: true });
      empty = ui.q ? 'Nothing matches.' : b.box === 'done' ? 'Nothing marked done yet.' : 'No messages here.';
    }
    const inputs = rows.map((r) => (r.s ? V.formRowInput(r.s, { now: now(), tz, sel: ui.sel }) : V.mailRowInput(r.t, { now: now(), tz, sel: ui.sel, folder: b.folder })));
    return V.columnHtml({ picker, newBtn, search, note, rows: inputs, empty, label: 'Messages', more, loadingMore: b.kind === 'mail' && fd(b.folder).more });
  };

  const draw = () => {
    const list0 = root.querySelector('.sx-list');
    const pane0 = root.querySelector('.sx-pane');
    const active = doc.activeElement;
    if (ui.compose) readComposer();
    const inC = ui.compose && active?.closest?.('#ib3-compose') && active.id ? { id: active.id, a: active.selectionStart, b: active.selectionEnd } : null;
    const keep = { list: list0?.scrollTop || 0, pane: pane0?.scrollTop || 0, sel: ui.sel, row: active?.closest?.('.sx-row')?.dataset.id || null, q: active?.id === 'ib3-q', box: active?.id === 'ib3-box' };
    const rows = rowsNow();
    const r = rows.find((x) => x.key === ui.sel) || null;
    if (!r && !ui.compose) ui.sel = null;
    const inDock = active?.id === 'ib3-dock' ? { a: active.selectionStart, b: active.selectionEnd } : null;
    // the phone's reply field: under an open conversation (or form message) that can be answered, while no composer is open
    const canReply = !!r && !ui.compose && (r.s ? !!r.s.email : canSend() && B().kind === 'mail' && B().folder !== 'trash' && (M.msgs.get(r.t.id)?.messages || []).some((m) => !m.sent));
    root.innerHTML = V.renderPage({ column: columnFor(rows), pane: paneFor(r) }) + (phone() && canReply ? V.dockHtml({ voice: meName(), text: ui.dock }) : '');
    const reading = phone() && (!!r || ui.compose?.mode === 'new');
    root.classList.toggle('ib3-reading', reading);
    root.classList.toggle('ib3-docked', phone() && canReply);
    const b = B();
    const item = !r ? (b.kind === 'mail' && mailOn() ? { kind: 'mail', folder: b.folder, thread: null } : null) : r.s ? { kind: 'form', sub: r.s, admin: !!api?.admin } : { kind: 'mail', folder: b.folder, thread: r.t };
    // the toolbar is drawn again only when it changes, so a redraw for new mail never swaps the buttons under a click
    const tools = (reading ? V.phoneBackHtml(V.MAIL_FOLDERS.find(([k]) => `m:${k}` === ui.box)?.[1] || (B().kind === 'mail' ? 'Inbox' : 'Messages')) : '') + V.toolsHtml(ui.compose?.mode === 'new' ? null : item, { busy: ui.busy || !!ui.compose });
    if (bar.__tools !== tools || !bar.firstElementChild) {
      bar.innerHTML = tools;
      bar.__tools = tools;
    }
    if (sub) sub.textContent = '';
    // the More menu stays open over a redraw (new mail arriving, a message finishing loading)
    const menu = bar.querySelector('#ib3-more');
    if (ui.menu && menu?.showPopover && !bar.querySelector('#ib3-moreb')?.disabled) {
      try {
        menu.showPopover();
      } catch {
        ui.menu = false;
      }
    } else ui.menu = false;
    const list = root.querySelector('.sx-list');
    if (list) list.scrollTop = keep.list;
    const pane = root.querySelector('.sx-pane');
    if (pane && keep.sel === ui.sel) pane.scrollTop = keep.pane;
    if (keep.q) {
      const q = root.querySelector('#ib3-q');
      q?.focus();
      q?.setSelectionRange(q.value.length, q.value.length);
    } else if (keep.box) root.querySelector('#ib3-box')?.focus();
    else if (keep.row) root.querySelector(`.sx-row[data-id="${CSS.escape(ui.sel || keep.row)}"]`)?.focus({ preventScroll: true });
    if (ui.compose) wireComposer();
    if (inDock) {
      const d = root.querySelector('#ib3-dock');
      d?.focus({ preventScroll: true });
      try {
        d?.setSelectionRange(inDock.a, inDock.b);
      } catch {
        /* not a text field */
      }
    }
    upgradeFaces(root);
    if (inC && inC.id === 'ib3-text') {
      const box = root.querySelector('#ib3-text');
      if (box) {
        box.focus({ preventScroll: true });
        caretToEnd(box);
      }
    } else if (inC) {
      const el = root.querySelector(`#${CSS.escape(inC.id)}`);
      el?.focus({ preventScroll: true });
      if (el && typeof inC.a === 'number' && 'setSelectionRange' in el) {
        try {
          el.setSelectionRange(inC.a, inC.b);
        } catch {
          /* not a text field */
        }
      }
    }
  };

  const caretToEnd = (el) => {
    try {
      const rg = doc.createRange();
      rg.selectNodeContents(el);
      rg.collapse(false);
      const sel = doc.getSelection();
      sel.removeAllRanges();
      sel.addRange(rg);
    } catch {
      /* nothing to place the caret in */
    }
  };

  // ----- toast and the one question (a small dialog) -----
  const toast = (text, undo = null) => {
    let t = doc.getElementById('ib3-toast');
    if (!t) {
      t = doc.createElement('div');
      t.id = 'ib3-toast';
      t.className = 'ib3-toast';
      t.setAttribute('role', 'status');
      doc.body.appendChild(t);
    }
    t.innerHTML = V.toastHtml(text, !!undo);
    t.hidden = false;
    clearTimeout(t._k);
    t.querySelector('[data-undo]')?.addEventListener('click', () => {
      t.hidden = true;
      undo();
    });
    t._k = setTimeout(() => {
      t.hidden = true;
    }, undo ? 8000 : 5000);
  };
  const ask = (o) =>
    new Promise((done) => {
      const back = doc.activeElement;
      const el = doc.createElement('dialog');
      el.className = 'ib3-ask';
      el.setAttribute('aria-labelledby', 'ib3-ask-h');
      el.innerHTML = V.askHtml(o);
      doc.body.appendChild(el);
      const end = (yes) => {
        if (el.open) el.close();
        el.remove();
        if (back?.isConnected) back.focus({ preventScroll: true });
        done(yes);
      };
      el.addEventListener('cancel', (e) => {
        e.preventDefault();
        end(false);
      });
      el.addEventListener('click', (e) => {
        const b = e.target.closest('[data-ask]');
        if (b) end(b.dataset.ask === 'ok');
      });
      el.showModal();
      el.querySelector('[data-ask="cancel"]')?.focus();
    });

  // ----- the mailbox -----
  const failMail = async (e, folder) => {
    const x = e?.reason ? e : mailError(e);
    if (x.reason === 'STALE' || x.reason === 'GONE') {
      M.msgs.clear();
      await loadFolder(folder, 'sync');
      toast(V.errorLine(x));
      return x;
    }
    if (x.reason === 'NOT_ALLOWED' || x.reason === 'SIGN_IN') {
      M.statusErr = x;
      if (B().kind === 'mail' && api) ui.box = 'f:all';
    }
    if (['NOT_SET_UP', 'NOT_HOSTINGER', 'NEEDS_PASSWORD'].includes(x.reason)) M.status = { ...(M.status || {}), connected: false, reason: x.reason };
    return x;
  };
  const loadFolder = async (folder, mode = 'cache') => {
    if (!mailOn()) return;
    const f = fd(folder);
    f.loading = true;
    f.err = null;
    try {
      const r = await mail.list({ folder, mode });
      if (f.v != null && r.v !== f.v) M.msgs.clear();
      Object.assign(f, { v: r.v, sentV: Number.isInteger(r.sentV) ? r.sentV : 0, threads: Array.isArray(r.threads) ? r.threads : [], total: r.total || 0, unread: r.unread || 0, nextBefore: r.nextBefore ?? null, loaded: true });
    } catch (e) {
      const x = await failMail(e, folder);
      if (x.reason !== 'STALE' && x.reason !== 'GONE') f.err = x;
    }
    f.loading = false;
    draw();
  };
  // cache first, so the list opens at once, then a sync (the server answers a second sync inside 15 seconds from cache)
  const openFolder = async (folder) => {
    const f = fd(folder);
    if (!f.loaded) await loadFolder(folder, 'cache');
    if (B().kind === 'mail' && B().folder === folder) await loadFolder(folder, 'sync');
  };
  const loadOlder = async () => {
    const b = B();
    const f = fd(b.folder);
    if (f.nextBefore == null || f.more) return;
    f.more = true;
    draw();
    try {
      const r = await mail.list({ folder: b.folder, mode: 'sync', before: f.nextBefore });
      if (r.v !== f.v) {
        M.msgs.clear();
        await loadFolder(b.folder, 'sync');
      } else {
        const have = new Set(f.threads.map((t) => t.id));
        f.threads.push(...(r.threads || []).filter((t) => !have.has(t.id)));
        f.nextBefore = r.nextBefore ?? null;
      }
    } catch (e) {
      f.err = await failMail(e, b.folder);
    }
    f.more = false;
    draw();
  };
  // one read per conversation: a second ask while it loads waits for the first
  const readThread = (t, folder) => {
    const had = M.msgs.get(t.id);
    if (had?.messages) return Promise.resolve();
    if (had?.loading) return had.p;
    const entry = { loading: true };
    M.msgs.set(t.id, entry);
    entry.p = readNow(t, folder);
    draw();
    return entry.p;
  };
  const readNow = async (t, folder) => {
    try {
      const r = await mail.read({ folder, v: fd(folder).v, uids: t.uids.slice(0, 10), markRead: true });
      const got = { messages: Array.isArray(r.messages) ? r.messages : [], note: '' };
      // the team's own replies in this conversation live in Sent (3.3): read them too, never marked, shown in place
      const sentUids = (Array.isArray(t.sentUids) ? t.sentUids : []).filter((u) => Number.isInteger(u) && u > 0).slice(0, 10);
      const sentV = fd(folder).sentV;
      if (sentUids.length && sentV > 0) {
        try {
          const s = await mail.read({ folder: 'sent', v: sentV, uids: sentUids, markRead: false });
          got.messages.push(...(Array.isArray(s.messages) ? s.messages : []).map((m) => ({ ...m, sent: true })));
        } catch {
          got.note = 'The team’s replies in this conversation could not be loaded. They are in Sent.';
        }
      }
      M.msgs.set(t.id, got);
      if (t.unread) {
        t.unread = false;
        fd(folder).unread = Math.max(0, fd(folder).unread - 1);
      }
    } catch (e) {
      const x = await failMail(e, folder);
      if (x.reason !== 'STALE' && x.reason !== 'GONE') M.msgs.set(t.id, { err: x });
    }
    draw(); // the focus stays on the row, so the arrow keys keep moving down the list
  };

  // ----- choosing -----
  const select = (key, focus = true) => {
    if (ui.compose && ui.compose.key !== key) closeComposer();
    if (ui.sel !== key) ui.dock = '';
    // on a phone the conversation is a screen of its own: the browser's Back (and the Back in the bar) returns to the list
    if (phone() && !ui.pushed) {
      history.pushState({ ib3: 'read' }, '', location.href);
      ui.pushed = true;
    }
    ui.sel = key;
    draw();
    const row = root.querySelector(`.sx-row[data-id="${CSS.escape(key)}"]`);
    if (focus) row?.focus();
    row?.scrollIntoView({ block: 'nearest' });
    const r = current();
    if (r?.t) readThread(r.t, B().folder);
  };
  const setBox = (key) => {
    if (!V.parseBox(key)) return;
    if (ui.compose) closeComposer();
    ui.box = key;
    ui.sel = null;
    const u = new URL(location.href);
    u.searchParams.set('box', key);
    history.replaceState(null, '', u.pathname + u.search + u.hash);
    const b = B();
    draw();
    if (b.kind === 'mail') return openFolder(b.folder);
    if ((R.mock && !phone()) || matchMedia('(min-width: 761px)').matches) { // a phone opens on the list
      const first = rowsNow()[0];
      if (first) select(first.key, false);
    }
  };
  // the next row after one leaves the list
  const nextAfter = (key) => {
    const l = rowsNow().map((r) => r.key);
    const i = l.indexOf(key);
    return l[i + 1] || l[i - 1] || null;
  };

  // ----- form messages (admin v2's saves) -----
  const setStatus = async (s, status) => {
    const was = s.status;
    if (!status || was === status) return;
    const key = `s:${s.id}`;
    const after = nextAfter(key);
    s.status = status;
    if (!rowsNow().some((r) => r.key === key)) ui.sel = after;
    draw();
    try {
      await api.set(s, { status }, { status: was });
      toast(`${s.name} marked ${V.SST[status]}.`, async () => {
        // the save comes first: the row goes back only when the server has the old status, never before
        try {
          await api.set(s, { status: was }, { status });
          s.status = was;
          ui.sel = key;
          draw();
        } catch {
          s.status = status;
          draw();
          toast(`Could not undo. ${s.name} is still marked ${V.SST[status]}.`);
        }
      });
    } catch (e) {
      s.status = was;
      ui.sel = key;
      draw();
      toast(`Could not save that. ${s.name} is still marked ${V.SST[was]}.`);
    }
  };
  const deleteForm = async (s) => {
    const yes = await ask({ title: `Delete ${s.name}?`, text: 'The message and its notes are removed for good. This cannot be undone.', ok: 'Delete for good' });
    if (!yes) return;
    try {
      await api.del(s);
      const key = `s:${s.id}`;
      const after = nextAfter(key);
      const i = api.subs.indexOf(s);
      if (i >= 0) api.subs.splice(i, 1);
      ui.sel = after;
      draw();
      toast(`${s.name} deleted.`);
    } catch (e) {
      toast(`Not deleted (${e?.code || 'error'}).`);
    }
  };

  // ----- mail steps -----
  const moveThread = async (t, folder, to) => {
    const key = `t:${t.id}`;
    const after = nextAfter(key);
    const f = fd(folder);
    ui.busy = true;
    draw();
    try {
      await mail.move({ folder, v: f.v, uids: t.uids, to });
      f.threads = f.threads.filter((x) => x !== t);
      M.msgs.delete(t.id);
      if (M.f[to]) M.f[to].loaded = false;
      ui.sel = after;
      ui.busy = false;
      toast(to === 'archive' ? 'Marked done. It is in Archive.' : to === 'trash' ? 'Moved to Trash.' : 'Put back in the Inbox.');
      await loadFolder(folder, 'sync'); // the uids change after a move
      const r = current();
      if (r?.t) readThread(r.t, folder);
    } catch (e) {
      ui.busy = false;
      const x = await failMail(e, folder);
      toast(V.errorLine(x));
      draw();
    }
  };
  const flagThread = async (t, folder) => {
    const on = !t.flagged;
    t.flagged = on;
    draw();
    try {
      await mail.flags({ folder, v: fd(folder).v, uids: t.uids.slice(0, 50), set: { flagged: on } });
    } catch (e) {
      t.flagged = !on;
      toast(V.errorLine(await failMail(e, folder)));
      draw();
    }
  };
  // Mark unread: the messages this screen reads when the conversation opens (the newest ten); the pane closes, and
  // opening the conversation again marks it read, as before
  const markUnread = async (t, folder) => {
    const f = fd(folder);
    ui.busy = true;
    draw();
    try {
      await mail.flags({ folder, v: f.v, uids: t.uids.slice(0, 10), set: { seen: false } });
      if (!t.unread) f.unread += 1;
      t.unread = true;
      M.msgs.delete(t.id);
      M.open.delete(t.id);
      ui.sel = null;
      ui.busy = false;
      draw();
      toast('Marked unread.');
    } catch (e) {
      ui.busy = false;
      toast(V.errorLine(await failMail(e, folder)));
      draw();
    }
  };
  const getAttachment = async (b) => {
    const r = current();
    if (!r?.t) return;
    const here = B().folder;
    const fromSent = b.dataset.folder === 'sent';
    const folder = fromSent ? 'sent' : here;
    b.disabled = true;
    b.setAttribute('aria-busy', 'true');
    try {
      const a = await mail.attachment({ folder, v: fromSent ? fd(here).sentV : fd(folder).v, uid: Number(b.dataset.uid), part: b.dataset.part });
      saveAttachment(doc, a);
      toast(`${a.name} saved.`);
    } catch (e) {
      toast(V.errorLine(await failMail(e, folder)));
    }
    b.disabled = false;
    b.removeAttribute('aria-busy');
  };

  // ----- the composer -----
  // every outward message is signed by the voice in Settings, Who signs messages (Maithili by default, owner 24 Nov 2026)
  const meName = () => voiceName(loadVoice()) || 'The team';
  const signOff = () => `\n\n${voiceSign(loadVoice())}`;
  const openComposer = (mode, carry = null) => {
    const r = current();
    if (!r) return;
    const draftKey = `${r.key}:${mode}`;
    const kept = ui.drafts.get(draftKey);
    if (r.s) {
      const s = r.s;
      const tpls = V.repliesFor(s.type);
      const t0 = tpls[0];
      const testMode = !api.admin || api.testMode;
      ui.compose = kept || {
        key: r.key, draftKey, mode: 'form', to: [`${s.person}, ${s.email}`], subject: t0.subject, text: t0.body(s.f, meName(), voiceBooking(loadVoice())), tpls, tplId: t0.id,
        from: testMode ? '' : voiceFrom(loadVoice()),
        note: !api.admin ? 'Reviewers reply from the team mailbox: Send opens your email app.' : api.testMode ? 'Test mode: no email is sent. Send opens your email app.' : 'The reply comes back to the team inbox.',
        sendLabel: testMode ? 'Open email app' : 'Send',
      };
    } else {
      const got = (M.msgs.get(r.t.id)?.messages || []).filter((m) => !m.sent);
      const newest = [...got].sort((a, b) => Date.parse(b.date) - Date.parse(a.date))[0];
      if (!newest) return toast('Open the message first.');
      const files = (newest.attachments || []).filter((a) => !a.inline).length;
      ui.compose = kept || {
        key: r.key, draftKey, mode, uid: newest.uid, subject: V.subjectFor(mode, newest.subject), text: signOff(), toRaw: '', ccRaw: mode === 'replyAll' ? V.replyAllCc(newest, M.status?.address).join(', ') : '', files, withFiles: true,
        to: mode === 'forward' ? [] : [(newest.replyTo?.[0]?.name || newest.replyTo?.[0]?.address || newest.from?.name || newest.from?.address || 'The sender')],
        from: M.status?.address || '',
      };
    }
    if (carry && !kept) Object.assign(ui.compose, carry);
    ui.compose.error = '';
    ui.compose.busy = false;
    draw();
    const c = ui.compose;
    root.querySelector('#ib3-compose')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    const f = root.querySelector(c.mode === 'forward' ? '#ib3-to' : '#ib3-text');
    f?.focus();
    if (f?.id === 'ib3-text') caretToEnd(f);
  };
  // a new email (apple-inbox-compose): To, Cc, Subject and plain text; no row is chosen while it is open
  const openNew = () => {
    if (!canSend()) return;
    if (ui.compose && ui.compose.mode !== 'new') closeComposer();
    if (ui.compose?.mode === 'new') return root.querySelector('#ib3-to')?.focus();
    ui.compose = ui.drafts.get('new') || { key: 'new', draftKey: 'new', mode: 'new', toRaw: '', ccRaw: '', subject: '', text: signOff(), from: M.status?.address || '' };
    ui.compose.error = '';
    ui.compose.busy = false;
    ui.sel = null;
    draw();
    root.querySelector('#ib3-to')?.focus();
  };
  const readComposer = () => {
    const c = ui.compose;
    const f = root.querySelector('#ib3-compose');
    if (!c || !f) return;
    const box = f.querySelector('#ib3-text');
    if (box) {
      c.rich = F.cleanRich(box.innerHTML);
      c.text = F.richToText(c.rich);
    }
    if (c.mode === 'form' || c.mode === 'new') c.subject = f.querySelector('#ib3-subj')?.value ?? c.subject;
    if (c.mode !== 'form') {
      c.toRaw = f.querySelector('#ib3-to')?.value ?? c.toRaw;
      c.ccRaw = f.querySelector('#ib3-cc')?.value ?? c.ccRaw;
      const w = f.querySelector('#ib3-files');
      if (w) c.withFiles = w.checked;
    }
  };
  // Escape and Cancel keep the draft (in this tab, until it is sent); a sent message clears it
  const closeComposer = () => {
    const c = ui.compose;
    if (!c) return;
    readComposer();
    if (c.text.trim() || c.toRaw || (c.ccRaw && c.mode !== 'replyAll') || (c.mode === 'new' && c.subject.trim())) ui.drafts.set(c.draftKey, { ...c, busy: false, error: '' });
    ui.compose = null;
    draw();
  };
  // Send shows "Sending" with Undo for a few seconds; Undo keeps the draft and nothing goes out. True when undone.
  const UNDO_SEND_MS = 5000;
  const heldBack = (c) => {
    c.busy = true;
    draw();
    return new Promise((done) => {
      const t = setTimeout(() => done(false), UNDO_SEND_MS);
      toast('Sending', () => {
        clearTimeout(t);
        c.busy = false;
        if (ui.compose === c) draw();
        toast('Not sent. Your draft is still here.');
        done(true);
      });
    });
  };
  const sendComposer = async () => {
    const c = ui.compose;
    if (!c || c.busy) return;
    readComposer();
    const r = current();
    const fail = (t) => {
      c.error = t;
      draw();
      root.querySelector('#ib3-err, .ib3-err')?.scrollIntoView({ block: 'nearest' });
    };
    if (c.mode === 'form') {
      const s = r?.s;
      if (!s) return;
      if (!c.subject.trim() || !c.text.trim()) return fail('Add a subject and a message first.');
      if (!api.admin || api.testMode) {
        location.href = `mailto:${encodeURIComponent(s.email)}?subject=${encodeURIComponent(c.subject)}&body=${encodeURIComponent(c.text)}`;
        ui.drafts.delete(c.draftKey);
        ui.compose = null;
        if (s.status === 'new') await setStatus(s, 'in_progress');
        else draw();
        return;
      }
      if (await heldBack(c)) return;
      try {
        const res = await api.reply(s, c.subject.trim(), c.text);
        ui.drafts.delete(c.draftKey);
        ui.compose = null;
        if (!res?.sent) {
          draw();
          return toast('Email not sent: test mode.');
        }
        if (s.status === 'new') await setStatus(s, 'in_progress');
        else draw();
        toast(`Reply sent to ${s.f}.`);
      } catch (e) {
        c.busy = false;
        fail(`Not sent (${e?.code || 'error'}).`);
      }
      return;
    }
    const t = c.mode === 'new' ? null : r?.t;
    if (c.mode !== 'new' && !t) return;
    const to = V.parseAddresses(c.toRaw);
    const cc = V.parseAddresses(c.ccRaw);
    if (to.bad.length || cc.bad.length) return fail(`This is not an email address: ${[...to.bad, ...cc.bad][0]}`);
    if ((c.mode === 'forward' || c.mode === 'new') && !to.list.length) return fail('Add who to send it to.');
    if (to.list.length + cc.list.length > 10) return fail('Ten addresses at most.');
    if (c.mode === 'new' && !c.subject.trim()) return fail('Add a subject first.');
    if (c.mode === 'new' && c.subject.trim().length > 200) return fail('The subject is too long. Keep it under 200 characters.');
    if (!c.text.trim()) return fail(c.mode === 'forward' ? 'Add a short note to go with it.' : 'Write the message first.');
    // one id per press of Send, kept with the draft: a press tried again after a timeout can never go out twice (3.8)
    c.requestId ||= newRequestId();
    if (await heldBack(c)) return;
    const folder = B().kind === 'mail' ? B().folder : 'inbox';
    const done = async (line) => {
      ui.drafts.delete(c.draftKey);
      ui.compose = null;
      if (t && c.mode !== 'forward') t.answered = true;
      if (M.f.sent) M.f.sent.loaded = false;
      draw();
      toast(line);
      // the reply now sits in Sent: load the conversation again so it shows in place (the server lets this sync through)
      if (t && B().kind === 'mail' && (folder === 'inbox' || folder === 'archive')) {
        M.msgs.delete(t.id);
        await loadFolder(folder, 'sync');
        const now0 = current();
        if (now0?.t) readThread(now0.t, folder);
      } else if (B().kind === 'mail' && B().folder === 'sent') await loadFolder('sent', 'sync');
    };
    try {
      const res = c.mode === 'new'
        ? await mail.send({ mode: 'new', requestId: c.requestId, to: to.list, cc: cc.list, subject: c.subject.trim(), text: c.text })
        : await mail.send({ mode: c.mode, requestId: c.requestId, folder, v: fd(folder).v, uid: c.uid, text: c.text, to: to.list, cc: cc.list, includeAttachments: c.withFiles });
      await done(res.savedToSent === false ? 'Sent. The copy for Sent could not be saved, so do not send it again.' : c.mode === 'forward' ? 'Forwarded.' : c.mode === 'new' ? 'Sent. A copy is in Sent.' : 'Reply sent.');
    } catch (e) {
      c.busy = false;
      const x = e?.reason ? e : mailError(e);
      if (x.reason === 'ALREADY_SENT') return done(V.errorLine({ reason: 'ALREADY_SENT' }));
      // it may have gone out: the sheet stays with the same requestId, so a second press can never send it twice
      if (x.reason === 'MAYBE_SENT') {
        if (M.f.sent) M.f.sent.loaded = false;
        return fail(V.errorLine({ reason: 'MAYBE_SENT' }));
      }
      if (t && (x.reason === 'STALE' || x.reason === 'GONE')) {
        ui.drafts.set(c.draftKey, { ...c, error: '' });
        ui.compose = null;
        await failMail(x, folder);
        return;
      }
      fail(V.errorLine(x));
    }
  };
  let wired = null;
  function wireComposer() {
    const f = root.querySelector('#ib3-compose');
    if (!f || wired === f) return;
    wired = f;
    f.addEventListener('submit', (e) => {
      e.preventDefault();
      sendComposer();
    });
    f.addEventListener('keydown', (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
        e.preventDefault();
        sendComposer();
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        const key = ui.compose?.key;
        closeComposer();
        (key === 'new' ? root.querySelector('[data-act="new"]') : root.querySelector(`.sx-row[data-id="${CSS.escape(key || '')}"]`))?.focus();
      }
    });
    wireWriting(f);
    f.querySelector('#ib3-tpl')?.addEventListener('change', (e) => {
      const c = ui.compose;
      const r = current();
      const t = V.REPLIES.find((x) => x.id === e.target.value);
      if (!c || !t || !r?.s) return;
      c.tplId = t.id;
      c.subject = t.subject;
      c.text = t.body(r.s.f, meName(), voiceBooking(loadVoice()));
      f.querySelector('#ib3-subj').value = c.subject;
      c.rich = F.textToRich(c.text);
      f.querySelector('#ib3-text').innerHTML = c.rich;
    });
  }
  // ----- the writing box: the slim formatting row, Ctrl K for a link, a paste comes in as plain words, Draft saved -----
  const CMD = { bold: 'bold', italic: 'italic', underline: 'underline', ul: 'insertUnorderedList', ol: 'insertOrderedList' };
  let saveT = null;
  function wireWriting(f) {
    const box = f.querySelector('#ib3-text');
    const row = f.querySelector('.ib3-fmt');
    const lnk = f.querySelector('.ib3-lnk');
    const lin = f.querySelector('#ib3-lnkin');
    if (!box || !row) return;
    let range = null;
    const inBox = () => {
      const sel = doc.getSelection();
      return sel && sel.rangeCount && box.contains(sel.getRangeAt(0).commonAncestorContainer) ? sel.getRangeAt(0) : null;
    };
    const pressed = () => {
      for (const k of ['bold', 'italic', 'underline', 'ul', 'ol']) {
        let on = false;
        try {
          on = !!inBox() && doc.queryCommandState(CMD[k]);
        } catch {
          on = false;
        }
        row.querySelector(`[data-fmt="${k}"]`)?.setAttribute('aria-pressed', String(on));
      }
    };
    const run = (cmd, val = null) => {
      box.focus({ preventScroll: true });
      try {
        doc.execCommand(cmd, false, val);
      } catch {
        /* a browser without this command leaves the words as they are */
      }
      pressed();
      changed();
    };
    const openLink = () => {
      range = inBox()?.cloneRange() || null;
      lnk.hidden = false;
      lin.value = '';
      lin.removeAttribute('aria-invalid');
      lin.focus();
    };
    const addLink = () => {
      // people type aisafetyindia.org: make it a full https address first; mail links stay https only
      const n = normaliseLink(lin.value);
      const href = n.ok ? F.safeHref(n.url.replace(/^http:\/\//i, 'https://')) : '';
      if (!href) {
        lin.setAttribute('aria-invalid', 'true');
        lin.focus();
        return;
      }
      lnk.hidden = true;
      box.focus({ preventScroll: true });
      const sel = doc.getSelection();
      if (range) {
        sel.removeAllRanges();
        sel.addRange(range);
      } else caretToEnd(box);
      if (sel.rangeCount && !sel.getRangeAt(0).collapsed) run('createLink', href);
      else run('insertHTML', `<a href="${esc(href)}">${esc(href)}</a>&nbsp;`);
    };
    const changed = () => {
      clearTimeout(saveT);
      const c = ui.compose;
      if (!c) return;
      saveT = setTimeout(() => {
        if (ui.compose !== c) return;
        readComposer();
        ui.drafts.set(c.draftKey, { ...c, busy: false, error: '' });
        c.saved = true;
        const el = root.querySelector('#ib3-saved');
        if (el) el.textContent = 'Draft saved';
      }, 700);
    };
    // the row's buttons keep the selection in the writing box (a press does not take the focus away)
    row.addEventListener('mousedown', (e) => {
      if (e.target.closest('[data-fmt]') && !e.target.closest('.ib3-lnk')) e.preventDefault();
    });
    row.addEventListener('click', (e) => {
      const b = e.target.closest('[data-fmt]');
      if (!b) return;
      const k = b.dataset.fmt;
      if (CMD[k]) return run(CMD[k]);
      if (k === 'quote') {
        let inQuote = false;
        try {
          inQuote = /blockquote/i.test(doc.queryCommandValue('formatBlock'));
        } catch {
          inQuote = false;
        }
        return run('formatBlock', inQuote ? 'p' : 'blockquote');
      }
      if (k === 'clear') {
        run('removeFormat');
        run('unlink');
        return run('formatBlock', 'p');
      }
      if (k === 'link') return lnk.hidden ? openLink() : (lnk.hidden = true);
      if (k === 'linkdo') return addLink();
    });
    lin?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        e.stopPropagation();
        addLink();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        lnk.hidden = true;
        box.focus({ preventScroll: true });
      }
    });
    box.addEventListener('keydown', (e) => {
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && e.key.toLowerCase() === 'k') {
        // inside the writing box Ctrl K adds a link (as Gmail and Apple Mail); elsewhere it stays the frame's search
        e.preventDefault();
        e.stopPropagation();
        openLink();
      }
    });
    box.addEventListener('paste', (e) => {
      // what is pasted comes in as plain words: nothing from another page's markup reaches the box
      e.preventDefault();
      const t = e.clipboardData?.getData('text/plain') || '';
      if (t) run('insertText', t);
    });
    box.addEventListener('drop', (e) => e.preventDefault());
    box.addEventListener('input', changed);
    box.addEventListener('keyup', pressed);
    box.addEventListener('mouseup', pressed);
    f.addEventListener('input', (e) => {
      if (e.target !== box && e.target !== lin) changed();
    });
  }

  // a saved reply chip: open the reply with its words (a form message: its template); nothing is sent until Send.
  // The words go straight into the open writing box (a redraw would read the box first and lose them).
  const fillBox = (rich) => {
    const box = root.querySelector('#ib3-text');
    if (!box) return;
    box.innerHTML = F.cleanRich(rich);
    readComposer();
    box.focus();
    caretToEnd(box);
  };
  function useSaved(b) {
    const r = current();
    if (!r) return;
    if (b.dataset.tpl && r.s) {
      openComposer('form');
      const c = ui.compose;
      const t = V.REPLIES.find((x) => x.id === b.dataset.tpl);
      if (!c || !t) return;
      c.tplId = t.id;
      c.subject = t.subject;
      const subj = root.querySelector('#ib3-subj');
      if (subj) subj.value = t.subject;
      setSelect(root.querySelector('#ib3-tpl'), t.id, { quiet: true });
      return fillBox(F.textToRich(t.body(r.s.f, meName(), voiceBooking(loadVoice()))));
    }
    const saved = F.SAVED.find((x) => x.id === b.dataset.saved);
    if (!saved) return;
    openComposer('reply');
    if (ui.compose) fillBox(F.textToRich(saved.text));
  }



  // ----- taps -----
  root.addEventListener('click', (e) => {
    const row = e.target.closest('.sx-row[data-id]');
    if (row) return select(row.dataset.id);
    const b = e.target.closest('[data-act]');
    if (!b || b.disabled) return;
    const act = b.dataset.act;
    if (act === 'cancel') {
      const key = ui.compose?.key;
      closeComposer();
      return (key === 'new' ? root.querySelector('[data-act="new"]') : root.querySelector(`.sx-row[data-id="${CSS.escape(key || '')}"]`))?.focus();
    }
    if (act === 'new') return openNew();
    if (act === 'reply' || act === 'replyAll' || act === 'forward') return current()?.s ? openComposer('form') : openComposer(act);
    if (act === 'kind') {
      readComposer();
      const was = ui.compose;
      const k = b.dataset.kind;
      if (!was || was.mode === k || !['reply', 'replyAll', 'forward'].includes(k)) return;
      ui.drafts.delete(was.draftKey);
      ui.compose = null;
      return openComposer(k, { rich: was.rich, text: was.text });
    }
    if (act === 'saved') return useSaved(b);
    if (act === 'retry') return openFolder(B().folder);
    if (act === 'older') return loadOlder();
    if (act === 'attachment') return getAttachment(b);
    if (act === 'unfold') {
      const r = current();
      if (r?.t) {
        M.open.set(r.t.id, String(b.dataset.uid));
        draw();
      }
    }
  });
  root.addEventListener('change', (e) => {
    if (e.target.id === 'ib3-box') setBox(e.target.value);
  });
  // the phone (declutter review 25 Nov 2026): search waits above the list and shows when the list is pulled down at its
  // top, as in Mail; it stays while it holds words or has focus (ib3-pulled, read by inbox.css under 760 px only)
  let pullY = NaN;
  root.addEventListener('touchstart', (e) => {
    const sc = root.closest('.ax-content');
    pullY = !sc || sc.scrollTop <= 0 ? e.touches[0].clientY : NaN;
  }, { passive: true });
  root.addEventListener('touchmove', (e) => {
    if (Number.isFinite(pullY) && e.touches[0].clientY - pullY > 48) {
      root.classList.add('ib3-pulled');
      pullY = NaN;
    }
  }, { passive: true });
  root.addEventListener('input', (e) => {
    if (e.target.id !== 'ib3-q') return;
    ui.q = e.target.value;
    draw();
  });
  root.addEventListener('keydown', (e) => {
    if (e.target.id === 'ib3-q' && e.key === 'Escape') {
      ui.q = '';
      return draw();
    }
    const r = e.target.closest?.('.sx-row[data-id]');
    if (!r || (e.key !== 'ArrowDown' && e.key !== 'ArrowUp')) return;
    e.preventDefault();
    const id = SX.moveSelection(rowsNow().map((x) => x.key), r.dataset.id, e.key === 'ArrowDown' ? 1 : -1);
    if (id) select(id);
  });
  // the More menu (a popover: the browser opens it from its button, and closes it on Escape or a click outside)
  const placeMenu = (m) => {
    const r = bar.querySelector('#ib3-moreb')?.getBoundingClientRect();
    if (!r) return;
    m.style.top = `${Math.round(r.bottom + 6)}px`;
    m.style.right = `${Math.max(8, Math.round(doc.documentElement.clientWidth - r.right))}px`;
    m.querySelector('[role="menuitem"]')?.focus();
  };
  bar.addEventListener('toggle', (e) => {
    if (e.target.id !== 'ib3-more') return;
    ui.menu = e.newState === 'open';
    if (ui.menu) placeMenu(e.target);
  }, true);
  bar.addEventListener('keydown', (e) => {
    const it = e.target.closest?.('#ib3-more [role="menuitem"]');
    if (!it || (e.key !== 'ArrowDown' && e.key !== 'ArrowUp')) return;
    e.preventDefault();
    const l = [...it.parentElement.querySelectorAll('[role="menuitem"]')];
    l[(l.indexOf(it) + (e.key === 'ArrowDown' ? 1 : -1) + l.length) % l.length]?.focus();
  });
  // ----- the phone: back to the list, and the one reply field -----
  const toList = () => {
    const key = ui.sel;
    if (ui.compose) closeComposer();
    ui.sel = null;
    draw();
    if (key) root.querySelector(`.sx-row[data-id="${CSS.escape(key)}"]`)?.focus({ preventScroll: true });
  };
  doc.defaultView?.addEventListener('popstate', () => {
    if (!ui.pushed) return;
    ui.pushed = false;
    toList();
  });
  mq?.addEventListener?.('change', () => draw());
  const quickSend = async () => {
    const text = ui.dock.trim();
    const r = current();
    if (!text || !r) return;
    openComposer(r.s ? 'form' : 'reply');
    const c = ui.compose;
    if (!c) return;
    c.quick = true; // the composer stays out of sight while the reply goes; it shows if the send is undone or fails
    c.text = `${text}${signOff()}`;
    c.rich = null;
    // a redraw reads the composer's box back into the draft, so the words go into the box first
    const box = root.querySelector('#ib3-text');
    if (box) box.innerHTML = F.cleanRich(F.textToRich(c.text));
    ui.dock = '';
    draw();
    await sendComposer();
    if (ui.compose === c) {
      c.quick = false;
      draw();
    }
  };
  root.addEventListener('input', (e) => {
    if (e.target.id !== 'ib3-dock') return;
    ui.dock = e.target.value;
    const s = root.querySelector('.ib3-dsnd');
    if (s) s.disabled = !ui.dock.trim();
  });
  root.addEventListener('submit', (e) => {
    if (!e.target.matches?.('[data-dock]')) return;
    e.preventDefault();
    quickSend();
  });

  bar.addEventListener('click', (e) => {
    const b = e.target.closest('[data-act]');
    if (!b || b.disabled) return;
    const act = b.dataset.act;
    if (act === 'phoneback') {
      if (ui.pushed) return history.back();
      return toList();
    }
    ui.menu = false;
    try {
      bar.querySelector('#ib3-more')?.hidePopover?.();
    } catch {
      /* it was not open */
    }
    runAct(act);
  });
  function runAct(act) {
    const r = current();
    if (!r) return;
    if (r.s) {
      if (act === 'done') return setStatus(r.s, 'done');
      if (act === 'reopen') return setStatus(r.s, 'in_progress');
      if (act === 'notspam') return setStatus(r.s, 'new');
      if (act === 'delete') return deleteForm(r.s);
      if (act === 'reply') return openComposer('form');
      return;
    }
    const folder = B().folder;
    if (act === 'done') return moveThread(r.t, folder, 'archive');
    if (act === 'delete') return moveThread(r.t, folder, 'trash');
    if (act === 'putback') return moveThread(r.t, folder, 'inbox');
    if (act === 'flag') return flagThread(r.t, folder);
    if (act === 'unread') return markUnread(r.t, folder);
    if (act === 'reply' || act === 'replyAll' || act === 'forward') return openComposer(act);
  }

  // ----- right click: on a row of the list, and on a message (actions on the thing itself, never rows of buttons) -----
  const copyText = async (t, said) => {
    try {
      await navigator.clipboard.writeText(t);
      toast(said);
    } catch {
      toast('Could not copy. Select the words and copy them yourself.');
    }
  };
  const msgOf = (uid) => {
    const r = current();
    const got = r?.t ? M.msgs.get(r.t.id)?.messages || [] : [];
    return got.find((m) => `${m.sent ? 's' : ''}${m.uid}` === String(uid)) || null;
  };
  bindMenu(
    root,
    '.sx-row[data-id], [data-ctx="msg"]',
    (el) => {
      if (el.matches('[data-ctx="msg"]')) {
        const m = msgOf(el.dataset.uid);
        const send = canSend();
        return [
          { key: 'reply', label: 'Reply', disabled: !send },
          { key: 'replyAll', label: 'Reply all', disabled: !send },
          { key: 'forward', label: 'Forward', disabled: !send },
          '-',
          { key: 'copytext', label: 'Copy text', disabled: !m?.text },
          { key: 'copyaddr', label: 'Copy address', disabled: !m?.from?.address },
        ];
      }
      const id = el.dataset.id;
      if (id.startsWith('s:')) {
        const s = subs().find((x) => `s:${x.id}` === id);
        if (!s) return [];
        // a Career advice request becomes an Advising request (sample mode only until the backend row is built)
        const adv = R.mock && isCareerAdvice(s) ? [isQueued(s.id) ? { key: 'openAdvising', label: 'Open in Advising' } : { key: 'toAdvising', label: 'Create Advising request' }] : [];
        return [{ key: 'reply', label: 'Reply', disabled: !s.email }, ...adv, '-', s.status === 'done' ? { key: 'reopen', label: 'Reopen' } : { key: 'done', label: 'Mark done' }, ...(api?.admin ? [{ key: 'delete', label: 'Delete', danger: true }] : [])];
      }
      const f = B().folder;
      return [
        { key: 'reply', label: 'Reply', disabled: !canSend() },
        '-',
        f === 'archive' || f === 'trash' ? { key: 'putback', label: 'Put back in Inbox' } : { key: 'done', label: 'Mark done' },
        { key: 'unread', label: 'Mark unread' },
        { key: 'flag', label: 'Flag' },
        ...(f === 'trash' ? [] : [{ key: 'delete', label: 'Delete', danger: true }]),
      ];
    },
    async (k, el) => {
      if (k === 'copytext' || k === 'copyaddr') {
        const m = msgOf(el.dataset.uid);
        if (!m) return;
        return k === 'copytext' ? copyText(String(m.text || ''), 'Copied the message') : copyText(m.from.address, `Copied ${m.from.address}`);
      }
      if (k === 'toAdvising') {
        const s = subs().find((x) => `s:${x.id}` === el.dataset.id);
        if (!s || !R.mock) return;
        const made = queueRequest(s);
        if (made && ui.sel === el.dataset.id) draw();   // the message now shows its link to Advising
        return toast(made ? `Advising request created for ${s.person}. It waits in Advising, To triage.` : 'That request is already in Advising.');
      }
      if (k === 'openAdvising') return void location.assign(advisingHref(location.search));
      if (el.matches('.sx-row[data-id]') && ui.sel !== el.dataset.id) select(el.dataset.id, false);
      if ((k === 'reply' || k === 'replyAll' || k === 'forward') && current()?.t && !M.msgs.get(current().t.id)?.messages) {
        await readThread(current().t, B().folder);
      }
      if (k === 'reply' && current()?.s) return openComposer('form');
      runAct(k);
    },
    { doc },
  );
  // a click on a name copies its address (Email is the one place a name does this)
  mountCopy(root, { toast: (t) => toast(t) });

  // ----- start -----
  draw();
  if (mail) {
    try {
      M.status = await mail.status();
    } catch (e) {
      M.statusErr = e?.reason ? e : mailError(e);
      // no adminMail function on this project yet: the same calm state as a mailbox not set up
      if (M.statusErr.reason === NOT_LIVE) {
        M.status = { connected: false, reason: NOT_LIVE, address: '', can: { read: false, send: false }, folders: [] };
        M.statusErr = null;
      }
    }
  }
  ui.box = V.parseBox(want) && (want.startsWith('f:') ? api : mail) ? want : firstBox();
  if (M.statusErr && B().kind === 'mail' && api) ui.box = 'f:all';
  await setBox(ui.box);
  if (B().kind === 'mail' && mailOn()) {
    const f = fd(B().folder);
    if (R.mock && f.threads[0] && R.state !== 'list' && (!phone() || R.state)) select(`t:${f.threads[0].id}`, false); // a phone opens on the list
    if (R.mock && R.state === 'new') openNew();
    if (R.mock && R.state === 'compose') {
      if (f.threads[0]) {
        await readThread(f.threads[0], B().folder);
        openComposer('reply');
      }
    }
  }
  api?.watch?.(() => draw(), (e) => {
    formsErr = e?.code === 'permission-denied' ? 'The form messages need an admin or reviewer account.' : 'The form messages could not load. Try again in a minute.';
    draw();
  });
}
