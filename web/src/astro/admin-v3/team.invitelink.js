// Copy invite link on the Team page (owner yes 25 Nov 2026; docs/build/ADMIN-V3-BACKEND-PLAN.md "Copy invite link").
// The server (firebase/functions/src/invite-link.js, callable inviteLinkCreate) makes the one-time link; this file asks
// for it, copies it (or opens the phone's Share sheet) and says what was done in the same words for every role:
//   "Link copied. It works once, for p***@example.org, until Wed 2 Dec."
// The link is never kept: not in the page, not in storage, not in a log line. In the sample (?mock=1) the link is a
// fake one on example.org and nothing is asked of any server.

import { plain } from './plain.js';

export const SAMPLE_LINK = 'https://example.org/join#t=sample';
const DAY = 86400000;
const FALLBACK = 'Could not make the link. Try again, or reload the page.';

/** p***@example.org, the same rule as the server's maskEmail. */
export function maskEmail(email) {
  const e = String(email ?? '').trim().toLowerCase();
  const at = e.lastIndexOf('@');
  return at < 1 ? '***' : `${e[0]}***${e.slice(at)}`;
}

/** Wed 2 Dec, in the home zone. */
export const dayOf = (iso, zone = 'Asia/Kolkata') => {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return '';
  return new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: zone }).format(ms).replace(/,/g, '');
};

/** The one line for every role: verb is copied or shared. */
export const linkWords = (r, zone, verb = 'copied') => `Link ${verb}. It works once, for ${r.maskedEmail}, until ${dayOf(r.expiresAt, zone)}.`;

/** What the Share sheet sends with the link. */
export const shareText = (r, zone) => `Your invite to the AI Safety India Admin. Open the link and sign in with ${r.maskedEmail}. It works once, until ${dayOf(r.expiresAt, zone)}.`;

/** The live call: { url, expiresAt, maskedEmail } from the server, or an error carrying its plain words. */
export function liveInviteLink() {
  let call;
  return async (email) => {
    if (!call) {
      const fb = await import(/* @vite-ignore */ '/firebase/firebase-auth.js');
      const { getFunctions, httpsCallable } = await import(/* @vite-ignore */ `${fb.SDK}/firebase-functions.js`);
      const f = getFunctions(fb.app, 'asia-south1');
      call = (d) => httpsCallable(f, 'inviteLinkCreate', { timeout: 20000 })(d).then((r) => r.data);
    }
    try {
      return await call({ email });
    } catch (e) {
      throw Object.assign(new Error(e?.message || FALLBACK), { code: e?.code });
    }
  };
}

/** The sample: a fake link, 7 days, only for an invite the sample has. */
export function mockInviteLink(has, now = () => Date.now()) {
  return async (email) => {
    await new Promise((r) => setTimeout(r, 30));
    if (!has(email)) throw Object.assign(new Error('There is no invite for that email. Invite them first.'), { code: 'not-found' });
    return { url: SAMPLE_LINK, expiresAt: new Date(now() + 7 * DAY).toISOString(), maskedEmail: maskEmail(email) };
  };
}

const errWords = (e) => plain(e?.message, FALLBACK);

/**
 * Make the link and hand it over. share: open the Share sheet when the browser has one (phones), else copy.
 * Copying passes a promise to ClipboardItem where the browser can, so the tap still counts once the server answers
 * (Safari asks for that); otherwise it waits for the link and writes the text. Returns what happened.
 */
export async function deliverLink(make, { share = false, nav = globalThis.navigator, toast, zone, Item = globalThis.ClipboardItem } = {}) {
  const copyText = async (r) => {
    try {
      await nav.clipboard.writeText(r.url);
      toast(linkWords(r, zone));
      return 'copied';
    } catch {
      toast('Could not copy the link. Try again.');
      return 'failed';
    }
  };
  if (share && typeof nav?.share === 'function') {
    let r;
    try { r = await make(); } catch (e) { toast(errWords(e)); return 'error'; }
    try {
      await nav.share({ title: 'Your invite to the AI Safety India Admin', text: shareText(r, zone), url: r.url });
      toast(linkWords(r, zone, 'shared'));
      return 'shared';
    } catch (e) {
      if (e?.name === 'AbortError') return 'closed';
      return copyText(r);
    }
  }
  const pending = Promise.resolve().then(make);
  pending.catch(() => {}); // read below
  if (typeof Item === 'function' && typeof nav?.clipboard?.write === 'function') {
    try {
      await nav.clipboard.write([new Item({ 'text/plain': pending.then((r) => new Blob([r.url], { type: 'text/plain' })) })]);
      toast(linkWords(await pending, zone));
      return 'copied';
    } catch { /* the link failed, or this browser wants plain text: below */ }
  }
  let r;
  try { r = await pending; } catch (e) { toast(errWords(e)); return 'error'; }
  return copyText(r);
}
