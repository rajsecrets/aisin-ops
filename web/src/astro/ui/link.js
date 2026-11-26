// Shared part: a link people type, made into a safe https address. People write "aisafetyindia.org" or
// "github.com/a/b", not "https://...", so a link field accepts that and adds https:// itself (owner, 24 Nov 2026).
//
//   normaliseLink('aisafetyindia.org')        -> { ok: true,  url: 'https://aisafetyindia.org' }
//   normaliseLink('http://example.com/x')     -> { ok: true,  url: 'http://example.com/x' }   (kept as typed)
//   normaliseLink('javascript:alert(1)')      -> { ok: false, url: '' }
//
// Rules: trim; no spaces, quotes, angle brackets or backslashes inside; only http and https (never javascript:,
// data:, vbscript:, file: or mailto:); without a scheme it must look like host.tld with an optional path, query
// or hash (at least one dot, a top level name of 2 or more letters, international names allowed); localhost and
// bare IP addresses are not links people share.

export const LINK_HINT = 'Enter a link like aisafetyindia.org';
export const LINK_PLACEHOLDER = 'aisafetyindia.org or a full link';

const HOST = /^(?:[\p{L}\p{N}](?:[\p{L}\p{N}-]{0,61}[\p{L}\p{N}])?\.)+[\p{L}]{2,63}$/u;
const BAD_CHARS = /[\s"'<>`\\]/;

export function normaliseLink(text) {
  const raw = String(text ?? '').trim();
  const no = { ok: false, url: '' };
  if (!raw || raw.length > 2000 || BAD_CHARS.test(raw)) return no;
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(raw);
  let withScheme = raw;
  if (scheme) {
    const s = scheme[1].toLowerCase();
    if (s !== 'http' && s !== 'https') return no;
    if (!/^[a-z]+:\/\//i.test(raw)) return no;
  } else {
    withScheme = `https://${raw.replace(/^\/\//, '')}`;
  }
  let u;
  try {
    u = new URL(withScheme);
  } catch {
    return no;
  }
  if (u.username || u.password) return no;
  // the host as typed (URL turns international names into xn-- form; both are fine)
  const typedHost = withScheme.replace(/^[a-z]+:\/\//i, '').split(/[/?#:]/)[0];
  if (!HOST.test(typedHost) && !HOST.test(u.hostname)) return no;
  const proto = u.protocol.toLowerCase();
  const rest = withScheme.replace(/^[a-z]+:\/\//i, '');
  return { ok: true, url: `${proto}//${rest}` };
}

/** true when the text is a link we accept */
export const isLink = (text) => normaliseLink(text).ok;

/**
 * A link on this site only (a code drawn for a room, a link the app hands out as its own): the full address when it is
 * http or https, has no user part, no spaces, quotes or angle brackets, and the same origin as `origin`; otherwise ''.
 *   sameSiteLink('/forms/answer?f=a', 'https://apps.aisafetyindia.org')   -> 'https://apps.aisafetyindia.org/forms/answer?f=a'
 *   sameSiteLink('https://evil.example/f', 'https://apps.aisafetyindia.org') -> ''
 */
export function sameSiteLink(href, origin) {
  const raw = String(href ?? '').trim();
  if (!raw || raw.length > 2000 || BAD_CHARS.test(raw)) return '';
  let u;
  let o;
  try {
    o = new URL(String(origin));
    u = new URL(raw, o);
  } catch {
    return '';
  }
  if (!/^https?:$/.test(u.protocol) || u.username || u.password || u.origin !== o.origin) return '';
  return u.href;
}
