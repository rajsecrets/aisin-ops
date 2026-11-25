// The head inputs every ported page needs, worked out as tools/og-tags.py works them out today: the canonical address,
// the share card (src/static/og/<card>.jpg) and the card's headline as its alt text (src/templates/og-pages.html).
import cards from '../../templates/og-pages.html?raw';
import type { Share } from './share';
import { APP, SITE } from './share';

// pages that borrow another page's card (og-tags.py CARD)
const CARD: Readonly<Record<string, string>> = {
  signin: 'account',
  signup: 'account',
  admin: 'index',
  'admin-settings': 'index',
  'admin-certificates': 'index',
  'admin-orgs': 'index',
  'add-organisation': 'orgs',
  // v2.7 (CHANGES.md G1, G2): the guides share the career advising card
  'career-guide-india': 'career-advising',
  'funding-guide-india': 'career-advising',
  // v2.8 (CHANGES.md U1): the hubs' new addresses keep their share cards (/og/hub-*.jpg, already cached by link previews)
  'ai-safety-delhi': 'hub-delhi',
  'ai-safety-bengaluru': 'hub-bengaluru',
  'ai-safety-nit-agartala': 'hub-nita',
};
const ALT = new Map([...cards.matchAll(/id: "([^"]+)"[\s\S]*?\bh: "([^"]+)"/g)].map((m) => [m[1], m[2]]));

/** The share block's inputs for an English top-level page (privacy -> /privacy.html, the privacy card). */
export function share(page: string, title: string): Share {
  const card = CARD[page] ?? page.split('/')[0];
  return { url: `${APP}/${page}`, image: `${SITE}/og/${card}.jpg`, imageAlt: ALT.get(card) ?? title };
}

/** The breadcrumb name: the title before " · " (structured-data.py crumb_name, when the page shows it). */
export const crumb = (title: string) => title.split(' · ')[0];
