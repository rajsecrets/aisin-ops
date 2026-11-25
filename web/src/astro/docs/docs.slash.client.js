// AISIN Docs: the slash menu (M16, approved 24 Nov 2026). Type "/" at the start of an empty line in a part you can write,
// and a small menu offers the blocks the editor allows: Heading, Subheading, Bulleted list, Numbered list, Text. Up and
// Down move, Enter picks, Esc closes and the "/" stays as typed. Only blocks in the safe schema (schema.js) are offered,
// so nothing new can be stored. The Markdown shortcuts ("## ", "- ", "1. ") already work through the editor's own rules.

import { closeMenu, openMenu } from '../ui/ctx.js';

export const SLASH_ITEMS = Object.freeze([
  { key: 'h2', label: 'Heading', kbd: '##' },
  { key: 'h3', label: 'Subheading', kbd: '###' },
  { key: 'ul', label: 'Bulleted list', kbd: '-' },
  { key: 'ol', label: 'Numbered list', kbd: '1.' },
  { key: 'p', label: 'Text' },
]);

/** Runs one pick on a Tiptap editor: removes the typed "/" first, then turns the line into the block. */
export function applySlash(editor, key) {
  const { from } = editor.state.selection;
  const chain = editor.chain().focus().deleteRange({ from: from - 1, to: from });
  if (key === 'h2') return chain.setHeading({ level: 2 }).run();
  if (key === 'h3') return chain.setHeading({ level: 3 }).run();
  if (key === 'ul') return chain.toggleBulletList().run();
  if (key === 'ol') return chain.toggleOrderedList().run();
  return chain.setParagraph().run();
}

/** True when the text block the caret is in holds exactly "/" (a fresh line, so a "/" inside a sentence never opens it). */
export function wantsSlash(editor) {
  const { $from, empty } = editor.state.selection;
  return empty && $from.parent.isTextblock && $from.parent.textContent === '/';
}

/** Watches every writable editor of the page. providers: the doc page's list ({ ui: { editor }, canWrite }). */
export function mountSlash(providers) {
  const seen = new WeakSet();
  const watch = () => {
    for (const p of providers) {
      const ed = p.ui?.editor;
      if (!ed || seen.has(ed)) continue;
      seen.add(ed);
      ed.on('update', () => {
        if (!p.canWrite || !wantsSlash(ed)) return;
        const at = ed.view.coordsAtPos(ed.state.selection.from);
        openMenu(at.left, at.bottom + 6, SLASH_ITEMS, (key) => applySlash(ed, key), { back: ed.view.dom });
      });
      ed.on('selectionUpdate', () => {
        if (!wantsSlash(ed)) closeMenu();
      });
    }
  };
  watch();
  return { watch };
}
