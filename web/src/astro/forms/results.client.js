// AISIN Forms, the answers in the browser: /forms/results?f=<formId>. Two views: Responses (one compact row per answer,
// the Airtable-dense grid from mockups/m10-forms, a row opens the floating side peek) and Summary (formResults: the
// counted bars). formExport gives the CSV (formula-safe on the server), saved here as a text/csv file.
// The rows come from api.responses(), which the server does not give yet: the live page then opens on Summary and the
// Responses view says so in one line. Review states: ?mock=1

import { upgradeFaces } from '../ui/face.js';
import { mountPeek } from '../ui/peek.js';
import { copyWithToast, openMenu } from '../ui/ctx.js';
import { nextSort, sortRows, mountTable } from '../ui/table.js';
import { makeApi } from './api.js';
import { applyWidths, framed, mountBar, whenReady } from './fx.frame.js';
import { bodyTabs, peekHtml, renderResults, renderRows, responseColumns, resultsTools } from './results.view.js';
import { esc } from './ui.js';
import '../ui/parts.css';
import './forms.css';
import './forms.results.css';

export async function boot(root) {
  const api = makeApi();
  const q = new URLSearchParams(location.search);
  const formId = q.get('f') || (api.mock ? 'sampleFormWeek3' : '');
  const mockQ = api.mock ? '&mock=1' : '';
  const back = `build?f=${encodeURIComponent(formId)}${mockQ}`;
  if (!(await whenReady())) return;
  let bar = mountBar(root, { titled: true, title: 'Answers', back, tools: '' });
  const view = document.createElement('div');
  root.append(view);
  if (!api.mock && !(await api.user())) {
    location.href = `../signin?next=${encodeURIComponent(location.pathname + location.search)}`;
    return;
  }
  let r;
  try {
    r = await api.results({ formId });
  } catch (e) {
    view.innerHTML = `<main class="fx-main"><div class="fx-empty"><h1 tabindex="-1" data-focus>${esc(e.code === 'not-found' ? 'This form does not exist' : 'You cannot see these answers')}</h1><p>${esc(e.message)}</p><a class="fx-btn" href="./">Forms</a></div></main>`;
    view.querySelector('[data-focus]')?.focus({ preventScroll: true });
    return;
  }
  const rows = await api.responses({ formId }).catch(() => null);
  const questions = r.summary.questions || [];
  const now = Date.now();
  const st = { view: rows ? 'rows' : 'summary', density: 'short', sort: null };
  const ordered = () => sortRows(rows || [], responseColumns(questions, { now }), st.sort);
  const peek = mountPeek({
    label: 'Answer',
    keys: () => ordered().map((x) => x.id),
    render: (k) => peekHtml((rows || []).find((x) => x.id === k), questions, { now }),
    onShow: () => upgradeFaces(peek.el),
    top: 'calc(var(--ax-bar-h, 52px) + 8px)',
  });

  const draw = (o = {}) => {
    const keep = view.querySelector('[data-csv-err]')?.innerHTML || '';
    bar = mountBar(root, { titled: true, title: r.form.title || 'Answers', back, tools: resultsTools({ formId, summary: r.summary, mockQ, rows: st.view === 'rows' && !!rows, ...o }) });
    const tabs = bodyTabs({ view: st.view });
    if (st.view === 'rows') {
      view.innerHTML = `<main class="fx-main"><div class="fx-col fx-colwide"><h1 class="vh">${esc(r.form.title)}</h1>${tabs}${renderRows(rows, questions, { now, sort: st.sort, density: st.density, active: peek.current })}<div data-csv-err></div></div></main>`;
    } else {
      view.innerHTML = renderResults(r, { now }).replace('<div class="fx-col">', `<div class="fx-col">${tabs}`);
      applyWidths(view);
    }
    upgradeFaces(view);
    if (o.error) view.querySelector('[data-csv-err]').innerHTML = `<p class="fx-err" role="alert">${esc(o.error)}</p>`;
    else if (keep && o.keepErr) view.querySelector('[data-csv-err]').innerHTML = keep;
  };
  draw();
  // right click on a response row (rule 9): Open, Copy email, Export row (a one-row CSV, formula safe)
  const emailOf = (row) => {
    const q = questions.find((x) => x.type === 'email');
    return (q && row?.answers?.[q.id]) || row?.email || '';
  };
  const cell = (v) => {
    const t = Array.isArray(v) ? v.join('; ') : v === true ? 'Yes' : v === false ? 'No' : String(v ?? '');
    const safe = /^[=+\-@\t\r]/.test(t) ? `'${t}` : t;
    return `"${safe.replace(/"/g, '""')}"`;
  };
  const exportRow = (row) => {
    const head = ['Name', 'Sent', ...questions.map((q) => q.label || q.id)];
    const vals = [row.name || '', row.sentAt ? new Date(row.sentAt).toISOString() : '', ...questions.map((q) => row.answers?.[q.id])];
    const csv = `${head.map(cell).join(',')}\r\n${vals.map(cell).join(',')}\r\n`;
    const url = URL.createObjectURL(new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `answer-${String(row.id).replace(/[^\w-]/g, '')}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  mountTable(view, {
    menu: (id) => {
      const row = (rows || []).find((x) => x.id === id);
      if (!row) return [];
      return [{ key: 'open', label: 'Open' }, ...(emailOf(row) ? [{ key: 'email', label: 'Copy email' }] : []), '-', { key: 'export', label: 'Export row' }];
    },
    onMenu: (k, id, tr) => {
      const row = (rows || []).find((x) => x.id === id);
      if (!row) return;
      if (k === 'open') return peek.open(id, tr);
      if (k === 'email') return copyWithToast(emailOf(row), 'Email copied');
      if (k === 'export') return exportRow(row);
    },
    onRow: (id, el) => peek.open(id, el),
    onSort: (key) => {
      st.sort = nextSort(st.sort, key);
      draw();
    },
  });

  const onClick = async (e) => {
    const sw = e.target.closest('[data-show]');
    if (sw && view.contains(sw)) {
      e.preventDefault();
      st.view = sw.dataset.show;
      peek.close();
      draw();
      view.querySelector(`[data-show="${st.view}"]`)?.focus();
      return;
    }
    const b = e.target.closest('[data-act]');
    if (!b) return;
    if (b.dataset.act === 'showall') {
      b.closest('.fx-group').querySelectorAll('[data-extra]').forEach((x) => { x.hidden = false; });
      b.remove();
      return;
    }
    if (b.dataset.act === 'more') {
      const at = b.getBoundingClientRect();
      const H = { short: 'Short rows', medium: 'Medium rows', tall: 'Tall rows' };
      openMenu(at.right - 200, at.bottom + 6, Object.entries(H).map(([k, l]) => ({ key: k, label: k === st.density ? `${l}, chosen` : l })), (k) => {
        st.density = k;
        draw();
        document.querySelector('#v2-topr [data-act="more"], [data-act="more"]')?.focus();
      }, { back: b });
      return;
    }
    if (b.dataset.act !== 'csv') return;
    draw({ exporting: true });
    try {
      const x = await api.exportCsv({ formId });
      const url = URL.createObjectURL(new Blob(['﻿', x.csv], { type: 'text/csv;charset=utf-8' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = x.filename || 'answers.csv';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
      draw();
    } catch (x) {
      draw({ error: x.message });
    }
    (framed() ? document.getElementById('v2-topr') : root).querySelector('[data-act="csv"]')?.focus();
  };
  for (const t of new Set([root, framed() ? document.getElementById('v2-topr') : null].filter(Boolean))) t.addEventListener('click', onClick);
}
