// AISIN Doc page in the browser (/docs/doc?id=<docId>, or /docs/<docId> once Hosting rewrites it): inside the Admin frame
// (the toolbar and, for the team, the sidebar are the frame's), the notices, the parts (each one an editor on its own
// update log), presence, the format bar and the More menu. The comments and History panels are in docs.panel.client.js,
// the Share sheet in docs.sheet.client.js, the markup in docs.view.doc.js.

import * as Y from 'yjs';
import { livePresence, orderRows, pageStatus, powers, longTime } from './docs.model.js';
import { CAPS, safeHref } from './schema.js';
import * as V from './docs.view.js';
import { browserNetwork, YLogProvider } from './yprovider.js';
import { getApi, MOCK, PHONE, q, safeDocId, store, withMock, ZONE } from './docs.client.common.js';
import { createPanels } from './docs.panel.client.js';
import { sheets, shareSheetControl } from './docs.sheet.client.js';
import { watchPanel } from '../suite/suite.size.js';
import { upgradeAvatars } from '../../static/cohort/avatar.js';
import { attachBars } from '../admin-v3/parts/scrollbars.js';
import { mountSessions } from './docs.sessions.client.js';
import { mountSlash } from './docs.slash.client.js';
import { bindMenu, copyWithToast, openMenu } from '../ui/ctx.js';

// The page colour (M6, owner 24 Nov 2026): cream by default, White as the one choice, kept in this browser.
const PAPER_KEY = 'aisin.docs.paper';
const paperOf = () => { try { return localStorage.getItem(PAPER_KEY) === 'white' ? 'white' : 'cream'; } catch { return 'cream'; } };
function setPaper(root, v) {
  root.dataset.paper = v;
  try { localStorage.setItem(PAPER_KEY, v); } catch { /* private mode: this visit only */ }
}

/** The cohort's name for the template's quiet line, from the frame's own list (team only); empty when it is not known. */
const cohortName = (doc) => {
  const list = window.aisinShell?.cohorts;
  const c = Array.isArray(list) ? list.find((x) => x && x.id === doc.cohortId) : null;
  return c && typeof c.name === 'string' ? c.name : '';
};

// ================================ one doc ================================

export async function startDoc(root) {
  const back = withMock('/docs');
  const page = root.querySelector('.dd-lay');
  root.dataset.paper = paperOf();
  const scroller = document.getElementById('v2-content');
  if (scroller) attachBars(scroller);
  page.replaceChildren(V.h('article', { class: 'dd-doc center' }, V.skeleton()));
  await V.docFrameReady();
  V.docBackTo(back, 'Docs');
  const id = q.has('id') ? safeDocId(q.get('id')) : decodeURIComponent((location.pathname.match(/^\/docs\/([A-Za-z0-9_-]{1,120})\/?$/) || [])[1] || '');
  const api = await getApi();
  const stateOnly = (node) => {
    page.replaceChildren(node);
    node.querySelector('h1')?.focus({ preventScroll: true });
  };
  if (api.signedOut) return stateOnly(V.docSignedOut(`/signin?next=${encodeURIComponent(location.pathname + location.search)}`));
  const me = api.me;
  let doc = id && id !== 'doc' ? await api.getDoc(id).catch(() => null) : null;
  if (!doc) return stateOnly(V.docState('You can not open this doc', 'It may have moved, or it was not shared with you. Ask your facilitator for the link.', { href: back, label: 'Back to Docs' }));
  if (doc.trashed && !me.admin) return stateOnly(V.docState('This doc is in Trash', 'An admin can restore it.', { href: back, label: 'Back to Docs' }));
  let pw = powers(doc, me);
  if (pw.notYet) return stateOnly(V.docState('This doc opens soon', ["Your group's notes open on ", V.docTime(longTime(doc.membersFrom, ZONE)), '.'], { href: back, label: 'Back to Docs' }));
  if (!pw.read) return stateOnly(V.docState('You can not open this doc', 'Ask your facilitator to share it with you.', { href: back, label: 'Back to Docs' }));
  document.title = `${doc.title} · AISIN Docs`;
  V.docSetTitle(doc.title);
  if (pw.member && !doc.people?.[me.uid]) api.ensureRow(doc.id).catch(() => {}); // a late joiner gets their row

  // ---------- the frame: tools in the toolbar, the saved word after the title ----------
  const providers = []; // { kind, rowUid, prov, ui, canWrite }
  const statusOf = () => {
    const s = pageStatus(providers.filter((p) => p.canWrite).map((p) => p.prov.status));
    return navigator.onLine === false && (s === 'saved' || s === 'saving') ? 'offline' : s; // the word in the toolbar is the one place offline is said
  };
  const more = [{ id: 'dx-m-history', art: 'history', label: 'History' }, { id: 'dx-m-paper', art: 'paper', label: paperOf() === 'white' ? 'Cream page' : 'White page' }];
  if (me.admin) more.push({ id: 'dx-m-trash', art: 'trash', label: 'Move to Trash' });
  const menu = V.moreMenu(more);
  const bar = V.topbar({ canShare: pw.share, canComment: pw.comment, menu });
  document.getElementById('dd-tools')?.remove();
  const tools = document.getElementById('v2-topr');
  if (tools) tools.before(bar);
  else document.querySelector('.ax-bar')?.append(bar);
  const sub = document.getElementById('ax-sub');
  const drawSaved = (s) => sub?.replaceChildren(V.savedWord(s));
  drawSaved('loading');
  const banners = root.querySelector('.dd-banners');

  const article = V.h('article', { class: 'dd-doc center', id: 'dx-doc' });
  const side = V.h('aside', { class: 'side', id: 'dx-side', hidden: true, 'aria-label': 'Side panel' });
  page.replaceChildren(article, side);
  watchPanel(page, document.getElementById('v2-content') || page);
  const headEl = V.docHead(doc, ZONE, cohortName(doc));
  for (const n of headEl) n.setAttribute('data-ctx', 'doc'); // right click the doc's head (owner rule 9); the writing areas keep the browser's own menu
  const { card: mainWrap, slot: mainSlot } = V.mainCard(headEl);
  const docItems = () => [
    { key: 'link', label: 'Copy link' },
    ...(document.getElementById('dx-comments') ? [{ key: 'comments', label: 'Comments' }] : []),
    { key: 'history', label: 'History' },
  ];
  const docPick = (k) => {
    if (k === 'link') return copyWithToast(location.href, 'Copied the link');
    if (k === 'comments') return document.getElementById('dx-comments')?.click();
    if (k === 'history') return document.getElementById('dx-m-history')?.click();
  };
  bindMenu(article, '[data-ctx="doc"]', docItems, docPick);
  // the rest of the paper (names, labels, gaps) opens the same menu; the writing areas and the parts with their own menu
  // keep theirs
  article.addEventListener('mousedown', (e) => { if (e.button === 2 && !e.target.isContentEditable && !e.target.closest('input, textarea')) e.preventDefault(); }); // a right press keeps the focus where it is, so the menu stays open
  article.addEventListener('contextmenu', (e) => {
    if (e.defaultPrevented || e.target.isContentEditable || e.target.closest('input, textarea, a[href], [data-ctx]')) return;
    e.preventDefault();
    openMenu(e.clientX, e.clientY, docItems(), docPick, { back: article });
  });
  article.append(mainWrap);
  if (pw.private) article.append(V.privateBlock(doc.kind === 'template'));
  const rows = orderRows(doc.people);
  if (rows.length) article.append(V.notesGroup(doc, rows.map((r) => V.rowSection(r, { mine: r.uid === me.uid, editable: pw.rows(r.uid) })), { zone: ZONE, member: pw.member }));
  upgradeAvatars(article).catch(() => {});
  const fmt = V.formatBar('dx-fmt', 'fmt');
  article.append(fmt);
  const kb = V.formatBar('dx-kb', 'kbrow');
  root.append(kb);
  const sh = sheets(root);

  // ---------- notices ----------
  const drawBanners = () => {
    const list = [];
    // offline is the word in the toolbar and the closed window is the line under Notes: neither is said again here
    if (doc.trashed) list.push(V.banner('info', 'This doc is in Trash. Members can not open it.', { id: 'dx-untrash', label: 'Restore' }));
    if (providers.some((p) => p.prov.status === 'readOnly')) list.push(V.banner('warn', 'Your last change could not be saved: you can not write here now. Copy anything you want to keep.'));
    // review N2, N3: today's saving limit, a part the server rebuilt to make room, a full part, changes it could not save
    if (providers.some((p) => p.prov.status === 'dayCap')) list.push(V.banner('info', 'You have saved a lot in this doc today. New edits stay on this device and are sent later. Keep this tab open.'));
    if (providers.some((p) => p.prov.status === 'rebuilt')) list.push(V.banner('info', 'This doc was tidied to make room. Reload to keep editing. Copy anything you typed in the last few seconds first.', { id: 'dx-reload', label: 'Reload' }));
    if (providers.some((p) => p.prov.part?.full)) list.push(V.banner('warn', 'This part is full. Remove some text, or start a new doc, to keep writing.'));
    if (providers.some((p) => p.prov.notSaved(me.uid))) list.push(V.banner('warn', 'Some of your recent changes could not be saved, because they built on a change the server removed. Copy anything you want to keep, then reload.', { id: 'dx-reload2', label: 'Reload' }));
    banners.replaceChildren(...list);
    for (const b of banners.querySelectorAll('#dx-reload, #dx-reload2')) b.addEventListener('click', () => location.reload());
    banners.querySelector('#dx-untrash')?.addEventListener('click', async () => {
      try {
        await api.restore(doc.id);
      } catch {
        return V.docToast('Could not restore it. Try again.');
      }
      doc.trashed = false;
      drawBanners();
      V.docToast('Restored');
    });
  };
  const drawStatus = () => {
    const s = statusOf();
    if (sub?.querySelector('.dd-saved')?.dataset.status === s) return;
    drawSaved(s);
    drawBanners();
  };
  addEventListener('online', drawStatus);
  addEventListener('offline', drawStatus);

  // ---------- parts ----------
  let current = null; // the part being edited { kind, rowUid, ui }
  let typingTimer = null;
  let typing = false;
  const presence = () => api.setPresence(doc.id, { part: current ? (current.kind === 'private' ? 'main' : current.kind) : 'list', rowUid: current?.kind === 'row' ? current.rowUid : undefined, typing }); // the private block reports 'main' (review Y6)
  const onTyping = () => {
    if (!typing) {
      typing = true;
      presence();
    }
    clearTimeout(typingTimer);
    typingTimer = setTimeout(() => {
      typing = false;
      presence();
    }, 4000);
  };

  const { mountPart } = await import('./editor.js');
  async function openPart(kind, rowUid, el, { canWrite, label, placeholder }) {
    const log = api.part(doc.id, kind, rowUid);
    const ydoc = new Y.Doc();
    const prov = new YLogProvider({
      ydoc,
      log,
      network: log.network || browserNetwork(),
      store,
      storeKey: `aisin.docs.pending:${doc.id}:${kind}:${rowUid || ''}`,
      canWrite,
      maxBytes: CAPS[kind].update,
    });
    const entry = { kind, rowUid, prov, canWrite, ui: null, ydoc };
    providers.push(entry);
    prov.on('status', drawStatus);
    prov.on('part', drawBanners);
    // the server compacts (review Y3): ask after 200 updates, and when leaving a part I wrote in (DOCS-DATA.md)
    let compactTimer = null;
    const compact = (delay = 0) => {
      clearTimeout(compactTimer);
      compactTimer = setTimeout(() => {
        if (!entry.canWrite || prov.unsent) return;
        prov.applied = 0;
        prov.typed = false;
        api.compact?.(doc.id, kind, rowUid).catch(() => {});
      }, delay);
    };
    entry.compact = compact;
    prov.on('remote', () => prov.applied >= 200 && compact(1000));
    try {
      await prov.start();
    } catch {
      el.append(V.h('p', { class: 'part-err' }, 'This part could not load. Reload to try again.'));
      return entry;
    }
    entry.ui = mountPart({
      el,
      ydoc,
      kind,
      editable: canWrite,
      label,
      placeholder,
      onFocus: () => {
        current = entry;
        presence();
      },
      onBlur: () => {
        if (prov.typed) compact(3000);
        setTimeout(() => {
          if (!article.contains(document.activeElement) && !kb.contains(document.activeElement)) {
            current = null;
            presence();
          }
        }, 0);
      },
      onSelect: () => placeFormat(entry),
      onTyping,
      onTooLong: (m) => V.docToast(m),
    });
    return entry;
  }

  const mainP = openPart('main', null, mainSlot, { canWrite: pw.editMain, label: 'Shared notes', placeholder: 'The reading and the prompt for this week' });
  const privP = pw.private ? openPart('private', null, article.querySelector('#dx-private'), { canWrite: true, label: 'Facilitator notes', placeholder: 'Notes only facilitators see' }) : null;
  const rowPs = rows.map((r) => {
    const mine = r.uid === me.uid;
    return openPart('row', r.uid, article.querySelector(`[data-slot="${CSS.escape(r.uid)}"]`), {
      canWrite: pw.rows(r.uid),
      label: mine ? 'Your notes' : `${r.name}'s notes`,
      // someone else's empty row shows only their face and name: one empty line under every name said the same thing again and again (U42)
      placeholder: mine ? 'Write your notes for the class' : '',
    });
  });
  await Promise.all([mainP, privP, ...rowPs]);
  mountSlash(providers); // M16: type / at the start of a line for a block
  mountSessions({ root, bar, api, doc, zone: ZONE }).catch(() => {}); // M16: the track's six sessions as tabs, hidden until wanted
  for (const p of providers) if (p.prov.applied >= 200) p.compact?.(2000);
  drawStatus();
  drawBanners();
  presence();
  setInterval(presence, 30000);
  const stopTypist = api.startTypist?.(doc.id);
  addEventListener('beforeunload', (e) => {
    if (providers.some((p) => p.prov.unsent)) {
      e.preventDefault();
      e.returnValue = '';
    }
  });
  addEventListener('pagehide', () => stopTypist?.());

  // ---------- presence at the right end of the group or row (names from doc.people only) ----------
  api.watchPresence(doc.id, (list) => {
    const live = livePresence(list, doc, me);
    article.querySelectorAll('.dd-here').forEach((h) => {
      h.hidden = true;
      h.replaceChildren();
      h.classList.remove('live');
    });
    const place = (host, ppl) => {
      const mark = host?.querySelector(':scope > .dd-here');
      if (!mark || !ppl.length) return;
      mark.hidden = false;
      mark.classList.toggle('live', ppl.some((x) => x.typing));
      mark.title = ppl.map((x) => `${x.name}${x.typing ? ' is writing' : ' is here'}`).join(', ');
      // faces, never letters (U37): the dot says someone is writing, then one small face per person
      mark.append(V.h('i', {}), ...ppl.map((x) => V.face(x.uid)));
      upgradeAvatars(mark).catch(() => {});
    };
    place(mainWrap, live.filter((x) => x.part === 'main'));
    for (const r of rows) place(article.querySelector(`[data-row="${CSS.escape(r.uid)}"]`), live.filter((x) => x.part === 'row' && x.rowUid === r.uid));
  });

  // ---------- formatting, only on a selection (step 9 owns placeFormat and what it draws) ----------
  let fmtFor = null;
  const hideFormat = () => {
    fmt.classList.remove('on');
    kb.classList.remove('on');
    fmtFor = null;
  };
  function placeFormat(entry) {
    const ed = entry.ui?.editor;
    if (!ed) return;
    const { from, to, empty } = ed.state.selection;
    if (empty || !ed.isFocused) {
      if (fmtFor === entry && !fmt.contains(document.activeElement) && !kb.contains(document.activeElement)) hideFormat();
      return;
    }
    fmtFor = entry;
    const canC = pw.comment && entry.kind !== 'private';
    for (const b of [fmt, kb]) {
      b.classList.toggle('ro', !entry.canWrite);
      b.querySelectorAll('[data-cmd]').forEach((x) => {
        const c = x.dataset.cmd;
        x.hidden = c === 'comment' ? !canC : !entry.canWrite;
        const on = { bold: ed.isActive('bold'), italic: ed.isActive('italic'), heading: ed.isActive('heading'), bullet: ed.isActive('bulletList'), ordered: ed.isActive('orderedList'), link: ed.isActive('link') }[c];
        x.setAttribute('aria-pressed', on ? 'true' : 'false');
      });
      b.querySelector('.sep.c').hidden = !canC || !entry.canWrite;
      b.querySelector('.fmt-link').hidden = true;
      b.querySelector('.fmt-btns').hidden = false;
    }
    if (!entry.canWrite && !canC) return hideFormat();
    if (PHONE()) {
      kb.classList.add('on');
      const vv = window.visualViewport;
      if (vv) kb.style.setProperty('--kb', `${Math.max(16, window.innerHeight - vv.height - vv.offsetTop + 8)}px`);
      return;
    }
    // desktop: the script gives only --fx and --fy (px inside the article); css turns them into left and top
    const a = ed.view.coordsAtPos(from);
    const b = ed.view.coordsAtPos(to);
    const box = article.getBoundingClientRect();
    fmt.classList.add('on');
    const w = fmt.offsetWidth || 300;
    const hgt = fmt.offsetHeight || 40;
    const mid = (a.left + b.right) / 2 - box.left;
    const barBottom = document.querySelector('.ax-bar')?.getBoundingClientRect().bottom ?? 52;
    const above = Math.min(a.top, b.top) - hgt - 8; // viewport y of the bar if it sits above the selection
    const y = above >= barBottom + 4 ? above : Math.max(a.bottom, b.bottom) + 8; // below it when the top would sit under the toolbar
    fmt.style.setProperty('--fx', `${Math.max(0, Math.min(box.width - w, mid - w / 2))}px`);
    fmt.style.setProperty('--fy', `${y - box.top}px`);
  }
  window.visualViewport?.addEventListener('resize', () => fmtFor && placeFormat(fmtFor));
  document.addEventListener('mousedown', (e) => {
    if (!fmt.contains(e.target) && !kb.contains(e.target) && !e.target.closest('.ProseMirror')) hideFormat();
  });
  for (const b of [fmt, kb]) {
    b.addEventListener('mousedown', (e) => {
      if (!e.target.closest('input')) e.preventDefault(); // keep the selection
    });
    b.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-cmd]');
      if (!btn || !fmtFor?.ui) return;
      const ed = fmtFor.ui.editor;
      const c = btn.dataset.cmd;
      const chain = ed.chain().focus();
      if (c === 'bold') chain.toggleBold().run();
      if (c === 'italic') chain.toggleItalic().run();
      if (c === 'heading') chain.toggleHeading({ level: 3 }).run();
      if (c === 'bullet') chain.toggleBulletList().run();
      if (c === 'ordered') chain.toggleOrderedList().run();
      if (c === 'link') {
        if (ed.isActive('link')) return chain.extendMarkRange('link').unsetLink().run();
        b.querySelector('.fmt-btns').hidden = true;
        const form = b.querySelector('.fmt-link');
        form.hidden = false;
        form.querySelector('input').value = '';
        form.querySelector('input').focus();
        return;
      }
      if (c === 'comment') return panels.startComment(fmtFor);
      placeFormat(fmtFor);
    });
    b.querySelector('.fmt-link').addEventListener('submit', (e) => {
      e.preventDefault();
      const href = safeHref(e.target.querySelector('input').value);
      if (!href) return V.docToast('Use a web or email address');
      fmtFor?.ui.editor.chain().focus().extendMarkRange('link').setLink({ href }).run();
      hideFormat();
    });
  }

  const panels = createPanels({ root, api, doc, me, getPw: () => pw, article, side, bar, providers, sh, hideFormat });
  const share = shareSheetControl({ root, api, doc, me, getPw: () => pw, sh });

  // ---------- the More menu: placed by css under its button; Esc and a press outside close it ----------
  const moreBtn = bar.querySelector('#dx-more');
  const closeMenu = (back = false) => {
    if (menu.hidden) return;
    menu.hidden = true;
    moreBtn?.setAttribute('aria-expanded', 'false');
    if (back) moreBtn?.focus();
  };
  bar.addEventListener('click', (e) => {
    if (e.target.closest('#dx-share')) sh.show(share.openShare());
    if (e.target.closest('#dx-comments')) panels.openSide(panels.panel === 'comments' ? null : 'comments');
    if (e.target.closest('#dx-more')) {
      menu.hidden = !menu.hidden;
      moreBtn.setAttribute('aria-expanded', String(!menu.hidden));
      if (!menu.hidden) menu.querySelector('button')?.focus();
    }
  });
  bar.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !menu.hidden) {
      e.preventDefault();
      closeMenu(true);
    }
  });
  document.addEventListener('click', (e) => {
    if (!menu.hidden && !e.target.closest('#dx-menu, #dx-more')) closeMenu();
  });
  menu.addEventListener('click', async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    closeMenu(true);
    if (b.id === 'dx-m-history') panels.openSide('history');
    if (b.id === 'dx-m-paper') {
      const next = paperOf() === 'white' ? 'cream' : 'white';
      setPaper(root, next);
      b.lastChild.textContent = next === 'white' ? 'Cream page' : 'White page';
    }
    if (b.id === 'dx-m-trash') {
      try {
        await api.trash(doc.id);
      } catch {
        return V.docToast('Could not move it to Trash. Try again.');
      }
      doc.trashed = true;
      drawBanners();
      V.docToast('Moved to Trash', { action: 'Undo', onAction: async () => {
        try {
          await api.restore(doc.id);
        } catch {
          return V.docToast('Could not undo it. Try again.');
        }
        doc.trashed = false;
        drawBanners();
      } });
    }
  });

  // review states
  const pnl = q.get('panel');
  if (MOCK && pnl === 'comments') {
    panels.selectThread('c1');
    panels.openSide('comments');
  }
  if (MOCK && pnl === 'history') panels.openSide('history');
  if (MOCK && pnl === 'share') setTimeout(() => sh.show(share.openShare()), 300);
  if (MOCK && q.get('state') === 'offline') drawBanners();
  // refresh the window state when the members' deadline passes while the page is open
  if (doc.membersEditUntil && doc.membersEditUntil > Date.now() && doc.membersEditUntil - Date.now() < 2 ** 31 - 1) {
    setTimeout(() => {
      pw = powers(doc, me);
      for (const p of providers) if (p.kind === 'row' && !pw.rows(p.rowUid)) {
        p.canWrite = false;
        p.ui?.setEditable(false);
      }
      drawBanners();
    }, doc.membersEditUntil - Date.now() + 1000);
  }
}
