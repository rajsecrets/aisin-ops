// AISIN Slides, the home: /slides/. Every deck in one compact table (the toolbar look); a row opens the editor, the
// right-click menu holds Open, Present, Copy join link, Rename, Duplicate and Delete with Undo. Review: ?mock=1
// (&state=empty, &state=signIn). The live path says Slides is not switched on yet (api.js OFF).
import { bindMenu, copyWithToast } from '../ui/ctx.js';
import { upgradeFaces } from '../ui/face.js';
import { mountTable, nextSort } from '../ui/table.js';
import { showToast } from '../ui/toast.js';
import { mountBar, openDialog, whenReady } from '../forms/fx.frame.js';
import { esc } from '../../static/esc.js';
import { OFF, makeApi } from './api.js';
import { LIMITS, setDeck } from './model.js';
import { paint } from './paint.js';
import { listHtml, offHtml } from './view.js';
import '../ui/parts.css';
import '../forms/forms.css';
import '../forms/forms.list.css';
import './slides.css';

export async function boot(root) {
  const api = makeApi();
  const mockQ = api.mock ? '&mock=1' : '';
  if (!(await whenReady())) return;
  root.classList.add('sl');
  mountBar(root, { title: 'Slides', tools: '' });
  const view = document.createElement('div');
  root.append(view);
  const show = (html) => { view.innerHTML = html; paint(view); upgradeFaces(view); view.querySelector('[data-focus]')?.focus({ preventScroll: true }); };
  if (!(await api.user())) {
    if (!api.mock) { location.href = `../signin?next=${encodeURIComponent(location.pathname)}`; return; }
  }
  if (api.off) { show(offHtml(OFF.team)); return; }
  let decks = [];
  let sort = null;
  const open = (id, v = '') => { location.href = `deck?d=${encodeURIComponent(id)}${v ? `&v=${v}` : ''}${mockQ}`; };
  async function load() {
    decks = await api.listDecks();
    mountBar(root, { title: 'Slides', tools: decks.length ? '<button type="button" class="fx-btn is-main" data-act="new">New deck</button>' : '' });
    show(listHtml(decks, { sort }));
    // the deck's name is a real link (Open in a new tab works); the page adds the sample switch to it
    if (mockQ) for (const a of view.querySelectorAll('a[data-deck]')) a.href = `${a.getAttribute('href')}${mockQ}`;
  }
  mountTable(view, { onRow: (id) => open(id), onSort: (k) => { sort = nextSort(sort, k); show(listHtml(decks, { sort })); if (mockQ) for (const a of view.querySelectorAll('a[data-deck]')) a.href = `${a.getAttribute('href')}${mockQ}`; } });
  bindMenu(view, 'tr[data-row]', () => [
    { key: 'open', label: 'Open' }, { key: 'present', label: 'Present' }, { key: 'copy', label: 'Copy join link' }, '-',
    { key: 'rename', label: 'Rename' }, { key: 'dup', label: 'Duplicate' }, '-', { key: 'rm', label: 'Delete', danger: true },
  ], async (key, tr) => {
    const id = tr.getAttribute('data-row');
    const d = decks.find((x) => x.id === id);
    if (!d) return;
    if (key === 'open') open(id);
    if (key === 'present') open(id, 'present');
    if (key === 'copy') copyWithToast(new URL(`join?code=${encodeURIComponent(d.code)}`, location.href).href, 'Join link copied');
    if (key === 'dup') { const c = await api.duplicateDeck(id); if (c) { await load(); showToast(`Made a copy: ${c.title}`); } }
    if (key === 'rm') {
      const undo = api.removeDeck(id);
      await load();
      showToast(`${d.title} deleted`, { undo: async () => { undo(); await load(); } });
    }
    if (key === 'rename') rename(d);
  });
  function rename(d) {
    openDialog(root, `<h2 class="sl-dh">Rename deck</h2><label class="sl-lab" for="sl-rn">Name</label><input id="sl-rn" class="sl-in" maxlength="${LIMITS.deckTitle}" value="${esc(d.title)}" autocomplete="off"><div class="sl-dfoot"><button type="button" class="fx-btn" data-act="cancel">Cancel</button><button type="button" class="fx-btn is-main" data-act="save">Save</button></div>`, async (act, dlg, close) => {
      if (act !== 'save') return;
      const full = await api.getDeck(d.id);
      if (full) await api.saveDeck(setDeck(full, 'title', dlg.querySelector('#sl-rn').value));
      close();
      await load();
      showToast('Renamed');
    }, 'sl-live');
  }
  // New deck sits in the frame's toolbar (#v2-topr), outside root: listen on the document
  root.ownerDocument.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-act="new"]');
    if (!b) return;
    b.classList.add('is-loading');
    try { const d = await api.createDeck(); open(d.id); } catch { b.classList.remove('is-loading'); showToast('The deck could not be made. Try again.'); }
  });
  await load();
}
