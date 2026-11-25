// The new Admin (v3), Feedback, in the Apple look (owner approved 18 Nov 2026, mockups/admin-desk/apple-feedback.src.html,
// with the fixes in mockups/admin-desk/REVIEW-APPLE.md). Pure string building; every value goes through esc()
// (src/static/esc.js, passed in with useEscape).
//
// Data and taps are admin v2's: feedback.model.js builds the view model and admin-v2/feedback.client.js runs the page,
// calling this module through its views option (it hands over the model module and the input as well, so the trend can
// be built week by week with the same rules). The hooks that client wires to are kept:
//   data-group="all" | "<groupId>"   the group filter (redraws in place)
//   data-retry                       Try again after an error
//   .fb-view[data-v="main"], #fb-h1  the view the client looks for, and where focus goes back to
//
// The page, as drawn (M8, approved 24 Nov 2026: one working part instead of the three number tiles):
//   the group filter (All groups, then each group), in the toolbar beside the title
//   one line: the average across the classes, the week that dipped, how many sent the form
//   the score strips: one row per class, ten cells filled up to its average (the form saves an average per class, not
//     each score, so the strip shows where the average sits), light crimson when the average is 4 or under; a click
//     shows that week's words
//   What people said (that week's words, without names); right click a comment to copy it
// The scale is the form's own (feedback.model.js SCALE_MAX, out of 10). Words told to the team privately and answers
// hidden from the facilitator are never shown here.

import * as NS from './nextstep.js';
import { plain } from './plain.js';

let esc = null;
export function useEscape(fn) {
  if (typeof fn !== 'function' || fn(`<"&'>`) !== '&lt;&quot;&amp;&#39;&gt;') throw new TypeError('useEscape needs esc() from src/static/esc.js');
  esc = fn;
  NS.useEscape(fn);
}
const need = () => {
  if (!esc) throw new Error('admin-v3/feedback.view.js: call useEscape(esc) first');
};

const SCALE = 10;
const one = (x) => (Number.isFinite(x) ? (Math.round(x * 10) / 10).toFixed(1) : null);

/**
 * The numbers across every week that has started, with the same access rules as the page (M.buildFeedback per week):
 * { weeks: [{ n, avg, answers }], avg, sent, expected, answers }
 */
export function trend(vm, M, input) {
  const out = { weeks: [], avg: null, sent: 0, expected: 0, answers: 0 };
  if (!M || !input || !Array.isArray(vm.weeks)) return out;
  let sum = 0;
  let weight = 0;
  for (const n of vm.weeks) {
    const w = M.buildFeedback({ ...input, week: n, group: vm.group });
    let s = 0;
    let wt = 0;
    let answers = 0;
    for (const r of w.rows) {
      if (r.none) continue;
      answers += r.sent;
      out.expected += r.expected;
      const v = Number(r.scores?.value);
      if (r.sent > 0 && Number.isFinite(v)) {
        s += v * r.sent;
        wt += r.sent;
      }
    }
    out.answers += answers;
    out.sent += answers;
    sum += s;
    weight += wt;
    out.weeks.push({ n, avg: wt ? s / wt : null, answers });
  }
  out.avg = weight ? sum / weight : null;
  return out;
}

/** The group filter, as drawn in the toolbar beside the title (afterDraw puts it in the frame's #ax-sub; feedback.astro
 * passes its taps to the client as data-group taps). */
export function filterHtml(vm) {
  need();
  if (!vm || vm.empty || !vm.tabs || vm.tabs.length < 3) return '';
  const b = vm.tabs
    .map((t) => `<button type="button" class="ax-fb-tab" data-group="${esc(t.id)}" aria-pressed="${t.on ? 'true' : 'false'}">${esc(t.id === 'all' ? t.label : t.name || t.label)}</button>`)
    .join('');
  // a phone-wide toolbar shows only the chosen group as one capsule; a tap opens the same list as a menu (feedback.astro)
  const on = vm.tabs.find((t) => t.on) || vm.tabs[0];
  const pick = `<button type="button" class="ax-fb-pick" data-fbpick aria-haspopup="menu" aria-label="${esc(`Show feedback from: ${on.id === 'all' ? on.label : on.name || on.label}`)}">${esc(on.id === 'all' ? on.label : on.name || on.label)}<svg class="ax-ic" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M7 10l5 5 5-5"/></svg></button>`;
  return `<div class="ax-fb-seg" role="group" aria-label="Show feedback from">${b}</div>${pick}`;
}

/** One line: the average across the classes, the week that dipped, how many sent the form. */
export function leadHtml(vm, t) {
  need();
  const share = t.expected ? `${Math.round((t.sent / t.expected) * 100)}%` : '0%';
  const answers = `${t.answers} ${t.answers === 1 ? 'answer' : 'answers'} so far`;
  if (!vm.showScores) return `<div class="fb-lead2"><span>${esc(`${share} sent the form, ${answers}.`)}</span></div>`;
  const done = t.weeks.filter((w) => w.avg != null);
  const low = done.length > 1 ? done.reduce((x, y) => (y.avg < x.avg ? y : x)) : null;
  const dip = low && t.avg != null && t.avg - low.avg >= 1 ? ` <em>${esc(`Week ${low.n} dipped to ${one(low.avg)}`)}</em>.` : '';
  const across = `is the average across ${done.length} ${done.length === 1 ? 'class' : 'classes'}.`;
  return `<div class="fb-lead2"><b>${esc(t.avg == null ? 'No score yet' : `${one(t.avg)} of ${SCALE}`)}</b><span>${t.avg == null ? '' : esc(across)}${dip} ${esc(`${share} sent the form, ${answers}.`)}</span></div>`;
}

/** The score strips: one row per class (week), ten cells filled up to its average, light crimson when the average is 4
 * or under, a dot at the average. A click shows that week's words (data-week, the client's own tap). */
export function stripsHtml(vm, t) {
  need();
  if (!vm.showScores || !t.weeks.length) return '';
  const cells = (avg) => {
    const r = avg == null ? 0 : Math.round(avg);
    const lo = avg != null && avg <= 4; // the average itself is low: the whole fill turns light crimson
    return Array.from({ length: SCALE }, (_, i) => `<i${i < r || i + 1 === r ? ` class="${[lo && i < r ? 'lo' : '', i < r ? 'on' : '', i + 1 === r ? 'md' : ''].filter(Boolean).join(' ')}"` : ''}></i>`).join('');
  };
  const rows = t.weeks
    .map((w) => {
      const on = vm.week === w.n;
      const label = w.avg == null ? `Week ${w.n}, no answers yet` : `Week ${w.n}, average ${one(w.avg)} of ${SCALE} from ${w.answers} ${w.answers === 1 ? 'answer' : 'answers'}`;
      return `<button type="button" class="fb-row${w.avg == null ? ' later' : ''}" data-week="${esc(w.n)}" data-ctx="week" aria-pressed="${on}" aria-label="${esc(label)}"><span class="fb-w">${esc(`Week ${w.n}`)}</span><span class="fb-cells" aria-hidden="true">${cells(w.avg)}</span><span class="fb-m">${w.avg == null ? '<small>No answers yet</small>' : `<b>${esc(one(w.avg))}</b><small>${w.avg <= 4 ? '<em>Low</em>, ' : ''}${esc(`${w.answers} ${w.answers === 1 ? 'answer' : 'answers'}`)}</small>`}</span></button>`;
    })
    .join('');
  const scale = `<div class="fb-scale" aria-hidden="true"><span>Class</span><span class="fb-cells">${Array.from({ length: SCALE }, (_, i) => `<span>${i + 1}</span>`).join('')}</span><span>Average</span></div>`;
  return `<section class="fb-strips" aria-label="The score of each class">${scale}${rows}</section>`; // no legend: a low week says "Low" on its own number (audit 25 Nov)
}

function said(vm) {
  if (!vm.showWords) return '';
  const name = (id) => vm.tabs.find((x) => x.id === id)?.name || '';
  const quotes = [];
  for (const c of vm.cards || []) {
    if (c.hidden) continue;
    for (const p of c.parts) {
      if (p.key === 'private') continue; // told the team privately: never shown in a list
      quotes.push(`<li class="ax-fb-q" data-fbq tabindex="0"><p>${esc(p.text)}</p><span>${esc([name(c.groupId), vm.week ? `week ${vm.week}` : ''].filter(Boolean).join(', '))}</span></li>`);
    }
  }
  const body = quotes.length ? `<ul class="ax-group">${quotes.join('')}</ul>` : '<p class="ax-group ax-empty">Nobody has written anything this week yet.</p>';
  return `<h2 class="ax-gh">What people said${vm.week ? `<span>${esc(`Week ${vm.week}, everyone who wrote, ${quotes.length}`)}</span>` : ''}</h2>${body}`;
}

/** The whole page. M and input come from the admin v2 client (the model module and its input), for the trend. */
export function renderFeedback(vm, _ui = {}, M = null, input = null) {
  need();
  if (vm.empty) {
    return `<section class="fb-view ax-inner ax-fb" data-v="main"><h1 class="vh" id="fb-h1" tabindex="-1">Feedback</h1><p class="ax-group ax-empty">${esc(`${vm.cohortName || 'This cohort'} has no groups yet. Feedback shows here from the first class.`)}</p></section>`;
  }
  const t = trend(vm, M, input);
  return `<section class="fb-view ax-inner ax-fb" data-v="main"><h1 class="vh" id="fb-h1" tabindex="-1">Feedback</h1>
${leadHtml(vm, t)}
${stripsHtml(vm, t)}
${said(vm)}
</section>`;
}

/** After each draw: the group filter beside the toolbar title (the frame's #ax-sub), as drawn, keeping the keyboard on
 * the button it was on. */
export function afterDraw(vm, root) {
  const doc = root?.ownerDocument;
  // the Next line (nextstep.js): every group has finished, so Certificates is next. The frame's cohort says so (its
  // status); the review stand-in (?cohortstatus=) stands for the sample cohort. Not on an empty cohort.
  const win = doc?.defaultView;
  const here = win?.location;
  const status = NS.statusNow(win?.aisinShell?.cohort, NS.reviewStatus(here?.search, here?.hostname));
  NS.putNext(root?.querySelector?.(':scope > .fb-view'), vm?.empty ? null : NS.nextNote('feedback', { status, shell: win?.aisinShell ?? null }));
  const sub = doc?.getElementById('ax-sub');
  if (!sub) return;
  const was = doc.activeElement?.closest?.('#ax-sub [data-group]') ? vm?.tabs?.find((x) => x.on)?.id : null;
  sub.innerHTML = filterHtml(vm);
  if (was) sub.querySelector(`[data-group="${CSS.escape(was)}"]`)?.focus();
}

export function renderLoading() {
  return '<section class="fb-view ax-inner ax-fb" data-v="main" aria-busy="true"><h1 class="vh" id="fb-h1">Feedback</h1><p class="ax-fb-lead" role="status">Loading the answers</p></section>';
}

export function renderError(message) {
  need();
  return `<section class="fb-view ax-inner ax-fb" data-v="main"><h1 class="vh" id="fb-h1">Feedback</h1><div class="ax-group ax-empty" role="alert"><p><b>Feedback could not load.</b> ${esc(plain(message, '') || 'Check your connection and try again.')}</p><button type="button" class="p-button ax-fb-btn" data-retry>Try again</button></div></section>`;
}
