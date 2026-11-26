// People gallery (Community, approved 24 Nov 2026, mockups/m18-people round 2: 4 Photo cards, the new profile panel,
// consent at cohort start and end, open views, protections). The pure part: who a viewer may see, the filters, the daily
// cap, the watermark line and the automation signals. Rule book: docs/build/PEOPLE-PROTECTION-RULES.md.
//   node --test web/src/astro/member/people-gallery.test.mjs

/** Profile opens plus link reveals per member per day (rules section 1). The server counts too (backend plan). */
export const DAY_CAP = 50;
/** A server page of cards: there is no list endpoint beyond this (rules section 1). */
export const PAGE = 24;

/** Who can see me: the three choices at cohort start, cohort end, and in My profile and privacy (rules section 7). */
export const WHO = Object.freeze([
  ['everyone', 'Everyone in the community', 'Members from every cohort, hub and hackathon can find you to ask for advice or collaborate.'],
  ['group', 'Only my group', 'Only the people in your group can see you.'],
  ['nobody', 'Nobody', 'You are not in the gallery. You can still find others.'],
]);
export const whoWord = (k) => WHO.find((w) => w[0] === k)?.[1] || 'Not asked yet';

/** The fields a member can show or hide, in the order the sheet lists them. */
export const FIELDS = Object.freeze([
  ['role', 'Role'],
  ['city', 'City'],
  ['bio', 'About me'],
  ['open', 'Open to'],
  ['cohort', 'Cohort, group and hub'],
]);

/** The rules shown to members (rules section 6), in plain words. */
export const RULES = Object.freeze([
  ['Members only', 'Only signed in community members can open this page. Nothing here is public or indexed by search engines.'],
  ['Open views', 'When you open a profile, that person sees your name and face. When someone opens yours, you see them.'],
  ['Fair use', `Up to ${DAY_CAP} profile opens and link reveals a day. Look people up to connect, not to collect.`],
  ['No copying in bulk', 'Scraping, copying profiles in bulk, saving the page, printing it, or feeding it to an AI tool or agent ends your access.'],
  ['Bots and AI agents', 'Automated browsers and AI agents are paused as soon as they are seen. A person who is paused by mistake writes to Maithili and gets back in.'],
  ['Traced', 'Every profile you open carries a faint mark with your name, member number and the time, so a leaked screenshot leads back to the account.'],
]);

/**
 * May this viewer see this profile? Only opted in profiles exist in the gallery: 'everyone', or 'group' and the viewer
 * is in that group. Anything else (no choice, 'nobody', paused, an unknown word) is never shown. The viewer's own
 * profile shows when they chose to be found and did not pause.
 */
export function visibleTo(p, me) {
  if (!p || p.paused === true) return false;
  if (me?.uid && p.uid === me.uid) return p.visibility === 'everyone' || p.visibility === 'group';
  if (p.visibility === 'everyone') return true;
  return p.visibility === 'group' && !!p.groupId && p.groupId === me?.groupId;
}

/** The viewer's own profile as others see it: their choice (my.who), their pause and the group on their profile. */
export const myCard = (vm) => ({ ...(vm?.mine || {}), uid: vm?.me?.uid, visibility: vm?.my?.who || 'nobody', paused: vm?.my?.paused === true || vm?.mine?.paused === true });

/**
 * Does opening p leave a row with the viewer's name (R4-2)? Only when p may see the viewer's own profile: a viewer who
 * is hidden, paused, or My group only while p is outside that group is counted without a name, so the open never
 * tells someone the viewer chose to stay hidden from. The rules check the same (galleryViews create).
 */
export function viewNamed(mine, p) {
  if (!mine?.uid || !p?.uid || p.uid === mine.uid) return false;
  return visibleTo({ ...mine, uid: mine.uid }, { uid: p.uid, groupId: p.groupId || '' });
}

/** A field the person chose to hide never reaches the card or the panel. */
export const shows = (p, field) => p?.fields?.[field] !== false;

const lower = (s) => String(s ?? '').toLowerCase();
/** The filters: Everyone or My group, profile type, expertise, focus area, city, and the search over the shown words. */
export function matches(p, f = {}, me = null) {
  if (f.who === 'group' && (!me?.groupId || p.groupId !== me.groupId)) return false;
  if (f.type && p.type !== f.type) return false;
  if (f.exp && !(p.exp || []).includes(f.exp)) return false;
  if (f.foc && !(p.foc || []).includes(f.foc)) return false;
  if (f.city && (!shows(p, 'city') || p.city !== f.city)) return false;
  if (!f.q) return true;
  const words = [p.name, shows(p, 'role') ? p.role : '', p.aff, shows(p, 'city') ? p.city : '', p.type, ...(p.exp || []), ...(p.foc || []), shows(p, 'bio') ? p.bio : ''];
  return lower(words.join(' ')).includes(lower(f.q).trim());
}

/** The gallery for one viewer: visible people, filtered, the viewer first, then by name. */
export function galleryOf(people, me, f = {}) {
  return (people || [])
    .filter((p) => visibleTo(p, me) && matches(p, f, me))
    .sort((a, b) => (b.uid === me?.uid) - (a.uid === me?.uid) || String(a.name).localeCompare(String(b.name)));
}

/** The one quiet line under a face (C1 Face wall): the role up to its first comma, then the city; hidden fields never. */
export function quietLine(p) {
  const role = shows(p, 'role') ? String(p.role || '').split(',')[0].trim() : '';
  const city = shows(p, 'city') ? String(p.city || '').trim() : '';
  return [role, city].filter(Boolean).join(', ');
}

/** The day key in the viewer's zone, so the cap resets at their midnight. */
export function dayKey(now = Date.now(), zone = 'Asia/Kolkata') {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(now));
  } catch {
    return new Date(now).toISOString().slice(0, 10);
  }
}

/** What is left of today's cap. */
export const leftToday = (used) => Math.max(0, DAY_CAP - (Number(used) || 0));

/** The watermark line drawn per viewer over the gallery and the profile (never stored in a profile). */
export function stampOf(me, now = Date.now(), zone = 'Asia/Kolkata') {
  let when = '';
  try {
    when = new Intl.DateTimeFormat('en-IN', { timeZone: zone, weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }).format(new Date(now)).replace(/\s?(am|pm)$/i, (m) => m.toLowerCase());
  } catch {
    when = new Date(now).toISOString().slice(0, 16).replace('T', ' ');
  }
  return [me?.name || 'A member', me?.number ? `member ${me.number}` : '', when].filter(Boolean).join(', ');
}

// ---------- automation signals (rules sections 2 and 3) ----------

/** Signals from the browser itself. Each is only a signal: never enough to block alone. */
export function envSignals(nav = {}, win = {}) {
  const out = [];
  if (nav.webdriver === true) out.push('webdriver');
  if (/HeadlessChrome|PhantomJS|Electron/i.test(String(nav.userAgent || ''))) out.push('headless');
  if (Array.isArray(nav.languages) && nav.languages.length === 0) out.push('no-languages');
  if (win.__playwright__binding__ || win.__pwInitScripts || win.callPhantom || win._phantom || win.domAutomation || win.domAutomationController) out.push('automation-global');
  return out;
}

/**
 * Signals from behaviour. opens: the times (ms) profiles and links were opened this session; inputs: how many pointer,
 * scroll and key events the page saw.
 *   fast  more than 20 opens in 2 minutes
 *   even  6 or more opens at near perfectly even gaps (spread under 40 ms)
 *   blind 5 or more opens with no input at all
 */
export function behaviourSignals(opens = [], inputs = 0) {
  const out = [];
  const t = [...opens].sort((a, b) => a - b);
  for (let i = 0; i + 20 < t.length; i++) if (t[i + 20] - t[i] <= 120000) {
    out.push('fast');
    break;
  }
  if (t.length >= 6) {
    const gaps = t.slice(-6).slice(1).map((x, i) => x - t.slice(-6)[i]);
    if (Math.max(...gaps) - Math.min(...gaps) < 40) out.push('even');
  }
  if (t.length >= 5 && !inputs) out.push('blind');
  return out;
}

/**
 * The state the page is in (rules section 3).
 *   paused  the soft check failed, or behaviour came together with a browser signal, or two behaviours at once
 *   check   two or more signals of any kind in one session (a calm "quick check" card)
 *   normal  otherwise (one signal alone is only logged)
 * passed: the person passed the soft check, so browser signals alone no longer ask again.
 */
export function guardState({ env = [], behaviour = [], failed = false, passed = false } = {}) {
  if (failed) return 'paused';
  if (behaviour.length && env.length) return 'paused';
  if (behaviour.length >= 2) return 'paused';
  if (!passed && env.length + behaviour.length >= 2) return 'check';
  if (passed && behaviour.length) return 'paused';
  return 'normal';
}

/** Plain words for the paused screen: what the page saw, without naming the detection. */
export function pausedWhy(env = [], behaviour = []) {
  const said = [];
  if (behaviour.includes('fast')) said.push('opened profiles faster than a person reads');
  if (behaviour.includes('even')) said.push('at exactly even gaps');
  if (behaviour.includes('blind')) said.push('with no pointer movement, scrolling or key presses');
  if (!said.length && env.length) said.push('ran in a way automated browsers and AI agents do');
  return `This browser ${said.join(', ')}.`;
}

/** The link a person shares, as a safe https address (http and bare hosts become https; anything else is dropped). */
export function safeLink(link) {
  const s = String(link ?? '').trim();
  if (!s || s.length > 200 || /[\s"'<>\\]/.test(s)) return '';
  const withProto = /^https?:\/\//i.test(s) ? s.replace(/^http:/i, 'https:') : /^[a-z0-9.-]+\.[a-z]{2,}(\/.*)?$/i.test(s) ? `https://${s}` : '';
  try {
    const u = new URL(withProto);
    return u.protocol === 'https:' && !u.username && !u.password ? u.href : '';
  } catch {
    return '';
  }
}
/** What the button calls the link. */
export const linkKind = (l) => (/linkedin\./i.test(l) ? 'LinkedIn' : /github\./i.test(l) ? 'GitHub' : /(^|\/\/|\.)x\.com|twitter\./i.test(l) ? 'X' : 'their link');
/** The link without https:// and a trailing slash, for reading. */
export const linkText = (l) => String(l || '').replace(/^https?:\/\//i, '').replace(/\/$/, '');

/** The consent card: which moment to ask, if any. A choice already given for this cohort and moment is not asked again. */
export function consentDue({ cohortId = '', starts = null, ended = false, given = [] } = {}) {
  if (!cohortId) return null;
  const has = (m) => (given || []).some((g) => g.cohortId === cohortId && g.moment === m);
  if (ended) return has('end') ? null : 'end';
  if (starts != null && !has('start')) return 'start';
  return null;
}

/** Track colours from the website (AGENT-GUIDE rule 12): Technical wine, Governance teal. */
export const trackHue = (t) => (/govern/i.test(String(t)) ? 'teal' : /technical/i.test(String(t)) ? 'brand' : 'grey');

/**
 * The state the page shows. The live page runs the guard above. The sample (?mock=1) never runs it, so it never asks
 * "are you a person" or pauses; only an explicit &sim=check|paused|normal shows a state for review.
 */
export function pageState({ mock = false, sim = null, paused = false, env = [], behaviour = [], failed = false, passed = false } = {}) {
  if (sim === 'paused' || paused) return 'paused';
  if (sim === 'check') return passed ? 'normal' : 'check';
  if (sim === 'normal' || mock) return 'normal';
  return guardState({ env, behaviour, failed, passed });
}
