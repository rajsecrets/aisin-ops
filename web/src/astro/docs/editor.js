// AISIN Docs: one part's editor in the browser. A Tiptap 3 editor bound to the part's own Y.Doc (schema.js), with
// paste as plain text under the part's byte cap, and comment anchors drawn as decorations (never stored in the text).

import { Editor, Extension } from '@tiptap/core';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { CAPS, extensions, htmlToText, pasteToBlocks } from './schema.js';
import { findQuote } from './docs.model.js';

const anchorsKey = new PluginKey('aisinAnchors');

/** The text of the doc with the ProseMirror position of every character, for finding comment quotes. */
function textMap(doc) {
  let text = '';
  const pos = [];
  doc.descendants((node, p) => {
    if (node.isText) {
      for (let i = 0; i < node.text.length; i++) pos.push(p + i);
      text += node.text;
    } else if (node.isBlock && text) {
      pos.push(-1);
      text += '\n';
    }
  });
  return { text, pos };
}

const Anchors = Extension.create({
  name: 'aisinAnchors',
  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: anchorsKey,
        state: {
          init: () => [],
          apply: (tr, value) => tr.getMeta(anchorsKey) ?? value,
        },
        props: {
          decorations(state) {
            const list = anchorsKey.getState(state);
            if (!list.length) return null;
            const { text, pos } = textMap(state.doc);
            const decos = [];
            for (const a of list) {
              const i = findQuote(text, a.quote, a.at || 0);
              if (i < 0) continue;
              const from = pos[i];
              const to = pos[i + a.quote.length - 1];
              if (from >= 0 && to >= 0) decos.push(Decoration.inline(from, to + 1, { class: a.active ? 'anchor on' : 'anchor', 'data-thread': a.id }));
            }
            return DecorationSet.create(state.doc, decos);
          },
        },
      }),
    ];
  },
});

/**
 * Mount a part. opts: { el, ydoc, kind ('main' | 'row' | 'private'), editable, label, placeholder, onFocus, onBlur,
 * onSelect(editor, info), onTyping, onTooLong(message) }. Returns { editor, setEditable, setAnchors, quoteOf, destroy }.
 */
export function mountPart(opts) {
  const cap = (CAPS[opts.kind] || CAPS.row).paste;
  const insertPlain = (view, text) => {
    const { content, truncated } = pasteToBlocks(text, cap);
    if (truncated) opts.onTooLong?.('That paste was long, so only the first part was added.');
    editor.chain().focus().insertContent(content.length === 1 ? content[0].content || [] : content).run();
    return true;
  };
  const editor = new Editor({
    element: opts.el,
    editable: !!opts.editable,
    extensions: [...extensions(opts.ydoc), Anchors],
    editorProps: {
      attributes: {
        class: 'txt',
        role: 'textbox',
        'aria-multiline': 'true',
        'aria-label': opts.label || 'Notes',
        spellcheck: 'true',
        'data-placeholder': opts.placeholder || '',
      },
      // never HTML: plain text into our blocks, capped (review E2, Y2)
      handlePaste(view, event) {
        if (!view.editable) return true;
        const cd = event.clipboardData;
        const text = cd?.getData('text/plain') || htmlToText(cd?.getData('text/html') || '');
        if (!text) return true;
        return insertPlain(view, text);
      },
      handleDrop(view, event) {
        const dt = event.dataTransfer;
        if (!dt || !view.editable) return true;
        const text = dt.getData('text/plain');
        if (!text) return true;
        event.preventDefault();
        return insertPlain(view, text);
      },
      transformPastedHTML: (html) => htmlToText(html).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]),
    },
    onFocus: () => opts.onFocus?.(),
    onBlur: () => opts.onBlur?.(),
    onSelectionUpdate: ({ editor: e }) => opts.onSelect?.(e),
    onUpdate: ({ transaction }) => {
      if (transaction.docChanged && !transaction.getMeta('y-sync$')) opts.onTyping?.();
    },
  });
  const empty = () => opts.el.classList.toggle('is-empty', editor.isEmpty);
  editor.on('update', empty);
  editor.on('create', empty);
  empty();
  return {
    editor,
    setEditable(v) {
      editor.setEditable(!!v, false);
    },
    setAnchors(list) {
      editor.view.dispatch(editor.state.tr.setMeta(anchorsKey, list).setMeta('addToHistory', false));
    },
    /** The selected text and its offset in the part's plain text, for a new comment. */
    quoteOf() {
      const { from, to, empty: none } = editor.state.selection;
      if (none) return null;
      const quote = editor.state.doc.textBetween(from, to, '\n').trim().slice(0, 300);
      if (!quote) return null;
      const { text } = textMap(editor.state.doc);
      const before = editor.state.doc.textBetween(0, from, '\n');
      return { quote, at: Math.min(before.length, text.length) };
    },
    destroy() {
      editor.destroy();
    },
  };
}
