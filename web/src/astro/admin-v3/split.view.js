// The new Admin (v3), the Apple look: ONE list and reading pane, as in Mail. Applications uses it now; Inbox is meant to
// reuse it (mockups/admin-desk/apple-applications and apple-inbox, REVIEW-APPLE.md shared fix 11: one set of classes).
// Pure string building, no DOM, no clock. Every value goes through esc() (src/static/esc.js, passed in with useEscape).
// Styles: split.css (the page's .astro imports it).
//
//   splitHtml({ label, list, pane })      the two columns: the list (left, grey ground) and the reading pane (right, white)
//   listHtml(rows, { label, empty })      the rows: each a button with data-id, the selected one aria-current="true"
//   rowHtml({ id, title, when, lines, selected, unread, face })   face: a face from parts/face.js (already escaped)
//   colHtml({ head, list })               a list column with a fixed head over the scrolling list (the search field)
//   findHtml({ id, value, placeholder, label })   the one search field of a list column
//
// The list and the pane each scroll on their own (REVIEW-APPLE.md shared fix 7). The client moves the selection with
// the arrow keys (moveSelection below gives the next id).

let esc = null;
export function useEscape(fn) {
  if (typeof fn !== 'function' || fn(`<"&'>`) !== '&lt;&quot;&amp;&#39;&gt;') throw new TypeError('useEscape needs esc() from src/static/esc.js');
  esc = fn;
}
const need = () => {
  if (!esc) throw new Error('admin-v3/split.view.js: call useEscape(esc) first');
};

/** One row: the title and its time on the first line, then up to two lines (the first in ink, the rest grey). */
export function rowHtml({ id, title, when = '', lines = [], selected = false, unread = false, face = '' }) {
  need();
  const [k, ...rest] = lines.filter((x) => x != null && x !== '');
  return `<li><button type="button" class="sx-row${face ? ' sx-hasface' : ''}${selected ? ' sel' : ''}" data-id="${esc(id)}"${selected ? ' aria-current="true"' : ''}>${unread ? '<i class="sx-dot" aria-hidden="true"></i>' : ''}${face ? `<span class="sx-face" aria-hidden="true">${face}</span>` : ''}<b>${esc(title)}${when ? `<span>${esc(when)}</span>` : ''}</b>${k != null ? `<p class="k" title="${esc(k)}">${esc(k)}</p>` : ''}${rest.map((x) => `<p title="${esc(x)}">${esc(x)}</p>`).join('')}</button></li>`;
}

/** The list column. rows: rowHtml inputs. empty: the sentence when there are none. */
export function listHtml(rows, { label = 'Items', empty = 'Nothing here.', more = '' } = {}) {
  need();
  const body = rows.length ? `<ul class="sx-rows">${rows.map(rowHtml).join('')}</ul>` : `<p class="sx-none">${esc(empty)}</p>`;
  // more: the words of the button under the rows that shows the next ones (a long list is drawn in parts)
  return `<nav class="sx-list" aria-label="${esc(label)}">${body}${more && rows.length ? `<button type="button" class="sx-more" data-more>${esc(more)}</button>` : ''}</nav>`;
}

/** The one search field of a list column. The client listens for input on its id. */
export function findHtml({ id, value = '', placeholder = 'Search', label = 'Search' }) {
  need();
  return `<label class="sx-find"><svg class="ax-ic" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg><input type="search" id="${esc(id)}" value="${esc(value)}" placeholder="${esc(placeholder)}" aria-label="${esc(label)}" autocomplete="off" spellcheck="false"></label>`;
}

/** A list column: a head that stays (already escaped by its maker), then listHtml(...), which scrolls. */
export function colHtml({ head = '', list }) {
  return `<div class="sx-col">${head ? `<div class="sx-head">${head}</div>` : ''}${list}</div>`;
}

/** The two columns. list: listHtml(...); pane: the reading pane's HTML (already escaped by its maker). */
export function splitHtml({ list, pane, paneLabel = 'Reading pane' }) {
  need();
  return `<div class="sx">${list}<section class="sx-pane" aria-label="${esc(paneLabel)}" tabindex="-1">${pane}</section></div>`;
}

/** The id the arrow keys move to: dir +1 (down) or -1 (up) from the current id, kept inside the list. */
export function moveSelection(ids, current, dir) {
  if (!ids.length) return null;
  const i = ids.indexOf(current);
  if (i < 0) return ids[0];
  return ids[Math.max(0, Math.min(ids.length - 1, i + dir))];
}
