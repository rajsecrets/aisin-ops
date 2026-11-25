// Email HTML made safe on the server (docs/build/ADMIN-MAIL-PLAN.md, sections 3.4 and 5). Two layers that do not depend
// on each other: the allow list here, and the page this returns, which carries its own Content-Security-Policy and is
// shown by the screen in a sandboxed frame that runs no script. The rules come from Focus Dial's sanitizer: remote
// pictures blocked unless asked for, tracking pixels always removed, size limits, and only patterns that run in linear
// time (the sender controls every byte of the input).
import sanitizeHtml from 'sanitize-html';

export const HTML_LIMITS = Object.freeze({ bytes: 500_000, tags: 30_000 });

const BLANK = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
const TAGS = ['a', 'abbr', 'address', 'article', 'aside', 'b', 'bdi', 'bdo', 'big', 'blockquote', 'br', 'caption', 'center', 'cite', 'code',
  'col', 'colgroup', 'dd', 'del', 'details', 'dfn', 'div', 'dl', 'dt', 'em', 'figcaption', 'figure', 'font', 'footer', 'h1', 'h2', 'h3',
  'h4', 'h5', 'h6', 'header', 'hr', 'i', 'img', 'ins', 'kbd', 'li', 'main', 'mark', 'nav', 'ol', 'p', 'pre', 'q', 's', 'samp', 'section',
  'small', 'span', 'strike', 'strong', 'sub', 'summary', 'sup', 'table', 'tbody', 'td', 'tfoot', 'th', 'thead', 'tr', 'tt', 'u',
  'ul', 'var', 'wbr'];
const ANY = ['style', 'class', 'id', 'dir', 'lang', 'title', 'align', 'valign', 'bgcolor', 'color', 'width', 'height', 'border',
  'cellpadding', 'cellspacing', 'colspan', 'rowspan', 'face', 'size', 'role', 'start', 'type'];

// An address as a browser reads it: tabs and line breaks removed, control characters and spaces trimmed at both ends.
function urlOf(v) {
  v = String(v ?? '').replace(/[\t\n\r]/g, '');
  let a = 0, b = v.length;
  while (a < b && v.charCodeAt(a) <= 32) a++;
  while (b > a && v.charCodeAt(b - 1) <= 32) b--;
  return v.slice(a, b);
}
const REMOTE = /^(?:https?:)?[\\/]{2}/i;
const DATA_IMG = /^data:image\/(?:png|jpeg|jpg|gif|webp);base64,[a-z0-9+/=\s]*$/i;
const TINY = /^[01](px)?$/;

function isTracker(at) {
  const tiny = (v) => v != null && TINY.test(String(v).trim());
  const st = String(at.style || '').replace(/\s/g, '').toLowerCase();
  return (tiny(at.width) && tiny(at.height)) || (/width:[01]px/.test(st) && /height:[01]px/.test(st)) || /display:none|visibility:hidden/.test(st);
}

// "@import ...;" rules removed with a scan, not a pattern (many "@import" with no ";" would make a pattern slow).
function stripImports(css) {
  const low = css.toLowerCase();
  let out = '', from = 0, at = low.indexOf('@import');
  while (at !== -1) {
    const end = css.indexOf(';', at + 7);
    out += css.slice(from, at);
    if (end < 0) { from = css.length; break; }
    from = end + 1;
    at = low.indexOf('@import', from);
  }
  return out + css.slice(from);
}

// CSS as it may stay: no backslash (an escape can spell "url" so that no pattern sees it), no @import, no script-era
// values, and every url(...) that is not a data: picture pointed at nothing unless remote pictures were asked for.
// Returns [css, how many addresses were blocked].
export function cleanCss(input, allowRemote) {
  let css = String(input ?? '').replace(/\\/g, '').replace(/<!--|-->/g, ' ');
  // image-set("address") names an address with no url( at all, so it goes too
  css = stripImports(css).replace(/expression\s*\(|image-set\s*\(|behavior\s*:|-moz-binding\s*:|javascript\s*:|vbscript\s*:/gi, 'x-off:');
  let blocked = 0;
  css = css.replace(/url\(\s*(['"]?)\s*([^'")\s]*)/gi, (m, q, u) => {
    const addr = urlOf(u);
    if (DATA_IMG.test(addr)) return m;
    if (allowRemote && /^https:\/\//i.test(addr)) return m;
    blocked++;
    return `url(${q}about:blank#`;
  });
  return [css, blocked];
}

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const unescape = (s) => String(s).replace(/&(#x[0-9a-f]{1,6}|#[0-9]{1,7}|[a-z]{2,6});/gi, (m, e) => {
  if (e[0] !== '#') return Object.hasOwn(ENT, e.toLowerCase()) ? ENT[e.toLowerCase()] : m;
  const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
  return Number.isInteger(n) && n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : ' ';
});
export const escapeHtml = (s) => String(s ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));

// Too big or too tangled to clean quickly: the caller shows the plain text instead.
export function overLimits(html) {
  if (typeof html !== 'string' || html.length > HTML_LIMITS.bytes) return true;
  let tags = 0;
  for (let i = html.indexOf('<'); i !== -1; i = html.indexOf('<', i + 1)) if (++tags > HTML_LIMITS.tags) return true;
  return false;
}

// A picture that must not stay: marked here, removed by exclusiveFilter below (the mark itself never reaches the output).
const DROP = () => ({ tagName: 'img', attribs: { 'data-drop': '1' } });

// The text of every <style> block, cut out of the HTML by index (no pattern). The blocks never go through the HTML
// cleaner: their text is cleaned as CSS and put back as one style element in the page head (pageOf), with every "<"
// and ">" removed, so nothing in them can become markup. Returns [html without the blocks, all the CSS].
function takeStyles(html) {
  const low = html.toLowerCase();
  let rest = '', css = '', from = 0, at = low.indexOf('<style');
  while (at !== -1) {
    const open = low.indexOf('>', at);
    if (open < 0) break;
    const end = low.indexOf('</style', open);
    rest += html.slice(from, at);
    if (end < 0) { from = html.length; break; }
    css += `${html.slice(open + 1, end)}\n`;
    const close = low.indexOf('>', end);
    from = close < 0 ? html.length : close + 1;
    at = low.indexOf('<style', from);
  }
  return [rest + html.slice(from), css];
}

// The body of an email, cleaned. images: remote pictures may load (https only). inline: Map of content id (no angle
// brackets, lower case) to a data: picture of this same message. Returns { body, css, blocked } or null when over the
// limits. body holds no style element; css is the cleaned text of the mail's own style blocks.
export function cleanBody(html, { images = false, inline = new Map() } = {}) {
  if (overLimits(html)) return null;
  let blocked = 0;
  const [rest, styles] = takeStyles(html);
  const body = sanitizeHtml(rest, {
    allowedTags: TAGS,
    allowedAttributes: { '*': ANY, a: ['href', 'name', 'target', 'rel'], img: ['src', 'alt', 'data-drop'] },
    allowedSchemes: ['http', 'https', 'mailto', 'tel'],
    allowedSchemesByTag: { img: ['https', 'data', 'cid'] },   // cid only survives the transform below for a picture the caller mapped
    allowedSchemesAppliedToAttributes: ['href', 'src', 'cite'],
    allowProtocolRelative: false,
    parseStyleAttributes: false,        // style attributes are cleaned by cleanCss here, not parsed a second time
    nonTextTags: ['script', 'style', 'textarea', 'option', 'noscript', 'title', 'template', 'object', 'embed', 'svg', 'math'],
    enforceHtmlBoundary: false,
    nestingLimit: 120,
    transformTags: {
      '*': (tagName, at) => {
        if (at.style != null) {
          const [css, n] = cleanCss(at.style, images);
          blocked += n;
          at.style = css;
        }
        if (tagName === 'a') {
          // Only a full web, mail or phone address. A relative one ("/admin/x", "?x=1") would open a page of the admin
          // app itself, because the frame takes the address of the page around it.
          if (at.href != null && !/^(?:https?:\/\/|mailto:|tel:)/i.test(urlOf(at.href))) delete at.href;
          at.target = '_blank';
          at.rel = 'noopener noreferrer';
        }
        if (tagName === 'img') {
          delete at['data-drop'];
          const src = urlOf(at.src);
          if (isTracker(at)) return DROP();
          if (/^cid:/i.test(src)) {
            at.src = inline.get(src.slice(4).replace(/^<|>$/g, '').toLowerCase()) || BLANK;
          } else if (DATA_IMG.test(src)) {
            at.src = src;
          } else if (REMOTE.test(src) || /^https?:/i.test(src)) {
            if (images && /^https:\/\//i.test(src)) at.src = src;
            else { blocked++; at.src = BLANK; }
          } else {
            return DROP();              // a relative path, file:, blob: or a made-up scheme is not a picture of this email
          }
        }
        return { tagName, attribs: at };
      },
    },
    exclusiveFilter: (frame) => frame.tag === 'img' && frame.attribs['data-drop'] === '1',
  });
  const [css, n] = cleanCss(styles, images);
  return { body, css: css.replace(/[<>]/g, ' '), blocked: blocked + n };
}

// The page the screen puts into <iframe sandbox srcdoc>. Its own policy allows inline styles and data: pictures, and
// https pictures only when they were asked for; nothing else loads, and no script runs.
export function pageOf(body, { images = false, css = '' } = {}) {
  const csp = `default-src 'none'; style-src 'unsafe-inline'; img-src data:${images ? ' https:' : ''}; form-action 'none'; base-uri 'none'`;
  return '<!doctype html><html><head><meta charset="utf-8">'
    + `<meta http-equiv="Content-Security-Policy" content="${csp}">`
    + '<meta name="referrer" content="no-referrer"><base target="_blank">'
    + '<style>html,body{margin:0;padding:0}body{font:14px/1.55 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;color:#1c1c1e;overflow-wrap:anywhere}img{max-width:100%;height:auto}table{max-width:100%}a{color:#9B1C2E}blockquote{margin:12px 0 0;padding-left:12px;border-left:2px solid #d1d1d6;color:#6b6b70}</style>'
    + (css ? `<style>${css}</style>` : '')
    + `</head><body>${body}</body></html>`;
}

// { html, blocked } for the reader, or null when the HTML is over the limits.
export function safePage(html, opts = {}) {
  const c = cleanBody(html, opts);
  return c ? { html: pageOf(c.body, { images: opts.images === true, css: c.css }), blocked: c.blocked } : null;
}

// Plain text out of HTML (for a mail with no text part, and for the list's first line). Linear: one pass that drops
// what sits between "<" and ">", after style and script blocks were cut out by index.
export function textOf(html, max = 200_000) {
  let s = String(html ?? '').slice(0, 1_000_000);
  for (const tag of ['style', 'script', 'head', 'title']) {
    const low = s.toLowerCase();
    let out = '', from = 0, at = low.indexOf(`<${tag}`);
    while (at !== -1) {
      const end = low.indexOf(`</${tag}`, at);
      out += s.slice(from, at);
      if (end < 0) { from = s.length; break; }
      const close = low.indexOf('>', end);
      from = close < 0 ? s.length : close + 1;
      at = low.indexOf(`<${tag}`, from);
    }
    s = out + s.slice(from);
  }
  // "[^<>]" and not "[^>]": a long run of "</p " with no ">" must not make every start scan to the end (linear time)
  s = s.replace(/<(?:br|\/p|\/div|\/tr|\/h[1-6]|\/li|\/blockquote)\b[^<>]*>/gi, '\n');
  let out = '', inTag = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === '<') inTag = true;
    else if (ch === '>' && inTag) { inTag = false; out += ' '; } else if (!inTag) out += ch;
  }
  return unescape(out).replace(/[ \t\u00a0]+/g, ' ').replace(/ ?\n ?/g, '\n').replace(/\n{3,}/g, '\n\n').trim().slice(0, max);
}

// Plain text as simple HTML (for the reply the team typed, and for quoting a text-only original).
export const textToHtml = (text) => escapeHtml(text).replace(/\r?\n/g, '<br>');
