// AISIN Docs: the editor's block set and its safety checks (security review E1, E2, Y2). Pure, so node tests run it.
//
// The block set is exactly the spec Musts: paragraph, headings (2 and 3), bullet and numbered lists, bold, italic,
// link. Nothing else can be stored: y-tiptap drops any node or mark a forged update names that is not in the schema.
// Links: only http, https and mailto, checked on paste, on setLink, on parse AND on every render (a forged Yjs update
// skips the paste path, so the render check is the one that matters). A bad href renders as plain text.
// Paste: always plain text into paragraphs, never HTML; capped in bytes so one paste stays under the part's update cap.

import Bold from '@tiptap/extension-bold';
import Collaboration from '@tiptap/extension-collaboration';
import Document from '@tiptap/extension-document';
import Heading from '@tiptap/extension-heading';
import Italic from '@tiptap/extension-italic';
import Link from '@tiptap/extension-link';
import { BulletList, ListItem, OrderedList } from '@tiptap/extension-list';
import Paragraph from '@tiptap/extension-paragraph';
import Text from '@tiptap/extension-text';

export const SCHEMES = Object.freeze(['http:', 'https:', 'mailto:']);
export const FIELD = 'default'; // the one Y.XmlFragment in every part's Y.Doc (the server's compaction keeps only this one)

/** Byte caps per part (review Y2): one stored update, and so one paste, stays under these. */
export const CAPS = Object.freeze({ main: { update: 65536, paste: 40000 }, row: { update: 32768, paste: 20000 }, private: { update: 32768, paste: 20000 } });

/** The href to use, or null. Control characters and whitespace are removed first (java\tscript:, \u0000javascript:). */
export function safeHref(raw) {
  if (typeof raw !== 'string') return null;
  // eslint-disable-next-line no-control-regex
  const s = raw.replace(/[\u0000-\u0020\u007f-\u009f\u00ad\u200b-\u200f\u2028\u2029\ufeff]/g, '');
  if (!s || s.length > 2000) return null;
  let u;
  try {
    u = new URL(s);
  } catch {
    try {
      if (/^[a-z][a-z0-9+.-]*:/i.test(s)) return null; // a scheme we could not parse is never guessed at
      if (/^[^\s/@]+@[^\s/@]+\.[^\s/@]+$/.test(s)) u = new URL(`mailto:${s}`);
      else if (/^(www\.)?[a-z0-9-]+(\.[a-z0-9-]+)+([/?#].*)?$/i.test(s)) u = new URL(`https://${s}`);
      else return null;
    } catch {
      return null;
    }
  }
  if (!SCHEMES.includes(u.protocol)) return null;
  return u.href;
}

export const byteLength = (s) => new TextEncoder().encode(s).length;

/** HTML to plain text without ever building a DOM from it: drop script, style and comments, then every tag. */
export function htmlToText(html) {
  return String(html || '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(script|style|template|noscript|iframe|object|svg|math)\b[\s\S]*?<\/\1\s*>/gi, '')
    .replace(/<(br|\/p|\/div|\/li|\/h[1-6]|\/tr)\b[^>]*>/gi, '\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&');
}

/**
 * A paste as our blocks: { content: ProseMirror JSON nodes (paragraphs of plain text), truncated }.
 * Cut at maxBytes on a character boundary; control characters other than newline and tab are dropped.
 */
export function pasteToBlocks(text, maxBytes) {
  // eslint-disable-next-line no-control-regex
  let t = String(text || '').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '');
  let truncated = false;
  if (byteLength(t) > maxBytes) {
    truncated = true;
    const enc = new TextEncoder().encode(t).subarray(0, maxBytes);
    t = new TextDecoder('utf-8', { fatal: false }).decode(enc).replace(/�$/, '');
  }
  const paras = t.split(/\n{2,}|\n/).map((p) => p.replace(/\t/g, ' '));
  while (paras.length > 1 && !paras.at(-1).trim()) paras.pop();
  const content = paras.map((p) => (p ? { type: 'paragraph', content: [{ type: 'text', text: p }] } : { type: 'paragraph' }));
  return { content, truncated };
}

/** The link mark with the scheme checked at parse, set and render time. */
export const SafeLink = Link.extend({
  renderHTML({ HTMLAttributes }) {
    const href = safeHref(HTMLAttributes.href);
    if (!href) return ['span', { class: 'bad-link' }, 0];
    return ['a', { href, rel: 'noopener noreferrer nofollow', target: '_blank' }, 0];
  },
}).configure({
  openOnClick: false,
  autolink: true,
  linkOnPaste: false,
  protocols: [],
  defaultProtocol: 'https',
  isAllowedUri: (url) => !!safeHref(url),
  shouldAutoLink: (url) => !!safeHref(url),
  HTMLAttributes: { rel: 'noopener noreferrer nofollow', target: '_blank' },
});

/** The extensions for one part's editor; ydoc is that part's own Y.Doc (review Y1). */
export function extensions(ydoc) {
  const list = [Document, Paragraph, Text, Heading.configure({ levels: [2, 3] }), Bold, Italic, BulletList, OrderedList, ListItem, SafeLink];
  if (ydoc) list.push(Collaboration.configure({ document: ydoc, field: FIELD }));
  return list;
}
