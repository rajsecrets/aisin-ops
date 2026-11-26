// Shared part (D1): the database table (M8, approved 24 Nov 2026), dense like Airtable (owner, 24 Nov: "super bloated").
//   Rows 36 px by default (compact); density short 32, medium 40, tall 56. Head row 32 px, grey 12 px words with an
//   optional field icon. Cells padded 0 10px. Optional frozen first column. Optional summary bar (count, average).
//   Views as tabs with counts above it; a header click sorts up, down, then back to the original order.
//   A row click (or Enter on a focused row) is the row event: pages open the side peek (peek.js) from it.
//
//   tableHtml({ columns, rows, rowKey: (r) => r.id, views, view: 'all', sort: { key: 'applied', dir: 'asc' },
//               density: 'compact', frozen: true, summary: [{ key: 'name', kind: 'count' }, { key: 'score', kind: 'avg' }] })
//   mountTable(root, { onRow(key, rowEl), onSort(key), onView(key) })
//
// Optional: rowClass: (row) => 'my-class' (extra class names on a row, e.g. a tinted "next to read" row);
// groups: { by: (row) => groupKey, list: [{ key, label, note? }] } draws one table with a heading row per group
// (label, count, a quiet note on the right), rows sorted inside their group, groups in list order, never mixed.
//
// A column: { key, label, icon?: 'text'|'number'|'date'|'person'|'status'|'link', type?: 'text'|'number'|'date',
//             align?: 'end', cell?: (row) => html (already escaped by the page), value?: (row) => sortable value }.
import { esc } from '../../static/esc.js';
import { bindMenu } from './ctx.js';

export const DENSITIES = { short: 32, compact: 36, medium: 40, tall: 56 };
export const densityClass = (d) => `pt-d-${Object.hasOwn(DENSITIES, d) ? d : 'compact'}`;

const ICON = {
  text: '<path d="M5 7h14M5 12h10M5 17h12"/>',
  number: '<path d="M9 4 7 20M17 4l-2 16M4 9h16M3 15h16"/>',
  date: '<rect x="4" y="5" width="16" height="15" rx="2"/><path d="M4 10h16M9 3v4M15 3v4"/>',
  person: '<circle cx="12" cy="8" r="4"/><path d="M4 20c1.5-4 4.5-6 8-6s6.5 2 8 6"/>',
  status: '<circle cx="12" cy="12" r="8"/><path d="m8.5 12 2.5 2.5 4.5-5"/>',
  link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
};
const icon = (k) => (ICON[k] ? `<svg class="pt-fi" viewBox="0 0 24 24" aria-hidden="true" focusable="false">${ICON[k]}</svg>` : '');
/** The field icon a header shows before its name, for a page that draws its own header row (People). */
export const fieldIcon = icon;
const ARROW = { asc: '<path d="m7 14 5-5 5 5"/>', desc: '<path d="m7 10 5 5 5-5"/>' };

/** The value a column sorts by. */
export function valueOf(col, row) {
  const v = typeof col.value === 'function' ? col.value(row) : row?.[col.key];
  if (v == null || v === '') return null;
  if (col.type === 'number') return Number.isFinite(Number(v)) ? Number(v) : null;
  if (col.type === 'date') {
    const t = new Date(v).getTime();
    return Number.isFinite(t) ? t : null;
  }
  return String(v).toLocaleLowerCase();
}

/** Rows in order. Empty values always go last. The sort is stable (equal rows keep their order). */
export function sortRows(rows, columns, sort) {
  const list = [...(rows || [])];
  const col = sort && (columns || []).find((c) => c.key === sort.key);
  if (!col || (sort.dir !== 'asc' && sort.dir !== 'desc')) return list;
  const m = sort.dir === 'asc' ? 1 : -1;
  return list
    .map((r, i) => ({ r, i, v: valueOf(col, r) }))
    .sort((a, b) => {
      if (a.v === null && b.v === null) return a.i - b.i;
      if (a.v === null) return 1;
      if (b.v === null) return -1;
      const c = typeof a.v === 'number' && typeof b.v === 'number' ? a.v - b.v : String(a.v).localeCompare(String(b.v));
      return c ? c * m : a.i - b.i;
    })
    .map((x) => x.r);
}

/** A header click: up, then down, then the original order. */
export function nextSort(cur, key) {
  if (!cur || cur.key !== key) return { key, dir: 'asc' };
  if (cur.dir === 'asc') return { key, dir: 'desc' };
  return null;
}

/** The summary bar's numbers: count of rows with a value, or the average of the numbers (one decimal). */
export function summarize(rows, columns, summary) {
  return (summary || []).map((s) => {
    const col = (columns || []).find((c) => c.key === s.key) || { key: s.key };
    const vals = (rows || []).map((r) => (typeof col.value === 'function' ? col.value(r) : r?.[s.key]));
    if (s.kind === 'avg') {
      const nums = vals.map(Number).filter((n, i) => vals[i] !== null && vals[i] !== '' && vals[i] !== undefined && Number.isFinite(n));
      return { key: s.key, kind: 'avg', text: nums.length ? `Average ${Math.round((nums.reduce((a, b) => a + b, 0) / nums.length) * 10) / 10}` : 'No average yet' };
    }
    const n = s.key ? vals.filter((v) => v !== null && v !== undefined && v !== '').length : (rows || []).length;
    return { key: s.key, kind: 'count', text: `${n} ${n === 1 ? 'row' : 'rows'}` };
  });
}

export function viewsHtml(views, current) {
  if (!views?.length) return '';
  return `<div class="pt-views pt-fade-x" role="tablist" aria-label="Views">${views
    .map((v) => `<button type="button" role="tab" class="pt-view" data-view="${esc(v.key)}" aria-selected="${v.key === current}">${esc(v.label)}${v.count != null ? `<span class="pt-view-n">${esc(v.count)}</span>` : ''}</button>`)
    .join('')}</div>`;
}

const classWord = (c) => String(c || '').split(/\s+/).filter((w) => /^[a-z][\w-]*$/i.test(w)).join(' ');

export function tableHtml({ columns = [], rows = [], rowKey = (r) => r.id, views = null, view = null, sort = null, density = 'compact', frozen = false, summary = null, label = 'Table', empty = 'Nothing here yet.', active = null, rowClass = null, groups = null } = {}) {
  const all = sortRows(rows, columns, sort);
  const grouped = groups && typeof groups.by === 'function' && Array.isArray(groups.list)
    ? groups.list.map((g) => ({ g, rows: all.filter((r) => String(groups.by(r)) === String(g.key)) })).filter((x) => x.rows.length || x.g.keep)
    : null;
  const sorted = grouped ? grouped.flatMap((x) => x.rows) : all;
  const head = columns
    .map((c, i) => {
      const dir = sort && sort.key === c.key ? sort.dir : null;
      const aria = dir === 'asc' ? 'ascending' : dir === 'desc' ? 'descending' : 'none';
      return `<th scope="col" class="${[i === 0 && frozen ? 'pt-frz' : '', c.align === 'end' ? 'pt-end' : ''].filter(Boolean).join(' ')}" aria-sort="${aria}"><button type="button" class="pt-th" data-sort="${esc(c.key)}">${icon(c.icon)}<span>${esc(c.label)}</span>${dir ? `<svg class="pt-arr" viewBox="0 0 24 24" aria-hidden="true" focusable="false">${ARROW[dir]}</svg>` : ''}</button></th>`;
    })
    .join('');
  const rowHtml = (r) => {
    const k = String(rowKey(r));
    const cells = columns
      .map((c, i) => {
        const html = typeof c.cell === 'function' ? c.cell(r) : esc(r?.[c.key] ?? '');
        const cls = [i === 0 && frozen ? 'pt-frz' : '', c.align === 'end' ? 'pt-end' : ''].filter(Boolean).join(' ');
        return i === 0 ? `<th scope="row"${cls ? ` class="${cls}"` : ''}>${html}</th>` : `<td${cls ? ` class="${cls}"` : ''}>${html}</td>`;
      })
      .join('');
    const extra = typeof rowClass === 'function' ? classWord(rowClass(r)) : '';
    return `<tr class="pt-row${extra ? ` ${extra}` : ''}${k === active ? ' pt-on' : ''}" data-row="${esc(k)}" data-ctx="row" tabindex="0" aria-selected="${k === active}">${cells}</tr>`;
  };
  const groupRow = ({ g, rows: rs }) => `<tr class="pt-grp"><th scope="colgroup" colspan="${columns.length || 1}"><span class="pt-grp-l">${esc(g.label)}</span><span class="pt-grp-n">${esc(rs.length)}</span>${g.note ? `<span class="pt-grp-note">${esc(g.note)}</span>` : ''}</th></tr>`;
  const body = !sorted.length && !grouped?.length
    ? `<tr class="pt-empty"><td colspan="${columns.length || 1}">${esc(empty)}</td></tr>`
    : grouped
      ? grouped.map((x) => groupRow(x) + x.rows.map(rowHtml).join('')).join('')
      : sorted.map(rowHtml).join('');
  const sums = summary?.length ? summarize(sorted, columns, summary) : [];
  const foot = sums.length
    ? `<tfoot><tr class="pt-sum">${columns.map((c, i) => {
        const s = sums.find((x) => x.key === c.key);
        return `<td${i === 0 && frozen ? ' class="pt-frz"' : ''}>${s ? esc(s.text) : ''}</td>`;
      }).join('')}</tr></tfoot>`
    : '';
  return `${viewsHtml(views, view)}<div class="pt-tablewrap"><table class="pt-table ${densityClass(density)}${frozen ? ' pt-frozen' : ''}" aria-label="${esc(label)}"><thead><tr>${head}</tr></thead><tbody>${body}</tbody>${foot}</table></div>`;
}

/** The taps. Returns a function that removes the listeners. Optional right-click menu on rows (owner rule 9):
 * menu(id, tr) -> items for ui/ctx.js, onMenu(key, id, tr) runs the pick. */
export function mountTable(root, { onRow = () => {}, onSort = () => {}, onView = () => {}, menu = null, onMenu = () => {} } = {}) {
  const unbindMenu = menu ? bindMenu(root, 'tr[data-row]', (tr) => menu(tr.getAttribute('data-row'), tr), (k, tr) => onMenu(k, tr.getAttribute('data-row'), tr)) : () => {};
  const click = (e) => {
    const s = e.target.closest('[data-sort]');
    if (s && root.contains(s)) return onSort(s.getAttribute('data-sort'));
    const v = e.target.closest('[data-view]');
    if (v && root.contains(v)) return onView(v.getAttribute('data-view'));
    if (e.target.closest('a, button, input, select, textarea, label')) return; // a link or a name inside a cell acts on its own
    const r = e.target.closest('tr[data-row]');
    if (r && root.contains(r)) onRow(r.getAttribute('data-row'), r);
  };
  const key = (e) => {
    const r = e.target.closest?.('tr[data-row]');
    if (!r || e.target !== r) return;
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      onRow(r.getAttribute('data-row'), r);
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      let sib = e.key === 'ArrowDown' ? r.nextElementSibling : r.previousElementSibling;
      while (sib && !sib.matches('tr[data-row]')) sib = e.key === 'ArrowDown' ? sib.nextElementSibling : sib.previousElementSibling; // skip group headings
      if (sib) {
        e.preventDefault();
        sib.focus();
      }
    }
  };
  root.addEventListener('click', click);
  root.addEventListener('keydown', key);
  return () => {
    root.removeEventListener('click', click);
    root.removeEventListener('keydown', key);
    unbindMenu();
  };
}
