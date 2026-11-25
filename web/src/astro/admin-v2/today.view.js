// Admin Today (task T08, calm pass): the HTML of the page from today.model.js's view model. Pure string building; every
// value goes through esc() (src/static/esc.js, the one escape, passed in with useEscape). Styles: calm.css (the shared
// calm pieces) and today.css (brand.css tokens only).
//
// Layout (owner approved: mockups/cohort-admin/apple-pass-2/today.html, DECLUTTER.md "Today"):
//   Today         greeting (phone: "Today"), the date, Needs you rows (title and one line; each opens its sheet),
//                 then two quiet rows: This week (Live now) and Ran by itself today
//   each sheet    the reason, when and where, the one filled button (the screen that decides it) and Not now
//   This week     one tap away (#week): the date and cohort week, the zone switch, the sessions, the tracks
//   Ran by itself one tap away (#ran): what ran today with its counts, Live now, See the log
// The three views are drawn together; the page shows one (renderToday(vm, view) and showView in today.client.js).

// The escape comes in from the page (src/static/esc.js, published as /esc.js; the admin v2 shell does the same), so
// this file has no import whose path differs between the repo and the site.
let esc = null;
export function useEscape(fn) {
  if (typeof fn !== 'function' || fn(`<"&'>`) !== '&lt;&quot;&amp;&#39;&gt;') throw new TypeError('useEscape needs esc() from src/static/esc.js');
  esc = fn;
}
const need = () => {
  if (!esc) throw new Error('today.view.js: call useEscape(esc) first');
};

// Lucide shapes (ISC licence, https://lucide.dev): chevron-right, chevron-left, x
const svg = (d, cls) =>
  `<svg class="${cls}" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${d}</svg>`;
const CHEV = svg('<path d="m9 18 6-6-6-6"/>', 'cm-chev');
const BACK = svg('<path d="m15 18-6-6 6-6"/>', 'td-backi');
const CLOSE = svg('<path d="M18 6 6 18"/><path d="m6 6 12 12"/>', 'td-x');

export const VIEWS = Object.freeze(['today', 'week', 'ran']);
const TONE = { ok: 'ok', info: 'info', red: 'info', warn: 'warn', bad: 'bad', plain: 'plain' };
const word = (c) => (c ? `<span class="cm-word ${TONE[c.tone] || 'plain'}">${esc(c.text)}</span>` : '');
const row = ({ tag = 'a', attrs = '', title, detail = '', value = '', hint = '' }) =>
  `<${tag} class="cm-row" ${attrs}${hint ? ` title="${esc(hint)}"` : ''}><span class="cm-rb"><span class="cm-tx"><span class="cm-tt">${title}</span>${detail ? `<span class="cm-ts">${detail}</span>` : ''}</span>${value}${CHEV}</span></${tag}>`;

// ---------- Today: Needs you, then two quiet rows ----------

function needRow(it) {
  return `<li>${row({ tag: 'button', attrs: `type="button" data-open="${esc(it.id)}" aria-haspopup="dialog"`, title: esc(it.title), detail: esc(it.text || it.age || ''), hint: it.text })}</li>`;
}

function needSheet(it) {
  const notNow = it.snoozable
    ? `<button type="button" class="cm-btn plain" data-snooze="${esc(it.approvalId)}" data-version="${esc(it.version ?? '')}" data-days="${esc(it.snoozeDays)}" aria-label="Not now: ${esc(it.title)}">Not now</button>`
    : '';
  const meta = [it.tag, it.age].filter(Boolean).join(' · ');
  return `<dialog class="cm-sheet td-sheet" data-sheet="${esc(it.id)}" aria-labelledby="td-s-${esc(it.id)}">
  <div class="cm-grab" aria-hidden="true"></div>
  <div class="cm-sheet-bar"><button type="button" class="cm-circ sm" data-close aria-label="Close">${CLOSE}</button></div>
  <h2 id="td-s-${esc(it.id)}" tabindex="-1">${esc(it.title)}</h2>
  ${it.text ? `<p class="cm-lead">${esc(it.text)}</p>` : ''}${meta ? `<p class="cm-small td-meta">${esc(meta)}</p>` : ''}
  <div class="cm-stack"><a class="cm-btn fill" href="${esc(it.href)}">${esc(it.action)}</a>${notNow}</div>
</dialog>`;
}

function ranLine(a) {
  const names = { emails: 'emails', calendar: 'invites', forms: 'forms' };
  const keys = a.tiles.map((t) => t.key);
  let parts = keys.filter((k) => names[k]).map((k) => names[k]);
  if (!parts.length) parts = a.tiles.map((t) => t.label);
  if (!parts.length) return 'Nothing has run yet today';
  const list = parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
  return list.charAt(0).toUpperCase() + list.slice(1);
}

function todayView(vm, on) {
  const n = vm.needs;
  const list = n.items.length
    ? `<ul class="cm-group td-need">${n.items.map(needRow).join('')}</ul>`
    : `<p class="cm-empty td-none">${esc(n.hint)}</p>`;
  const s = vm.sessions;
  const a = vm.autopilot;
  const live = a?.live ? `<span class="cm-word info">Live now</span> ${esc(a.liveLabel || (a.live === 1 ? '1 session' : `${a.live} sessions`))}` : '';
  const weekDetail = live || esc(s.rows.length ? `${s.rows.length === 1 ? '1 session' : `${s.rows.length} sessions`} left` : s.empty);
  const quiet = [row({ attrs: 'href="#week" data-view="week"', title: 'This week', detail: weekDetail })];
  if (a) quiet.push(row({ attrs: 'href="#ran" data-view="ran"', title: 'Ran by itself today', detail: esc(ranLine(a)) }));
  return `<section class="td-view" data-v="today" aria-labelledby="td-title"${on === 'today' ? '' : ' hidden'}>
  <h1><span class="td-hi">${esc(vm.greeting)}</span><span class="td-hi-p">Today</span></h1>
  <p class="cm-lead">${esc(vm.dateLine.split(' · ')[0])}</p>
  <section class="cm-sec" aria-labelledby="td-needs-h">
    <h2 class="cm-label" id="td-needs-h" tabindex="-1">Needs you</h2>
    ${list}
  </section>
  <section class="cm-sec" aria-label="This week and what ran by itself"><div class="cm-group">${quiet.join('')}</div></section>
  ${n.items.map(needSheet).join('')}
</section>`;
}

// ---------- This week (one tap away) ----------

const backRow = () => `<a class="cm-btn plain td-back" href="#" data-view="today">${BACK}Today</a>`;

function weekView(vm, on) {
  const s = vm.sessions;
  const zoneSwitch =
    vm.canShowMine && !vm.shellZone
      ? `<div class="cm-seg td-zone" role="group" aria-label="Show times in"><button type="button" data-zone="home" aria-pressed="${vm.showIn === 'home'}">${esc(vm.homeAbbr)}</button><button type="button" data-zone="mine" aria-pressed="${vm.showIn === 'mine'}">My zone</button></div>`
      : '';
  const rows = s.rows
    .map((r) => {
      const detail = [`${r.day} ${r.time}`, r.meta].filter(Boolean).join('. ');
      const more = [...r.chips.slice(1).map((c) => c.text), r.cohost].filter(Boolean).join('. ');
      return `<li class="${r.live ? 'live' : ''}${r.moved ? ' moved' : ''}">${row({ attrs: `href="${esc(r.href)}"`, title: esc(`${r.group}, ${r.track}`), detail: esc(detail), value: word(r.chips[0]), hint: [detail, more].filter(Boolean).join('. ') })}</li>`;
    })
    .join('');
  const tracks = vm.tracks
    .map((t) => {
      const figures = t.figures.map((f) => `${f.value} ${f.label}`).join(', ');
      const title = [t.name, t.cohort].filter(Boolean).join(', ');
      return `<li>${row({ attrs: `href="${esc(t.href)}" aria-label="Open ${esc(t.name)}"`, title: esc(title), detail: esc(figures), hint: [t.sub, figures].filter(Boolean).join('. ') })}</li>`;
    })
    .join('');
  return `<section class="td-view" data-v="week" aria-labelledby="td-week-h"${on === 'week' ? '' : ' hidden'}>
  <div class="td-bar">${backRow()}${zoneSwitch}</div>
  <div class="cm-head"><div><h2 class="cm-title" id="td-week-h" tabindex="-1">This week</h2><p class="cm-lead">${esc(vm.dateLine)}</p></div></div>
  <section class="cm-sec" aria-labelledby="td-sess-h">
    <h3 class="cm-label" id="td-sess-h">${esc(s.label)}</h3>
    ${rows ? `<ul class="cm-group td-tl">${rows}</ul>` : `<p class="cm-empty td-none">${esc(s.empty)}</p>`}
  </section>
  ${tracks ? `<section class="cm-sec" aria-labelledby="td-trk-h"><h3 class="cm-label" id="td-trk-h">Tracks</h3><ul class="cm-group td-trk">${tracks}</ul></section>` : ''}
  <p class="cm-foot td-foot">${esc(vm.footnote)}</p>
</section>`;
}

// ---------- Ran by itself today (one tap away) ----------

function ranView(vm, on) {
  const a = vm.autopilot;
  if (!a) return '';
  const tiles = a.tiles
    .map((t) => `<li class="cm-row td-an"><span class="cm-rb"><span class="cm-tx"><span class="cm-tt">${esc(t.label.charAt(0).toUpperCase() + t.label.slice(1))}</span>${t.sub ? `<span class="cm-ts">${esc(t.sub)}</span>` : ''}</span><span class="cm-val">${esc(t.n)}</span></span></li>`)
    .join('');
  const live = a.live
    ? `<li class="cm-row td-an td-live"><span class="cm-rb"><span class="cm-tx"><span class="cm-tt">Live now</span><span class="cm-ts">${esc(a.liveLabel || (a.live === 1 ? '1 session' : `${a.live} sessions`))}</span></span><span class="cm-word info">Live</span></span></li>`
    : '';
  return `<section class="td-view" data-v="ran" aria-labelledby="td-ran-h"${on === 'ran' ? '' : ' hidden'}>
  <div class="td-bar">${backRow()}</div>
  <h2 class="cm-title" id="td-ran-h" tabindex="-1">Ran by itself today</h2>
  <p class="cm-lead">What the system did today, by itself.</p>
  <section class="cm-sec" aria-label="What ran">
    ${tiles || live ? `<ul class="cm-group td-ans">${tiles}${live}</ul>` : '<p class="cm-empty td-none">Nothing has run yet today.</p>'}
  </section>
  <section class="cm-sec" aria-label="The log"><div class="cm-group">${row({ attrs: `href="${esc(a.logHref)}"`, title: 'See the log' })}</div></section>
</section>`;
}

/** The whole Today page body (goes inside the admin v2 shell's main area). view: today (default), week or ran. */
export function renderToday(vm, view = 'today') {
  need();
  const on = VIEWS.includes(view) ? view : 'today';
  if (vm.empty) {
    const hi = `<h1><span class="td-hi">${esc(vm.greeting)}</span><span class="td-hi-p">Today</span></h1>`;
    // An admin can make the first cohort: one tap to Cohorts. An operator can only wait for a power (plain words).
    if (vm.role === 'admin') {
      return `<div class="cm-pg td-pg"><section class="td-view" data-v="today">${hi}<section class="cm-sec" aria-label="Start here"><div class="cm-group">${row({ attrs: 'href="/admin-v2/cohorts#new"', title: 'Create your first cohort', detail: 'Set the tracks, the dates and the groups.' })}</div></section></section></div>`;
    }
    return `<div class="cm-pg td-pg"><section class="td-view" data-v="today">${hi}<p class="cm-lead">${esc(vm.dateLine.split(' · ')[0])}</p><p class="cm-empty td-none cm-sec">No cohort is open to you yet. When the team gives you a power in a cohort, it shows here.</p></section></div>`;
  }
  return `<div class="cm-pg td-pg">
${todayView(vm, on)}
${weekView(vm, on)}
${ranView(vm, on)}
</div>`;
}

export function renderLoading() {
  return `<div class="cm-pg td-pg" aria-busy="true"><section class="td-view"><h1><span class="td-hi">Today</span><span class="td-hi-p">Today</span></h1><p class="cm-lead">Loading what needs you</p><div class="cm-sec"><div class="cm-group td-skel"></div></div></section></div>`;
}

export function renderError(message) {
  need();
  return `<div class="cm-pg td-pg"><section class="td-view"><h1><span class="td-hi">Today</span><span class="td-hi-p">Today</span></h1><div class="cm-empty td-none cm-sec" role="alert"><p class="td-err"><b>Today could not load.</b> ${esc(message || 'Check your connection and try again.')}</p><button type="button" class="cm-btn fill" data-retry>Try again</button></div></section></div>`;
}
