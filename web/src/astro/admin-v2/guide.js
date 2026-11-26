// Admin v2 first-run guide (release 2.11): the Get started card on Today and the Show me around tour. Apple style,
// like a Setup Assistant checklist: calm, skippable, resumable. The shell (shell.js loadGuide) loads this file on Today
// for an admin and passes what it knows; nothing here reads Firebase itself.
//
// THE CARD (under Today's own content, so Needs you stays first): "Get started", then one row a step, each a title,
// one line ("Done", "In Settings", "Optional, in Settings") and a chevron; one tap opens the screen that does it.
// In the order a new founder needs them (first-run test 25 Nov: a form belongs to a cohort, so the cohort comes first):
//   1 Set the home time zone      Settings #zone        done: the org record names a home zone
//   2 Add your team               Team                  done: more than one person on the team
//   3 Connect mail, Calendar and Slack (optional)   Settings #connectors   done: Google Calendar and Slack connected
//                                 (and the mail sender, when the record says)
//   4 Create your first cohort    Cohorts #new (admin v3: Settings #cohort-new)   done: a cohort exists (real data)
//   5 Check the application form  Forms (admin v3: the Suite's /forms/)   done: the form was checked
//   6 Load demo data to try things (optional)           Settings #demo, only on a test host, never aisafetyindia.org
// Progress comes from real data where the source has it (setup(): the orgSettings record, plus teamCount,
// formChecked and demo when known); a step with no answer there is remembered per admin in this browser, and counts
// as done once the admin has opened it. Below the rows: "Show me around" and "Hide the guide" (two quiet buttons,
// no filled one, law 2 and 3). The card shows while there is no cohort or a step that is not optional is open, until
// the admin hides it; "Show the guide again" (the Me menu, search) brings it back and starts the tour.
//
// THE TOUR: five coach marks (the sidebar or tab bar, search, Needs you, More or the Cohort tab, the Me menu), each
// a small dialog beside its target with a spotlight around it: "2 of 5", a title, one line, Skip, Back and Next
// (Done on the last; the one filled button). Keyboard: Tab stays inside, Left and Right move, Esc skips; focus goes
// back where it came from. Screen readers hear each step through the shell's live region. No motion of its own.
//
// Plain ES module with no imports, so the browser and node --test load the same file.

// a test host only (none of the live hosts of shared/sites.js matches it, so no live host list is needed here)
const TEST_HOST = /^(test\.aisafetyindia\.org|localhost|127\.0\.0\.1|\[::1\]|[a-z0-9-]+\.localhost)\.?$/i;
const CONNECTED = new Set(['connected', 'ok', 'on', 'ready', 'live', 'true']);

// the demo data step shows only where trying things is safe: localhost or the test site, never the live site
export const isTestHost = (host) => {
  const h = String(host || '').toLowerCase();
  return TEST_HOST.test(h);
};

// the services step, in the same words as the Setup assistant's last screen (admin-v3/setup.view.js)
export const CONNECT_LABEL = 'Connect mail, Calendar and Slack';

// where a step goes in the new Admin (admin v3), when it is not the page of the same name there
export const V3_PLACES = Object.freeze({
  cohort: Object.freeze({ page: 'settings', hash: '#cohort-new', where: 'Settings' }),
  form: Object.freeze({ path: '/forms/', where: 'Forms' }),
});

export const GUIDE_STEPS = Object.freeze(
  [
    { key: 'zone', label: 'Set the home time zone', page: 'settings', hash: '#zone', where: 'Settings' },
    // the new Admin has no Cohorts or Forms page of its own: a cohort is made in Settings (the Cohorts tile's New
    // cohort sheet) and the form is the Suite's Forms page (V3_PLACES)
    { key: 'cohort', label: 'Create your first cohort', page: 'cohorts', hash: '#new', where: 'Cohorts' },
    { key: 'form', label: 'Check the application form', page: 'forms', hash: '', where: 'Forms' },
    { key: 'team', label: 'Add your team', page: 'team', hash: '', where: 'Team' },
    { key: 'connect', label: CONNECT_LABEL, page: 'settings', hash: '#connectors', where: 'Settings', optional: true },
    { key: 'demo', label: 'Try it with sample people', page: 'settings', hash: '#demo', where: 'Settings', optional: true, testOnly: true },
  ].map((s) => Object.freeze(s)),
);

// ---------- memory (per admin, in this browser; wrapped, never required) ----------

export const memoryKey = (uid, mock) => `aisi:v2:guide:${mock ? 'mock:' : ''}${String(uid || 'me').slice(0, 128)}`;

export function readMemory(raw) {
  let v = null;
  try {
    v = typeof raw === 'string' ? JSON.parse(raw) : raw;
  } catch {
    v = null;
  }
  const done = {};
  if (v && typeof v.done === 'object' && v.done) for (const s of GUIDE_STEPS) if (v.done[s.key] === true) done[s.key] = true;
  return { done, hidden: v?.hidden === true, again: v?.again === true, toured: v?.toured === true };
}

const storage = (win) => ({
  get(k) {
    try {
      return win?.localStorage?.getItem(k) ?? null;
    } catch {
      return null;
    }
  },
  set(k, v) {
    try {
      win?.localStorage?.setItem(k, v);
    } catch {
      /* private window: the progress lasts this visit only */
    }
  },
});

// ---------- the model ----------

const connected = (v) => {
  const w = v && typeof v === 'object' ? v.status : v;
  return w === true || CONNECTED.has(String(w ?? '').toLowerCase());
};

// what the real data says about a step: true, false, or null when the source does not know
export function fromData(key, { setup, cohorts }) {
  if (key === 'cohort') return (cohorts || []).length > 0;
  const s = setup && typeof setup === 'object' ? setup : null;
  if (!s) return null;
  if (key === 'zone') return 'homeZone' in s ? typeof s.homeZone === 'string' && s.homeZone.length > 0 : null;
  if (key === 'team') {
    if (Number.isFinite(s.teamCount)) return s.teamCount > 1;
    return Number.isFinite(s.adminCount) && s.adminCount > 1 ? true : null;
  }
  if (key === 'connect') {
    if (!s.connectors || typeof s.connectors !== 'object') return null;
    const c = s.connectors;
    return connected(c.calendar) && connected(c.slack) && (!('mail' in c) || connected(c.mail)) ? true : null;
  }
  if (key === 'form') return typeof s.formChecked === 'boolean' ? s.formChecked : null;
  if (key === 'demo') return typeof s.demo === 'boolean' ? s.demo : null;
  return null;
}

// input: { me, cohorts, setup, memory, host, href(page, hash) }
// the new Admin's links: href('today') is a page of /admin-v3/
const isV3 = (href) => {
  try {
    return /^\/admin-v3\//.test(String(href('today', '') || ''));
  } catch {
    return false;
  }
};
// a link outside the Admin's pages (the Suite's Forms) keeps only the sample word, as the sidebar's Suite links do
const suiteHref = (path, href) => (/[?&]mock=1(&|#|$)/.test(String(href('today', '') || '')) ? `${path}?mock=1` : path);

export function guideModel({ me, cohorts = [], setup, memory, host, href = (p, h) => `/admin-v2/${p}${h}` }) {
  const mem = readMemory(memory);
  const test = isTestHost(host);
  const v3 = isV3(href);
  const steps = GUIDE_STEPS.filter((s) => !s.testOnly || test).map((s) => {
    const data = fromData(s.key, { setup, cohorts });
    const done = data === true || (data !== false && mem.done[s.key] === true);
    const at = v3 && V3_PLACES[s.key] ? { ...s, ...V3_PLACES[s.key] } : s;
    return { ...at, done, remembered: data == null, href: at.path ? suiteHref(at.path, href) : href(at.page, at.hash) };
  });
  const needed = steps.filter((s) => !s.optional);
  const doneCount = needed.filter((s) => s.done).length;
  const allDone = doneCount === needed.length;
  const admin = me?.role === 'admin';
  const show = admin && !mem.hidden && (mem.again || !(cohorts || []).length || !allDone);
  // the line under the rows counts the rows shown (first-run test: "0 of 4 done" sat under six rows)
  return { show, steps, doneCount, total: needed.length, allDone, shownDone: steps.filter((s) => s.done).length, toured: mem.toured, v3 };
}

const stepLine = (s) => (s.done ? 'Done' : s.testOnly ? 'Optional, in Settings, Data' : s.optional ? `Optional, in ${s.where}` : `In ${s.where}`);

// the new Admin's checklist, from its kit (an inset group of rows, ax-group; today.css draws the circle and the check)
function guideCardV3(vm, deps) {
  const e = deps.esc;
  const rows = vm.steps
    .map(
      (s) =>
        `<li class="ax-row plain gd-r${s.done ? ' done' : ''}"><a class="ax-rowlink" href="${e(s.href)}" data-step="${e(s.key)}"><span class="gd-c" aria-hidden="true">${s.done ? deps.icon('check') : ''}</span><div><b>${e(s.label)}</b><p>${e(stepLine(s))}</p></div><span class="ax-end gd-chev" aria-hidden="true">${deps.icon('chevron-right')}</span></a></li>`,
    )
    .join('');
  const foot = vm.allDone ? 'All set. Hide the guide when you like.' : `${vm.shownDone} of ${vm.steps.length} done`;
  return `<section class="ax-inner gd" aria-labelledby="v2-gd-t">
<h2 class="ax-gh gd-h" id="v2-gd-t" tabindex="-1">Get started</h2>
<ul class="ax-group gd-list">${rows}</ul>
<p class="gd-foot">${e(foot)}</p>
<div class="gd-acts"><button type="button" class="p-button gd-b" data-gd-tour>Show me around</button><button type="button" class="p-button gd-b quiet" data-gd-hide>Hide the guide</button></div>
</section>`;
}

export function guideCardHtml(vm, deps) {
  if (vm.v3) return guideCardV3(vm, deps);
  const e = deps.esc;
  const rows = vm.steps
    .map(
      (s) =>
        `<li><a class="cm-row v2-gd-r${s.done ? ' done' : ''}" href="${e(s.href)}" data-step="${e(s.key)}"><span class="v2-gd-c" aria-hidden="true">${s.done ? deps.icon('check') : ''}</span><span class="cm-rb"><span class="cm-tx"><span class="cm-tt">${e(s.label)}</span><span class="cm-ts">${e(stepLine(s))}</span></span><span class="cm-chev" aria-hidden="true">${deps.icon('chevron-right')}</span></span></a></li>`,
    )
    .join('');
  const foot = vm.allDone ? 'All set. Hide the guide when you like.' : `${vm.shownDone ?? vm.doneCount} of ${vm.steps.length} done`;
  return `<div class="cm-pg v2-gd-pg"><section class="cm-sec v2-gd" aria-labelledby="v2-gd-t">
<h2 class="cm-label" id="v2-gd-t" tabindex="-1">Get started</h2>
<ul class="cm-group">${rows}</ul>
<p class="cm-foot">${e(foot)}</p>
<div class="v2-gd-acts"><button type="button" class="v2-gd-b" data-gd-tour>Show me around</button><button type="button" class="v2-gd-b quiet" data-gd-hide>Hide the guide</button></div>
</section></div>`;
}

// ---------- the tour ----------

// each mark: the target on a desktop or tablet, and on a phone (where the sidebar is the tab bar)
export const TOUR = Object.freeze(
  [
    { key: 'side', target: '#v2-side .v2-nav', title: 'Your sections', text: 'Today and each part of a cohort open from here.', phone: { target: '#v2-tabs', text: 'Today, your cohort and People are one tap away.' } },
    { key: 'find', target: '#v2-qb', title: 'Search everything', text: 'Find any page, person or action by name. Ctrl K opens it anywhere.', phone: { target: '#v2-pqb', text: 'Find any page, person or action by name.' } },
    { key: 'needs', target: '#td-needs-h', title: 'Needs you', text: 'Only what waits for you shows here. Each row opens one sheet.', fallback: { target: '#today h1', text: 'What waits for you shows here, under Needs you.' } },
    { key: 'more', target: '#v2-moreb', title: 'More', text: 'Settings, Applications, Docs and the other sections live here.', phone: { target: '#v2-tabco', title: 'Cohort', text: 'Switch cohort and open its other sections here.' } },
    { key: 'me', target: '#v2-meb', title: 'Your menu', text: 'Your account, the time zone, and this guide again.', phone: { target: '#v2-tabme' } },
  ].map((s) => Object.freeze(s)),
);

const visible = (el) => !!el && el.isConnected && (el.getClientRects?.().length ?? 1) > 0;

// the marks for this size, with their elements; a mark whose target is missing falls back or is left out
export function tourSteps(size, doc) {
  const out = [];
  for (const s of TOUR) {
    const v = size === 'phone' && s.phone ? { ...s, ...s.phone } : s;
    let el = doc.querySelector(v.target);
    let text = v.text;
    if (!visible(el) && s.fallback) {
      el = doc.querySelector(s.fallback.target);
      text = s.fallback.text;
    }
    if (!visible(el)) continue;
    if (s.key === 'needs') el = el.closest?.('section') || el;
    out.push({ key: s.key, title: v.title || s.title, text, el });
  }
  return out;
}

// where a mark goes beside its target (rects relative to the shell's box): right of a tall narrow target (the
// sidebar), else below, else above, kept 16 px inside the box
export function placeMark(t, box, mark, gap = 12, edge = 16) {
  const right = t.left + t.width + gap + mark.w <= box.w - edge;
  const below = t.top + t.height + gap + mark.h <= box.h - edge;
  const above = t.top - gap - mark.h >= edge;
  let side = 'over';
  let left = (box.w - mark.w) / 2;
  let top = box.h - mark.h - edge;
  if (right && t.width < box.w / 3 && t.height >= mark.h) [side, left, top] = ['right', t.left + t.width + gap, t.top];
  else if (below) [side, left, top] = ['below', t.left, t.top + t.height + gap];
  else if (above) [side, left, top] = ['above', t.left, t.top - gap - mark.h];
  else if (right) [side, left, top] = ['right', t.left + t.width + gap, t.top];
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(v, Math.max(lo, hi)));
  return { side, left: Math.round(clamp(left, edge, box.w - mark.w - edge)), top: Math.round(clamp(top, edge, box.h - mark.h - edge)) };
}

export function markHtml(step, i, n, deps) {
  const e = deps.esc;
  const last = i === n - 1;
  return `<p class="v2-tour-n">${i + 1} of ${n}</p>
<h2 id="v2-tour-t">${e(step.title)}</h2>
<p id="v2-tour-d">${e(step.text)}</p>
<div class="v2-tour-acts"><button type="button" class="v2-tour-b quiet" data-skip>Skip</button><span class="sp"></span>${i ? '<button type="button" class="v2-tour-b" data-back>Back</button>' : ''}<button type="button" class="btn btn-primary" data-next>${last ? 'Done' : 'Next'}</button></div>`;
}

// ---------- mount (the browser) ----------

// o: { root, deps: { esc, icon }, review, host, me, cohorts(), size(), href(page, hash), setup?: () => Promise, say(text) }
export function mountGuide(doc, o) {
  const win = doc.defaultView;
  const st = storage(win);
  const key = memoryKey(o.me?.uid, o.review?.mock);
  let mem = readMemory(st.get(key));
  let setup;
  let box = null;
  let tour = null;
  const save = () => st.set(key, JSON.stringify(mem));
  const say = o.say || (() => {});
  const model = () => guideModel({ me: o.me, cohorts: o.cohorts(), setup, memory: mem, host: o.host, href: o.href });

  function place() {
    if (box?.isConnected) return box;
    box = doc.createElement('div');
    box.id = 'v2-gd';
    box.addEventListener('click', onCard);
    const today = doc.getElementById('today');
    if (today) today.after(box);
    else doc.getElementById('v2-content')?.append(box);
    return box;
  }
  function paint() {
    const vm = model();
    // Today's This week and Ran by itself views are one page each; the card belongs to Today itself
    if (!vm.show || /^#(week|ran)$/.test(win.location.hash || '')) {
      if (box) {
        box.hidden = true;
        box.innerHTML = '';
      }
      return vm;
    }
    place();
    box.hidden = false;
    box.innerHTML = guideCardHtml(vm, o.deps);
    return vm;
  }
  function onCard(e) {
    const row = e.target.closest?.('[data-step]');
    if (row) {
      const s = model().steps.find((x) => x.key === row.dataset.step);
      // a step the data cannot answer counts as done once it has been opened
      if (s?.remembered) {
        mem.done[s.key] = true;
        save();
      }
      return;
    }
    if (e.target.closest?.('[data-gd-tour]')) return startTour(e.target.closest('[data-gd-tour]'));
    if (e.target.closest?.('[data-gd-hide]')) {
      mem = { ...mem, hidden: true, again: false };
      save();
      paint();
      doc.getElementById('v2-content')?.focus?.({ preventScroll: true });
      say('Guide hidden. Show it again from your menu.');
    }
  }

  // ----- the tour -----
  function endTour(restore = true) {
    if (!tour) return;
    const t = tour;
    tour = null;
    t.spot.remove();
    t.dlg.remove();
    win.removeEventListener('resize', t.position);
    doc.removeEventListener('click', t.outside, true);
    o.root.removeEventListener('scroll', t.position, true);
    t.ro?.disconnect();
    mem = { ...mem, toured: true };
    save();
    if (restore && t.from?.isConnected) t.from.focus();
  }
  function startTour(from) {
    endTour(false);
    const steps = tourSteps(o.size(), doc);
    if (!steps.length) return null;
    const spot = doc.createElement('div');
    spot.className = 'v2-tour-spot';
    spot.setAttribute('aria-hidden', 'true');
    const dlg = doc.createElement('div');
    dlg.className = 'v2-tour';
    dlg.setAttribute('role', 'dialog');
    dlg.setAttribute('aria-modal', 'true');
    dlg.setAttribute('aria-labelledby', 'v2-tour-t');
    dlg.setAttribute('aria-describedby', 'v2-tour-d');
    o.root.append(spot, dlg);
    let i = 0;
    const position = () => {
      const s = steps[i];
      if (!s?.el?.isConnected) return;
      const r = s.el.getBoundingClientRect();
      const b = o.root.getBoundingClientRect();
      const t = { left: r.left - b.left, top: r.top - b.top, width: r.width, height: r.height };
      Object.assign(spot.style, { left: `${t.left - 4}px`, top: `${t.top - 4}px`, width: `${t.width + 8}px`, height: `${t.height + 8}px` });
      const p = placeMark(t, { w: b.width, h: b.height }, { w: dlg.offsetWidth, h: dlg.offsetHeight });
      Object.assign(dlg.style, { left: `${p.left}px`, top: `${p.top}px` });
      dlg.dataset.side = p.side;
    };
    const show = (j) => {
      i = Math.max(0, Math.min(j, steps.length - 1));
      const s = steps[i];
      s.el.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
      dlg.innerHTML = markHtml(s, i, steps.length, o.deps);
      position();
      dlg.querySelector('[data-next]')?.focus();
      say(`${i + 1} of ${steps.length}. ${s.title}. ${s.text}`);
    };
    dlg.addEventListener('click', (e) => {
      if (e.target.closest('[data-next]')) return i === steps.length - 1 ? endTour() : show(i + 1);
      if (e.target.closest('[data-back]')) return show(i - 1);
      if (e.target.closest('[data-skip]')) return endTour();
    });
    dlg.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        return endTour();
      }
      if (e.key === 'ArrowRight' && i < steps.length - 1) return show(i + 1);
      if (e.key === 'ArrowLeft' && i > 0) return show(i - 1);
      if (e.key !== 'Tab') return;
      const btns = [...dlg.querySelectorAll('button')];
      const k = btns.indexOf(doc.activeElement);
      e.preventDefault();
      btns[(k + (e.shiftKey ? -1 : 1) + btns.length) % btns.length]?.focus();
    });
    win.addEventListener('resize', position);
    o.root.addEventListener('scroll', position, true);
    const ro = win.ResizeObserver ? new win.ResizeObserver(position) : null;
    ro?.observe(o.root);
    // a click outside the mark skips the tour (registered after the click that opened it)
    const outside = (e) => {
      if (tour && !dlg.contains(e.target)) endTour(false);
    };
    win.setTimeout(() => tour?.dlg === dlg && doc.addEventListener('click', outside, true), 0);
    tour = { spot, dlg, position, ro, outside, from: from || doc.activeElement };
    show(0);
    return tour;
  }

  win.addEventListener('hashchange', paint);
  const ready = o.setup
    ? Promise.resolve()
        .then(() => o.setup())
        .then((s) => {
          setup = s && typeof s === 'object' ? s : null;
        })
        .catch(() => {
          setup = null;
        })
        .then(paint)
    : Promise.resolve(paint());

  return {
    ready,
    refresh: paint,
    model,
    startTour,
    endTour,
    // the Me menu's "Show the guide again": the card comes back (even when everything is done) and the tour starts
    async reopen({ tour: withTour = false, from } = {}) {
      mem = { ...mem, hidden: false, again: true };
      save();
      await ready;
      paint();
      if (withTour) startTour(from);
      else doc.getElementById('v2-gd-t')?.focus();
    },
  };
}
