// AISIN Forms, the home: /forms/. The forms shared with you (forms where shareUids holds you; the rules allow that
// query), the calm Live card for the open form, then every form in one compact table. New form for the team (formCreate
// checks who may). The views are in list.view.js. Review states: ?mock=1 (&state=empty, &as=shared).

import { bindMenu } from '../ui/ctx.js';
import { upgradeFaces } from '../ui/face.js';
import { mountTable, nextSort } from '../ui/table.js';
import { bindSwipe } from '../ui/swipe.js';
import { showToast } from '../ui/toast.js';
import { makeApi } from './api.js';
import { mountBar, toaster, whenReady } from './fx.frame.js';
import { heroOf, listTools, renderError, renderList, renderSkeleton } from './list.view.js';
import { canShowInRoom } from './room.view.js';
import '../ui/parts.css';
import './forms.css';
import './forms.list.css';

export async function boot(root) {
  const api = makeApi();
  const q = new URLSearchParams(location.search);
  const mockQ = api.mock ? `&mock=1${q.get('as') ? `&as=${encodeURIComponent(q.get('as'))}` : ''}` : '';
  if (!(await whenReady())) return;
  const bar = mountBar(root, { title: 'Forms', tools: '' });
  const view = document.createElement('div');
  root.append(view);
  const toast = toaster(root);
  if (!api.mock && !(await api.user())) {
    location.href = `../signin?next=${encodeURIComponent(location.pathname)}`;
    return;
  }
  const show = (html) => { view.innerHTML = html; view.querySelector('[data-focus]')?.focus({ preventScroll: true }); };
  let forms = [];
  const linkOf = (id) => new URL(`answer?f=${encodeURIComponent(id)}`, location.href).href;
  async function load() {
    show(renderSkeleton());
    try {
      forms = await api.listForms();
    } catch {
      mountBar(root, { title: 'Forms', tools: '' });
      show(renderError());
      return;
    }
    const canCreate = await api.isAdmin().catch(() => false);
    const now = Date.now();
    const top = heroOf(forms, now);
    const home = top ? await api.home(top.id).catch(() => null) : null;
    mountBar(root, { title: 'Forms', tools: listTools(forms, canCreate) });
    last = { now, mockQ, canCreate, home };
    show(renderList(forms, { ...last, sort }));
    upgradeFaces(view);
  }
  let sort = null;
  let last = null;
  // a row opens the form's questions; a click on its name link does the same by itself
  mountTable(view, { onRow: (id) => { location.href = `build?f=${encodeURIComponent(id)}${mockQ}`; }, onSort: (k) => { if (!last) return; sort = nextSort(sort, k); show(renderList(forms, { ...last, sort })); upgradeFaces(view); } });
  bindMenu(view, 'tr[data-row], [data-ctx="form"]', (t) => {
    const id = t.getAttribute('data-row') || t.getAttribute('data-form');
    const f = forms.find((x) => x.id === id);
    const live = f && Number.isInteger(f.liveVersion);
    const room = canShowInRoom(f, Date.now()) ? [{ key: 'room', label: 'Show it in the room' }] : [];
    return [{ key: 'open', label: 'Open' }, { key: 'answers', label: 'Answers' }, { key: 'auto', label: 'Automations' }, '-', { key: 'copy', label: 'Copy link', disabled: !live }, ...room];
  }, onPick);
  // Show it in the room (PHONE-PLAN.md section 10): a big code the room scans, from the menu, the long press or a swipe
  bindSwipe(view, '.fx-pr[data-form]', (t) => (canShowInRoom(forms.find((x) => x.id === t.getAttribute('data-form')), Date.now()) ? [{ key: 'room', label: 'Show code' }] : []), onPick);
  async function onPick(key, t) {
    const id = t.getAttribute('data-row') || t.getAttribute('data-form');
    if (key === 'room') {
      const f = forms.find((x) => x.id === id);
      if (f) (await import('./room.client.js')).openRoom({ api, form: f, back: t });
      return;
    }
    if (key === 'open') location.href = `build?f=${encodeURIComponent(id)}${mockQ}`;
    if (key === 'answers') location.href = `results?f=${encodeURIComponent(id)}${mockQ}`;
    if (key === 'auto') location.href = `automations?f=${encodeURIComponent(id)}${mockQ}`;
    if (key === 'copy') {
      try {
        await navigator.clipboard.writeText(linkOf(id));
        showToast('Link copied');
      } catch {
        showToast('Could not copy. The link is on the form page.');
      }
    }
  }
  const onClick = async (e) => {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    if (b.dataset.act === 'retry') return load();
    if (b.dataset.act !== 'new') return;
    b.classList.add('is-loading');
    try {
      const { formId } = await api.create({ title: 'Untitled form', kind: 'other' });
      location.href = `build?f=${encodeURIComponent(formId)}${mockQ}${api.mock ? '&state=draft' : ''}`;
    } catch {
      b.classList.remove('is-loading');
      toast('The form could not be made. Try again.');
    }
  };
  for (const t of new Set([root, bar.tools])) t.addEventListener('click', onClick);
  await load();
}
