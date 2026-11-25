// Links in the shared shell (header, footer, tab bar), written exactly as the Python build writes them today, so the
// Astro layouts give the same markup (test/components.test.mjs). Phase 3 can switch every page to root-absolute
// clean URLs in one place here (docs/migration/plan-pages.md risk 7).

// The live-site routes the partials are written with, and the page file each one is built as
// (src/pages/build.py LINKS; the anchors #programmes and #events are page content, not shell, so they are not here).
import { siteUrl } from '../../static/site-links.js';

export const ROUTES: Readonly<Record<string, string>> = {
  './': 'index.html',
  '/programs/technical-ai-safety': 'technical-ai-safety.html',
  '/programs/ai-governance': 'ai-governance.html',
  '/programs/advising': 'career-advising.html',
  '/about/theory-of-change': 'theory-of-change.html',
  '/about': 'about.html',
  '/community/events': 'events.html',
  '/programs/projects-and-tools': 'projects-and-tools.html',
  '/hubs/ais-nita': 'ai-safety-nit-agartala.html',
  '/hubs/delhi-ai-alignment-safety-collective': 'ai-safety-delhi.html',
  '/hubs/bengaluru': 'ai-safety-bengaluru.html',
  '/community/university-groups-2026': 'university-groups.html',
  '/resources/run-ai-safety-group': 'run-a-group.html',
  '/community/orgs': 'orgs.html',
  '/hiring': 'hiring.html',
  '/contact': 'contact.html',
  '/results': 'results.html',
  '/brand': 'brand/index.html',
  '/signin': 'signin.html',
  '/signup': 'signup.html',
  '/privacy-policy': 'privacy.html',
  '/terms-of-service': 'terms.html',
};

// base: how a page reaches the site root. '' for a top-level page (about.html), '../' one folder down (hiring/<slug>,
// account/<page>), '/' for the Hindi pages (tools/hindi.py makes every address absolute).
export type Base = '' | '../' | '/';

/** The address a shell link is written with on a page at `base`: a route becomes its file, an asset gains the base. */
export function href(route: string, base: Base = ''): string {
  if (/^([a-z][a-z0-9+.-]*:|#)/i.test(route)) return route; // https:, mailto:, #anchor: as written
  const file = ROUTES[route];
  if (file !== undefined) return base + file;
  if (route.startsWith('/')) return route; // already root-absolute (/hi/, /account)
  return base + route; // a relative asset: logo/symbol.svg, brand.css
}

// The phone tab bar: which tab each page belongs to (src/pages/build.py TABS). Home and Events are pages
// (aria-current="page"); Programmes and Hubs open a sheet, so their tab says aria-current="true".
export type Tab = 'home' | 'prog' | 'events' | 'hubs';
export const TABS: Readonly<Record<string, Tab>> = {
  'index.html': 'home',
  'events.html': 'events',
  'technical-ai-safety.html': 'prog',
  'ai-governance.html': 'prog',
  'career-advising.html': 'prog',
  'projects-and-tools.html': 'prog',
  'ai-safety-nit-agartala.html': 'hubs',
  'ai-safety-delhi.html': 'hubs',
  'ai-safety-bengaluru.html': 'hubs',
};

/** aria-current for a shell link: "page" when it points at the current page (the header marks every copy). */
export const currentOf = (link: string, current?: string): 'page' | undefined => (current && link === current ? 'page' : undefined);

// The pages that have a Hindi version (D3: home and Technical AI Safety), and its address. On a Hindi page a shell
// link to one of them goes to the Hindi page (tools/hindi.py link_map()); every other link stays English.
export const HINDI: Readonly<Record<string, string>> = {
  'index.html': '/hi/',
  'technical-ai-safety.html': '/hi/technical-ai-safety',
};
export type Lang = 'en' | 'hi';

/** href() for a page in a language: on a Hindi page (base '/'), links to a page with a Hindi version go to it. */
export function hrefIn(route: string, base: Base = '', lang: Lang = 'en'): string {
  const a = href(route, base);
  if (lang !== 'hi' || !a.startsWith('/')) return a;
  return HINDI[a.slice(1)] ?? a;
}

// The app's own pages among the shell routes: on an app page they stay as they are (they are served here).
const APP_FILES = new Set(['signin.html', 'signup.html']);

/** The website path a shell route opens ('/about', '/events', '/'), or null for an outside address or an app page. */
export function websitePath(route: string): string | null {
  if (/^([a-z][a-z0-9+.-]*:|#)/i.test(route)) return null; // https:, mailto:, #anchor
  const file = ROUTES[route] ?? (/^[a-z0-9-]+(\/[a-z0-9-]+)*\.html$/.test(route) ? route : null);
  if (file === null || APP_FILES.has(file)) return null;
  return `/${file.replace(/(^|\/)index\.html$/, '').replace(/\.html$/, '')}`.replace(/(.)\/$/, '$1');
}

/**
 * A shell link's attributes. On a page of the website (site false) just the href as before. On an app page (site
 * true: the member pages on apps.aisafetyindia.org) a website page is its full address from shared/sites.js plus
 * data-site, which /site-links.js points at the website of the host the page is on; app pages and outside
 * addresses stay as written.
 */
export function shellLink(route: string, base: Base = '', lang: Lang = 'en', site = false): { href: string; 'data-site'?: string } {
  const path = site ? websitePath(route) : null;
  return path === null ? { href: hrefIn(route, base, lang) } : { href: siteUrl(path, ''), 'data-site': path }; // '': no host at build time, so the live website;
}
