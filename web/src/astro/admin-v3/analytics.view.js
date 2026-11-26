// The new Admin (v3), Website analytics, in the Apple look (owner approved 18 Nov 2026, mockups/admin-desk/apple-analytics,
// with the fixes of mockups/admin-desk/REVIEW-APPLE.md). Pure: the model and the markup. Every value goes through esc()
// (src/static/esc.js, passed in with useEscape). The browser part is analytics.client.js; the files are analytics.csv.js.
//
// Where the numbers come from (read only, admins only, firestore.rules match /analyticsDaily):
//   analyticsDaily/{YYYY-MM-DD}, one counter document per India day, written by the ingestHits function
//   (firebase/functions/src/analytics.js) from the website's minute batches (aisafetyindia-v23 server/hits.js, since
//   website 1.4, 20 Oct 2026). Nothing earlier exists, there is no monthly or yearly roll-up, and nothing deletes the
//   days. So every period here is added up in the browser from the day documents (firebase-admin-db.js loadAnalytics).
//
// Applications sent (the last step of the path) are a Firestore count of the applications collection by submittedAt
// (getCountFromServer in analytics.client.js): a number only, no application is ever read.
//
// The page, as drawn (desktop only), to MINIMALISM-GUIDE.md (19 Nov 2026). It answers one question: are people
// finding the website, and do they go on to apply?
//   the toolbar: the periods (14 days, 3 months, 1 year, All years, Custom) as one glass group that scrolls sideways
//   when the window is narrow, and one quiet More menu (Compare, and the three Export CSV files). A period that is
//   not ready is grey (#6E6E73) and its title says the day it opens.
//   one big number (visitors in the period), one quiet line under it, one smooth line (by day, week or month), the
//   path to applying (three numbers in one row, the share that moved on beside a quiet arrow), two ranked lists
//   (pages, where people came from: four rows, then Show all), phone or computer as one quiet split bar, and one
//   short line on how a visitor is counted.
// No colour but crimson, and crimson only on today's point of the line. No legend: the dashed line is named on the chart.
//
// Hooks analytics.client.js wires to:
//   #ax-an-bar [data-period]   a period (custom opens #ax-an-cpop: #ax-an-from, #ax-an-to, [data-custom-apply])
//   [data-more]                the More menu (#ax-an-menu): [data-compare] the dashed period before,
//                              [data-file="view|months|pages"] one file
//   [data-all="pages|refs"]    Show all, or Show fewer, in a list
//   .ax-an-chart svg (focusable: arrow keys), .ax-an-tip, .ax-an-gd    pointing at the line    [data-retry]   Try again

import { addDays, keyMs, pageName } from '../admin-v2/analytics.view.js';
import { dateHtml } from '../ui/datepick.js';

let esc = null;
export function useEscape(fn) {
  if (typeof fn !== 'function' || fn(`<"&'>`) !== '&lt;&quot;&amp;&#39;&gt;') throw new TypeError('useEscape needs esc() from src/static/esc.js');
  esc = fn;
}
const need = () => {
  if (!esc) throw new Error('admin-v3/analytics.view.js: call useEscape(esc) first');
};

/** the earliest day ever asked for: counting began with website 1.4 on 20 Oct 2026, so nothing before this exists */
export const FLOOR = '2026-01-01';

// ---------- days, weeks and months, as India day keys (YYYY-MM-DD) ----------
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTH = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const parts = (k) => k.split('-').map(Number);
const wdOf = (k) => {
  const [y, m, d] = parts(k);
  return WD[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
};
const dm = (k) => `${parts(k)[2]} ${MON[parts(k)[1] - 1]}`;
/** 'Thu 5 Nov 2026' */
export const dayText = (k) => `${wdOf(k)} ${dm(k)} ${parts(k)[0]}`;
export const monthKey = (k) => k.slice(0, 7);
export function addMonths(mk, n) {
  const [y, m] = mk.split('-').map(Number);
  const t = y * 12 + (m - 1) + n;
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`;
}
const monthEnd = (mk) => addDays(`${addMonths(mk, 1)}-01`, -1);
export const monthText = (mk) => `${MONTH[Number(mk.slice(5, 7)) - 1]} ${mk.slice(0, 4)}`;
const minK = (a, b) => (a < b ? a : b);
const fmtN = (n) => Math.round(n || 0).toLocaleString('en-IN');

// ---------- the stored days ----------
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const num = (v) => (Number.isFinite(+v) && +v > 0 ? Math.floor(+v) : 0);

/** The day documents as a store: { days: Map(key -> { v, pv, ap, lc, doc }), first, last }. Only days with a count. */
export function storeOf(docs) {
  const days = new Map();
  for (const d of docs || []) {
    if (!isObj(d)) continue;
    const k = String(d.id || d.date || '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(k)) continue;
    const p = isObj(d.byPath) ? d.byPath : {};
    const x = { v: num(d.arrivals), pv: num(d.views), ap: num(p['/apply']) + num(p['/apply.html']), lc: num(d.lumaClicks), doc: d };
    if (x.v || x.pv || x.lc) days.set(k, x);
  }
  const keys = [...days.keys()].sort();
  return { days, first: keys[0] || null, last: keys[keys.length - 1] || null };
}

/** the counts from day a to day b, both kept: { v visitors, pv page views, ap Apply page opens, lc Luma clicks, n days counted } */
export function sumOf(S, a, b) {
  const t = { v: 0, pv: 0, ap: 0, lc: 0, n: 0 };
  for (const [k, x] of S.days) {
    if (k < a || k > b) continue;
    t.v += x.v;
    t.pv += x.pv;
    t.ap += x.ap;
    t.lc += x.lc;
    t.n += 1;
  }
  return t;
}
/** one of the day maps (byPath, byRef, byCampaign, byDevice, byLuma) added up from day a to day b */
export function mapOf(S, a, b, field) {
  const o = {};
  for (const [k, x] of S.days) {
    if (k < a || k > b || !isObj(x.doc[field])) continue;
    for (const [key, n] of Object.entries(x.doc[field])) o[key] = (o[key] || 0) + num(n);
  }
  return o;
}

// ---------- the periods ----------
export const PERIODS = [
  { key: 'd14', label: '14 days', inWords: 'these 14 days' },
  { key: 'm3', label: '3 months', inWords: 'these 3 months' },
  { key: 'y1', label: '1 year', inWords: 'this year' },
  { key: 'all', label: 'All years', inWords: 'since the start' },
  { key: 'custom', label: 'Custom', inWords: 'these dates' },
];
export const periodOf = (key) => PERIODS.find((p) => p.key === key) || PERIODS[0];
const daysBetween = (a, b) => Math.round((keyMs(b) - keyMs(a)) / 864e5) + 1;

/** Which periods the stored days support. 1 year opens once the days reach further back than 3 months; All years once
 *  they reach back a whole year; Custom once anything is counted. Until then each says why in its title (whyOff). */
export function readyOf(S, today) {
  const f = S.first;
  return { d14: true, m3: true, y1: !!f && f <= addDays(today, -91), all: !!f && f <= addDays(today, -365), custom: !!f };
}
/** Why a period is off, one short line each for the button's title ('' when it is open): the day it opens by itself. */
export function whyOff(S, today) {
  const r = readyOf(S, today);
  const none = 'Nothing has been counted yet';
  if (!S.first) return { y1: none, all: none, custom: none };
  return {
    y1: r.y1 ? '' : `Opens on ${dayText(addDays(S.first, 91))}, when the counts go back more than 3 months`,
    all: r.all ? '' : `Opens on ${dayText(addDays(S.first, 365))}, when the counts go back a year`,
    custom: '',
  };
}

/** Custom dates: null when fine, or the one sentence that says what is wrong. first: the first counted day. */
export function customError(from, to, first, today) {
  const ok = (k) => /^\d{4}-\d{2}-\d{2}$/.test(String(k || ''));
  if (!ok(from) || !ok(to)) return 'Choose both dates.';
  if (to < from) return 'The end date is before the start date.';
  if (!first) return 'Nothing has been counted yet.';
  if (from < first || to > today) return `Choose dates from ${dayText(first)} to today.`;
  return null;
}

/** months from a to b as points, each cut to [a, b] */
function monthBins(a, b, axOf) {
  const out = [];
  const last = monthKey(b);
  const n = (Number(last.slice(0, 4)) - Number(a.slice(0, 4))) * 12 + Number(last.slice(5, 7)) - Number(a.slice(5, 7)) + 1;
  for (let i = 0; i < n; i++) {
    const mk = addMonths(monthKey(a), i);
    out.push({ start: i === 0 ? a : `${mk}-01`, end: minK(monthEnd(mk), b), full: monthText(mk), ax: axOf(mk, i, n) });
  }
  return out;
}
const yearAx = (mk, i, n) => (Number(mk.slice(5)) === 1 || i === 0 ? mk.slice(0, 4) : n <= 24 && Number(mk.slice(5)) === 7 ? 'Jul' : '');

/** the points of a period: [{ start, end, full, ax }] from oldest to newest. custom: { from, to } */
export function binsOf(key, today, first, custom) {
  const out = [];
  if (key === 'd14') {
    for (let i = 0; i < 14; i++) {
      const k = addDays(today, i - 13);
      out.push({ start: k, end: k, full: i === 13 ? `Today, ${dayText(k)}` : dayText(k), ax: i === 13 ? 'Today' : i % 3 === 0 ? `${wdOf(k)} ${parts(k)[2]}` : '' });
    }
    return out;
  }
  if (key === 'm3') {
    for (let i = 0; i < 13; i++) {
      const s = addDays(today, -90 + 7 * i);
      out.push({ start: s, end: addDays(s, 6), full: `Week of ${dm(s)} ${parts(s)[0]}`, ax: i % 3 === 0 ? dm(s) : '' });
    }
    return out;
  }
  if (key === 'y1') return monthBins(`${addMonths(monthKey(today), -11)}-01`, today, (mk, i) => (i % 2 === 0 ? MON[Number(mk.slice(5)) - 1] : ''));
  if (key === 'all') return monthBins(`${monthKey(first || today)}-01`, today, yearAx);
  // custom: by day up to 45 days, by week up to about a year, then by month
  const { from: a, to: b } = custom;
  const n = daysBetween(a, b);
  if (n > 400) return monthBins(a, b, yearAx);
  const step = n <= 45 ? 1 : 7;
  const count = Math.ceil(n / step);
  const every = Math.max(1, Math.ceil(count / 7));
  for (let i = 0; i < count; i++) {
    const s = addDays(a, i * step);
    const e = minK(addDays(s, step - 1), b);
    out.push({ start: s, end: e, full: step === 1 ? (s === today ? `Today, ${dayText(s)}` : dayText(s)) : `Week of ${dm(s)} ${parts(s)[0]}`, ax: i % every === 0 ? dm(s) : '' });
  }
  return out;
}
/** Day, Week or Month: what one point of the line is */
export const unitOf = (bins) => (!bins.length ? 'Day' : bins[0].full.startsWith('Week') ? 'Week' : /^[A-Z][a-z]+ \d{4}$/.test(bins[0].full) ? 'Month' : 'Day');

/** the same points one period earlier (for Compare); null for All years */
function prevBins(key, bins, today, n) {
  if (key === 'all') return null;
  if (key === 'y1')
    return bins.map((b) => {
      const mk = addMonths(monthKey(b.start), -12);
      const end = b.end === today ? minK(`${mk}-${today.slice(8)}`, monthEnd(mk)) : monthEnd(mk);
      return { start: `${mk}-01`, end };
    });
  const L = key === 'd14' ? 14 : key === 'm3' ? 91 : n;
  return bins.map((b) => ({ start: addDays(b.start, -L), end: addDays(b.end, -L) }));
}

// 'Up 36%' this week on the week before; 'The same' this week as the week before
const change = (a, b, pre, than) => {
  const p = Math.round(((a - b) / b) * 100);
  if (!p) return { tone: 'flat', strong: 'The same', rest: `${pre} as ${than}` };
  return { tone: p > 0 ? 'up' : 'down', strong: `${p > 0 ? 'Up' : 'Down'} ${Math.abs(p)}%`, rest: `${pre} on ${than}` };
};

/** the sample's applications sent from day a to day b (sent: Map(day -> count)); the live page asks Firestore for a count */
export const sentOf = (sent, a, b) => {
  if (!sent) return null;
  let t = 0;
  for (const [k, n] of sent) if (k >= a && k <= b) t += n;
  return t;
};
/** the share that moved on, in words: '43%' (whole numbers; under 10 with one decimal) */
export const shareText = (a, b) => {
  if (!b || a == null) return '';
  const p = (a / b) * 100;
  return `${p >= 10 ? Math.round(p) : Math.round(p * 10) / 10}%`;
};

/**
 * The view model. S: storeOf(...); key: a period; today: the India day key; compare: the dashed line asked for;
 * custom: { from, to } for Custom; sentCount: applications sent from start to end, a number, undefined while it is
 * being counted, or null when it could not be counted. open: { pages, refs }, the lists shown in full.
 * A period that is not ready falls back to 14 days. Points before the first counted day are left out, never shown as 0.
 */
export function build(S, { key = 'd14', today, compare = false, mock = false, custom = null, sentCount, open = null } = {}) {
  const ready = readyOf(S, today);
  if (key === 'custom' && customError(custom?.from, custom?.to, S.first, today)) key = 'd14';
  if (!ready[key]) key = 'd14';
  const P = periodOf(key);
  const all = binsOf(key, today, S.first, custom);
  const bins = S.first ? all.filter((b) => b.end >= S.first) : all;
  const clipped = bins.length < all.length;
  const unit = unitOf(bins);
  const pts = bins.map((b) => ({ ...b, ...sumOf(S, b.start, b.end) }));
  const start = bins[0]?.start || today;
  const end = key === 'custom' ? custom.to : today;
  const n = daysBetween(start, end);
  const tot = sumOf(S, start, end);
  const pb = prevBins(key, bins, today, n);
  const canCompare = !!(pb && !clipped && S.first && S.first <= pb[0].start);
  const prev = canCompare ? pb.map((b) => sumOf(S, b.start, b.end).v) : null;
  const prevWords = { d14: 'the 14 days before', m3: 'the 3 months before', y1: 'the year before', custom: `the ${n} days before` }[key] || '';

  // the change beside the big number
  let ch = null;
  if (S.first) {
    if (key === 'd14' && S.first <= addDays(today, -13)) {
      const a = sumOf(S, addDays(today, -6), today).v;
      const b = sumOf(S, addDays(today, -13), addDays(today, -7)).v;
      if (b) ch = change(a, b, ' this week', 'the week before');
    } else if (key !== 'd14' && key !== 'all' && canCompare) {
      const b = prev.reduce((t, x) => t + x, 0);
      if (b) ch = change(tot.v, b, '', prevWords);
    } else if (key === 'all') {
      const y = today.slice(0, 4);
      const ly = String(Number(y) - 1);
      if (S.first <= `${ly}-12-31`) {
        const a = sumOf(S, `${y}-01-01`, today).v;
        const b = sumOf(S, `${ly}-01-01`, `${ly}-12-31`).v;
        ch = { tone: 'plain', strong: `${y} so far: ${fmtN(a)}`, rest: `, against ${fmtN(b)} in ${S.first > `${ly}-01-01` ? `${ly} from ${dm(S.first)}` : `all of ${ly}`}` };
      }
    }
  }
  if (!ch) ch = { tone: 'plain', strong: '', rest: S.first ? `Counting began on ${dayText(S.first)}` : 'Nothing counted yet' };

  const u = unit.toLowerCase();
  let kick;
  if (clipped) kick = `Visitors each ${u}, since counting began on ${dayText(S.first)}`;
  else if (key === 'd14') kick = `Visitors each day, ${wdOf(start)} ${dm(start)} to today`;
  else if (key === 'm3') kick = `Visitors each week, from ${dm(start)} ${parts(start)[0]} to today`;
  else if (key === 'y1') kick = `Visitors each month, ${monthText(monthKey(start))} to ${monthText(monthKey(today))}`;
  else if (key === 'all') kick = `Visitors each month, since the start in ${monthText(monthKey(start))}`;
  else kick = `Visitors each ${u}, ${dm(start)} ${parts(start)[0]} to ${end === today ? 'today' : `${dm(end)} ${parts(end)[0]}`}`;

  // the path, the two lists and the devices, over the whole period shown
  const sentN = Number.isFinite(sentCount) ? sentCount : sentCount === undefined ? undefined : null;
  const path = { visited: tot.v, opened: tot.ap, sent: sentN, toApply: shareText(tot.ap, tot.v), toSend: Number.isFinite(sentN) ? shareText(sentN, tot.ap) : '' };
  const pages = ranked(mapOf(S, start, end, 'byPath'), pageLabel);
  const refs = ranked(mapOf(S, start, end, 'byRef'), siteLabel);
  // the one quiet line under the big number: what the line shows, then the change (said once: a cut period already
  // says when counting began)
  const line = `${kick}.${ch.strong ? ` ${ch.strong}${ch.rest}.` : clipped ? '' : ` ${ch.rest}.`}`;
  const dv = mapOf(S, start, end, 'byDevice');
  const ph = dv.phone || 0;
  const pc = (dv.desktop || 0) + (dv.tablet || 0);
  const devices = ph + pc ? { phone: Math.round((ph / (ph + pc)) * 100), computer: 100 - Math.round((ph / (ph + pc)) * 100) } : null;

  return {
    state: S.first ? 'normal' : 'empty',
    key,
    period: P,
    unit,
    today,
    end,
    custom: key === 'custom' ? custom : null,
    mock,
    ready,
    why: whyOff(S, today),
    first: S.first,
    start,
    clipped,
    pts,
    total: tot.v,
    change: ch,
    kick,
    line,
    open: { pages: !!open?.pages, refs: !!open?.refs },
    canCompare,
    compare: canCompare && compare,
    prev: canCompare && compare ? prev : null,
    prevWords,
    path,
    pages,
    refs,
    devices,
  };
}

// ---------- names for pages and sites ----------
const SITES = { '(direct)': 'Typed the address, or unknown', '(other)': 'Other sites', 'linkedin.com': 'LinkedIn', 'lnkd.in': 'LinkedIn', 'google.com': 'Google', 'google.co.in': 'Google', 'bing.com': 'Bing', 'duckduckgo.com': 'DuckDuckGo', 'luma.com': 'Luma', 'lu.ma': 'Luma', 'instagram.com': 'Instagram', 'l.instagram.com': 'Instagram', 'x.com': 'X', 't.co': 'X', 'twitter.com': 'X', 'facebook.com': 'Facebook', 'm.facebook.com': 'Facebook', 'l.facebook.com': 'Facebook', 'github.com': 'GitHub', 'reddit.com': 'Reddit', 'youtube.com': 'YouTube', 'substack.com': 'Substack', 'whatsapp.com': 'WhatsApp', 'chatgpt.com': 'ChatGPT' };
export const siteLabel = (h) => SITES[h] || h;
export const pageLabel = (p) => (p === '(other)' ? 'Other pages' : pageName(p) || p);
/** [[label, count]] biggest first, the same label added together (x.com and t.co are both X) */
export function ranked(map, label, top) {
  const by = new Map();
  for (const [k, n] of Object.entries(map)) if (n > 0) by.set(label(k), (by.get(label(k)) || 0) + n);
  const rows = [...by.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
  return top ? rows.slice(0, top) : rows;
}

// ---------- the sample (?mock=1): one steady made up number per day, the same on every draw ----------
const split = (total, shares) => {
  let left = total;
  const o = {};
  shares.forEach(([k, s], i) => {
    const v = i === shares.length - 1 ? left : Math.min(left, Math.round(total * s));
    left -= v;
    if (v > 0) o[k] = v;
  });
  return o;
};
/** day documents shaped like analyticsDaily, from first to today; today is counted up to `dayPart` (0 to 1) */
export function mockDocs(today, first, dayPart = 0.65) {
  let seed = 11;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const BUMPS = [['2025-09-12', 2.4], ['2026-03-02', 1.9], ['2026-09-01', 2.6], ['2026-10-20', 2.1], ['2026-11-17', 1.8]];
  const out = [];
  for (let k = first; k <= today; k = addDays(k, 1)) {
    const t = (keyMs(k) - keyMs('2025-04-01')) / 864e5;
    const we = ['Sat', 'Sun'].includes(wdOf(k));
    let v = (14 + t * 0.12) * (we ? 0.7 : 1) * (0.8 + rnd() * 0.4);
    for (const [d, lift] of BUMPS) {
      const gap = (keyMs(k) - keyMs(d)) / 864e5;
      if (gap >= 0 && gap < 5) v *= 1 + (lift - 1) * 0.5 ** gap;
    }
    if (k === today) v *= dayPart;
    v = Math.max(1, Math.round(v));
    const pv = Math.round(v * (2.2 + rnd() * 0.4));
    const ap = Math.round(pv * 0.16);
    const ev = Math.round(pv * 0.09);
    const lc = Math.round(ev * 0.3);
    const rest = pv - ap - ev;
    out.push({
      id: k,
      date: k,
      views: pv,
      arrivals: v,
      lumaClicks: lc,
      byPath: { ...split(rest, [['/', 0.42], ['/technical-ai-safety', 0.16], ['/ai-governance', 0.12], ['/about', 0.09], ['/programs', 0.08], ['/career-advising', 0.05], ['/hubs', 0.04], ['/events/cohort-3-info-session', 0.04]]), '/apply': ap, '/events': ev },
      byRef: split(v, [['(direct)', 0.33], ['linkedin.com', 0.25], ['google.com', 0.18], ['luma.com', 0.1], ['instagram.com', 0.06], ['x.com', 0.03], ['t.co', 0.02], ['github.com', 0.03]]),
      byCampaign: split(Math.round(v * 0.2), [['cohort3-launch', 0.6], ['newsletter-nov', 0.4]]),
      byDevice: split(v, [['phone', 0.68], ['desktop', 0.29], ['tablet', 0.03]]),
      byLuma: split(lc, [['cohort-3-info-session', 0.5], ['bengaluru-meetup', 0.3], ['delhi-reading-group', 0.2]]),
    });
  }
  return out;
}

/** the sample's applications sent: about one in seven Apply page opens, by day */
export function mockSent(docs) {
  const m = new Map();
  for (const d of docs) {
    const n = Math.round((num(d.byPath?.['/apply']) * (Number(d.id.slice(8)) % 3 === 0 ? 0.18 : 0.12)));
    if (n) m.set(d.id, n);
  }
  return m;
}
// ---------- markup ----------
const W = 824;
const H = 170;
const TOP = 12;
function smooth(vals, x, y) {
  let d = `M${x(0).toFixed(1)} ${y(vals[0]).toFixed(1)}`;
  for (let i = 1; i < vals.length; i++) {
    const m = (x(i - 1) + x(i)) / 2;
    d += ` C${m.toFixed(1)} ${y(vals[i - 1]).toFixed(1)} ${m.toFixed(1)} ${y(vals[i]).toFixed(1)} ${x(i).toFixed(1)} ${y(vals[i]).toFixed(1)}`;
  }
  return d;
}
/** the chart's x and y for a view model (the client uses the same to point at the line) */
export function geometry(vm) {
  const n = vm.pts.length;
  const vals = vm.pts.map((p) => p.v);
  const max = Math.max(...vals, ...(vm.prev || [0])) * 1.08 || 1;
  const x = (i) => (n === 1 ? W / 2 : (i / (n - 1)) * W);
  const y = (v) => TOP + (1 - v / max) * (H - TOP);
  return { n, max, x, y, W, H };
}
export function chartSvg(vm) {
  need();
  const g = geometry(vm);
  const vals = vm.pts.map((p) => p.v);
  if (!g.n) return '';
  const line = smooth(vals, g.x, g.y);
  const lo = vals.indexOf(Math.min(...vals));
  const hi = vals.lastIndexOf(Math.max(...vals));
  const say = `${vm.kick}. The low was ${fmtN(vals[lo])}, ${vm.pts[lo].full}, and the high ${fmtN(vals[hi])}, ${vm.pts[hi].full}.`;
  const mid = g.y(g.max / 2.16).toFixed(1);
  const pv = vm.prev ? `<path class="ax-an-pv" d="${smooth(vm.prev, g.x, g.y)}"/>` : '';
  const now = vm.end === vm.today ? ' now' : ''; // crimson only when the last point is today
  return `<svg viewBox="0 0 ${W} ${H}" role="img" tabindex="0" aria-label="${esc(`${say}${vm.prev ? ` The dashed line is ${vm.prevWords}.` : ''} Use the arrow keys to read each point.`)}"><line class="ax-an-gr" x1="0" x2="${W}" y1="${mid}" y2="${mid}"/><line class="ax-an-gr" x1="0" x2="${W}" y1="${H}" y2="${H}"/>${pv}<line class="ax-an-gd" x1="0" x2="0" y1="0" y2="${H}" opacity="0"/><path class="ax-an-ar" d="${line} L${g.x(g.n - 1).toFixed(1)} ${H} L${g.x(0).toFixed(1)} ${H} Z"/><path class="ax-an-ln" d="${line}"/><circle class="ax-an-pt${now}" cx="${g.x(g.n - 1).toFixed(1)}" cy="${g.y(vals[g.n - 1]).toFixed(1)}" r="5"/></svg>`;
}
/** Compare has no legend: the dashed line carries its own name, at its left end, on the side away from the solid line */
const prevLabel = (vm) => {
  if (!vm.prev) return '';
  const g = geometry(vm);
  const y = g.y(vm.prev[0]);
  const up = vm.prev[0] >= vm.pts[0].v && y > 22;
  const words = vm.prevWords.charAt(0).toUpperCase() + vm.prevWords.slice(1);
  return `<span class="ax-an-pvl${up ? ' up' : ''}" aria-hidden="true" style="top:${esc(((y / H) * 100).toFixed(1))}%">${esc(words)}</span>`;
};
const axis = (vm) => {
  const n = vm.pts.length;
  const pad = n > 1 ? (W / (n - 1) / 2 / W) * 100 : 0;
  return `<div class="ax-an-axis" aria-hidden="true" style="grid-template-columns:repeat(${esc(n)},1fr);margin-left:-${esc(pad.toFixed(2))}%;margin-right:-${esc(pad.toFixed(2))}%">${axisLabels(vm.pts).map((l) => `<span${l.alt ? ' class="alt"' : ''}>${esc(l.text)}</span>`).join('')}</div>`;
};
/** The axis words, evenly spaced (audit 25 Nov): a label closer to the next than half the usual step (as "Tue 17"
 *  one day before "Today") is dropped, and every second label from the end is marked alt (when there are more than three), so a narrow chart keeps half. */
export function axisLabels(pts) {
  const at = pts.map((p, i) => (p.ax ? i : -1)).filter((i) => i >= 0);
  const step = at.length > 1 ? at[1] - at[0] : 1;
  const keep = at.filter((i, k) => k === at.length - 1 || at[k + 1] - i >= step / 2 + 0.5);
  return pts.map((p, i) => {
    const k = keep.indexOf(i);
    return { text: k >= 0 ? p.ax : '', alt: keep.length > 3 && k >= 0 && (keep.length - 1 - k) % 2 === 1 };
  });
}
/** rows of a list before Show all */
export const SHOWN = 4;
const list = (id, title, rows, what, open) => {
  const max = rows.length ? rows[0][1] : 1;
  const body = rows.length
    ? (open ? rows : rows.slice(0, SHOWN)).map(([n, c]) => `<li class="ax-an-rk"><span class="ax-an-nm" title="${esc(n)}">${esc(n)}</span><u aria-hidden="true"><i style="width:${esc(Math.max(2, Math.round((c / max) * 100)))}%"></i></u><span class="ax-an-n">${esc(fmtN(c))}</span></li>`).join('')
    : `<li class="ax-an-rk none">${esc(`No ${what} counted in this period.`)}</li>`;
  const all = rows.length > SHOWN ? `<li class="ax-an-all"><button type="button" data-all="${esc(id)}" aria-expanded="${!!open}">${esc(open ? 'Show fewer' : `Show all ${rows.length}`)}</button></li>` : '';
  return `<div><h2 class="ax-gh">${esc(title)}</h2><ul class="ax-group ax-an-list">${body}${all}</ul></div>`;
};
const H1 = '<h1 class="vh" id="ax-an-h" tabindex="-1">Website analytics</h1>';
const ARROW = '<svg viewBox="0 0 8 12" aria-hidden="true" focusable="false"><path d="M1.5 1.5 6 6l-4.5 4.5"/></svg>';
/** the one footnote: how a visitor is counted. (Sample numbers is said once, in the toolbar.) */
const NOTE = '<p class="ax-an-note">A visitor is one arrival from another site or a typed address. No cookies, India time.</p><p class="ax-an-saved" id="ax-an-saved" role="status"></p>';

export function renderPage(vm) {
  need();
  if (vm.state === 'empty')
    return `<div class="ax-inner ax-an">${H1}<div class="ax-group ax-empty"><p><b>No visits have been counted yet.</b> The website sends its counts once a minute; the first ones show here the day they arrive.</p></div></div>`;
  const big = `<div class="ax-an-big">${esc(fmtN(vm.total))}</div><p class="ax-an-line">${esc(vm.line)}</p>`;
  const pa = vm.path;
  const step = (n, words) => `<div><b>${esc(n === undefined ? 'Counting' : n === null ? 'Not known' : fmtN(n))}</b><span>${esc(words)}</span></div>`;
  const share = (t, what) => `<i>${t ? `<span class="vh">${esc(`${t} ${what}`)}</span><span aria-hidden="true">${esc(t)}</span>` : ''}${ARROW}</i>`;
  const path = `<h2 class="ax-gh${pa.visited === vm.total ? ' ax-an-same' : ''}">${esc(`The path to applying, ${vm.period.inWords}`)}</h2><div class="ax-an-path">${step(pa.visited, 'visited the website')}${share(pa.toApply, 'went on to open the Apply page')}${step(pa.opened, 'opened the Apply page')}${share(pa.toSend, 'went on to send an application')}${step(pa.sent, 'sent an application')}</div>`;
  const two = `<div class="ax-an-two">${list('pages', 'Most read pages', vm.pages, 'pages', vm.open?.pages)}${list('refs', 'Where people came from', vm.refs, 'visitors', vm.open?.refs)}</div>`;
  const dev = vm.devices ? `<p class="ax-an-dev"><span>${esc(`On a phone ${vm.devices.phone}%`)}</span><u aria-hidden="true"><i style="width:${esc(vm.devices.phone)}%"></i></u><span>${esc(`${vm.devices.computer}% on a computer or tablet`)}</span></p>` : '';
  return `<div class="ax-inner ax-an">${H1}${big}<div class="ax-an-chart"><div class="ax-an-plot">${chartSvg(vm)}${prevLabel(vm)}</div><div class="ax-an-tip" aria-hidden="true" hidden></div><p class="vh" id="ax-an-read" aria-live="polite"></p>${axis(vm)}</div>${path}${two}${dev}${NOTE}</div>`;
}

export function renderLoading() {
  return `<div class="ax-inner ax-an" aria-busy="true">${H1}<p class="ax-group ax-empty" role="status">Loading the counts</p></div>`;
}
/** an operator with the Analytics power, or anyone else who is not an admin: the counts are admins only */
export function renderAdminsOnly() {
  return `<div class="ax-inner ax-an">${H1}<p class="ax-group ax-empty">Website analytics is for admins. Ask an admin if you need these numbers.</p></div>`;
}
export function renderError(code) {
  need();
  const msg = code === 'permission-denied' ? 'Website analytics is for admins. Ask an admin for access.' : 'Check your connection and try again.';
  return `<div class="ax-inner ax-an">${H1}<div class="ax-group ax-empty" role="alert"><p><b>Website analytics could not load.</b> ${esc(msg)}</p>${code === 'permission-denied' ? '' : '<button type="button" class="p-button ax-an-btn" data-retry>Try again</button>'}</div></div>`;
}

/** The toolbar: the periods as one glass group, and one quiet More menu holding Compare and the three Export CSV
 *  files. vm may be null while loading. */
export function barHtml(vm) {
  need();
  const ok = !!vm && vm.state === 'normal';
  const per = PERIODS.map((p) => {
    const on = vm ? vm.key === p.key : p.key === 'd14';
    const can = vm ? vm.ready[p.key] : p.key === 'd14';
    // a period the counts cannot fill yet is not shown at all (audit 25 Nov: a greyed pill with no visible reason); it
    // appears by itself on the day the stored days reach back far enough (vm.why says when)
    if (vm && !can) return '';
    const why = can ? '' : ` disabled aria-disabled="true" title="${esc(vm ? vm.why[p.key] || 'Not ready yet' : 'Loading the counts')}"`;
    const pop = p.key === 'custom' ? ' aria-haspopup="dialog" aria-expanded="false" aria-controls="ax-an-cpop"' : '';
    return `<button type="button" class="p-toolbar-btn p-toolbar-text-btn" data-period="${esc(p.key)}" aria-pressed="${on}"${pop}${why}>${esc(p.label)}</button>`;
  }).join('');
  const off = ' disabled aria-disabled="true"';
  const canCmp = ok && vm.canCompare;
  const cmpSay = !ok ? 'Nothing to compare yet' : vm.canCompare ? `With ${vm.prevWords}` : vm.key === 'all' ? 'All years has no period before it' : 'There is no earlier period yet';
  const cmp = `<button type="button" role="menuitemcheckbox" data-compare aria-checked="${!!vm?.compare}"${canCmp ? '' : off}><b>Compare</b><i>${esc(cmpSay)}</i></button>`;
  const first = vm?.first ? monthText(monthKey(vm.first)) : '';
  const files = [
    ['view', 'What is on screen', vm?.prev ? 'The chart, with the period before' : 'The chart, as a spreadsheet file'],
    ['months', 'Every month since the start', first ? `${first} to today` : 'Nothing counted yet'],
    ['pages', 'Pages and sources', 'Every page and source in this period'],
  ]
    .map(([k, t, s]) => `<button type="button" role="menuitem" data-file="${esc(k)}"${ok ? '' : off}><b>${esc(t)}</b><i>${esc(s)}</i></button>`)
    .join('');
  const more = `<div class="ax-an-more"><div class="p-toolbar-group"><button type="button" class="p-toolbar-btn p-toolbar-text-btn" data-more aria-haspopup="menu" aria-expanded="false" aria-controls="ax-an-menu"${ok ? '' : `${off} title="${esc(vm ? 'Nothing has been counted yet' : 'Loading the counts')}"`}>More</button></div><div class="ax-an-menu" id="ax-an-menu" role="menu" aria-label="More" hidden>${cmp}<div role="group" aria-label="Export CSV"><span class="ax-an-mh" aria-hidden="true">Export CSV</span>${files}</div></div></div>`;
  const c = vm?.custom || {};
  const lim = vm?.first ? { min: vm.first, max: vm.today, today: vm.today } : {};
  const cpop = `<div class="ax-an-cpop" id="ax-an-cpop" role="dialog" aria-label="Choose dates" hidden><label for="ax-an-from">From${dateHtml({ id: 'ax-an-from', ...lim, value: c.from || '', label: 'From', short: true })}</label><label for="ax-an-to">To${dateHtml({ id: 'ax-an-to', ...lim, value: c.to || '', label: 'To', short: true })}</label><button type="button" class="p-button" data-custom-apply>Show</button><p class="ax-an-cerr" id="ax-an-cerr" role="alert" hidden></p></div>`;
  // a phone-wide toolbar: the chosen period as one capsule that opens the periods as a menu (analytics.client.js)
  const chosen = PERIODS.find((p) => p.key === (vm ? vm.key : 'd14')) || PERIODS[0];
  const pick = `<div class="p-toolbar-group ax-an-pickg"><button type="button" class="p-toolbar-btn p-toolbar-text-btn ax-an-pick" data-anpick aria-haspopup="menu" aria-label="${esc(`Period: ${chosen.label}`)}">${esc(chosen.label)}<svg class="ax-ic" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M7 10l5 5 5-5"/></svg></button></div>`;
  return `<div class="ax-an-perwrap"><div class="p-toolbar-group ax-an-periods" role="group" aria-label="Period">${per}</div>${pick}${cpop}</div>${more}`;
}

/** After each draw: the toolbar's part, in a holder made once after the title (the frame's #ax-sub). */
export function afterDraw(vm, root) {
  need();
  const doc = root?.ownerDocument;
  const bar = doc?.querySelector('.ax-bar');
  if (!bar) return null;
  const sub = doc.getElementById('ax-sub');
  if (sub) sub.textContent = vm?.mock ? 'Sample numbers' : '';
  let slot = doc.getElementById('ax-an-bar');
  if (!slot) {
    slot = doc.createElement('div');
    slot.id = 'ax-an-bar';
    slot.className = 'ax-an-bar';
    if (sub) sub.after(slot);
    else bar.append(slot);
  }
  const was = slot.contains(doc.activeElement) ? doc.activeElement : null;
  const sel = was?.dataset?.period ? `[data-period="${was.dataset.period}"]` : was && (was.hasAttribute('data-more') || was.closest('#ax-an-menu')) ? '[data-more]' : '';
  const left = slot.querySelector('.ax-an-periods')?.scrollLeft || 0;
  slot.innerHTML = barHtml(vm);
  if (left) slot.querySelector('.ax-an-periods').scrollLeft = left; // a narrow window keeps the periods where they were scrolled to
  if (sel) slot.querySelector(sel)?.focus();
  return slot;
}

/** the tip when pointing at point i */
export function tipHtml(vm, i) {
  need();
  const p = vm.pts[i];
  if (!p) return '';
  return `<b>${esc(fmtN(p.v))}</b> ${esc(p.full)}${vm.prev ? `<i>${esc(`${fmtN(vm.prev[i])} in ${vm.prevWords}`)}</i>` : ''}`;
}
