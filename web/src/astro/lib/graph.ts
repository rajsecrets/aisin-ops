// The JSON-LD @graph of an Astro page, built as tools/structured-data.py builds it for the Python pages (same nodes,
// same order, same serialisation), from src/data/facts.json and the page's own data. The rule stays: a value goes in
// only when the page shows it. The Python step reads the finished page; here the page passes what it shows (its
// strings and links) and the shell adds what every page shows (the footer). test/structured-data.test.mjs then checks
// every value against the built page in dist/, as it does for every page.
import facts from '../../data/facts.json';
import { breadcrumbList } from './ld';
import { ldScript, SITE } from './share';

type Fact = string | { value?: unknown; evidence?: string; confirm?: unknown; [k: string]: unknown };
const settled = (v: Fact | undefined) => (v && typeof v === 'object' ? ('confirm' in v ? undefined : v.value) : v);

const ENT: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  rsquo: '’',
  lsquo: '‘',
  ldquo: '“',
  rdquo: '”',
  middot: '·',
};
const unent = (s: string) =>
  s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) =>
    e[0] === '#'
      ? String.fromCodePoint(e[1].toLowerCase() === 'x' ? Number.parseInt(e.slice(2), 16) : +e.slice(1))
      : (ENT[e.toLowerCase()] ?? m),
  );
export const norm = (s: string) => unent(s).replace(/\s+/g, ' ').trim();
/** HTML to the text a reader sees (block tags break words, inline tags do not). */
export const text = (html: string) =>
  norm(
    html
      .replace(/<(script|style|svg)\b[\s\S]*?<\/\1>/gi, ' ')
      .replace(
        /<\/?(p|div|li|h[1-6]|br|tr|td|th|dt|dd|summary|details|section|article|ul|ol|table|figure|figcaption|button|nav)\b[^>]*>/gi,
        ' ',
      )
      .replace(/<[^>]+>/g, ''),
  );

// what the shell shows on every page (components/Footer.astro): the line, the email, the name, the social links
const SHELL_TEXT = ['Building the AI safety ecosystem in India.', 'contact@aisafetyindia.org', '© 2026 AI Safety India'];
const SHELL_LINKS = [
  'mailto:contact@aisafetyindia.org',
  'https://x.com/ai_safety_india',
  'https://www.linkedin.com/company/ai-safety-india/',
  'https://www.instagram.com/ai_safety_india/',
  'https://aisafetyindia.substack.com',
  'https://chat.whatsapp.com/GerRZkb93NrKVfEx8b4JHX',
];

export interface Shown {
  text: string;
  links: Set<string>;
}
/** What a page shows: its own HTML fragments and plain strings, plus the shell. */
export function shown(...parts: readonly string[]): Shown {
  const all = [...parts, ...SHELL_TEXT];
  const links = new Set(SHELL_LINKS);
  for (const p of parts) for (const m of p.matchAll(/<a\b[^>]*\shref="([^"]*)"/g)) links.add(unent(m[1]));
  return { text: all.map(text).join(' | '), links };
}
const on = (p: Shown, s?: string) => !!s && p.text.includes(norm(s));

const ORG_ID = `${SITE}/#org`;
const urlOf = (page: string) => `${SITE}/${page === 'index' ? '' : `${page}.html`}`;

const O = facts.organisation as unknown as Record<string, Fact> & { sameAs: string[]; knowsAbout: string[]; logo: unknown };
const founderOf = (p: Shown) =>
  facts.people.find((x) => x.role === 'team' && x.jobTitle.startsWith('Founder') && on(p, x.name) && on(p, x.jobTitle));
export const personId = (name: string) =>
  `${SITE}/about.html#${name
    .toLowerCase()
    .replace(/[^a-z]+/g, '-')
    .replace(/^-+|-+$/g, '')}`;

/** The Organization node: who we are (name, AISIN, address, logo, area, topics, profiles) on every page, so search
 * engines never confuse us with another body; each other claim only where the page shows it. Without a page (the admin
 * pages show none of the claims) only who we are. Same keys and order as tools/structured-data.py organisation(). */
export function organisation(p?: Shown) {
  const n: Record<string, unknown> = {
    '@type': 'Organization',
    '@id': ORG_ID,
    name: O.name,
    alternateName: settled(O.alternateName),
    url: O.url,
    logo: O.logo,
  };
  if (p) {
    for (const k of ['foundingDate', 'legalName']) {
      const f = O[k];
      const v = settled(f);
      if (v && typeof f === 'object' && on(p, f.evidence)) n[k] = v;
    }
    for (const k of ['slogan', 'description', 'email']) if (on(p, O[k] as string)) n[k] = O[k];
    const f = founderOf(p);
    if (f) n.founder = { '@type': 'Person', '@id': personId(f.name), name: f.name };
    // v2.7 (CHANGES.md C1): how to reach us, wherever the page shows the address (the footer does, on every page)
    const cp = O.contactPoint as unknown as { email: string } | undefined;
    if (cp && on(p, cp.email)) n.contactPoint = cp;
  }
  n.areaServed = O.areaServed;
  n.knowsAbout = O.knowsAbout;
  n.sameAs = O.sameAs;
  return n;
}

/** The WebSite node: once, on the homepage. */
const website = () => ({
  '@type': 'WebSite',
  '@id': `${SITE}/#site`,
  name: facts.website.name,
  alternateName: facts.website.alternateName,
  url: facts.website.url,
  inLanguage: facts.website.inLanguage,
  publisher: { '@id': ORG_ID },
});

function course(page: string, p: Shown) {
  const c = facts.programmes.find((x) => x.page === page) as unknown as
    | (Record<string, Fact> & { syllabus: { name: string; description: string }[] })
    | undefined;
  if (!c) return undefined;
  for (const k of ['name', 'description', 'duration', 'format'])
    if (!on(p, c[k] as string)) throw new Error(`graph: ${page} does not show the course ${k} from facts.json`);
  const n: Record<string, unknown> = {
    '@type': 'Course',
    '@id': `${urlOf(page)}#course`,
    name: c.name,
    description: c.description,
    url: urlOf(page),
    inLanguage: 'en',
    // v2.7 (CHANGES.md S3): the provider is named too, so a checker that does not follow the @id still finds it
    provider: { '@type': 'Organization', '@id': ORG_ID, name: O.name },
  };
  const ev = (f: Fact | undefined) => (f && typeof f === 'object' ? f.evidence : undefined);
  if (settled(c.educationalLevel) && on(p, ev(c.educationalLevel))) n.educationalLevel = settled(c.educationalLevel);
  const pre = settled(c.prerequisites);
  if (pre && on(p, ev(c.prerequisites))) n.coursePrerequisites = pre;
  const sched: Record<string, unknown> = { '@type': 'Schedule', repeatFrequency: 'P1W', repeatCount: c.weeks };
  if (settled(c.liveHoursPerWeek) && on(p, ev(c.liveHoursPerWeek))) sched.duration = settled(c.liveHoursPerWeek);
  const inst: Record<string, unknown> = { '@type': 'CourseInstance', courseMode: c.courseMode, courseSchedule: sched };
  if (settled(c.workload) && on(p, ev(c.workload))) inst.courseWorkload = settled(c.workload);
  const starts = facts.cohorts[0].starts as Fact;
  if (settled(starts) && on(p, ev(starts))) inst.startDate = settled(starts);
  n.hasCourseInstance = inst;
  const price = settled(c.price);
  if (price !== undefined && on(p, ev(c.price)))
    n.offers = {
      '@type': 'Offer',
      price,
      priceCurrency: (c.price as { currency: string }).currency,
      category: price === '0' ? 'Free' : 'Paid',
    };
  if (n.offers && price === '0') n.isAccessibleForFree = true;
  const weeks = c.syllabus.filter((w) => on(p, w.name) && on(p, w.description));
  if (weeks.length) n.syllabusSections = weeks.map((w) => ({ '@type': 'Syllabus', name: w.name, description: w.description }));
  return n;
}

export type Qa = readonly [q: string, a: string];
const faq = (page: string, items: readonly Qa[]) =>
  items.length
    ? {
        '@type': 'FAQPage',
        '@id': `${urlOf(page)}#faq`,
        mainEntity: items.map(([q, a]) => ({ '@type': 'Question', name: text(q), acceptedAnswer: { '@type': 'Answer', text: text(a) } })),
      }
    : undefined;

/** The JSON-LD of a private page (sign in, sign up, apply, account): no breadcrumb, as structured-data.py writes it for
 * the pages tools/pagelist.py calls PRIVATE; only the Organization (what the page shows of it). */
export const privateLd = (shows: Shown): string => ldScript({ '@context': 'https://schema.org', '@graph': [organisation(shows)] });

// ---------- v2.8 (CHANGES.md S26): JobPosting, Article and the hubs (tools/structured-data.py job(), hub()) ----------
/** The date the role pages were first marked up; a role's own date wins when its data has one. */
export const ROLES_POSTED = '2026-10-29';
export interface JobRole {
  slug: string;
  title: string;
  overview: string;
  where: string;
  posted?: string;
  closes?: string;
}
/** A volunteer role page's JobPosting: the role's title and overview (both on the page), remote, no salary. The
 * applicant must be in India only where the page says so ("Remote, India"); validThrough only with a close date. */
export function jobPosting(r: JobRole, p: Shown) {
  for (const s of [r.title, r.overview]) if (!on(p, s)) throw new Error(`graph: hiring/${r.slug} does not show "${s.slice(0, 40)}"`);
  const url = `${SITE}/hiring/${r.slug}`;
  const n: Record<string, unknown> = {
    '@type': 'JobPosting',
    '@id': `${url}#job`,
    title: r.title,
    description: r.overview,
    url,
    datePosted: r.posted ?? ROLES_POSTED,
  };
  if (r.closes) n.validThrough = r.closes;
  n.employmentType = 'VOLUNTEER';
  n.jobLocationType = 'TELECOMMUTE';
  if (/\bIndia\b/.test(r.where) && on(p, r.where)) n.applicantLocationRequirements = { '@type': 'Country', name: 'India' };
  n.hiringOrganization = { '@type': 'Organization', '@id': ORG_ID, name: O.name };
  n.directApply = true;
  return n;
}

/** A guide's Article: its name as the headline, its lede, the visible "Last updated" date as both dates (the guide
 * names no person, so the author is the Organization). */
export function article(page: string, a: { headline: string; description: string; date: string }, p: Shown) {
  for (const s of [a.headline, a.description]) if (!on(p, s)) throw new Error(`graph: ${page} does not show "${s.slice(0, 40)}"`);
  const url = urlOf(page);
  return {
    '@type': 'Article',
    '@id': `${url}#article`,
    headline: a.headline,
    description: a.description,
    url,
    mainEntityOfPage: url,
    inLanguage: 'en',
    datePublished: a.date,
    dateModified: a.date,
    author: { '@type': 'Organization', '@id': ORG_ID, name: O.name },
    publisher: { '@id': ORG_ID },
  };
}

type Hub = { name: string; page: string; place: string; city?: string; description: string };
/** A city hub as its own Organization under AI Safety India, where it meets (each value only when the page shows it). */
function hub(page: string, p: Shown) {
  const h = (facts.hubs as Hub[]).find((x) => x.page === page);
  if (!h) return undefined;
  if (!on(p, h.name)) throw new Error(`graph: ${page} does not show the hub name "${h.name}"`);
  const n: Record<string, unknown> = { '@type': 'Organization', '@id': `${urlOf(page)}#hub`, name: h.name, url: urlOf(page) };
  if (on(p, h.description)) n.description = h.description;
  n.parentOrganization = { '@id': ORG_ID };
  if (on(p, h.place)) {
    const loc: Record<string, unknown> = { '@type': 'Place', name: h.place };
    if (h.city && on(p, h.city)) loc.address = { '@type': 'PostalAddress', addressLocality: h.city, addressCountry: 'IN' };
    n.location = loc;
  }
  return n;
}

export interface GraphArgs {
  page: string; // the page's name: privacy, technical-ai-safety
  crumb: string; // its name in the breadcrumb (the title before " · ", which the page shows)
  shows: Shown;
  faq?: readonly Qa[];
  // v2.7 (CHANGES.md C1): the page's own WebPage node (the contact page is a ContactPage about us); its name must be
  // shown. v2.8 (S26): About is an AboutPage the same way
  webPage?: { type: 'ContactPage' | 'AboutPage'; name: string };
  // v2.8 (S26): nodes after the breadcrumb (a role's JobPosting, a guide's Article)
  extra?: readonly Record<string, unknown>[];
}
/** The page's one JSON-LD <script>: Organization, then Course, FAQPage and BreadcrumbList where they apply, then a
 * hub's own Organization and the page's extra nodes. */
export function pageLd({ page, crumb, shows, faq: qa = [], webPage, extra = [] }: GraphArgs): string {
  if (!on(shows, crumb)) throw new Error(`graph: ${page} does not show its breadcrumb name "${crumb}"`);
  if (webPage && !on(shows, webPage.name)) throw new Error(`graph: ${page} does not show its page name "${webPage.name}"`);
  const trail = [
    ['Home', `${SITE}/`],
    [crumb, urlOf(page)],
  ] as const;
  const wp = webPage && {
    '@type': webPage.type,
    '@id': `${urlOf(page)}#page`,
    url: urlOf(page),
    name: webPage.name,
    about: { '@id': ORG_ID },
    mainEntity: { '@id': ORG_ID },
  };
  const graph = [organisation(shows), wp, course(page, shows), faq(page, qa), breadcrumbList(trail), hub(page, shows), ...extra].filter(
    Boolean,
  );
  return ldScript({ '@context': 'https://schema.org', '@graph': graph });
}

/** The homepage's JSON-LD: Organization, WebSite and its FAQPage; no breadcrumb (structured-data.py breadcrumbs()). */
export const homeLd = (shows: Shown, qa: readonly Qa[]): string =>
  ldScript({ '@context': 'https://schema.org', '@graph': [organisation(shows), website(), faq('index', qa)].filter(Boolean) });
