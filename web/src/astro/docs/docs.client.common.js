// AISIN Docs in the browser, shared by every screen: the review flag, the address, the time zone, the API (live or
// sample), the signed out page, the live text of a part. The screens are in docs.list.client.js, docs.doc.client.js,
// docs.panel.client.js, docs.sheet.client.js and docs.join.client.js.

import * as Y from 'yjs';
import { FIELD } from './schema.js';
import * as V from './docs.view.js';
import { reviewAllowed } from '../suite/review.js';

export const q = new URLSearchParams(location.search);
export const MOCK = reviewAllowed(location.hostname) && q.get('mock') === '1';
export const ZONE = (() => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone;
  } catch {
    return undefined;
  }
})();
export const newestLink = (doc) => Object.values(doc.links || {}).sort((a, b) => (b.expiresAt || 0) - (a.expiresAt || 0))[0] || null;
export const PHONE = () => matchMedia('(max-width: 760px)').matches;
export const store = (() => {
  try {
    localStorage.setItem('aisin.probe', '1');
    localStorage.removeItem('aisin.probe');
    return localStorage;
  } catch {
    return null;
  }
})();
export const withMock = (href) => (MOCK ? `${href}${href.includes('?') ? '&' : '?'}mock=1${q.get('as') ? `&as=${encodeURIComponent(q.get('as'))}` : ''}` : href);

export async function getApi() {
  if (MOCK) return (await import('./docs.mock.js')).mockApi(q);
  return (await import('./firestore-log.js')).liveApi();
}

// ---------- theme (follows the system; ?theme=dark|light for review) ----------

export function theme(root) {
  const t = q.get('theme');
  const dark = t ? t === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
  root.dataset.theme = dark ? 'dark' : 'light';
  document.documentElement.style.colorScheme = root.dataset.theme;
  if (!t) matchMedia('(prefers-color-scheme: dark)').addEventListener('change', (e) => (root.dataset.theme = e.matches ? 'dark' : 'light'));
  if (q.get('grid') === '1') {
    const g = V.h('div', { class: 'grid-overlay', 'aria-hidden': 'true' }, V.h('div', { class: 'rows' }), V.h('div', { class: 'cols' }, Array.from({ length: 12 }, () => V.h('i'))));
    root.append(g);
    const fit = () => g.style.setProperty('--gh', `${document.documentElement.scrollHeight}px`);
    addEventListener('load', () => setTimeout(fit, 800));
    setTimeout(fit, 1500);
  }
}

export function signedOutPage(root) {
  root.replaceChildren(V.statePage('Signed out', 'Sign in to open Docs', 'Your docs are kept for you. Sign in with the account you use for the cohort.', { href: `/signin?next=${encodeURIComponent(location.pathname + location.search)}`, label: 'Sign in' }));
}

/** Plain text of a part's Y.Doc, for the live thumbnail. */
export function fragText(ydoc) {
  const out = [];
  const walk = (n) => {
    if (n instanceof Y.XmlText) out.push(n.toDelta().map((d) => (typeof d.insert === 'string' ? d.insert : '')).join(''));
    else if (n instanceof Y.XmlElement || n instanceof Y.XmlFragment) {
      n.toArray().forEach(walk);
      if (n instanceof Y.XmlElement) out.push(' ');
    }
  };
  walk(ydoc.getXmlFragment(FIELD));
  return out.join('').replace(/\s+/g, ' ').trim();
}

/** The doc id from the address: letters, digits, dash and underscore only, so it can never build a longer database path. */
export const SAFE_ID = /^[A-Za-z0-9_-]{1,120}$/;
export const safeDocId = (v) => (typeof v === 'string' && SAFE_ID.test(v) ? v : '');
