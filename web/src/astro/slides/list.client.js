// AISIN Slides, the home: /slides/ as a deck wall (S1, approved 25 Nov 2026, mockups/m25-declutter/s1.html). The live
// deck is the hero, with its current slide and the room's number from the aggregate (never one listener per answer);
// every other deck is a card drawn from its own first slide. A click opens the deck in the side peek (ui/peek.js); the
// right-click menu holds Open, Present, Copy join link, Rename, Duplicate and Delete with Undo. Find a deck and New deck
// sit in the toolbar. Review: ?mock=1 (&state=empty, &state=signIn). The live path says Slides is not switched on yet.
import { bindMenu, copyWithToast } from '../ui/ctx.js';
import { upgradeFaces } from '../ui/face.js';
import { mountPeek } from '../ui/peek.js';
import { showToast } from '../ui/toast.js';
import { mountBar, openDialog, whenReady } from '../forms/fx.frame.js';
import { esc } from '../../static/esc.js';
import { OFF, makeApi } from './api.js';
import { LIMITS, setDeck } from './model.js';
import { paint } from './paint.js';
import { offHtml } from './view.js';
import { deckMenu, heroParts, matches, peekHtml, wallHtml } from './wall.js';
import { canEdit, isOwner } from './decks.data.js';
import '../ui/parts.css';
import '../forms/forms.css';
import '../forms/forms.list.css';
import './slides.css';

const FIND = '<svg class="fx-ic" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><circle cx="11" cy="11" r="6.5"/><path d="M16 16l4 4"/></svg>';
const PLUS = '<svg class="fx-ic" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M12 5v14M5 12h14"/></svg>';
export const toolsHtml = (q = '') => `<label class="sl-find"><span class="vh">Find a deck</span>${FIND}<input type="search" id="sl-q" placeholder="Find a deck" autocomplete="off" spellcheck="false" maxlength="80" data-ring="parent" value="${esc(q)}"></label><button type="button" class="fx-btn is-main pt-fab" data-act="new">${PLUS}New deck</button>`;

export async function boot(root) {
  const api = makeApi();
  const mockQ = api.mock ? '&mock=1' : '';
  if (!(await whenReady())) return;
  root.classList.add('sl');
  mountBar(root, { title: 'Slides', tools: '' });
  const view = document.createElement('div');
  root.append(view);
  // every link to a deck keeps the sample switch; the names stay real links, so Open in a new tab works
  const keepMock = (el) => { if (mockQ) for (const a of el.querySelectorAll('a[href^="deck?"]')) if (!a.getAttribute('href').includes('mock=1')) a.href = `${a.getAttribute('href')}${mockQ}`; };
  const show = (html) => { view.innerHTML = html; paint(view); upgradeFaces(view); keepMock(view); view.querySelector('[data-focus]')?.focus({ preventScroll: true }); };
  const user = await api.user();
  if (!user) {
    if (!api.mock) { location.href = `../signin?next=${encodeURIComponent(location.pathname)}`; return; }
  }
  const myUid = user?.uid || '';
  if (api.off) { show(offHtml(OFF.team)); return; }
  let decks = [];
  let q = '';
  let live = null; // the live deck's room, from the aggregate: { i, slide, sum, here }
  let stopLive = null;
  let liveId = null; // the deck the hero follows: a reload of the list keeps following it, so the number never jumps back
  const full = new Map(); // id -> the whole deck, for the peek's slides
  const byId = (id) => decks.find((x) => x.id === id);
  const open = (id, v = '') => { location.href = `deck?d=${encodeURIComponent(id)}${v ? `&v=${v}` : ''}${mockQ}`; };

  const peek = mountPeek({
    label: 'Deck',
    rowSelector: '[data-row]',
    keys: () => [...view.querySelectorAll('[data-row]')].filter((el) => !el.closest('[hidden]')).map((el) => el.getAttribute('data-row')),
    render: (id) => { const d = byId(id); return d ? peekHtml(d, full.get(id) || null) : ''; },
    onShow: async (id) => {
      paint(peek.el); upgradeFaces(peek.el); keepMock(peek.el);
      if (full.has(id)) return;
      const deck = await api.getDeck(id);
      if (!deck) return;
      full.set(id, deck);
      if (peek.current === id) peek.refresh();
    },
  });

  // the peek lives on the body: it takes the page's tokens (fx; fx-in-frame keeps the body as the frame drew it) and the
  // slides' serif and frame rules (sl)
  peek.el.classList.add('fx', 'fx-in-frame', 'sl');

  // the hero's changing parts, redrawn in place so the search, the focus and the page never move
  function drawLive() {
    const hero = view.querySelector('[data-hero]');
    const d = hero && byId(hero.getAttribute('data-row'));
    if (!d) return;
    const p = heroParts(d, live);
    const picEl = hero.querySelector('[data-live-pic]');
    picEl.innerHTML = p.pic;
    paint(picEl);
    hero.querySelector('[data-live-where]').textContent = p.where;
    hero.querySelector('[data-live-n]').textContent = p.num;
    const bar = hero.querySelector('[data-live-bar]');
    bar.parentElement.hidden = p.bar == null;
    bar.dataset.p = String(p.bar || 0);
    paint(bar);
  }
  function filter() {
    let shown = 0;
    for (const li of view.querySelectorAll('[data-cell]')) {
      const d = byId(li.getAttribute('data-cell'));
      li.hidden = !(d && matches(d, q));
      if (!li.hidden) shown++;
    }
    const none = view.querySelector('[data-none]');
    if (none) none.hidden = shown > 0 || !view.querySelector('[data-cell]');
  }
  async function load() {
    decks = await api.listDecks();
    const liveDeck = decks.find((d) => d.live) || null;
    if (liveDeck?.id !== liveId) {
      stopLive?.();
      stopLive = null;
      live = null;
      liveId = liveDeck?.id || null;
    }
    if (liveDeck && !stopLive) {
      // wait a moment for the room's first numbers, so the hero is drawn once and does not jump
      let first;
      const ready = new Promise((res) => { first = res; });
      stopLive = api.watchLive?.(liveDeck, (st) => { live = st; first(); drawLive(); }) || null;
      if (stopLive) await Promise.race([ready, new Promise((res) => setTimeout(res, 1200))]);
    }
    mountBar(root, { title: 'Slides', tools: decks.length ? toolsHtml(q) : '' });
    show(wallHtml(decks, { live }));
    filter();
  }

  // a card opens its deck in the side peek; a modified click (new tab, new window) keeps the link
  view.addEventListener('click', (e) => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    if (e.target.closest('[data-act="present"]')) return;
    const el = e.target.closest('[data-row]');
    if (!el) return;
    e.preventDefault();
    peek.open(el.getAttribute('data-row'), el.matches('a') ? el : el.querySelector('a'));
  });
  // Rename and Duplicate for the owner or an editor, Delete for the owner and never on the live deck (R4-5)
  bindMenu(view, '[data-row]', (el) => deckMenu(byId(el.getAttribute('data-row')), myUid), async (key, el) => {
    const id = el.getAttribute('data-row');
    const d = byId(id);
    if (!d) return;
    if (key === 'open') open(id);
    if (key === 'present') open(id, 'present');
    if (key === 'copy') copyWithToast(new URL(`join?code=${encodeURIComponent(d.code)}`, location.href).href, 'Join link copied');
    if ((key === 'rename' || key === 'dup') && !canEdit(d, myUid)) return;
    if (key === 'rm' && (d.live || !isOwner(d, myUid))) return showToast('A live deck cannot be deleted. End the room first.');
    if (key === 'dup') { const c = await api.duplicateDeck(id); if (c) { await load(); showToast(`Made a copy: ${c.title}`); } }
    if (key === 'rm') {
      peek.close();
      let undo;
      try { undo = await api.removeDeck(id); } catch { showToast('The deck could not be deleted. Try again.'); return; }
      await load();
      showToast(`${d.title} deleted`, { undo: async () => { undo(); await load(); } });
    }
    if (key === 'rename') rename(d);
  });
  function rename(d) {
    openDialog(root, `<h2 class="sl-dh">Rename deck</h2><label class="sl-lab" for="sl-rn">Name</label><input id="sl-rn" class="sl-in" maxlength="${LIMITS.deckTitle}" value="${esc(d.title)}" autocomplete="off"><div class="sl-dfoot"><button type="button" class="fx-btn" data-act="cancel">Cancel</button><button type="button" class="fx-btn is-main" data-act="save">Save</button></div>`, async (act, dlg, close) => {
      if (act !== 'save') return;
      const deck = await api.getDeck(d.id);
      if (deck) await api.saveDeck(setDeck(deck, 'title', dlg.querySelector('#sl-rn').value));
      full.delete(d.id);
      close();
      await load();
      showToast('Renamed');
    }, 'sl-live');
  }
  // Find a deck and New deck sit in the frame's toolbar (#v2-topr), outside root: listen on the document
  const doc = root.ownerDocument;
  doc.addEventListener('input', (e) => { if (e.target?.id === 'sl-q') { q = e.target.value; filter(); } });
  doc.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-act="new"]');
    if (!b) return;
    b.classList.add('is-loading');
    try { const d = await api.createDeck(); open(d.id); } catch { b.classList.remove('is-loading'); showToast('The deck could not be made. Try again.'); }
  });
  addEventListener('pagehide', () => stopLive?.());
  await load();
}
