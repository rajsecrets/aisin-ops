// Report a problem, connector 4 (mockups/aisin-suite/ENGINEERING-CONNECTORS.md 2.4): the contract, version 1.
// Plain JavaScript with no imports, so the app's /report page (web/src/astro/report/), this callable and, through a
// sync, the website all read the same words and limits. It belongs in shared/contracts/report.js once that folder exists
// (tools/bundle-shared.mjs would then copy it here); until then this file is the one source.
//
//   VERSION                the request's "version"
//   LIMITS                 field sizes and the stored rate limits
//   COPY                   the approved wording (mockups/report-problem, placement A, wording A). Text only for now:
//                          no "Add screenshot" and no line about deleting images (owner decision, option A)
//   validateReport(data, { origins })
//                          -> { ok: true, trap: false, value } | { ok: true, trap: true } | { ok: false, field }
//   pagePath(raw, origins) the reported page as stored: origin + path of an allowed https origin, else plain text

export const VERSION = 1;

export const LIMITS = Object.freeze({
  text: 2000, // characters, after trimming
  email: 254,
  page: 300, // the path, query and hash removed
  pageText: 300, // a page that is not one of our addresses is kept as plain text, cut to this
  device: 80,
  browser: 40,
  minOpenedMs: 3000, // a send faster than this after opening is a bot: told ok, nothing stored
  windowMs: 10 * 60 * 1000,
  perAddressWindow: 5, // per network address, in 10 minutes
  perAddressDay: 20,
  wideFactor: 4, // per IPv6 /56: four times the per-address numbers
  perMemberDay: 20,
  globalDay: 200, // every report on this project in one India day, then 'closed-today'
});

export const COPY = Object.freeze({
  link: 'Report a problem',
  title: 'Report a problem',
  prompt: 'What happened? Ideas are welcome too.',
  notice: 'Only the AI Safety India team sees this.',
  emailLabel: 'Your email, if you want a reply',
  emailPlaceholder: 'name@example.com',
  details: 'Page and device details',
  whatSent: 'What is sent',
  send: 'Send',
  sending: 'Sending',
  sendOffline: 'Send when online',
  tryAgain: 'Try again',
  emailInstead: 'Email us instead',
  thanksTitle: 'Thanks, the team has it',
  thanksVisitor: 'We read every report. If you left an email, we will write back.',
  thanksMember: (email) => `We read every report. If we fix it or need more, we will email ${email}.`,
  thanksNoEmail: 'We read every report.',
  done: 'Done',
  errorTitle: 'Not sent',
  errorLine: 'Something went wrong on our side. Your words are still here.',
  offlineTitle: 'You are offline',
  offlineLine: 'It will send by itself when you are back online.',
  busyTitle: 'Not sent',
  busyLine: 'Too many reports from this network just now. Try again in a few minutes, or email us.',
  closedLine: 'We have had a lot of reports today. Please email us instead.',
});

export const TEAM_EMAIL = 'contact@aisafetyindia.org';

// the rules' and the forms' email checks (shared/schemas/limits.js PATTERNS.EMAIL and EMAIL_CHARS), copied: no imports
const EMAIL_RE = /^[^\s@,;<>]+@[^\s@,;<>]+[.][^\s@,;<>]+$/;
const EMAIL_CHARS = /^[A-Za-z0-9._+=?^{|}~#$&*/'@-]+$/;
export const emailOk = (e) => typeof e === 'string' && e.length <= LIMITS.email && EMAIL_RE.test(e) && EMAIL_CHARS.test(e);

const VIEWPORT = /^\d{2,5}x\d{2,5}$/;
// control characters other than the line break and the tab; invisible format characters (bidi controls, zero widths)
const CONTROL = /[\u0000-\u0008\u000B-\u001F\u007F​-‏‪-‮⁠-⁤﻿]/g;
const clean = (s) => String(s).replace(/\r\n?/g, '\n').replace(CONTROL, '').trim();
const oneLine = (s) => clean(s).replace(/\s+/g, ' ');

/** The page as stored: "https://host/path" when it is one of `origins` (query and hash removed), else plain text. */
export function pagePath(raw, origins = []) {
  const s = oneLine(raw ?? '');
  if (!s) return '';
  try {
    const u = new URL(s);
    if (origins.includes(u.origin) && u.pathname.length <= LIMITS.page && !u.username && !u.password) return u.origin + u.pathname;
  } catch {
    /* not an address: kept as text below */
  }
  return s.slice(0, LIMITS.pageText);
}

const KEYS = ['version', 'text', 'email', 'website', 'openedMs', 'context'];
const CTX_KEYS = ['page', 'device', 'browser', 'viewport'];
const isObj = (v) => v != null && typeof v === 'object' && !Array.isArray(v);
const bad = (field) => ({ ok: false, field });

/** Checks a request. A filled trap or a send under 3 seconds is { ok: true, trap: true }: nothing is stored. */
export function validateReport(data, { origins = [] } = {}) {
  if (!isObj(data)) return bad('data');
  for (const k of Object.keys(data)) if (!KEYS.includes(k)) return bad(k);
  if (data.version !== VERSION) return bad('version');
  if (data.website !== undefined && typeof data.website !== 'string') return bad('website');
  if (typeof data.openedMs !== 'number' || !Number.isFinite(data.openedMs) || data.openedMs < 0) return bad('openedMs');
  if (typeof data.text !== 'string') return bad('text');
  const text = clean(data.text);
  if (!text || text.length > LIMITS.text) return bad('text');
  const email = data.email === undefined ? '' : data.email;
  if (typeof email !== 'string' || (email !== '' && !emailOk(email.trim()))) return bad('email');
  let context = null;
  if (data.context !== undefined && data.context !== null) {
    const c = data.context;
    if (!isObj(c)) return bad('context');
    for (const k of Object.keys(c)) if (!CTX_KEYS.includes(k)) return bad(`context.${k}`);
    for (const k of CTX_KEYS) if (c[k] !== undefined && typeof c[k] !== 'string') return bad(`context.${k}`);
    const page = c.page ?? '';
    if (page.length > LIMITS.page + 100) return bad('context.page'); // an origin of up to 100, then the path
    try {
      const u = new URL(page.trim());
      if (origins.includes(u.origin) && u.pathname.length > LIMITS.page) return bad('context.page');
    } catch {
      /* plain text: pagePath keeps it as text */
    }
    if ((c.device ?? '').length > LIMITS.device) return bad('context.device');
    if ((c.browser ?? '').length > LIMITS.browser) return bad('context.browser');
    if (c.viewport !== undefined && c.viewport !== '' && !VIEWPORT.test(c.viewport)) return bad('context.viewport');
    context = { page: pagePath(page, origins), device: oneLine(c.device ?? ''), browser: oneLine(c.browser ?? ''), viewport: c.viewport ?? '' };
  }
  if ((data.website ?? '') !== '' || data.openedMs < LIMITS.minOpenedMs) return { ok: true, trap: true };
  return { ok: true, trap: false, value: { text, email: email.trim(), context } };
}
