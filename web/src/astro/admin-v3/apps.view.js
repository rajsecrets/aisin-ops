// The new Admin (v3), Apps: the one short list of the suite's apps (docs/build/ADMIN-V3-APPS-PLAN.md).
// The question the page answers: "Which apps can I open?"
// Pure string building: no DOM, no clock. Every value goes through esc() (src/static/esc.js, passed in with useEscape).
//
// The page, as drawn (one white group, one row per app, nothing else):
//   a live app      a link: grey line icon, the name, one quiet line, a faint chevron. Opens in the same tab.
//   a coming app    not a link: the same icon, name and line, and the quiet word "Coming" at the right end.
//   a candidate     not drawn. It is not approved, so the page does not promise it.
// The list itself is APPS in shell.views.js, the same one the menu's Apps group reads.
import { APPS, appHref, isLive, svg } from './shell.views.js';

let esc = null;
export function useEscape(fn) {
  if (typeof fn !== 'function' || fn(`<"&'>`) !== '&lt;&quot;&amp;&#39;&gt;') throw new TypeError('useEscape needs esc() from src/static/esc.js');
  esc = fn;
}
const need = () => {
  if (!esc) throw new Error('admin-v3/apps.view.js: call useEscape(esc) first');
};

const CHEV = '<svg class="ax-ic" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M9 5l7 7-7 7" stroke-width="2.4"/></svg>';

// what the page shows: the live apps first, then the coming ones, each in the order of APPS. mock: review mode, so a
// link opens the app's own sample. list: the apps to read (APPS unless a test passes its own).
export function appsVm({ mock = false, list = APPS } = {}) {
  const row = (a) => ({ key: a.key, name: a.name, line: a.line, href: appHref(a, mock), coming: !isLive(a), inside: !!a.inside });
  const live = list.filter(isLive).map(row);
  const coming = list.filter((a) => a.stage === 'coming').map(row);
  return { rows: [...live, ...coming] };
}

function rowHtml(r) {
  const inner = `<i class="ax-apps-ic">${svg(r.key)}</i><div><b>${esc(r.name)}</b><p>${esc(r.line)}</p></div>`;
  if (r.coming || !r.href) return `<li class="ax-row" data-app="${esc(r.key)}">${inner}<span class="ax-end">Coming</span></li>`;
  return `<li class="ax-row"><a class="ax-rowlink" href="${esc(r.href)}" data-app="${esc(r.key)}" data-ctx="row">${inner}<span class="ax-end">${CHEV}</span></a></li>`;
}

export function renderApps(vm) {
  need();
  const rows = vm?.rows || [];
  const list = rows.length ? `<ul class="ax-group" aria-labelledby="ax-apps-t">${rows.map(rowHtml).join('')}</ul>` : '<p class="ax-group ax-empty">No apps yet</p>';
  return `<div class="ax-inner ax-apps"><h1 class="vh" id="ax-apps-t">Suite</h1>${list}</div>`;
}
