// AISIN Forms, Automations in the browser: /forms/automations?f=<formId> (views in automations.view.js).
// The automations come from api.automations(), which the server does not give yet: the live page says so in one line.
// In review (?mock=1) every change stays on this page and nothing is ever sent; a switch or a word change has Undo.

import { bindMenu, closeMenu, openMenu } from '../ui/ctx.js';
import { showToast } from '../ui/toast.js';
import { makeApi } from './api.js';
import { mountBar, openDialog, whenReady } from './fx.frame.js';
import { READY, TO, WHEN, autoTools, fillHtml, historyHtml, renderAutomations, senderLine, testRunHtml } from './automations.view.js';
import { esc } from './ui.js';
import '../ui/parts.css';
import './forms.css';
import './forms.auto.css';

export async function boot(root) {
  const api = makeApi();
  const q = new URLSearchParams(location.search);
  const formId = q.get('f') || (api.mock ? 'sampleFormWeek3' : '');
  const mockQ = api.mock ? '&mock=1' : '';
  if (!(await whenReady())) return;
  const view = document.createElement('div');
  root.append(view);
  if (!api.mock && !(await api.user())) {
    location.href = `../signin?next=${encodeURIComponent(location.pathname + location.search)}`;
    return;
  }
  let title = 'Automations';
  let count = 0;
  try {
    const f = await api.getForm(formId);
    title = f.form.title || title;
    count = f.form.answerCount || 0;
  } catch {
    /* the list still draws; the title stays plain */
  }
  const list = await api.automations({ formId }).catch(() => null);
  const st = { open: null };
  const settingsHref = `../admin-v3/settings${api.mock ? '?mock=1' : ''}`;
  const draw = () => {
    // the form's name in the toolbar (U66); on a phone Back names its parent, Forms (U65)
    const phone = !!globalThis.matchMedia?.('(max-width: 760px)').matches;
    mountBar(root, { title, titled: true, back: `./${api.mock ? '?mock=1' : ''}`, backLabel: phone ? 'Forms' : '', tools: autoTools({ formId, mockQ, count }) });
    view.innerHTML = renderAutomations(list, { open: st.open, settingsHref });
  };
  draw();
  if (!list) return;
  const find = (id) => list.find((a) => a.id === id);
  const change = (a, k, v, msg) => {
    const was = a[k];
    a[k] = v;
    draw();
    showToast(msg, { undo: () => { a[k] = was; draw(); } });
  };

  // right click on an automation (rule 9): Turn on or off, Test run, Remove with Undo
  const remove = (a) => {
    const i = list.indexOf(a);
    list.splice(i, 1);
    draw();
    showToast('Automation removed', { undo: () => { list.splice(i, 0, a); draw(); } });
  };
  bindMenu(view, '[data-auto]', (t) => {
    const a = find(t.dataset.auto);
    return a ? [{ key: 'onoff', label: a.on ? 'Turn off' : 'Turn on' }, { key: 'test', label: 'Test run' }, { key: 'hist', label: 'History' }, '-', { key: 'rm', label: 'Remove', danger: true }] : [];
  }, (k, t) => {
    const a = find(t.dataset.auto);
    if (!a) return;
    if (k === 'onoff') return change(a, 'on', !a.on, !a.on ? 'On. In this preview nothing is sent.' : 'Off');
    if (k === 'test') return openDialog(root, testRunHtml(a), null, 'fx-confirm');
    if (k === 'hist') return openDialog(root, historyHtml(a), null, 'fx-confirm');
    if (k === 'rm') return remove(a);
  });

  view.addEventListener('click', (e) => {
    const w = e.target.closest('[data-word]');
    if (w) {
      const a = find(w.dataset.a);
      const r = w.getBoundingClientRect();
      const items = w.dataset.word === 'when' ? Object.entries(WHEN).map(([k, l]) => ({ key: k, label: l })) : TO.map((t) => ({ key: t, label: t }));
      openMenu(r.left, r.bottom + 6, items, (k) => change(a, w.dataset.word, k, 'Changed'), { back: w });
      return;
    }
    const o = e.target.closest('[data-open]');
    if (o) {
      st.open = st.open === o.dataset.open ? null : o.dataset.open;
      draw();
      view.querySelector(`[data-auto="${st.open}"] [data-edit="subject"]`)?.focus();
      return;
    }
    const m = e.target.closest('[data-more]');
    if (m) {
      const a = find(m.dataset.more);
      const r = m.getBoundingClientRect();
      openMenu(r.right - 180, r.bottom + 6, [{ key: 'test', label: 'Test run' }, { key: 'hist', label: 'History' }, '-', { key: 'rm', label: 'Remove', danger: true }], (k) => {
        if (k === 'test') openDialog(root, testRunHtml(a), null, 'fx-confirm');
        if (k === 'hist') openDialog(root, historyHtml(a), null, 'fx-confirm');
        if (k === 'rm') remove(a);
      }, { back: m });
      return;
    }
    const n = e.target.closest('[data-act="newauto"]');
    if (n) {
      const r = n.getBoundingClientRect();
      openMenu(r.left, r.bottom + 6, READY.map((x, i) => ({ key: String(i), label: `${x.email}: when ${WHEN[x.when]}` })), (k) => {
        const x = READY[Number(k)];
        const a = { ...x, id: `a${Date.now()}`, on: false, runs: [] };
        list.push(a);
        st.open = a.id;
        draw();
        showToast('Added, off until you turn it on', { undo: () => { list.splice(list.indexOf(a), 1); draw(); } });
      }, { back: n });
    }
  });
  view.addEventListener('change', (e) => {
    const t = e.target.closest('[data-toggle]');
    if (!t) return;
    const a = find(t.dataset.toggle);
    change(a, 'on', t.checked, t.checked ? 'On. In this preview nothing is sent.' : 'Off');
  });
  // the subject and message save as you type (in this page only); the preview under them follows at once, in place
  view.addEventListener('input', (e) => {
    const t = e.target.closest('[data-edit]');
    if (!t) return;
    const a = find(t.dataset.a);
    a[t.dataset.edit] = t.value;
    const pv = view.querySelector(`[data-auto="${a.id}"] .fx-apreview`);
    if (pv) pv.innerHTML = `<p class="fx-q">As Meera sees it, from ${esc(senderLine())}</p><p class="fx-asub">${fillHtml(a.subject)}</p><p>${fillHtml(a.body)}</p>`;
  });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeMenu(); });
}
