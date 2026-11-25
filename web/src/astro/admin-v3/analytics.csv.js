// The new Admin (v3), Website analytics: the three export files, built in the browser from the day documents the page
// already read (analyticsDaily, admins only by firestore.rules). Counts only: the day documents hold no email, name,
// IP address or user id, and nothing else is read for these files. Pure, so node --test checks them.
//
//   view     What is on screen: one row per point of the chart (day, week or month), with the period before when
//            Compare is on
//   months   Every month since the start: one row per calendar month from the first counted day to today, with
//            applications sent per month when they could be counted (one Firestore count per month, no documents)
//   pages    Pages and sources: every page, site, campaign, device and Luma event in the period on screen
//
// The text of a file is inbox.kit.js csvText: every cell quoted, and a cell that starts with = + - @ (or a tab or a
// return) gets an apostrophe first, so a spreadsheet never runs it as a formula.

import { addDays } from '../admin-v2/analytics.view.js';
import { csvText } from '../admin-v2/inbox.kit.js';
import { addMonths, mapOf, monthKey, monthText, pageLabel, siteLabel, sumOf } from './analytics.view.js';

export { csvText };

/** What is on screen. vm: build(...) */
export function viewRows(vm) {
  const head = [vm.unit, 'From', 'To', 'Visitors', 'Page views', 'Apply page opens', 'Luma clicks'];
  if (vm.prev) head.push(`Visitors in ${vm.prevWords}`);
  return [head, ...vm.pts.map((p, i) => [p.full, p.start, p.end, p.v, p.pv, p.ap, p.lc, ...(vm.prev ? [vm.prev[i]] : [])])];
}

/** Every month since the start. S: storeOf(...); today: the India day key */
export function monthRanges(S, today) {
  const out = [];
  if (!S.first) return out;
  const last = monthKey(today);
  for (let mk = monthKey(S.first); mk <= last; mk = addMonths(mk, 1)) {
    out.push({ mk, from: mk === monthKey(S.first) ? S.first : `${mk}-01`, to: mk === last ? today : addDays(`${addMonths(mk, 1)}-01`, -1) });
  }
  return out;
}
/** counts: Map('from|to' -> applications sent) for each month (monthRanges), or null to leave that column out */
export function monthRows(S, today, counts = null) {
  const rows = [['Month', 'From', 'To', 'Days counted', 'Visitors', 'Page views', 'Apply page opens', ...(counts ? ['Applications sent'] : []), 'Luma clicks']];
  for (const { mk, from, to } of monthRanges(S, today)) {
    const t = sumOf(S, from, to);
    const n = counts?.get(`${from}|${to}`);
    rows.push([monthText(mk), from, to, t.n, t.v, t.pv, t.ap, ...(counts ? [Number.isFinite(n) ? n : 'Not counted'] : []), t.lc]);
  }
  return rows;
}

/** Pages and sources, for the period on screen (vm.start to vm.end) */
export function pagesRows(S, vm) {
  const a = vm.start;
  const b = vm.end;
  const rows = [['Kind', 'Name', 'Address or tag', 'Count', 'What is counted', 'From', 'To']];
  const add = (kind, field, name, what) => {
    const m = mapOf(S, a, b, field);
    for (const [k, n] of Object.entries(m).sort((x, y) => y[1] - x[1] || (x[0] < y[0] ? -1 : 1))) if (n > 0) rows.push([kind, name(k), k, n, what, a, b]);
  };
  add('Page', 'byPath', pageLabel, 'Page views');
  add('Site', 'byRef', siteLabel, 'Visitors');
  add('Campaign', 'byCampaign', (k) => (k === '(other)' ? 'Other campaigns' : k), 'Visitors');
  add('Device', 'byDevice', (k) => ({ phone: 'Phone', tablet: 'Tablet', desktop: 'Computer', other: 'Not known' })[k] || k, 'Visitors');
  add('Luma event', 'byLuma', (k) => (k === '(other)' ? 'Other events' : k), 'Clicks through to Luma');
  return rows;
}

/** the file names: aisin-visitors-14-days-2026-11-05-to-2026-11-18.csv and so on */
export function fileName(kind, vm) {
  if (kind === 'months') return `aisin-visitors-every-month-to-${vm.today}.csv`;
  if (kind === 'pages') return `aisin-pages-and-sources-${vm.start}-to-${vm.end}.csv`;
  return `aisin-visitors-${vm.period.label.toLowerCase().replace(/\s+/g, '-')}-${vm.start}-to-${vm.end}.csv`;
}

/** the rows of one file */
export function rowsFor(kind, S, vm, counts = null) {
  if (kind === 'months') return monthRows(S, vm.today, counts);
  if (kind === 'pages') return pagesRows(S, vm);
  return viewRows(vm);
}
