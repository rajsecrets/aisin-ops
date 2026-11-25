// The new Admin (v3), Email: the formatting of what the team writes (mockups/m4-email-v2, approved 24 Nov 2026).
// Pure: no DOM. The writing box is a contenteditable; what it holds is cleaned here before it is kept or sent, so
// nothing a paste or a browser adds can become markup that runs.
//
//   cleanRich(markup)   only b, i, u, ul, ol, li, a (https href only), blockquote, br, p are kept, with no other attribute;
//                       every other tag is dropped (its words stay, escaped); script, style and their contents go.
//   richToText(markup)  the plain text that is sent today: lists as "- " and "1. ", quotes as "> ", a link as
//                       "words (https://...)", paragraphs as blank lines. (The mail adapter sends plain text; sending the
//                       cleaned markup as well needs the adminMail change named in the build report.)
//   textToRich(text)    a plain text (a saved reply, an old draft) as paragraphs and line breaks, escaped.

export const KEEP = Object.freeze(['b', 'i', 'u', 'ul', 'ol', 'li', 'a', 'blockquote', 'br', 'p']);
const ALIAS = { strong: 'b', em: 'i', div: 'p' };
const DROP_WITH_CONTENT = /<(script|style|template|iframe|object|embed|noscript|svg|math|head|title)\b[\s\S]*?<\/\1\s*>/gi;
const ENT = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const escText = (s) => String(s).replace(/[&<>"']/g, (c) => ENT[c]);
const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'" };
/** the words of a text node, with the entities a browser writes turned back into characters (then escaped once) */
export function decode(s) {
  return String(s).replace(/&(#x[0-9a-f]+|#\d+|[a-z]+|#39);/gi, (m, e) => {
    if (NAMED[e.toLowerCase()] != null) return NAMED[e.toLowerCase()];
    const n = e[0] === '#' ? (e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)) : NaN;
    return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : m;
  });
}

/** An https address with no login inside and nothing that could break out of an attribute, or ''. */
export function safeHref(raw) {
  const s = decode(String(raw ?? '')).trim();
  if (!/^https:\/\/[^\s"'<>`\\]+$/i.test(s) || s.length > 2000) return '';
  try {
    const u = new URL(s);
    if (u.protocol !== 'https:' || u.username || u.password) return '';
    return u.href;
  } catch {
    return '';
  }
}

const hrefOf = (attrs) => {
  const m = /\bhref\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(attrs || '');
  return m ? safeHref(m[2] ?? m[3] ?? m[4] ?? '') : '';
};

/** Cleans the writing box's markup to the kept tags, balanced, with escaped words. */
export function cleanRich(markup) {
  const src = String(markup ?? '').slice(0, 200000).replace(/<!--[\s\S]*?-->/g, '').replace(DROP_WITH_CONTENT, '');
  const out = [];
  const open = [];
  const re = /<\s*(\/?)\s*([a-z][a-z0-9]*)\b([^>]*)>|([^<]+)|(<)/gi;
  let m;
  while ((m = re.exec(src))) {
    if (m[4] != null || m[5] != null) {
      out.push(escText(decode(m[4] ?? m[5])));
      continue;
    }
    const close = !!m[1];
    let tag = m[2].toLowerCase();
    tag = ALIAS[tag] || tag;
    if (!KEEP.includes(tag)) continue;
    if (tag === 'br') {
      if (!close) out.push('<br>');
      continue;
    }
    if (close) {
      const at = open.lastIndexOf(tag);
      if (at < 0) continue;
      while (open.length > at) out.push(`</${open.pop()}>`);
      continue;
    }
    if (tag === 'a') {
      const href = hrefOf(m[3]);
      if (!href) continue; // a link that is not https stays its words
      out.push(`<a href="${escText(href)}" rel="noopener noreferrer">`);
    } else out.push(`<${tag}>`);
    open.push(tag);
  }
  while (open.length) out.push(`</${open.pop()}>`);
  // an a tag that was dropped leaves its closing tag unmatched, which the loop above already skipped
  return out.join('').replace(/<p><\/p>/g, '').trim();
}

/** The plain text of cleaned markup, laid out as a person would type it. */
export function richToText(markup) {
  const s = cleanRich(markup);
  let out = '';
  const lists = [];
  let quote = 0;
  let link = '';
  let linkWords = '';
  const nl = () => {
    if (!out.endsWith('\n')) out += '\n';
  };
  const para = () => {
    if (out && !out.endsWith('\n\n')) out += out.endsWith('\n') ? '\n' : '\n\n';
  };
  const re = /<(\/?)([a-z]+)[^>]*>|([^<]+)/g;
  let m;
  const prefix = () => '> '.repeat(quote);
  while ((m = re.exec(s))) {
    if (m[3] != null) {
      const words = decode(m[3]);
      if (link) linkWords += words;
      else {
        if (out.endsWith('\n') || !out) out += prefix();
        out += words;
      }
      continue;
    }
    const close = !!m[1];
    const tag = m[2];
    if (tag === 'br') {
      out += '\n' + prefix();
      continue;
    }
    if (tag === 'p') {
      if (close) para();
      continue;
    }
    if (tag === 'blockquote') {
      quote += close ? -1 : 1;
      quote = Math.max(0, quote);
      para();
      continue;
    }
    if (tag === 'ul' || tag === 'ol') {
      if (close) {
        lists.pop();
        para();
      } else {
        nl();
        lists.push({ kind: tag, n: 0 });
      }
      continue;
    }
    if (tag === 'li') {
      if (close) {
        nl();
        continue;
      }
      const l = lists[lists.length - 1] || { kind: 'ul', n: 0 };
      l.n += 1;
      if (out && !out.endsWith('\n')) out += '\n';
      out += prefix() + '  '.repeat(Math.max(0, lists.length - 1)) + (l.kind === 'ol' ? `${l.n}. ` : '- ');
      continue;
    }
    if (tag === 'a') {
      if (!close) {
        const h = /href="([^"]*)"/.exec(m[0]);
        link = h ? decode(h[1]) : '';
        linkWords = '';
      } else if (link) {
        const w = linkWords.trim();
        out += w && w !== link ? `${w} (${link})` : link;
        link = '';
        linkWords = '';
      }
    }
    // b, i, u: no mark in plain text
  }
  return out.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

/** Plain text as markup for the writing box: paragraphs on blank lines, line breaks inside, every word escaped. */
export function textToRich(text) {
  const t = String(text ?? '').replace(/\r\n?/g, '\n').trim();
  if (!t) return '';
  return t
    .split(/\n{2,}/)
    .map((p) => `<p>${p.split('\n').map(escText).join('<br>')}</p>`)
    .join('');
}

// ---------- the saved replies the chips under a message offer (no AI, nothing sent anywhere) ----------

/**
 * The team's saved replies for email. Plain words with no dates or numbers in them (those come from Luma and the
 * cohort's own pages, never from here). match: what in the newest message makes the chip worth showing.
 */
export const SAVED = Object.freeze([
  { id: 'thanks', label: 'Thanks, we have it', match: /./, text: 'Thank you for writing to us. We have your message and will come back to you soon.' },
  { id: 'apply', label: 'Here is how to apply', match: /\b(apply|application|cohort|join|deadline|last date|open)\b/i, text: 'Thank you for asking. Everything about the cohort, and the form to apply, is on our website: https://aisafetyindia.org/apply' },
  { id: 'call', label: 'Happy to talk', match: /\b(talk|call|meet|chat|question|advice|advising|help)\b/i, text: 'Happy to talk. Reply with two or three times that suit you this week and we will set up a short call.' },
  { id: 'volunteer', label: 'Thanks for offering to help', match: /\b(volunteer|help out|contribute|organis|organiz|meetup)\b/i, text: 'Thank you for offering to help. We will add you to the volunteers list and write when the next event needs hands.' },
]);

/** Up to three chips for the newest message: the ones whose words match, the general thanks last. */
export function savedFor(text, max = 3) {
  const t = String(text || '');
  const hit = SAVED.filter((r) => r.id !== 'thanks' && r.match.test(t));
  return [...hit, SAVED[0]].slice(0, max);
}
