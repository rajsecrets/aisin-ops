// Report a problem: the pure part of the /report page (no DOM, no Firebase), so the tests read it as the page does.
//   deviceOf(ua), browserOf(ua)  the two plain lines "What is sent" lists ("iPhone, iOS 18", "Safari 18")
//   pageFrom(search, referrer, origin)  the page the person was on: ?from=/path (app links), else the referrer
//   buildRequest(form)           the callable's data, exactly the contract's shape (functions/src/report/contract.js)
//   errorKind(code)              which error line a refusal shows
//   mailtoHref(text, page)       "Email us instead": a mail to the team with the words filled in
import { COPY, LIMITS, TEAM_EMAIL, VERSION } from '../../../../firebase/functions/src/report/contract.js';

export { COPY, LIMITS, TEAM_EMAIL, VERSION };

const ver = (ua, re) => {
  const m = re.exec(ua);
  return m ? m[1].replace(/_/g, '.').split('.')[0] : '';
};

/** "iPhone, iOS 18", "Android 14", "Windows", "Mac", "Linux", or "" */
export function deviceOf(ua = '') {
  const s = String(ua);
  if (/iPhone|iPod/.test(s)) return ['iPhone', ver(s, /OS (\d+[_.\d]*)/) && `iOS ${ver(s, /OS (\d+[_.\d]*)/)}`].filter(Boolean).join(', ');
  if (/iPad/.test(s)) return ['iPad', ver(s, /OS (\d+[_.\d]*)/) && `iPadOS ${ver(s, /OS (\d+[_.\d]*)/)}`].filter(Boolean).join(', ');
  if (/Android/.test(s)) return ['Android', ver(s, /Android (\d+)/)].filter(Boolean).join(' ');
  if (/Windows/.test(s)) return 'Windows';
  if (/Macintosh|Mac OS X/.test(s)) return 'Mac';
  if (/CrOS/.test(s)) return 'Chromebook';
  if (/Linux/.test(s)) return 'Linux';
  return '';
}

/** "Edge 131", "Chrome 131", "Firefox 132", "Safari 18", "Samsung Internet 25", or "" */
export function browserOf(ua = '') {
  const s = String(ua);
  const pick = [
    ['Edge', /Edg(?:e|A|iOS)?\/(\d+)/],
    ['Samsung Internet', /SamsungBrowser\/(\d+)/],
    ['Opera', /OPR\/(\d+)/],
    ['Firefox', /(?:Firefox|FxiOS)\/(\d+)/],
    ['Chrome', /(?:Chrome|CriOS)\/(\d+)/],
    ['Safari', /Version\/(\d+)[.\d]* .*Safari/],
  ];
  for (const [name, re] of pick) {
    const v = ver(s, re);
    if (v) return `${name} ${v}`.slice(0, LIMITS.browser);
  }
  return '';
}

const SAFE_PATH = /^\/(?![/\\])[^\s<>"'`\\]{0,299}$/;

/** The reported page: ?from=/path on this app (the Me menu adds it), else the referrer without its query and hash. */
export function pageFrom(search, referrer, origin) {
  const from = new URLSearchParams(search || '').get('from') || '';
  if (SAFE_PATH.test(from)) return origin + from.split(/[?#]/)[0];
  try {
    const u = new URL(referrer || '');
    if (u.protocol === 'https:' || u.protocol === 'http:') return (u.origin + u.pathname).slice(0, LIMITS.page + 100);
  } catch {
    /* no referrer */
  }
  return '';
}

/**
 * form: { text, email, website, openedMs, details, page, ua, width, height, signedIn }
 * -> { version, text, email, website, openedMs, context }; the email only for a visitor, the context null when the
 * person switched details off.
 */
export function buildRequest(f) {
  const vw = Math.round(+f.width || 0), vh = Math.round(+f.height || 0);
  return {
    version: VERSION,
    text: String(f.text || '').trim().slice(0, LIMITS.text),
    email: f.signedIn ? '' : String(f.email || '').trim(),
    website: String(f.website || ''),
    openedMs: Math.max(0, Math.round(+f.openedMs || 0)),
    context: f.details
      ? { page: String(f.page || ''), device: deviceOf(f.ua).slice(0, LIMITS.device), browser: browserOf(f.ua), viewport: vw >= 10 && vh >= 10 ? `${vw}x${vh}` : '' }
      : null,
  };
}

/** 'busy' (too many from this network), 'closed' (the day cap), 'offline', or 'error' */
export function errorKind(code) {
  const c = String(code || '').replace(/^functions\//, '');
  if (c === 'resource-exhausted') return 'busy';
  if (c === 'unavailable') return 'closed';
  return 'error';
}

/** mailto: the team, with the words (and the page, when there is one) filled in */
export function mailtoHref(text, page) {
  const body = [String(text || '').trim(), page ? `\nPage: ${page}` : ''].join('');
  return `mailto:${TEAM_EMAIL}?subject=${encodeURIComponent(COPY.title)}&body=${encodeURIComponent(body)}`;
}

/** "9:41 pm, 1 December" in the viewer's zone */
export function timeLine(d = new Date(), tz) {
  const t = new Intl.DateTimeFormat('en-GB', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: tz }).format(d).replace(/\s?([ap])m$/i, ' $1m').toLowerCase();
  const day = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', timeZone: tz }).format(d);
  return `${t}, ${day}`;
}
