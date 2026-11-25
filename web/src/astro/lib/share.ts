import { LIVE_SITE } from '../../../../shared/sites.js';
// The <head> blocks the Python build steps write today, as strings, so the layouts give the same bytes:
// the link-preview block (tools/og-tags.py), the hreflang block (tools/hindi.py) and the JSON-LD block
// (tools/structured-data.py). Kept as strings because their escaping and line breaks are part of the contract
// (server/event-page.js and server/certificate.js parse the share block of the built events page).

export const SITE = 'https://aisafetyindia.org';
// The team app's own address (shared/sites.js): the canonical of every app page, which lives there, not on the website
export const APP = LIVE_SITE.appOrigin;

/** Python's html.escape(s, quote=True), which the build steps use for attribute values. */
export const esc = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#x27;');

export interface Share {
  url: string; // canonical address, absolute (https://aisafetyindia.org/about.html)
  image: string; // share card, absolute (https://aisafetyindia.org/og/about.jpg)
  imageAlt: string; // the card's headline (src/templates/og-pages.html)
  noindex?: boolean; // account and admin pages: keep out of search results
}

export interface ShareText {
  title: string;
  description: string;
  lang?: 'en' | 'hi';
  hindi?: boolean; // an English page with a Hindi version (tools/hindi.py adds og:locale:alternate hi_IN)
}

/** <!-- share --> ... <!-- /share -->: canonical, Open Graph and X tags (tools/og-tags.py, tools/hindi.py head()). */
export function shareBlock(s: Share, t: ShareText): string {
  const a = esc;
  const locale =
    t.lang === 'hi'
      ? '<meta property="og:locale" content="hi_IN">\n<meta property="og:locale:alternate" content="en_IN">'
      : t.hindi
        ? '<meta property="og:locale" content="en_IN">\n<meta property="og:locale:alternate" content="hi_IN">'
        : '<meta property="og:locale" content="en_IN">';
  const tags = [
    `<link rel="canonical" href="${a(s.url)}">`,
    '<meta property="og:type" content="website">',
    '<meta property="og:site_name" content="AI Safety India">',
    locale,
    `<meta property="og:url" content="${a(s.url)}">`,
    `<meta property="og:title" content="${a(t.title)}">`,
    `<meta property="og:description" content="${a(t.description)}">`,
    `<meta property="og:image" content="${a(s.image)}">`,
    '<meta property="og:image:type" content="image/jpeg">',
    '<meta property="og:image:width" content="1200">',
    '<meta property="og:image:height" content="630">',
    `<meta property="og:image:alt" content="${a(s.imageAlt)}">`,
    '<meta name="twitter:card" content="summary_large_image">',
    `<meta name="twitter:title" content="${a(t.title)}">`,
    `<meta name="twitter:description" content="${a(t.description)}">`,
    `<meta name="twitter:image" content="${a(s.image)}">`,
  ];
  if (s.noindex) tags.push('<meta name="robots" content="noindex, nofollow">');
  return `<!-- share -->\n${tags.join('\n')}\n<!-- /share -->`;
}

export interface Alternates {
  en: string; // the English page's path (/technical-ai-safety.html)
  hi: string; // the Hindi page's path (/hi/technical-ai-safety)
}

/** <!-- hreflang --> ... <!-- /hreflang -->, with a line break after it (tools/hindi.py alternates()). */
export const hreflangBlock = (p: Alternates): string =>
  '<!-- hreflang -->\n' +
  `<link rel="alternate" hreflang="en-IN" href="${SITE}${p.en}">\n` +
  `<link rel="alternate" hreflang="hi-IN" href="${SITE}${p.hi}">\n` +
  `<link rel="alternate" hreflang="x-default" href="${SITE}${p.en}">\n<!-- /hreflang -->\n`;

/** One JSON-LD script, serialised the way tools/structured-data.py does (no spaces, "</" escaped). */
export const ldScript = (data: unknown): string =>
  `<script type="application/ld+json">${JSON.stringify(data).replace(/<\//g, '<\\/')}</script>`;
