// The kit's rich text field for long answers (owner, 24 Nov 2026: "for all the form fields where they need to write,
// give the option of formatting, like bullet points; take inspiration from Airtable"). Like Airtable's long text with
// rich text. Style (owner, 25 Nov 2026, the Apple way: the iOS edit menu and the Aa button in Notes): Selection bubble
// by default, no toolbar on screen; select words and a small dark bubble floats above them (bold, italic, link,
// bullets, numbers); Aa in the corner opens it for touch and keyboard; on phones it is a bar above the keyboard. The
// link is a small popover at the words (Enter adds, Esc cancels). Composer (style: 'composer') is the option for long
// answers: Aa shows the row inside the box, with a word count. Markdown shortcuts
// ("- " or "* " starts a bullet, "1. " a number, Ctrl B, Ctrl I, Ctrl K, Ctrl Shift 8 and 7 for lists), paste as clean
// text that keeps line breaks and simple lists. Stored as safe Markdown; toHtml() gives only b, i, ul, ol, li, p, br
// and a with an https link. No Admin imports, so guests can load it. Used by fields.js for kind 'longtext'.
//
//   box.innerHTML = richHtml({ id: 'why', name: 'why', label: 'Why now?', value: '- one\n- two' });
//   const rt = mountRichText(box.querySelector('.pt-rt'), { onInput: (md) => save(md) });   rt.value() -> Markdown
import { esc } from '../../static/esc.js';
import { LINK_HINT, LINK_PLACEHOLDER, normaliseLink } from './link.js';

// ---------- pure helpers (tested without a browser) ----------

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", '#39': "'", nbsp: ' ' };
const decode = (s) => String(s).replace(/&(#\d+|#x[\da-f]+|[a-z]+\d*);/gi, (m, k) => {
  if (ENT[k.toLowerCase()] != null) return ENT[k.toLowerCase()];
  if (/^#x/i.test(k)) return String.fromCodePoint(parseInt(k.slice(2), 16) || 32);
  if (/^#/.test(k)) return String.fromCodePoint(parseInt(k.slice(1), 10) || 32);
  return m;
});

/** A link we keep: https only, no spaces, no quotes. Anything else is dropped (its text stays). */
export const safeLink = (href) => {
  const h = decode(String(href || '')).trim();
  return /^https:\/\/[^\s"'<>`\\]+$/i.test(h) ? h : '';
};

/** Words, not markup: "**big** - one" is 2 words. */
export function countMdWords(md) {
  const t = String(md ?? '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^\s*(?:[-*]|\d+\.)\s+/gm, '')
    .replace(/[*_]+/g, '');
  return (t.trim().match(/\S+/g) || []).length;
}

/** What a line start turns into while typing: "- " or "* " a bullet, "1. " (any number) a numbered list. */
export function lineShortcut(textBefore) {
  const t = String(textBefore || '');
  if (/^[-*]$/.test(t)) return 'ul';
  if (/^\d+\.$/.test(t)) return 'ol';
  return '';
}

/** A key press to an action: bold, italic, link, ul, ol, or '' (works with Ctrl on Windows and Cmd on Mac). */
export function keyAction(e) {
  if (!(e.ctrlKey || e.metaKey) || e.altKey) return '';
  const k = String(e.key || '').toLowerCase();
  if (e.shiftKey && (k === '8' || k === '*' || e.code === 'Digit8')) return 'ul';
  if (e.shiftKey && (k === '7' || k === '&' || e.code === 'Digit7')) return 'ol';
  if (e.shiftKey) return '';
  return k === 'b' ? 'bold' : k === 'i' ? 'italic' : k === 'k' ? 'link' : '';
}

// inline Markdown to safe HTML: everything escaped first, then only our marks become tags
function inline(text) {
  let s = esc(text);
  s = s.replace(/\[([^\]\n]+)\]\(([^)\s]+)\)/g, (m, t, h) => {
    const u = safeLink(h);
    return u ? `<a href="${esc(u)}" rel="noopener noreferrer nofollow" target="_blank">${t}</a>` : t;
  });
  s = s.replace(/\*\*([^*\n]+?)\*\*/g, '<b>$1</b>');
  s = s.replace(/(^|[^\w*])\*([^*\n]+?)\*(?!\w)/g, '$1<i>$2</i>');
  s = s.replace(/(^|[^\w])_([^_\n]+?)_(?!\w)/g, '$1<i>$2</i>');
  return s;
}

/** Markdown (our small set) to HTML with only b, i, ul, ol, li, p, br and https links. Safe for any input. */
export function toHtml(md) {
  const lines = String(md ?? '').replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  let list = null; // { tag, items }
  let para = [];
  const flushPara = () => {
    if (para.length) out.push(`<p>${para.map(inline).join('<br>')}</p>`);
    para = [];
  };
  const flushList = () => {
    if (list) out.push(`<${list.tag}>${list.items.map((x) => `<li>${inline(x)}</li>`).join('')}</${list.tag}>`);
    list = null;
  };
  for (const line of lines) {
    const ul = /^\s*[-*]\s+(.*)$/.exec(line);
    const ol = /^\s*\d+\.\s+(.*)$/.exec(line);
    const item = ul || ol;
    if (item) {
      flushPara();
      const tag = ul ? 'ul' : 'ol';
      if (!list || list.tag !== tag) {
        flushList();
        list = { tag, items: [] };
      }
      list.items.push(item[1]);
    } else if (!line.trim()) {
      flushPara();
      flushList();
    } else {
      flushList();
      para.push(line);
    }
  }
  flushPara();
  flushList();
  return out.join('');
}

// a tiny tag reader: text and tags, enough to clean what a browser or a paste gives us
const TAG = /<!--[\s\S]*?-->|<(\/?)([a-zA-Z][a-zA-Z0-9-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/g;
const DROP_ALL = new Set(['script', 'style', 'iframe', 'object', 'embed', 'svg', 'math', 'template', 'noscript', 'textarea', 'select', 'head', 'title']);
const BLOCK = new Set(['p', 'div', 'section', 'article', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'blockquote', 'pre', 'tr', 'table']);
function tokens(html) {
  const out = [];
  let last = 0;
  let m;
  TAG.lastIndex = 0;
  const s = String(html ?? '');
  while ((m = TAG.exec(s))) {
    if (m.index > last) out.push({ text: decode(s.slice(last, m.index)) });
    if (m[2]) out.push({ close: !!m[1], tag: m[2].toLowerCase(), attrs: m[3] || '' });
    last = TAG.lastIndex;
  }
  if (last < s.length) out.push({ text: decode(s.slice(last)) });
  return out;
}
const hrefOf = (attrs) => {
  const m = /\bhref\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(attrs);
  return m ? m[2] ?? m[3] ?? m[4] ?? '' : '';
};

/** Any HTML (the editor's, or pasted) to our Markdown. Unknown tags keep their text; scripts and styles go entirely. */
export function htmlToMd(html) {
  const parts = [];
  const lists = []; // stack of { tag, n }
  let drop = 0;
  let link = null; // { href, text }
  const push = (s) => (link ? (link.text += s) : parts.push(s));
  const nl = () => parts.push('\n');
  for (const t of tokens(html)) {
    if (t.text != null) {
      if (!drop) push(t.text.replace(/\s*\n\s*/g, ' '));
      continue;
    }
    if (DROP_ALL.has(t.tag)) {
      drop += t.close ? -1 : 1;
      if (drop < 0) drop = 0;
      continue;
    }
    if (drop) continue;
    const { tag, close } = t;
    if (tag === 'b' || tag === 'strong') push('**');
    else if (tag === 'i' || tag === 'em') push('_');
    else if (tag === 'br') nl();
    else if (tag === 'ul' || tag === 'ol') {
      if (close) lists.pop();
      else lists.push({ tag, n: 0 });
      nl();
    } else if (tag === 'li') {
      if (!close) {
        const l = lists[lists.length - 1] || { tag: 'ul', n: 0 };
        l.n += 1;
        nl();
        parts.push(l.tag === 'ol' ? `${l.n}. ` : '- ');
      }
    } else if (tag === 'a') {
      if (!close) link = { href: safeLink(hrefOf(t.attrs)), text: '' };
      else if (link) {
        const L = link;
        link = null;
        parts.push(L.href && L.text.trim() ? `[${L.text.trim()}](${L.href})` : L.text);
      }
    } else if (BLOCK.has(tag)) {
      nl();
      if (close) nl();
    }
  }
  if (link) parts.push(link.text);
  return tidy(parts.join(''));
}

// clean Markdown: no empty marks, list items on their own lines, at most one blank line, no spaces at line ends
function tidy(md) {
  return md
    .replace(/\*\*\s*\*\*/g, '')
    .replace(/\*\*([ \t]+)([^*\n]*?)([ \t]*)\*\*/g, '$1**$2**$3') // spaces sit outside the marks: " **bold**"
    .replace(/\*\*([^*\n]*?[^*\s])([ \t]+)\*\*/g, '**$1**$2')
    .replace(/(^|[^\w])__(?=[^\w]|$)/g, '$1')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n[ \t]+/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/\n\n(?=(?:- |\d+\. ))/g, (m, i, s) => (/(?:^|\n)(?:- |\d+\. )[^\n]*$/.test(s.slice(0, i)) ? '\n' : m))
    .trim();
}

/** Pasted plain text to Markdown: keeps line breaks and simple lists (-, *, the bullet sign, 1. or 1)). */
export function pasteToMd(text) {
  return String(text ?? '')
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((l) => l.replace(/^\s*[•●▪◦‣·]\s*/, '- ').replace(/^\s*\*\s+/, '- ').replace(/^\s*(\d+)\)\s+/, '$1. ').replace(/[ \t]+$/, ''))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Clean any HTML to the allowlist (through Markdown, so nothing else can survive). */
export const cleanHtml = (html) => toHtml(htmlToMd(html));

// ---------- markup ----------

export const STYLES = ['bubble', 'composer'];
const ICON = {
  bold: '<path d="M7 5h6a3.5 3.5 0 0 1 0 7H7zM7 12h7a3.5 3.5 0 0 1 0 7H7z"/>',
  italic: '<path d="M14 5h-4M14 19h-4M13.5 5l-3 14"/>',
  ul: '<path d="M10 7h10M10 12h10M10 17h10"/><circle cx="5" cy="7" r="1.2"/><circle cx="5" cy="12" r="1.2"/><circle cx="5" cy="17" r="1.2"/>',
  ol: '<path d="M10 7h10M10 12h10M10 17h10M4.5 5.5h1v3M4 13.5c.4-.6 2-.9 2 .2 0 .7-2 1.6-2 2.3h2"/>',
  link: '<path d="M10 14a4 4 0 0 0 5.6 0l2.8-2.8a4 4 0 0 0-5.6-5.6l-1 1M14 10a4 4 0 0 0-5.6 0l-2.8 2.8a4 4 0 0 0 5.6 5.6l1-1"/>',
  enter: '<path d="M19 6v5a3 3 0 0 1-3 3H6M10 10l-4 4 4 4"/>',
};
const TOOLS = [
  ['bold', 'Bold', 'Ctrl B'],
  ['italic', 'Italic', 'Ctrl I'],
  ['link', 'Link', 'Ctrl K'],
  ['ul', 'Bullets', 'Ctrl Shift 8, or start a line with a dash'],
  ['ol', 'Numbers', 'Ctrl Shift 7, or start a line with 1.'],
];
const icon = (k) => `<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">${ICON[k]}</svg>`;
const words = (n) => `${n} ${n === 1 ? 'word' : 'words'}`;
const bar = (label, cls, tab) =>
  `<div class="pt-rt-bar ${cls}" role="toolbar" aria-label="Formatting for ${esc(label || 'this answer')}" hidden>${TOOLS.map(([k, t, key]) => `<button type="button" class="pt-rt-b" data-rt-cmd="${k}" aria-pressed="false" aria-label="${t}" title="${t}, ${esc(key)}" tabindex="${tab}">${icon(k)}</button>`).join('')}</div>`;
const aa = (label) =>
  `<button type="button" class="pt-rt-aa" aria-expanded="false" aria-label="Formatting for ${esc(label || 'this answer')}" title="Formatting">Aa</button>`;

/** The writing box: the editable area (role textbox), the formatting for its style, the link popover and a hidden
 * input that holds the Markdown. opts: { id, name, label, labelledBy, value (Markdown), describedBy, required,
 * placeholder, style: 'bubble' (default) | 'composer' } */
export function richHtml(o) {
  const id = esc(o.id);
  const md = String(o.value || '');
  const style = STYLES.includes(o.style) ? o.style : 'bubble';
  const area = `<div class="pt-finput pt-rt-area" id="${id}" contenteditable="true" role="textbox" aria-multiline="true" ${o.labelledBy ? `aria-labelledby="${esc(o.labelledBy)}"` : `aria-label="${esc(o.label || '')}"`}${o.describedBy ? ` aria-describedby="${esc(o.describedBy)}"` : ''}${o.required ? ' aria-required="true"' : ''} data-placeholder="${esc(o.placeholder || '')}" spellcheck="true">${toHtml(md)}</div>`;
  const pop = `<div class="pt-rt-link pt-rt-pop" role="dialog" aria-label="Add a link" hidden><div class="pt-rt-pf"><span class="pt-rt-pi">${icon('link')}</span><input type="text" class="pt-rt-url" placeholder="${esc(LINK_PLACEHOLDER)}" aria-label="Link address" inputmode="url" autocapitalize="off" spellcheck="false" autocomplete="off"><button type="button" class="pt-rt-ok" data-rt-cmd="link-ok" aria-label="Add the link" title="Add the link, Enter">${icon('enter')}</button></div><p class="pt-rt-pv" aria-live="polite">Enter adds it, Esc cancels</p></div>`;
  const inner =
    style === 'bubble'
      ? `${area}${aa(o.label)}${bar(o.label, 'pt-rt-float', -1)}`
      : `${area}<div class="pt-rt-row">${aa(o.label)}${bar(o.label, 'pt-rt-quiet', 0)}<span class="pt-rt-count" aria-live="polite">${words(countMdWords(md))}</span></div>`;
  return `<div class="pt-rt" data-rt="${id}" data-rt-style="${style}">${inner}${pop}<input type="hidden" name="${esc(o.name || o.id)}" value="${esc(md)}"></div>`;
}

// ---------- behaviour ----------

// people type aisafetyindia.org: make it a full https address; links stay https only
const toHttps = (text) => {
  const n = normaliseLink(text);
  return n.ok ? safeLink(n.url.replace(/^http:\/\//i, 'https://')) : '';
};

/** Wires one writing box drawn by richHtml. Returns { value(), set(md), focus() }. */
export function mountRichText(box, { onInput = () => {}, doc = globalThis.document, win = globalThis } = {}) {
  const style = box.dataset.rtStyle || 'bubble';
  const bubble = style === 'bubble';
  const area = box.querySelector('.pt-rt-area');
  const hidden = box.querySelector('input[type="hidden"]');
  const tools = box.querySelector('.pt-rt-bar');
  const aaBtn = box.querySelector('.pt-rt-aa');
  const pop = box.querySelector('.pt-rt-pop');
  const url = box.querySelector('.pt-rt-url');
  const pv = box.querySelector('.pt-rt-pv');
  const count = box.querySelector('.pt-rt-count');
  const narrow = () => !!win.matchMedia?.('(max-width: 599px)').matches;
  let saved = null; // the selection before the popover or the bubble took focus
  let aaOpen = false;
  const exec = (cmd, arg) => {
    try {
      doc.execCommand(cmd, false, arg);
    } catch {
      /* old engines: the Markdown typed by hand still works */
    }
  };
  const sync = () => {
    const md = htmlToMd(area.innerHTML);
    hidden.value = md;
    area.classList.toggle('pt-rt-empty', !md);
    if (count) count.textContent = words(countMdWords(md));
    onInput(md);
  };
  const state = () => {
    for (const b of box.querySelectorAll('.pt-rt-bar [data-rt-cmd]')) {
      const q = { bold: 'bold', italic: 'italic', ul: 'insertUnorderedList', ol: 'insertOrderedList' }[b.dataset.rtCmd];
      if (!q) continue;
      let on = false;
      try {
        on = doc.queryCommandState(q);
      } catch {
        on = false;
      }
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    }
  };
  const inArea = (sel) => sel && sel.rangeCount && area.contains(sel.anchorNode);
  const keep = () => {
    const sel = win.getSelection?.();
    if (inArea(sel)) saved = sel.getRangeAt(0).cloneRange();
  };
  const restore = () => {
    area.focus();
    if (saved) {
      const sel = win.getSelection();
      sel.removeAllRanges();
      sel.addRange(saved);
    }
  };
  // place a floating layer (the bubble or the popover) at a screen rect, in the box's own coordinates (CSSOM only)
  const place = (el, rect, below) => {
    const b = box.getBoundingClientRect();
    el.hidden = false;
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    let x = rect.left + rect.width / 2 - b.left - w / 2;
    x = Math.max(0, Math.min(x, b.width - w));
    let y = below ? rect.bottom - b.top + 8 : rect.top - b.top - h - 8;
    if (!below && rect.top - h - 8 < 8) y = rect.bottom - b.top + 8; // no room above: go below
    el.style.left = `${Math.round(x)}px`;
    el.style.top = `${Math.round(y)}px`;
  };
  const rangeRect = () => {
    const sel = win.getSelection?.();
    if (!inArea(sel)) return area.getBoundingClientRect();
    const r = sel.getRangeAt(0);
    const br = r.getBoundingClientRect();
    if (br.width || br.height) return br;
    const rs = r.getClientRects();
    return rs.length ? rs[0] : area.getBoundingClientRect();
  };

  // ---- the bubble: over selected words, or from Aa; a bar above the keyboard on phones ----
  const hideBubble = () => {
    if (!bubble) return;
    tools.hidden = true;
    tools.classList.remove('pt-rt-dock');
    aaOpen = false;
    aaBtn.setAttribute('aria-expanded', 'false');
  };
  const showBubble = (rect, fromAa) => {
    if (!bubble) return;
    if (narrow()) {
      tools.classList.add('pt-rt-dock');
      tools.hidden = false;
      const vv = win.visualViewport;
      tools.style.left = '';
      tools.style.top = '';
      tools.style.bottom = vv ? `${Math.max(8, Math.round(win.innerHeight - vv.height - vv.offsetTop + 8))}px` : '8px';
    } else {
      tools.classList.remove('pt-rt-dock');
      tools.style.bottom = '';
      place(tools, rect, false);
    }
    state();
    if (fromAa) {
      aaOpen = true;
      aaBtn.setAttribute('aria-expanded', 'true');
      tools.querySelector('.pt-rt-b')?.focus();
    }
  };
  const onSel = () => {
    if (!box.isConnected) return doc.removeEventListener('selectionchange', onSel);
    if (!bubble || !pop.hidden) return;
    const sel = win.getSelection?.();
    if (inArea(sel) && !sel.isCollapsed) return showBubble(rangeRect(), false);
    if (inArea(sel) && narrow() && doc.activeElement === area) return showBubble(null, false);
    if (!aaOpen && !tools.contains(doc.activeElement)) hideBubble();
  };
  if (bubble) doc.addEventListener('selectionchange', onSel);

  // ---- the link popover (both styles), anchored at the words ----
  const preview = () => {
    const v = url.value.trim();
    const u = toHttps(v);
    url.removeAttribute('aria-invalid');
    pv.classList.remove('pt-rt-bad');
    pv.textContent = !v ? 'Enter adds it, Esc cancels' : u ? `Links to ${u}` : LINK_HINT;
  };
  const shut = () => {
    pop.hidden = true;
    box.classList.remove('pt-rt-linking');
    url.removeAttribute('aria-invalid');
  };
  const openLink = () => {
    keep();
    const sel = win.getSelection?.();
    const picked = inArea(sel) && !sel.isCollapsed ? String(sel).trim() : '';
    const rect = rangeRect();
    if (bubble) {
      tools.hidden = true;
      aaOpen = false;
      aaBtn.setAttribute('aria-expanded', 'false');
    }
    box.classList.add('pt-rt-linking');
    url.value = picked && toHttps(picked) ? picked : '';
    preview();
    place(pop, rect, true);
    url.focus();
    url.select();
  };
  const closeLink = (apply) => {
    const u = toHttps(url.value);
    if (apply && !u) {
      url.setAttribute('aria-invalid', 'true');
      pv.classList.add('pt-rt-bad');
      pv.textContent = url.value.trim() ? LINK_HINT : 'Type a link first, or press Esc';
      url.focus();
      return;
    }
    shut();
    restore();
    if (apply && u) {
      if (saved && saved.collapsed) exec('insertHTML', `<a href="${esc(u)}">${esc(u)}</a>`);
      else exec('createLink', u);
      sync();
    }
  };

  const run = (k) => {
    if (k === 'link') return openLink();
    if (bubble && aaOpen) restore();
    if (k === 'bold') exec('bold');
    else if (k === 'italic') exec('italic');
    else if (k === 'ul') exec('insertUnorderedList');
    else if (k === 'ol') exec('insertOrderedList');
    sync();
    state();
    if (bubble && aaOpen) hideBubble();
  };

  box.addEventListener('mousedown', (e) => {
    if (e.target.closest('.pt-rt-bar [data-rt-cmd], .pt-rt-aa')) {
      keep();
      e.preventDefault(); // keep the words selected
    }
  });
  box.addEventListener('click', (e) => {
    if (e.target.closest('.pt-rt-aa')) {
      keep();
      if (!bubble) {
        const open = tools.hidden;
        tools.hidden = !open;
        aaBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
        aaBtn.classList.toggle('pt-rt-on', open);
        if (open) state();
        area.focus();
        return;
      }
      if (aaOpen) {
        hideBubble();
        restore();
      } else showBubble(saved && !saved.collapsed ? rangeRect() : aaBtn.getBoundingClientRect(), true);
      return;
    }
    const b = e.target.closest('[data-rt-cmd]');
    if (!b) return;
    if (b.dataset.rtCmd === 'link-ok') return closeLink(true);
    if (!aaOpen) area.focus();
    run(b.dataset.rtCmd);
  });
  // in the bubble or the row: arrow keys move between buttons, Esc goes back to the words
  tools.addEventListener('keydown', (e) => {
    const bs = [...tools.querySelectorAll('.pt-rt-b')];
    const i = bs.indexOf(doc.activeElement);
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      e.preventDefault();
      bs[(i + (e.key === 'ArrowRight' ? 1 : bs.length - 1)) % bs.length].focus();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      hideBubble();
      restore();
    }
  });
  url.addEventListener('input', preview);
  url.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      closeLink(true);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      closeLink(false);
    }
  });
  // a click anywhere else closes the popover (nothing added) and an open bubble
  const off = (e) => {
    if (!box.isConnected) return doc.removeEventListener('mousedown', off);
    if (!pop.hidden && !pop.contains(e.target)) shut();
    if (bubble && aaOpen && !box.contains(e.target)) hideBubble();
  };
  doc.addEventListener('mousedown', off);
  area.addEventListener('keydown', (e) => {
    const a = keyAction(e);
    if (a) {
      e.preventDefault();
      e.stopPropagation(); // Ctrl K here adds a link, never the page's own search
      return run(a);
    }
    if (e.key === 'Escape' && bubble && !tools.hidden) {
      e.preventDefault();
      return hideBubble();
    }
    if (e.key !== ' ') return;
    // "- " or "1. " at the start of a line starts a list (the typed marks are removed)
    const sel = win.getSelection?.();
    if (!sel || !sel.rangeCount || !sel.isCollapsed) return;
    const node = sel.anchorNode;
    if (!node || node.nodeType !== 3 || node.parentElement?.closest('li')) return;
    const before = node.textContent.slice(0, sel.anchorOffset);
    const line = before.split('\n').pop();
    const kind = lineShortcut(line);
    if (!kind) return;
    const atStart = !node.previousSibling || node.previousSibling.nodeName === 'BR';
    if (!atStart || line !== before) return;
    e.preventDefault();
    // build the list by hand (the browser's list command joins it to a list above and breaks that list)
    const rest = node.textContent.slice(sel.anchorOffset);
    const li = doc.createElement('li');
    if (rest) li.textContent = rest;
    else li.appendChild(doc.createElement('br'));
    const block = node.parentElement === area ? null : node.parentElement.closest('div, p');
    const target = block && area.contains(block) && block !== area ? block : node;
    const prev = target.previousElementSibling;
    if (prev && prev.nodeName === kind.toUpperCase()) {
      prev.appendChild(li);
      target.remove();
    } else {
      const list = doc.createElement(kind);
      list.appendChild(li);
      target.replaceWith(list);
    }
    const r = doc.createRange();
    r.setStart(li, 0);
    r.collapse(true);
    sel.removeAllRanges();
    sel.addRange(r);
    sync();
    state();
  });
  area.addEventListener('paste', (e) => {
    const text = e.clipboardData?.getData('text/plain');
    if (text == null) return;
    e.preventDefault();
    // a link pasted over selected words makes those words the link
    const sel = win.getSelection?.();
    const one = text.trim();
    if (inArea(sel) && !sel.isCollapsed && !/\s/.test(one)) {
      const u = toHttps(one);
      if (u) {
        exec('createLink', u);
        return sync();
      }
    }
    const html = toHtml(pasteToMd(text));
    exec('insertHTML', html || esc(text));
    sync();
  });
  area.addEventListener('drop', (e) => e.preventDefault()); // no dropped files or HTML
  area.addEventListener('input', sync);
  for (const ev of ['keyup', 'mouseup', 'focus']) area.addEventListener(ev, state);
  area.classList.toggle('pt-rt-empty', !hidden.value);
  return {
    value: () => hidden.value,
    set: (md) => {
      area.innerHTML = toHtml(md);
      sync();
    },
    focus: () => area.focus(),
  };
}
