// Analytics (2.11, the old admin's Insights: Analytics and Status, in the calm shell). Pure: the model and the markup.
// Borrowed from src/astro/admin/admin.body.html (INSIGHTS): the India-day range, the sample series (mockDocs), the
// shaping of analyticsDaily documents (anShape), the key numbers, the funnel, the ranked lists, the status rows and
// the incidents, unchanged in what they count.
//
// WIREFRAME (law 8: numbers only when they change a decision; Health: a few pinned, then Show all)
//   title Analytics / "Last 30 days, to 19 Oct · Sample data"                          [More: Download CSV]
//   segmented: 7 days | 30 days | Cohort 2
//   three key numbers as rows: Visitors, Applications submitted, Conversion (each with its change)
//   Site right now: one row with one status word (Up, Down, Unknown) -> the status sheet with recent incidents
//   the rest one tap away, each a row with its headline: Visitors and applications by day (the chart and table),
//   Apply funnel, Top pages, Where visitors come from (Sites, Campaigns, Devices), Events page to Luma,
//   Every number in the range, How this is counted

import { dShort, esc, fmtN, group, head, istKey, moreMenu, pct, row, section, seg, sheet, word } from './inbox.kit.js';

const IST_MS = 5.5 * 36e5;
export const keyMs = (k) => Date.parse(`${k}T00:00:00+05:30`);
export const addDays = (k, n) => istKey(new Date(keyMs(k) + 12 * 36e5 + n * 864e5));
const keyDate = (k) => new Date(keyMs(k) + 12 * 36e5);
const WDS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const wd = (k) => WDS[new Date(keyMs(k) + IST_MS).getUTCDay()];
const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
const PAGE_NAMES = { '/': 'Home', '/apply': 'Apply', '/technical-ai-safety': 'Technical AI Safety', '/ai-governance': 'AI Governance', '/events': 'Events', '/about': 'About', '/career-advising': 'Career advising', '/programs': 'Programmes', '/hubs': 'Hubs', '/contact': 'Contact', '/account': 'Account' };
// exported for admin-v3/analytics (the page names in its lists and files); unchanged here
export const pageName = (p) => PAGE_NAMES[p.replace(/\.html$/, '').replace(/^\/index$/, '/')] || null;

/** the range: the last full India days (7 or 30), or since the cohort opened (cohort: { name, opensAt }) */
export function rangeOf(kind, now, cohort, firstApp) {
  const end = addDays(istKey(now), -1);
  let n = kind === '7' ? 7 : 30;
  if (kind === 'cohort' && cohort) {
    const first = cohort.opensAt ? istKey(cohort.opensAt) : firstApp || addDays(end, -29);
    n = Math.max(1, Math.min(120, Math.round((keyMs(end) - keyMs(first)) / 864e5) + 1));
  }
  const start = addDays(end, -(n - 1));
  return { kind, start, end, n, prev: kind === 'cohort' ? null : { start: addDays(start, -n), end: addDays(start, -1) } };
}
export const rangeText = (r, cohort) => (r.kind === 'cohort' ? `Since ${cohort?.name || 'the cohort'} opened, ${dShort(keyDate(r.start))}` : `Last ${r.n} days, to ${dShort(keyDate(r.end))}`);

/** the old admin's sample: seeded analyticsDaily documents for the range and the one before it */
export function mockDocs(r) {
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const POSTS = [['2026-09-01', 'cohort2-launch', 2.6], ['2026-09-15', 'newsletter-sep', 1.7], ['2026-09-29', 'linkedin-fellows', 2.1], ['2026-10-08', 'delhi-recap', 1.5], ['2026-10-14', 'newsletter-oct', 1.8]];
  const split = (total, shares) => {
    let left = total;
    const o = {};
    shares.forEach(([k, s], i) => {
      const v = i === shares.length - 1 ? left : Math.round(total * s);
      left -= v;
      if (v > 0) o[k] = v;
    });
    return o;
  };
  const out = [];
  const open = '2026-09-01';
  const first = r.prev ? r.prev.start : r.start;
  for (let k = addDays(r.end, -179); k <= r.end; k = addDays(k, 1)) {
    const day = new Date(keyMs(k) + IST_MS).getUTCDay();
    const we = day === 0 || day === 6;
    let v = (k < open ? 62 : 96) * (we ? 0.72 : 1) * (0.85 + rnd() * 0.3);
    const camp = {};
    for (const [pd, name, kk] of POSTS) {
      const gap = (keyMs(k) - keyMs(pd)) / 864e5;
      if (gap >= 0 && gap < 6) {
        const lift = (kk - 1) * 0.45 ** gap;
        v *= 1 + lift;
        camp[name] = lift;
      }
    }
    v = Math.round(v);
    const pv = Math.round(v * (2.25 + rnd() * 0.4));
    const ev = Math.round(pv * 0.08);
    const lc = Math.round(ev * 0.21);
    const cs = Object.values(camp).reduce((a, x) => a + x, 0);
    const tagged = Math.round(v * Math.min(0.6, cs / (1 + cs)));
    if (k < first) continue;
    out.push({
      id: k, views: pv, arrivals: v, lumaClicks: lc,
      byPath: { ...split(pv - ev, [['/', 0.34], ['/apply', k < open ? 0.11 : 0.2], ['/technical-ai-safety', 0.13], ['/ai-governance', 0.1], ['/about', 0.065], ['/career-advising', 0.03], ['/hubs', 0.025], ['/contact', 0.02], ['/programs', 0.09]]), '/events': ev },
      byRef: split(v, [['(direct)', 0.34], ['linkedin.com', 0.22], ['google.com', 0.18], ['instagram.com', 0.09], ['luma.com', 0.06], ['x.com', 0.04], ['bing.com', 0.02], ['github.com', 0.02], ['reddit.com', 0.015], ['t.co', 0.025]]),
      byCampaign: tagged ? split(tagged, Object.entries(camp).map(([n, l]) => [n, l / cs])) : {},
      byDevice: split(v, [['phone', 0.66], ['desktop', 0.31], ['tablet', 0.03]]),
      byLuma: split(lc, [['Cohort 2 info session', 0.38], ['Bengaluru hub meetup', 0.27], ['Delhi reading group', 0.21], ['Past events', 0.14]]),
    });
  }
  return out;
}

/** submits: { 'YYYY-MM-DD': n } applications per India day. The old admin's anShape. */
export function shape(r, docs, submits, started, prevStarted) {
  const byKey = Object.fromEntries(docs.map((d) => [d.id || d.date, d]));
  const day = (k) => {
    const x = byKey[k] || {};
    const p = isObj(x.byPath) ? x.byPath : {};
    return { key: k, v: +x.arrivals || 0, pv: +x.views || 0, s: submits[k] || 0, ap: (+p['/apply'] || 0) + (+p['/apply.html'] || 0), ev: (+p['/events'] || 0) + (+p['/events.html'] || 0), lc: +x.lumaClicks || 0, doc: x };
  };
  const list = (a, b) => {
    const o = [];
    for (let k = a; k <= b; k = addDays(k, 1)) o.push(day(k));
    return o;
  };
  const cur = list(r.start, r.end);
  const prev = r.prev ? list(r.prev.start, r.prev.end) : null;
  const sumMap = (m) => {
    const o = {};
    for (const x of cur) if (isObj(x.doc[m])) for (const [k, v] of Object.entries(x.doc[m])) o[k] = (o[k] || 0) + (+v || 0);
    return o;
  };
  const maps = { pages: sumMap('byPath'), refs: sumMap('byRef'), camps: sumMap('byCampaign'), devs: sumMap('byDevice'), luma: sumMap('byLuma') };
  const marks = Object.entries(maps.camps).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([name]) => {
    const i = cur.findIndex((x) => isObj(x.doc.byCampaign) && +x.doc.byCampaign[name] > 0);
    return i > 0 ? { i, name } : null;
  }).filter(Boolean).sort((a, b) => a.i - b.i);
  return { r, cur, prev, maps, marks, started, prevStarted, any: docs.some((d) => (d.id || d.date) >= r.start && (+d.views || +d.arrivals || +d.lumaClicks)) };
}
export const sumK = (a, k) => a.reduce((t, x) => t + x[k], 0);
export const submitsOf = (apps, from, to) => {
  const by = {};
  for (const a of apps) {
    if (!a.at || Number.isNaN(+a.at)) continue;
    const k = istKey(a.at);
    if (k >= from && k <= to) by[k] = (by[k] || 0) + 1;
  }
  return by;
};

/** the key numbers: [label, value text, the line under it] */
export function kpis(D) {
  const n = D.r.n;
  const cmp = (now, was) => {
    if (!D.prev || was == null) return null;
    if (!was) return `None in the ${n} days before`;
    const ch = ((now - was) / was) * 100;
    return `${ch >= 0 ? 'Up' : 'Down'} ${Math.abs(Math.round(ch))}% on the ${n} days before`;
  };
  const vis = sumK(D.cur, 'v');
  const pv = sumK(D.cur, 'pv');
  const sb = sumK(D.cur, 's');
  return {
    visitors: ['Visitors', fmtN(vis), cmp(vis, D.prev && sumK(D.prev, 'v')) || 'Arrivals from outside the site'],
    views: ['Page views', fmtN(pv), cmp(pv, D.prev && sumK(D.prev, 'pv')) || (vis ? `${Math.round((pv / vis) * 10) / 10} pages per visit` : 'Views of every page')],
    started: ['Applications started', D.started == null ? 'n/a' : fmtN(D.started), D.started == null ? 'Could not count accounts' : cmp(D.started, D.prevStarted) || 'Accounts made in this range'],
    submitted: ['Applications submitted', fmtN(sb), cmp(sb, D.prev && sumK(D.prev, 's')) || 'Applications in this range'],
    conversion: ['Conversion', vis ? pct((sb / vis) * 100) : 'n/a', 'Submitted for every 100 visitors'],
  };
}
function topRows(map, top, other, name = (k) => [k]) {
  const all = Object.entries(map).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);
  const rows = all.slice(0, top).map(([k, v]) => {
    const [nm, sm] = name(k);
    return [nm, v, sm];
  });
  const rest = all.slice(top).reduce((t, [, v]) => t + v, 0);
  if (rest) rows.push([other, rest]);
  return rows;
}
export function pagesRows(D) {
  const named = {};
  let other = 0;
  for (const [p, v] of Object.entries(D.maps.pages)) {
    if (p === '(other)' || !pageName(p)) other += v;
    else named[p] = (named[p] || 0) + v;
  }
  const rows = topRows(named, 6, 'Other pages', (p) => [pageName(p), p]);
  if (other) {
    const o = rows.find((r) => r[0] === 'Other pages');
    if (o) o[1] += other;
    else rows.push(['Other pages', other]);
  }
  return rows;
}
const DEV = { phone: 'Phone', desktop: 'Desktop', tablet: 'Tablet', other: 'Other devices' };
export function sourceRows(D, kind) {
  if (kind === 'campaigns') return topRows(D.maps.camps, 6, 'Other campaigns');
  if (kind === 'devices') return topRows(D.maps.devs, 4, 'Other devices', (k) => [DEV[k] || k]);
  return topRows(D.maps.refs, 6, 'Other sites', (k) => [k === '(direct)' ? 'Direct or unknown' : k === '(other)' ? 'Other sites' : k]);
}
export function funnel(D) {
  const ap = sumK(D.cur, 'ap');
  const st = D.started || 0;
  const sb = sumK(D.cur, 's');
  return [
    ['Visited the apply page', ap, 'Views of /apply'],
    ['Started the form', st, ap ? `${pct((st / ap) * 100)} of apply page visitors` : 'Accounts made in this range'],
    ['Submitted', sb, st ? `${pct((sb / st) * 100)} of those who started` : 'Applications in this range'],
  ];
}

// ---------- status (the uptime check's status/current and incidents) ----------
const ago = (d, now) => {
  const m = Math.round((now - d) / 6e4);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} ${m === 1 ? 'minute' : 'minutes'} ago`;
  const h = Math.round(m / 60);
  return h < 48 ? `${h} ${h === 1 ? 'hour' : 'hours'} ago` : dShort(d);
};
const lasted = (ms) => {
  const m = Math.max(1, Math.round(ms / 6e4));
  if (m < 60) return `${m} ${m === 1 ? 'minute' : 'minutes'}`;
  const h = Math.floor(m / 60);
  const r = m % 60;
  return `${h} ${h === 1 ? 'hour' : 'hours'}${r ? ` ${r} ${r === 1 ? 'minute' : 'minutes'}` : ''}`;
};
const toD = (v) => (v && typeof v.toDate === 'function' ? v.toDate() : v ? new Date(v) : null);
/** [title, word, tone, line] rows of the site right now */
export function statusRows(st, now) {
  if (!st) return [['Site', 'Not checked yet', 'plain', 'The uptime check starts after the functions are deployed.'], ['Luma events', 'Not checked yet', 'plain', ''], ['Last backup', 'Not set up', 'warn', 'No daily export yet'], ['Emails today', 'Not counted yet', 'plain', '']];
  const t = st.targets?.live || Object.values(st.targets || {})[0] || {};
  const checked = toD(st.checkedAt);
  const late = checked && now - checked > 15 * 6e4;
  const out = [];
  if (!checked) out.push(['Site', 'Not checked yet', 'plain', '']);
  else if (late) out.push(['Site', 'Unknown', 'warn', `Last checked ${ago(checked, now)}. The uptime check may be paused.`]);
  else if (t.up === false) {
    const since = toD(t.firstFailAt);
    out.push(['Site', 'Down', 'bad', since ? `For ${lasted(now - since)}. The owner was emailed.` : 'The owner was emailed.']);
  } else out.push(['Site', 'Up', 'ok', `Checked ${ago(checked, now)}`]);
  const L = t.luma || {};
  const la = toD(L.at);
  if (t.up === false) out.push(['Luma events', 'Unknown', 'plain', 'Not reachable while the site is down.']);
  else if (!la) out.push(['Luma events', 'Stale', 'warn', 'Not reported yet.']);
  else out.push(L.stale ? ['Luma events', 'Stale', 'warn', `Last refreshed ${ago(la, now)}. Cached events showing.`] : ['Luma events', 'Fresh', 'ok', `Refreshed ${ago(la, now)}`]);
  const b = toD(st.lastBackupAt);
  out.push(!b ? ['Last backup', 'Not set up', 'warn', 'No daily export yet'] : now - b > 36 * 36e5 ? ['Last backup', 'Late', 'warn', `Last started ${ago(b, now)}`] : ['Last backup', 'Done', 'ok', `Started ${ago(b, now)}`]);
  const e = st.emailsToday;
  out.push(!e || e.date !== istKey(now) ? ['Emails today', 'None sent', 'ok', 'None failed'] : [`Emails today`, `${fmtN(e.sent)} sent`, e.failed ? 'warn' : 'ok', e.failed ? `${e.failed} failed` : 'None failed']);
  const test = st.targets?.test;
  if (test && checked && !late) out.push(test.up === false ? ['Test site', 'Down', 'bad', 'test.aisafetyindia.org'] : ['Test site', 'Up', 'ok', 'test.aisafetyindia.org']);
  return out;
}
export const incidentRows = (inc, now) =>
  inc.map((i) => {
    const s = toD(i.startedAt);
    const e = toD(i.endedAt);
    const k = `${i.kind === 'luma' ? 'Luma feed stale' : 'Site down'}${i.target === 'test' ? ' (test)' : ''}`;
    return e ? [k, 'Resolved', 'plain', `${dShort(s)}, ${lasted(e - s)}`] : [k, 'Ongoing', i.kind === 'luma' ? 'warn' : 'bad', `Started ${ago(s, now)}`];
  });
export function mockStatus(now, down) {
  const m = (min) => new Date(+now - min * 6e4);
  return {
    st: { checkedAt: m(2), targets: { live: down ? { up: false, firstFailAt: m(25), lastAlertAt: m(15), luma: { at: m(190), stale: true } } : { up: true, luma: { at: m(12), stale: false } } }, emailsToday: { date: istKey(now), sent: down ? 44 : 46, failed: down ? 2 : 0 } },
    inc: [...(down ? [{ kind: 'site', target: 'live', startedAt: m(25), endedAt: null }] : []), { kind: 'luma', target: 'live', startedAt: '2026-10-12T09:40:00+05:30', endedAt: '2026-10-12T11:50:00+05:30' }, { kind: 'site', target: 'live', startedAt: '2026-10-03T22:04:00+05:30', endedAt: '2026-10-03T22:22:00+05:30' }],
  };
}

// ---------- markup ----------
const rk = (rows, total, cols, emptyTxt) => {
  if (!rows.length) return `<p class="cm-empty">${esc(emptyTxt || 'Nothing counted yet.')}</p>`;
  const max = Math.max(...rows.map((r) => r[1]));
  return `<table class="kit-table an-rk"><thead><tr><th scope="col">${esc(cols[0])}</th><th scope="col" class="an-bar"><span class="cm-vh">Bar</span></th><th scope="col" class="n">${esc(cols[1])}</th>${cols[2] ? `<th scope="col" class="n">${esc(cols[2])}</th>` : ''}</tr></thead><tbody>${rows
    .map(([nm, v, sm]) => `<tr><td>${esc(nm)}${sm ? ` <span class="cm-small">${esc(sm)}</span>` : ''}</td><td class="an-bar" aria-hidden="true"><i style="width:${Math.round((v / max) * 100)}%"></i></td><td class="n">${fmtN(v)}</td>${cols[2] ? `<td class="n">${pct((v / total) * 100)}</td>` : ''}</tr>`)
    .join('')}</tbody></table>`;
};

/** the chart as an SVG string: visitors as a line, applications as bars, campaign marks numbered */
export function chartSvg(D, W = 640, H = 220) {
  const cur = D.cur;
  const n = cur.length;
  if (!n) return '';
  const pad = { l: 36, r: 8, t: 12, b: 24 };
  const iw = W - pad.l - pad.r;
  const ih = H - pad.t - pad.b;
  const maxV = Math.max(4, ...cur.map((x) => x.v));
  const maxS = Math.max(1, ...cur.map((x) => x.s));
  const x = (i) => pad.l + (n === 1 ? iw / 2 : (i / (n - 1)) * iw);
  const yV = (v) => pad.t + ih - (v / maxV) * ih;
  const bw = Math.max(2, Math.min(14, (iw / n) * 0.6));
  const bars = cur.map((d, i) => (d.s ? `<rect class="an-s" x="${(x(i) - bw / 2).toFixed(1)}" y="${(pad.t + ih - (d.s / maxS) * ih * 0.5).toFixed(1)}" width="${bw.toFixed(1)}" height="${((d.s / maxS) * ih * 0.5).toFixed(1)}" rx="2"/>` : '')).join('');
  const line = cur.map((d, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${yV(d.v).toFixed(1)}`).join(' ');
  const ticks = [0, 0.5, 1].map((f) => `<text class="an-ax" x="${pad.l - 6}" y="${(yV(maxV * f) + 4).toFixed(1)}" text-anchor="end">${fmtN(maxV * f)}</text><line class="an-grid" x1="${pad.l}" x2="${W - pad.r}" y1="${yV(maxV * f).toFixed(1)}" y2="${yV(maxV * f).toFixed(1)}"/>`).join('');
  const labels = [0, Math.floor((n - 1) / 2), n - 1].filter((v, i, a) => a.indexOf(v) === i).map((i) => `<text class="an-ax" x="${x(i).toFixed(1)}" y="${H - 6}" text-anchor="middle">${esc(dShort(keyDate(cur[i].key)))}</text>`).join('');
  const marks = D.marks.map((m, j) => `<g class="an-mk"><circle cx="${x(m.i).toFixed(1)}" cy="${(yV(cur[m.i].v) - 12).toFixed(1)}" r="8"/><text x="${x(m.i).toFixed(1)}" y="${(yV(cur[m.i].v) - 8.5).toFixed(1)}" text-anchor="middle">${j + 1}</text></g>`).join('');
  const total = sumK(cur, 'v');
  return `<svg class="an-chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(`Visitors by day, ${fmtN(total)} in all; applications as bars, ${fmtN(sumK(cur, 's'))} in all`)}">${ticks}${bars}<path class="an-v" d="${line}"/>${marks}${labels}</svg>`;
}

export const SRC = [['sources', 'Sites'], ['campaigns', 'Campaigns'], ['devices', 'Devices']];

export function renderPage(vm) {
  const { D, state, range, cohort, status, mock } = vm;
  const opts = [['7', '7 days'], ['30', '30 days'], ...(cohort ? [['cohort', cohort.name]] : [])];
  const src = mock ? 'Sample data' : 'Live';
  const lead = state === 'loading' ? 'Loading' : state === 'error' ? 'Could not load' : state === 'empty' ? `No visits counted yet · ${src}` : `${rangeText(D.r, cohort)} · ${src}`;
  const top = `${head('an-h', 'Analytics', lead, moreMenu(state === 'normal' ? [{ act: 'csv', label: 'Download CSV' }] : []))}<div class="kit-bar">${seg('range', opts, range, 'Date range')}</div>`;
  const sRows = statusRows(status?.st, vm.now);
  const site = sRows[0];
  const statusRow = row({ act: 'status', title: 'Site right now', line: site[3] || 'Checked every 5 minutes', tag: word(site[1], site[2]) });
  if (state === 'error') return `<div class="cm-pg an-pg">${top}${section('', `<p class="cm-empty">${esc(vm.err === 'permission-denied' ? 'Analytics is for admins. Ask an admin for access.' : 'Check your connection and try again.')}<br><button type="button" class="cm-btn gray" data-act="retry">Try again</button></p>`)}${section('', group([statusRow]))}</div>`;
  if (state === 'loading') return `<div class="cm-pg an-pg" aria-busy="true">${top}${section('', group(['Visitors', 'Applications submitted', 'Conversion'].map((t) => row({ title: t, line: 'Loading' }))))}</div>`;
  const k = kpis(D);
  const key = ['visitors', 'submitted', 'conversion'].map((x) => row({ title: k[x][0], line: k[x][2], val: state === 'empty' && x !== 'submitted' ? (x === 'conversion' ? 'n/a' : '0') : k[x][1] }));
  const fu = funnel(D);
  const pages = pagesRows(D);
  const refs = sourceRows(D, 'sources');
  const lc = sumK(D.cur, 'lc');
  const ev = sumK(D.cur, 'ev');
  const more = [
    row({ act: 'chart', title: 'Visitors and applications by day', line: D.marks.length ? `${D.marks.length} campaign ${D.marks.length === 1 ? 'mark' : 'marks'} · the table of every day` : 'The chart and the table of every day' }),
    row({ act: 'funnel', title: 'Apply funnel', line: fu[0][1] && fu[1][1] <= fu[0][1] ? `${pct(100 - (fu[1][1] / fu[0][1]) * 100)} of apply page visitors never start the form` : 'From the apply page to a submitted application' }),
    row({ act: 'pages', title: 'Top pages', line: pages[0] ? `${pages[0][0]} first, ${fmtN(pages[0][1])} views` : 'Nothing counted yet' }),
    row({ act: 'sources', title: 'Where visitors come from', line: refs[0] ? `${refs[0][0]} first, ${pct((refs[0][1] / Math.max(1, sumK(D.cur, 'v'))) * 100)}` : 'Nothing counted yet' }),
    row({ act: 'luma', title: 'Events page to Luma', line: ev ? `${fmtN(lc)} Luma clicks from ${fmtN(ev)} views, ${pct((lc / ev) * 100)}` : 'Nothing counted yet' }),
    row({ act: 'numbers', title: 'Every number in this range', line: `${k.views[0]} ${k.views[1]} · ${k.started[0]} ${k.started[1]}` }),
    row({ act: 'counted', title: 'How this is counted', line: 'No cookies, no ids' }),
  ];
  return `<div class="cm-pg an-pg">${top}${section('', group(key))}${section('', group([statusRow]))}${section('More', group(more))}</div>`;
}

export function renderSheet(kind, vm) {
  const { D } = vm;
  if (kind === 'chart') {
    const marks = D.marks.length ? `<ol class="an-marks">${D.marks.map((m) => `<li>${esc(m.name)}, ${esc(dShort(keyDate(D.cur[m.i].key)))}</li>`).join('')}</ol>` : '';
    const table = `<details class="an-tbl"><summary class="cm-btn plain">Show the table</summary><table class="kit-table"><caption class="cm-vh">Every day in this range</caption><thead><tr><th scope="col">Day</th><th scope="col" class="n">Visitors</th><th scope="col" class="n">Page views</th><th scope="col" class="n">Submitted</th><th scope="col">Campaign</th></tr></thead><tbody>${D.cur
      .slice()
      .reverse()
      .map((d) => {
        const i = D.cur.indexOf(d);
        const m = D.marks.find((x) => x.i === i);
        return `<tr><td>${esc(`${wd(d.key)} ${dShort(keyDate(d.key))}`)}</td><td class="n">${fmtN(d.v)}</td><td class="n">${fmtN(d.pv)}</td><td class="n">${fmtN(d.s)}</td><td>${esc(m ? m.name : '')}</td></tr>`;
      })
      .join('')}</tbody></table></details>`;
    return sheet({ title: 'Visitors and applications by day', lead: 'The line is visitors, the bars are applications submitted. Numbered marks are tagged campaigns, on the day each first brought visitors.', body: `<div class="an-cw">${chartSvg(D)}</div>${marks}${table}` });
  }
  if (kind === 'funnel') {
    const fu = funnel(D);
    const top = Math.max(1, ...fu.map((f) => f[1]));
    return sheet({ title: 'Apply funnel', lead: 'From the apply page to a submitted application.', body: `<table class="kit-table an-rk"><tbody>${fu.map(([l, v, sm]) => `<tr><td>${esc(l)} <span class="cm-small">${esc(sm)}</span></td><td class="an-bar" aria-hidden="true"><i style="width:${Math.round((v / top) * 100)}%"></i></td><td class="n">${fmtN(v)}</td></tr>`).join('')}</tbody></table>` });
  }
  if (kind === 'pages') return sheet({ title: 'Top pages', lead: 'Page views in this range.', body: rk(pagesRows(D), sumK(D.cur, 'pv'), ['Page', 'Views', 'Share']) });
  if (kind === 'sources') {
    const s = vm.src || 'sources';
    const total = s === 'campaigns' ? Object.values(D.maps.camps).reduce((a, x) => a + x, 0) : sumK(D.cur, 'v');
    const foot = { sources: 'Only the host name of the referring page is kept, never the full address.', campaigns: 'Tag every link you post: ?utm_source=linkedin&utm_campaign=name.', devices: 'Read from the browser name, which is then discarded.' }[s];
    return sheet({ title: 'Where visitors come from', lead: foot, body: `<div class="kit-bar">${seg('src', SRC, s, 'Group visitors by')}</div>${rk(sourceRows(D, s), total, [{ sources: 'Source', campaigns: 'Campaign', devices: 'Device' }[s], 'Visitors', 'Share'], s === 'campaigns' ? 'No tagged links in this range.' : null)}` });
  }
  if (kind === 'luma') {
    const ev = sumK(D.cur, 'ev');
    const lc = sumK(D.cur, 'lc');
    return sheet({ title: 'Events page to Luma', lead: "Clicks on an event's Luma button, by event.", body: `${group([row({ title: 'Page views', val: fmtN(ev) }), row({ title: 'Luma clicks', val: fmtN(lc) }), row({ title: 'Clicked through', val: ev ? pct((lc / ev) * 100) : 'n/a' })])}<div class="kit-gap">${rk(topRows(D.maps.luma, 4, 'Other events'), lc, ['Event', 'Clicks'], 'No Luma clicks counted in this range.')}</div>` });
  }
  if (kind === 'numbers') return sheet({ title: 'Every number in this range', body: group(Object.values(kpis(D)).map(([t, v, l]) => row({ title: t, line: l, val: v }))) });
  if (kind === 'counted')
    return sheet({ title: 'How this is counted', lead: 'Visitors are arrivals from outside the site, so one person on two days counts twice. Applications come from the applications themselves; started means an account made in the range. Times are IST.', body: group([row({ title: 'Cookies', val: 'None' }), row({ title: 'Kept for each page view', line: 'Page, referrer site, campaign, phone, tablet or desktop' }), row({ title: 'Never kept', line: 'IP address, user id, full browser details, the exact referring page' }), row({ title: 'Kept for', line: 'One counter document per day' })]) });
  if (kind === 'status') {
    const s = statusRows(vm.status?.st, vm.now);
    const inc = incidentRows(vm.status?.inc || [], vm.now);
    return sheet({ title: 'Site right now', lead: 'Checked every 5 minutes.', body: `${group(s.map(([t, w, tone, l]) => row({ title: t, line: l, tag: word(w, tone) })))}${section('Recent incidents', inc.length ? group(inc.map(([t, w, tone, l]) => row({ title: t, line: l, tag: word(w, tone) }))) : '<p class="cm-empty">None yet. Outages and stale feeds are listed here for 12 months.</p>')}` });
  }
  return '';
}
export const csvRows = (D) => [['Day (IST)', 'Visitors', 'Page views', 'Apply page views', 'Applications submitted', 'Events page views', 'Luma clicks'], ...D.cur.map((x) => [x.key, x.v, x.pv, x.ap, x.s, x.ev, x.lc])];
