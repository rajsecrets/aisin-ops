// Links from the app to the public website (/events, /privacy, a course page, a hub, a certificate). The app lives on
// its own host (app.aisafetyindia.org), so a bare "/events" would open the app's own 404. Every such link is built
// here from the website's canonical address in shared/sites.js, never written out by hand:
//   the page source  <a href="site:/events">        MemberPage.astro turns it into the live address plus data-site
//   a script         a.dataset.site = '/events'     this module (loaded on the member pages) sets the href
//   a module         siteUrl('/technical-ai-safety')
// On the test app (apps-test) the row's own website (test.aisafetyindia.org) is used; on any host in no row (localhost,
// a preview) the live website. Served as /site-links.js; the relative import below resolves to /shared/sites.js there
// (sync-public.mjs copies shared/sites.js), to the repo's shared/ in Node and in the Astro build.
import { LIVE_SITE, siteForHost } from '../../../shared/sites.js';

/** The website origin for a page on this host: its row's canonical (an app host maps to its own site), else live. */
export const siteOrigin = (host = globalThis.location?.hostname) => (siteForHost(host) || LIVE_SITE).canonical;

/** A root path on the website ("/events") as a full address. Anything else is refused, so no other origin slips in. */
export function siteUrl(path, host) {
  const p = String(path ?? '');
  if (!/^\/(?![/\\])[^\s<>"'`\\]*$/.test(p)) throw new Error(`site-links: "${p}" is not a website path`);
  return siteOrigin(host) + p;
}

/** Build time: every href="site:/path" in a page becomes the live address, with data-site so the browser can swap it. */
export const siteHrefs = (html, origin = LIVE_SITE.canonical) =>
  String(html).replace(/href="site:(\/[^"]*)"/g, (_, p) => `href="${origin}${p}" data-site="${p}"`);

/** Point every a[data-site] under root at this host's website. */
export function fixLinks(root = globalThis.document) {
  if (!root?.querySelectorAll) return;
  const all = root.matches?.('a[data-site]') ? [root, ...root.querySelectorAll('a[data-site]')] : root.querySelectorAll('a[data-site]');
  for (const a of all) {
    try {
      const want = siteUrl(a.dataset.site);
      if (a.getAttribute('href') !== want) a.setAttribute('href', want);
    } catch {
      a.removeAttribute('href'); // a bad path is never followed
    }
  }
}

// In the browser: fix the page now, then every link a script adds or re-points later (the account pages fill theirs in
// after load). Setting href is not a data-site change, so this never loops.
if (globalThis.document && globalThis.MutationObserver) {
  fixLinks(document);
  new MutationObserver((list) => {
    for (const m of list) {
      if (m.type === 'attributes') fixLinks(m.target);
      else for (const n of m.addedNodes) if (n.nodeType === 1) fixLinks(n);
    }
  }).observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-site'] });
}
