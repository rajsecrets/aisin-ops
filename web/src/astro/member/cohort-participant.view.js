// Participant dashboard (task T27): the HTML of the four tabs from cohort-participant.model.js's view model. Pure
// string building; every value goes through esc() (src/static/esc.js, the one escape). Styles: cohort-participant.css.
//
// Layout, in the zen look (typography first, one big thing, the rest quiet):
//   phone (under 1024 px)   one tab at a time, the floating tab bar at the bottom (calm pass, course.html)
//   wide (1024 px and up)   the tabs become a quiet rail on the left; Today stays one column of 600 px
// Every panel is in the page; the client shows one and hides the rest (no motion: the account pages switch at once).

import { esc } from '../../static/esc.js';
import { avatarImg } from '../../static/cohort/avatar.js';
import { icon } from '../../static/vendor/lucide.js';

const TAB_ICON = { today: 'today', course: 'read', group: 'people', me: 'user' };
const ext = (l) => (l?.external ? ' target="_blank" rel="noopener"' : '');
const chev = () => `<span class="cp-chev" aria-hidden="true">${icon('chevronRight', { size: 16 })}</span>`;

function btn(l, cls = 'btn btn-primary') {
  if (!l) return '';
  const ic = l.icon ? icon(l.icon, { size: 20 }) : '';
  return `<a class="${cls}" href="${esc(l.href)}"${ext(l)}>${ic}<span>${esc(l.label)}</span></a>`;
}

function row(r, { lab = 'cp-lab2' } = {}) {
  if (!r) return '';
  const body = `<span class="cp-rt"><b>${esc(r.text ?? r.label)}</b>${r.sub ? `<span>${esc(r.sub)}</span>` : ''}</span>${r.value ? `<span class="${lab}">${esc(r.value)}</span>` : ''}`;
  return r.href ? `<a class="cp-row" href="${esc(r.href)}">${body}${chev()}</a>` : `<div class="cp-row">${body}</div>`;
}

const chip = (c) => `<span class="cp-chip ${esc(c.tone)}">${esc(c.text)}</span>`;

// ---------- Today: the one next thing (calm pass, mockups/cohort-admin/apple-pass-2/course.html) ----------
// The time is the label, the session is the title, one filled button, then two rows: Before you join (a sheet) and
// Your course. The greeting and the date line merge into the label; the weeks, the group and Make a change live on
// their tabs. Every part of the moment keeps one home: buttons, rows, the sheet or a small line under them.

const cr = (title, sub, end) => `<span class="cp-rb"><span class="cp-rt"><b>${esc(title)}</b>${sub ? `<span>${esc(sub)}</span>` : ''}</span>${end || ''}</span>`;
const linkRow = (r) => `<a class="cp-row" href="${esc(r.href)}"${ext(r)}>${cr(r.title, r.sub, `${r.value ? `<span class="cp-lab2">${esc(r.value)}</span>` : ''}${chev()}`)}</a>`;

function beforeRows(m) {
  return (m.acts || []).map((a) => linkRow({ title: a.label, sub: a.sub, href: a.href }));
}

function momentCard(m, vm) {
  if (!m) return '';
  const label = m.label || m.eyebrow;
  const title = m.name || m.title;
  let lead = m.lead || m.text || '';
  const foot = [];
  if (m.kind === 'missed' && lead.includes('. ')) {
    const k = lead.indexOf('. ') + 1;
    foot.push(lead.slice(k).trim());
    lead = lead.slice(0, k);
  }
  if (m.kind === 'open' && m.box) {
    lead = `${m.box.title} ${m.box.text}`;
    foot.push(m.text);
  } else if (m.box) foot.push(`${m.box.title} ${m.box.text}`);
  const acts = [];
  if (m.primary) acts.push(btn(m.primary, m.primary.secondary ? 'btn cp-gray' : 'btn cp-fill'));
  if (m.feedback) {
    const fill = !m.primary || m.primary.secondary;
    acts.push(btn({ label: m.feedback.label, href: m.feedback.href }, fill ? 'btn cp-fill' : 'btn cp-gray'));
    if (m.feedback.sub) foot.unshift(`Feedback: ${m.feedback.sub}.`);
  }
  if (m.claim) acts.push(`<button type="button" class="btn cp-gray cp-claim" data-claim="${esc(m.claim.sessionId)}">${esc(m.claim.label)}</button>`);
  const rows = [];
  if (m.acts?.length || m.prep) {
    const n = (m.acts || []).find((a) => a.icon === 'read');
    const sub = [m.prep || (m.acts || []).some((a) => a.icon === 'doc') ? 'Your row' : '', n ? n.label : ''].filter(Boolean).join(' and ');
    rows.push(`<button type="button" class="cp-row" data-sheet="cp-before" aria-haspopup="dialog">${cr('Before you join', sub, chev())}</button>`);
  }
  // missed: the first group this week is the button; the others are rows
  // the first group this week is the button; who leads it and its seats are on the next screen (Requests)
  const [, ...others] = m.options || [];
  for (const o of others) rows.push(linkRow(o));
  // the alternatives as rows; "send that group's form" is said again when the visit is booked (Requests, Done)
  for (const a of m.alt || []) if (a.href) rows.push(linkRow({ title: a.label.replace(/^Or /, '').replace(/\.$/, '').replace(/^m/, 'M'), href: a.href }));
  const p = vm.progress;
  if (p && vm.state !== 'none') rows.push(`<a class="cp-row" href="#course">${cr('Your course', p.summary, `${m.risk ? '<span class="cp-word warn">At risk</span>' : ''}${chev()}`)}</a>`);
  const notes = [
    m.risk ? `<p class="cp-foot cp-risk">${esc(m.risk)}</p>` : '',
    m.sentNote ? `<p class="cp-foot cp-done">${icon('attended', { size: 16 })}<span>${esc(m.sentNote)}</span></p>` : '',
    ...foot.filter(Boolean).map((t) => `<p class="cp-foot">${esc(t)}</p>`),
    m.claim ? '<p class="cp-foot cp-claim-say" role="status"></p>' : '',
  ].join('');
  const sheet = m.acts?.length || m.prep
    ? `<dialog class="cp-sheet" id="cp-before" aria-labelledby="cp-before-h"><div class="cp-sheet-bar"><button type="button" class="cp-x" data-close aria-label="Close">${icon('close', { size: 16 })}</button></div><h2 id="cp-before-h">Before you join</h2>${beforeRows(m).length ? `<div class="cp-group cp-list">${beforeRows(m).join('')}</div>` : ''}${m.prep ? `<p class="cp-foot">${esc(m.prep.text)}</p>` : ''}</dialog>`
    : '';
  return `<section class="cp-moment k-${esc(m.kind)}" aria-labelledby="cp-h-today">
  <p class="cp-label">${esc(label)}</p>
  <h1 class="cp-title" id="cp-h-today" tabindex="-1">${esc(title)}</h1>
  ${lead ? `<p class="cp-lead">${esc(lead)}</p>` : ''}
  ${acts.length ? `<div class="cp-acts">${acts.join('')}</div>` : ''}
  ${rows.length ? `<div class="cp-group cp-list cp-rows">${rows.join('')}</div>` : ''}
  ${notes}
</section>${sheet}`;
}

// ---------- the certificate strip ----------

function strip(p, big) {
  const cells = [];
  p.cells.forEach((c, i) => {
    const mark = c.k === 'd' ? icon('approve', { size: 16 }) : c.k === 'x' ? icon('close', { size: 16 }) : '';
    cells.push(`<li class="cp-c ${esc(c.k)}" title="${esc(c.title)}"><i>${mark}</i>${big ? `<span aria-hidden="true">${esc(String(c.label).replace(/^Class /, ''))}</span>` : ''}<span class="sr">${esc(c.title)}</span></li>`);
    if (i + 1 === p.goalAfter && p.goalAfter < p.cells.length) cells.push(`<li class="cp-goal" aria-hidden="true"><b>Needs ${esc(p.goalAfter)}</b></li>`);
  });
  if (p.reflection) cells.push(`<li class="cp-c sv" title="Course reflection"><i></i>${big ? '<span>Reflection</span>' : ''}<span class="sr">Course reflection</span></li>`);
  return `<ol class="cp-cells${big ? ' big' : ''}">${cells.join('')}</ol>`;
}

function progressCard(p) {
  if (!p) return '';
  const [n, ...rest] = p.summary.split(' ');
  return `<section class="cp-card cp-prog" aria-labelledby="cp-p-h">
  <div class="cp-ph"><h2 id="cp-p-h">Your certificate</h2><span><em>${esc(n)}</em> ${esc(rest.join(' '))}</span></div>
  ${strip(p, true)}
  <p class="cp-pn">${esc(p.text)}</p>
</section>`;
}

// ---------- the panels ----------

function weeksList(vm, idPrefix) {
  // a week is one row (title, one line, one status word); its readings and the session doc open under it (law 9)
  const rows = vm.weeks
    .map((w) => {
      const when = [w.when, w.readingsText].filter(Boolean).map(esc).join(' · ');
      const head = `<span class="cp-wn" aria-hidden="true">${esc(w.n)}</span>
  <div class="cp-wt"><b><span class="sr">Week ${esc(w.n)}: </span>${esc(w.title)}</b>${chip(w.chip)}${idPrefix ? '' : `<span>${when}</span>`}</div>`;
      const more = idPrefix && (w.readings.length || w.doc)
        ? `<ul class="cp-reads"><li class="cp-rwhen">${when}</li>${w.readings.map((r) => `<li>${r.href ? `<a href="${esc(r.href)}" target="_blank" rel="noopener">${esc(r.title)}</a>` : esc(r.title)}${r.minutes ? ` <span>${esc(r.minutes)} min</span>` : ''}</li>`).join('')}${w.doc ? `<li><a class="cp-lk" href="${esc(w.doc)}">Class doc<span class="sr">, week ${esc(w.n)}</span></a></li>` : ''}</ul>`
        : '';
      const body = more ? `<details class="cp-wd"><summary class="cp-wk">${head}${chev()}</summary>${more}</details>` : `<div class="cp-wk">${head.replace('</div>', idPrefix && when ? `<span>${when}</span></div>` : '</div>')}</div>`;
      return `<li class="cp-wi${w.now ? ' now' : ''}"${idPrefix ? ` id="${esc(w.id)}"` : ''}>${body}</li>`;
    })
    .join('');
  const refl = vm.reflectionRow ? `<div class="cp-group cp-list">${row(vm.reflectionRow)}</div>` : '';
  return `<ol class="cp-group cp-weeks">${rows}</ol>${refl}`;
}

function face(p, size) {
  return avatarImg(p.uid, { name: p.name === 'You' ? '' : p.name, size });
}

function groupBody(g, compact) {
  if (!g) return '';
  if (g.none) return `<div class="cp-card cp-empty"><p>${esc(g.text)}</p></div>`;
  const fac = g.facilitators.map((f) => `<div class="cp-row">${face(f, 36)}<span class="cp-rt"><b>${esc(f.name)}</b><span>${esc(f.role)}</span></span></div>`).join('');
  const shown = g.members.filter((m) => !m.me);
  const members = compact
    ? `<div class="cp-row"><span class="cp-stack">${shown.map((m) => face(m, 28)).join('')}</span><span class="cp-names">${esc(shown.map((m) => m.name).filter(Boolean).join(', ') || g.count)}</span></div>`
    : '';
  const slack = g.slack ? row({ text: 'Slack', sub: g.slack.name, href: g.slack.href }) : '';
  const meet = g.meet ? row({ text: 'Google Meet', sub: 'Same link every week', href: g.meet.href }) : '';
  const top = `<div class="cp-group cp-list">${fac}${members}${compact ? slack : ''}</div>`;
  if (compact) return top;
  const grid = `<h3 class="cp-gh">${esc(g.count)}</h3><ul class="cp-group cp-mem">${g.members.map((m) => `<li>${face(m, 40)}<span>${esc(m.name || ' ')}</span></li>`).join('')}</ul>${g.namesMissing ? '<p class="cp-quiet">First names show once the team shares the group list.</p>' : ''}`;
  const links = slack || meet ? `<div class="cp-group cp-list">${slack}${meet}</div>` : '';
  const sw = g.switchWeek ? `<div class="cp-group cp-list">${row({ text: g.switchWeek.label, sub: g.switchWeek.sub, href: g.switchWeek.href })}</div>` : '';
  return `${top}${grid}${links}${sw}`;
}

function changesList(vm) {
  if (!vm.changes?.length) return '';
  return `<div class="cp-group cp-list cp-chg">${vm.changes.map((c) => row({ text: c.label, sub: c.sub, href: c.href })).join('')}</div>`;
}

function todayPanel(vm, on) {
  return `<section class="cp-panel" id="today" data-tab="today" aria-labelledby="cp-h-today"${on ? '' : ' hidden'}>
  ${momentCard(vm.moment, vm)}
</section>`;
}

function coursePanel(vm, on) {
  return `<section class="cp-panel" id="course" data-tab="course" aria-labelledby="cp-h-course"${on ? '' : ' hidden'}>
  <header class="cp-head"><div><p class="cp-label">${esc(vm.courseTitle || 'Your course')}</p><h1 class="cp-title" id="cp-h-course" tabindex="-1">Course</h1></div></header>
  ${progressCard(vm.progress)}
  ${vm.weeks?.length ? weeksList(vm, 'course') : '<div class="cp-card cp-empty"><p>Your weeks show here once you join a cohort.</p></div>'}
</section>`;
}

function groupPanel(vm, on) {
  const g = vm.group;
  const title = g && !g.none ? g.title : 'Group';
  return `<section class="cp-panel" id="group" data-tab="group" aria-labelledby="cp-h-group"${on ? '' : ' hidden'}>
  <header class="cp-head"><div>${g?.when ? `<p class="cp-label">${esc(g.when)}</p>` : ''}<h1 class="cp-title" id="cp-h-group" tabindex="-1">${esc(title)}</h1>${g?.theirs ? `<p class="cp-lead">${esc(g.theirs)}</p>` : ''}</div></header>
  ${g ? groupBody(g, false) : '<div class="cp-card cp-empty"><p>Your group shows here once you join a cohort.</p></div>'}
</section>`;
}

function mePanel(vm, on) {
  const me = vm.me;
  if (!me) {
    return `<section class="cp-panel" id="me" data-tab="me" aria-labelledby="cp-h-me"${on ? '' : ' hidden'}><header class="cp-head"><div><h1 class="cp-title" id="cp-h-me" tabindex="-1">Me</h1></div></header><div class="cp-group cp-list">${row({ text: 'Account settings', href: '/account/settings' })}</div></section>`;
  }
  // three groups at most (law 14): you and this device, the certificate and your requests, Make a change
  const sec = (h, body) => (body ? `<h2 class="cp-gh">${esc(h)}</h2>${body}` : '');
  const list = (...rows) => {
    const r = rows.filter(Boolean).map((x) => row(x)).join('');
    return r ? `<div class="cp-group cp-list">${r}</div>` : '';
  };
  const named = (title, r) => r && { text: title, sub: [r.text, r.sub].filter(Boolean).join(', '), href: r.href };
  const certs = me.certs.length ? me.certs.map((c) => ({ text: c.label, sub: c.sub, href: c.href })) : [me.certificate && { text: 'Certificate', sub: [me.certificate.text, me.certificate.sub].filter(Boolean).join('. '), href: me.certificate.href }];
  const reqs = me.requests.map((r) => row({ text: r.label, sub: [r.status, r.when].filter(Boolean).join(' · '), value: 'See or cancel', href: r.href }, { lab: 'cp-a' })).join('');
  const certRows = certs.filter(Boolean).map((x) => row(x)).join('');
  return `<section class="cp-panel" id="me" data-tab="me" aria-labelledby="cp-h-me"${on ? '' : ' hidden'}>
  <header class="cp-head"><div><p class="cp-label">${esc(me.small)}</p><h1 class="cp-title" id="cp-h-me" tabindex="-1">Me</h1></div></header>
  ${list(named('Free hours', me.freeHours), named('Time zone', me.zone), named('Notifications', me.notifications), { text: 'Get the app', sub: 'Reminders and the feedback form, one tap away', href: '/app' }, { text: 'Community', sub: 'Find a mentor or a collaborator, and choose who sees you', href: '/account/people' }, { text: 'Report a problem', href: '/report?from=/account/course' })}${vm.calendarNote ? `<p class="cp-foot">${esc(vm.calendarNote)}</p>` : ''}
  ${sec(me.requests.length ? 'Certificate and requests' : 'Certificate', certRows || reqs ? `<div class="cp-group cp-list">${certRows}${reqs}</div>` : '')}
  ${sec('Make a change', changesList(vm))}
  ${me.leave ? `<p class="cp-quiet cp-leave"><a href="${esc(me.leave.href)}">${esc(me.leave.label)}</a></p>` : ''}
</section>`;
}

function tabBar(vm, active) {
  return `<nav class="cp-tabs" aria-label="Your course">${vm.tabs
    .map((t) => `<a href="#${esc(t.id)}" data-tab-link="${esc(t.id)}"${t.id === active ? ' aria-current="page"' : ''}>${icon(TAB_ICON[t.id], { size: 24 })}<span>${esc(t.label)}</span></a>`)
    .join('')}</nav>`;
}

/** The whole dashboard. `active` is the tab to show first. */
export function render(vm, active = 'today') {
  const tab = vm.tabs.some((t) => t.id === active) ? active : 'today';
  // the thin course bar merged into the Your course row (2 of 6 attended): DECLUTTER.md, Course
  const problems = vm.problems?.length ? '<p class="cp-note" role="status">Some parts did not load. Refresh the page to try again.</p>' : '';
  const panels = [todayPanel(vm, tab === 'today'), coursePanel(vm, tab === 'course'), groupPanel(vm, tab === 'group'), mePanel(vm, tab === 'me')];
  return `<div class="cp-shell" data-active="${esc(tab)}">${tabBar(vm, tab)}<div class="cp-main">${problems}${panels.join('')}</div></div>`;
}

/** The screen before data arrives, and the ones without data (sign in, error). */
export function renderMessage(kind) {
  const M = {
    loading: ['Loading your course', ''],
    signin: ['Sign in to see your course', '<p><a class="btn btn-primary" id="cp-signin" href="/signin">Sign in</a></p>'],
    error: ['Something went wrong', '<p class="cp-meta">Refresh the page to try again. If it keeps happening, <a href="mailto:contact@aisafetyindia.org">write to us</a>.</p>'],
  };
  const [h, body] = M[kind] || M.error;
  if (kind === 'loading') return `<p class="cp-load" role="status">${esc(h)}</p>`;
  return `<section class="cp-card cp-msg" aria-labelledby="cp-msg-h"><h1 id="cp-msg-h" tabindex="-1">${esc(h)}</h1>${body}</section>`;
}
