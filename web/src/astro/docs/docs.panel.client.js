// AISIN Docs side panels in the browser: comments (anchors in the text, threads, a new comment) and History (versions,
// restore). The markup is in docs.view.panel.js. Made once per doc page by the doc client.

import { yXmlFragmentToProsemirrorJSON } from '@tiptap/y-tiptap';
import * as Y from 'yjs';
import { findQuote, threads } from './docs.model.js';
import { FIELD } from './schema.js';
import * as V from './docs.view.js';
import { fragText, PHONE, ZONE } from './docs.client.common.js';

export function createPanels({ root, api, doc, me, getPw, article, side, bar, providers, sh, hideFormat }) {
  // ---------- comments ----------
  let comments = [];
  let panel = null; // 'comments' | 'history'
  let activeThread = null;
  let showResolved = false;
  let draft = null; // a new comment { part, rowUid, quote, at }
  const entryFor = (part, rowUid) => providers.find((p) => p.kind === part && (part !== 'row' || p.rowUid === rowUid));
  const drawAnchors = () => {
    const open = threads(comments).filter((t) => !t.resolved);
    for (const p of providers) {
      if (!p.ui || p.kind === 'private') continue;
      p.ui.setAnchors(open.filter((t) => t.part === p.kind && (p.kind !== 'row' || t.rowUid === p.rowUid) && t.quote).map((t) => ({ id: t.id, quote: t.quote, at: t.at, active: t.id === activeThread })));
    }
  };
  const openSide = (kind) => {
    const was = panel;
    panel = kind;
    side.hidden = !kind;
    article.classList.toggle('center', !kind);
    article.classList.toggle('main', !!kind);
    root.classList.toggle('side-open', !!kind);
    bar.querySelector('#dx-comments')?.setAttribute('aria-pressed', kind === 'comments' ? 'true' : 'false');
    const inside = side.contains(document.activeElement);
    if (!kind) side.replaceChildren();
    if (kind === 'comments') drawComments();
    if (kind === 'history') drawHistory();
    hideFormat();
    // the heading takes the focus when a panel opens (a screen reader reads it), and a panel that closes hands it back to the toolbar
    if (kind && kind !== was && !side.querySelector('#dx-newcomment')) side.querySelector('.dp-title')?.focus({ preventScroll: true });
    if (!kind && inside) (bar.querySelector('#dx-comments') || bar.querySelector('#dx-more'))?.focus({ preventScroll: true });
  };
  function drawComments() {
    if (panel !== 'comments') return;
    const list = threads(comments).map((t) => {
      const e = entryFor(t.part, t.rowUid);
      const text = e?.ydoc ? fragText(e.ydoc) : '';
      return { ...t, gone: !!t.quote && !!text && findQuote(text, t.quote, 0) < 0 };
    });
    // a reply being typed stays when the list is drawn again (a comment from someone else arrives)
    const typed = new Map(); // every reply box that holds text, by thread id
    let focusId = null;
    side.querySelectorAll('[data-reply]').forEach((f) => {
      const inp = f.querySelector('input');
      if (!inp) return;
      if (inp.value) typed.set(f.dataset.reply, inp.value);
      if (document.activeElement === inp) focusId = f.dataset.reply;
    });
    const draftBox = side.querySelector('#dx-newcomment textarea');
    const draftText = draftBox ? draftBox.value : '';
    const parts = V.commentsPanel({ list, people: doc.people, me, activeId: activeThread, showResolved, canComment: getPw().comment, zone: ZONE });
    if (draft) parts.splice(1, 0, V.newCommentForm(draft.quote)); // the heading first, the new comment under it
    side.replaceChildren(V.h('div', { class: 'dp-panel' }, ...parts));
    side.querySelectorAll('[data-reply]').forEach((f) => {
      if (typed.has(f.dataset.reply)) f.body.value = typed.get(f.dataset.reply);
      if (focusId === f.dataset.reply) f.body.focus({ preventScroll: true });
    });
    side.querySelector('#dx-comments-close').addEventListener('click', () => {
      draft = null;
      openSide(null);
    });
    side.querySelector('#dx-show-resolved')?.addEventListener('click', () => {
      showResolved = !showResolved;
      drawComments();
    });
    side.querySelector('#dx-newcomment')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const body = e.target.body.value.trim();
      if (!body) return;
      const btn = e.target.querySelector('[type=submit]');
      btn.disabled = true;
      try {
        await api.addComment(doc.id, { ...draft, body });
        draft = null;
        V.docToast('Comment added');
      } catch {
        V.docToast('Could not add the comment. Try again.');
      }
      btn.disabled = false;
      drawComments();
    });
    side.querySelector('#dx-newcomment-cancel')?.addEventListener('click', () => {
      draft = null;
      drawComments();
    });
    const box = side.querySelector('#dx-newcomment textarea');
    if (box) {
      if (draftText) box.value = draftText;
      box.focus({ preventScroll: true });
    }
    side.querySelectorAll('[data-reply]').forEach((f) =>
      f.addEventListener('submit', async (e) => {
        e.preventDefault();
        const body = f.body.value.trim();
        if (!body) return;
        const t = comments.find((c) => c.id === f.dataset.reply);
        const ok = await api.addComment(doc.id, { part: t.part, rowUid: t.rowUid, parentId: t.id, body }).then(() => true, () => false);
        if (ok) f.body.value = '';
        else V.docToast('Could not reply. Try again.');
      }),
    );
    side.querySelectorAll('[data-resolve]').forEach((b) =>
      b.addEventListener('click', async () => {
        const to = b.dataset.to === '1';
        await api.resolveComment(doc.id, b.dataset.resolve, to).catch(() => V.docToast('Could not change it. Try again.'));
        if (to) V.docToast('Resolved', { action: 'Undo', onAction: () => api.resolveComment(doc.id, b.dataset.resolve, false).catch(() => V.docToast('Could not undo it. Try again.')) });
      }),
    );
    side.querySelectorAll('.dp-thread[data-thread]').forEach((t) =>
      t.addEventListener('click', (e) => {
        if (e.target.closest('button, input, form')) return;
        activeThread = t.dataset.thread;
        drawAnchors();
        drawComments();
      }),
    );
  }
  function startComment(entry) {
    const sel = entry.ui.quoteOf();
    if (!sel) return;
    draft = { part: entry.kind, rowUid: entry.kind === 'row' ? entry.rowUid : undefined, quote: sel.quote, at: sel.at };
    hideFormat();
    openSide('comments');
  }
  if (getPw().read) {
    api.watchComments(doc.id, (list) => {
      if (!list) return;
      comments = list;
      drawAnchors();
      drawComments();
    });
  }
  // as a sheet (a phone, or a main area under 1040) a tap outside it, or Esc, closes it
  const asSheet = () => PHONE() || side.parentElement?.getAttribute('data-panel') === 'sheet';
  // text that is typed and not sent (a new comment, or a reply) is never thrown away by a tap outside
  const unsent = () => !!side.querySelector('#dx-newcomment textarea')?.value || [...side.querySelectorAll('[data-reply] input')].some((i) => i.value);
  document.addEventListener('pointerdown', (e) => {
    if (sh.open || e.target.closest('dialog')) return;
    if (panel && asSheet() && !side.contains(e.target) && !e.target.closest('.anchor, #dx-fmt, #dx-kb, .ax-bar, #dx-menu, .suite-toast')) {
      if (panel === 'comments' && unsent()) return;
      draft = null;
      openSide(null);
    }
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && panel && !sh.open) {
      draft = null;
      openSide(null);
    }
  });
  article.addEventListener('click', (e) => {
    const a = e.target.closest('.anchor[data-thread]');
    if (!a) return;
    activeThread = a.dataset.thread;
    drawAnchors();
    openSide('comments');
    side.querySelector(`[data-thread="${CSS.escape(activeThread)}"]`)?.scrollIntoView({ block: 'nearest' });
  });

  // ---------- history ----------
  let versions = [];
  let selected = null;
  async function drawHistory() {
    if (panel !== 'history') return;
    let first = false;
    if (!versions.length) {
      side.replaceChildren(V.h('div', { class: 'dp-panel' }, V.h('div', { class: 'dp-head' }, V.h('h2', { class: 'dp-title', tabindex: '-1' }, 'History')), V.h('div', { class: 'dp-skel', 'aria-hidden': 'true' })));
      first = true;
      const [pub, priv] = await Promise.all([api.history(doc.id).catch(() => []), getPw().private ? api.history(doc.id, { priv: true }).catch(() => []) : []]);
      versions = [...pub, ...priv].sort((a, b) => b.at - a.at);
      if (panel !== 'history') return;
    }
    const v = versions.find((x) => x.id === selected);
    const target = v && entryFor(v.part, v.rowUid);
    // the chosen version's words, shown before anything is restored (read from its saved state, as plain text)
    let preview = null;
    if (v?.state) {
      const old = new Y.Doc();
      Y.applyUpdate(old, v.state);
      preview = fragText(old);
    }
    side.replaceChildren(V.h('div', { class: 'dp-panel' }, ...V.historyPanel({ list: versions, people: doc.people, me, canRestore: !!target?.canWrite, selected, zone: ZONE, preview })));
    if (first) side.querySelector('.dp-title')?.focus({ preventScroll: true }); // the skeleton's heading was replaced
    side.querySelector('#dx-history-close').addEventListener('click', () => openSide(null));
    side.querySelectorAll('[data-ver]').forEach((b) =>
      b.addEventListener('click', () => {
        selected = b.dataset.ver;
        drawHistory();
        side.querySelector(`[data-ver="${CSS.escape(selected)}"]`)?.focus({ preventScroll: true });
      }),
    );
    side.querySelector('#dx-restore')?.addEventListener('click', () => {
      if (!v?.state || !target?.ui) return;
      const old = new Y.Doc();
      Y.applyUpdate(old, v.state);
      const json = yXmlFragmentToProsemirrorJSON(old.getXmlFragment(FIELD));
      target.ui.editor.commands.setContent(json); // a new edit: the newer text stays in the log and in History
      V.docToast('Restored. The newer version is kept too.', { action: 'Undo', onAction: () => target.ui.editor.commands.undo() });
    });
  }
  return {
    openSide,
    startComment,
    selectThread(id) {
      activeThread = id;
      drawAnchors();
    },
    get panel() {
      return panel;
    },
  };
}
