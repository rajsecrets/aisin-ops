// AISIN Slides, one deck: /slides/deck?d=<id>, three views (approved round 3, mockups/m15-slides):
//   (default) the editor: slides strip, the slide, the inspector; right-click a slide for its actions; drag to reorder
//   &v=present  the presenter: Now, Next, a timer, notes, the room's number and moderation; keys move the room
//   &v=screen   the projector: the slide alone, full window, following the presenter
// In the sample (?mock=1) the presenter keeps the room's summaries and shares them with the projector and phone tabs
// of this browser; Simulate 500 streams 500 phones (sample only). The live path says the room is not switched on.
import { bindMenu, closeMenu, openMenu } from '../ui/ctx.js';
import { mountRichText, richHtml } from '../ui/richtext.js';
import { showToast } from '../ui/toast.js';
import { mountBar, openDialog, whenReady } from '../forms/fx.frame.js';
import { OFF, makeApi } from './api.js';
import { KINDS, LIMITS, TYPES, addSlide, duplicateSlide, moveSlide, problems, removeSlide, setDeck, setField } from './model.js';
import { paint } from './paint.js';
import { answer, blank, reactLimiter, startAfter, toCsv } from './tally.js';
import { editTools, editorHtml, goLiveHtml, inspectorHtml, joinAt, offHtml, panelHtml, presentTools, presenterHtml, remoteHtml, remoteLiveHtml, remoteTools, signInHtml, stageHtml, stripHtml, svg } from './view.js';
import { PHONE_MEDIA } from '../ui/phone.js';
import '../ui/parts.css';
import '../forms/forms.css';
import './slides.css';
import './remote.css';

const typing = (e) => !!e.target.closest?.('input, textarea, select, [contenteditable="true"]');

export async function boot(root) {
  const api = makeApi();
  const q = new URLSearchParams(location.search);
  // the sample opens its first deck when the link names none (the live path still says the deck was not found)
  const id = q.get('d') || (api.mock ? (await api.listDecks())[0]?.id || '' : '');
  const mockQ = api.mock ? '&mock=1' : '';
  const back = `/slides/${api.mock ? '?mock=1' : ''}`;
  if (!(await whenReady())) return;
  root.classList.add('sl');
  let bar = mountBar(root, { titled: true, title: 'Slides', back, tools: '' });
  const view = document.createElement('div');
  root.append(view);
  const show = (html) => { view.innerHTML = html; paint(view); };
  if (!(await api.user()) && !api.mock) { show(signInHtml(`../signin?next=${encodeURIComponent(location.pathname + location.search)}`)); return; }
  if (api.off) { show(offHtml(OFF.team)); return; }
  let deck = await api.getDeck(id);
  if (!deck) { show(offHtml('This deck could not be found. It may have been deleted.')); return; }
  const hubs = api.mock ? await api.hubs() : [];
  const room = api.room(deck.id);
  const S = {
    v: ['present', 'screen'].includes(q.get('v')) ? q.get('v') : 'edit',
    sel: deck.slides[0].id, i: 0, sums: new Map(), here: api.mock ? 500 : 0, askName: true,
    timer: 0, running: false, named: false, team: false, sim: null, place: new Map(), meter: null, react: reactLimiter(3000),
  };
  const sumOf = (s) => { if (!S.sums.has(s.id)) S.sums.set(s.id, blank(s, hubs)); return S.sums.get(s.id); };
  const cur = () => deck.slides[S.i];
  const timeUp = (s, sum) => s.type !== 'quiz' || sum.closed || (sum.openedAt && Date.now() - sum.openedAt >= s.secs * 1000);
  const stageOpts = () => ({ here: S.here, code: deck.code, hubs, team: S.team, named: S.named, place: S.place, joinAt: joinAt(), timeUp: timeUp(cur(), sumOf(cur())) });

  // ---------- saving the deck (a short wait, then one save) ----------
  let saveT = null;
  const save = () => { clearTimeout(saveT); saveT = setTimeout(() => api.saveDeck(deck).catch(() => showToast('Not saved. Check your connection.')), 300); };

  // ---------- the editor ----------
  let notes = null;
  function drawEdit() {
    bar = mountBar(root, { titled: true, title: deck.title, back, tools: editTools(deck, api.mock) });
    show(editorHtml(deck, S.sel, sumOf));
    view.querySelector('.sl-strip')?.classList.add('pt-fade-x'); // on a narrow window the strip scrolls sideways: its edge fades (ui/parts.css)
    mountNotes();
  }
  function mountNotes() {
    const box = view.querySelector('[data-notes]');
    const s = deck.slides.find((x) => x.id === S.sel);
    if (!box || !s) return;
    box.innerHTML = richHtml({ id: 'sl-notes', name: 'notes', label: 'Notes for you', value: s.notes || '', placeholder: 'What to say, what to ask', style: 'composer' });
    notes = mountRichText(box.querySelector('.pt-rt'), { onInput: (md) => { deck = setField(deck, S.sel, 'notes', md); save(); } });
  }
  const redrawSlide = () => {
    const s = deck.slides.find((x) => x.id === S.sel);
    const f = view.querySelector('.sl-canvas .sl-frame');
    if (f) { f.innerHTML = stageHtml(s, sumOf(s), { mode: 'canvas' }); f.dataset.theme = deck.theme; paint(f); }
    const strip = view.querySelector('.sl-strip');
    if (strip) { const sc = strip.scrollTop; strip.outerHTML = stripHtml(deck, S.sel, sumOf); const n = view.querySelector('.sl-strip'); n.classList.add('pt-fade-x'); n.scrollTop = sc; paint(n); }
  };
  const redrawInspector = () => {
    const s = deck.slides.find((x) => x.id === S.sel);
    const old = view.querySelector('.sl-insp');
    if (!old) return;
    old.outerHTML = inspectorHtml(deck, s);
    paint(view.querySelector('.sl-insp'));
    mountNotes();
  };
  const select = (sid) => { S.sel = sid; drawEdit(); view.querySelector(`.sl-th[data-slide="${CSS.escape(sid)}"]`)?.focus({ preventScroll: true }); };
  view.addEventListener('input', (e) => {
    const f = e.target.closest('[data-f]');
    if (!f || S.v !== 'edit') return;
    deck = setField(deck, S.sel, f.dataset.f, f.value);
    save();
    redrawSlide();
  });
  function addMenu(x, y, at) {
    openMenu(x, y, TYPES.map((t) => ({ key: t, label: KINDS[t].name })), (t) => {
      const r = addSlide(deck, t, at);
      if (!r.slide) return showToast('A deck holds up to 60 slides.');
      deck = r.deck; save(); select(r.slide.id);
    });
  }
  bindMenu(view, '.sl-th[data-slide]', (t) => {
    const i = deck.slides.findIndex((s) => s.id === t.dataset.slide);
    return [{ key: 'present', label: 'Present from here' }, { key: 'dup', label: 'Duplicate' }, { key: 'add', label: 'Add a slide after' }, '-',
      { key: 'up', label: 'Move up', disabled: i === 0, kbd: 'Alt Up' }, { key: 'down', label: 'Move down', disabled: i === deck.slides.length - 1, kbd: 'Alt Down' }, '-',
      { key: 'rm', label: 'Delete', danger: true, disabled: deck.slides.length <= 1 }];
  }, (k, t) => {
    const sid = t.dataset.slide;
    const i = deck.slides.findIndex((s) => s.id === sid);
    if (k === 'present') { S.i = i; go('present'); }
    if (k === 'dup') { const r = duplicateSlide(deck, sid); if (r.slide) { deck = r.deck; save(); select(r.slide.id); } }
    if (k === 'add') { const b = t.getBoundingClientRect(); addMenu(b.right, b.top, i + 1); }
    if (k === 'up' || k === 'down') { deck = moveSlide(deck, sid, i + (k === 'up' ? -1 : 1)); save(); select(sid); }
    if (k === 'rm') {
      const r = removeSlide(deck, sid);
      if (!r.undo) return;
      const was = r.undo();
      deck = r.deck; save();
      select(deck.slides[Math.min(i, deck.slides.length - 1)].id);
      showToast('Slide deleted', { undo: () => { deck = was; save(); select(sid); } });
    }
  });
  // an answer option in the inspector: Remove option (the model keeps 2 to 6), with Undo; it had data-ctx and no menu
  bindMenu(view, '[data-ctx="option"]', () => {
    const s = deck.slides.find((x) => x.id === S.sel);
    return [{ key: 'optrm', label: 'Remove option', danger: true, disabled: !s?.options || s.options.length <= LIMITS.options[0] }];
  }, (k, t) => {
    if (k !== 'optrm') return;
    const was = deck;
    const next = setField(deck, S.sel, `removeOption:${Number(t.dataset.opt)}`);
    if (next === deck) return;
    deck = next; save(); redrawSlide(); redrawInspector();
    showToast('Option removed', { undo: () => { deck = was; save(); redrawSlide(); redrawInspector(); } });
  });
  // the presenter's clock: one Reset only (the answers' Clear sits in More); the timer resets from its right-click
  bindMenu(view, '[data-ctx="timer"]', () => [{ key: 'timereset', label: 'Reset the timer' }], () => { S.timer = 0; const c = view.querySelector('[data-clock]'); if (c) c.textContent = '00:00'; });
  // drag a thumbnail to reorder
  let drag = null;
  view.addEventListener('dragstart', (e) => { const t = e.target.closest?.('.sl-th[data-slide]'); if (!t) return; drag = t.dataset.slide; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', drag); });
  view.addEventListener('dragover', (e) => { const t = e.target.closest?.('.sl-th[data-slide]'); if (!drag || !t) return; e.preventDefault(); view.querySelectorAll('.is-drop').forEach((n) => n.classList.remove('is-drop')); t.classList.add('is-drop'); });
  view.addEventListener('drop', (e) => {
    const t = e.target.closest?.('.sl-th[data-slide]');
    if (!drag || !t) return;
    e.preventDefault();
    deck = moveSlide(deck, drag, deck.slides.findIndex((s) => s.id === t.dataset.slide));
    const moved = drag; drag = null; save(); select(moved);
  });
  view.addEventListener('dragend', () => { drag = null; view.querySelectorAll('.is-drop').forEach((n) => n.classList.remove('is-drop')); });

  // ---------- the room (sample: shared with this browser's other tabs) ----------
  let pushT = 0, pushQ = false;
  const state = () => ({ kind: 'state', deckId: deck.id, title: deck.title, theme: deck.theme, code: deck.code, i: S.i, slide: cur(), sum: sumOf(cur()), opts: { here: S.here, team: S.team, named: S.named, timeUp: timeUp(cur(), sumOf(cur())) } });
  const push = () => {
    if (!room || S.v !== 'present') return;
    const now = performance.now();
    if (now - pushT < 250) { if (!pushQ) { pushQ = true; setTimeout(() => { pushQ = false; push(); }, 260); } return; }
    pushT = now;
    room.send(state());
  };
  room?.on((m) => {
    if (S.v === 'present') {
      if (m.kind === 'hello') room.send(state());
      if (m.kind === 'answer' && m.p && typeof m.p.id === 'string') {
        const s = deck.slides.find((x) => x.id === m.slideId);
        if (!s || s.id !== cur().id) return room.send({ kind: 'ack', to: m.p.id, slideId: m.slideId, ok: false, why: 'moved' });
        const p = { id: `phone-${m.p.id.slice(0, 40)}`, name: String(m.p.name || '').slice(0, 30), hub: 'Online' };
        const ok = answer(sumOf(s), s, p, m.v);
        room.send({ kind: 'ack', to: m.p.id, slideId: s.id, ok });
        if (ok) { S.here = Math.max(S.here, sumOf(s).n); drawLive(); }
      }
      if (m.kind === 'react' && m.p && typeof m.p.id === 'string' && ['clap', 'heart', 'idea'].includes(m.k)) {
        if (S.react(`phone-${m.p.id}`, Date.now())) { floatReaction(m.k); room.send({ kind: 'float', k: m.k }); }
      }
    }
    if (S.v === 'screen' && m.kind === 'state' && m.deckId === deck.id) { screenState = m; drawScreen(); }
    if (S.v === 'screen' && m.kind === 'float') floatReaction(m.k);
  });

  // ---------- the presenter ----------
  const panelOpts = () => ({ here: S.here, hubs, team: S.team, named: S.named, sim: S.sim, mock: api.mock, meter: S.meter, sumOf });
  // a phone (760 px and under) gets the slides remote (mockups/m26-phone/screens-3.html): the slide, the room's ring,
  // notes, Back and one big Next; the computer keeps the presenter as it is
  const phoneNow = () => !!window.matchMedia?.(PHONE_MEDIA).matches;
  function drawPresent() {
    const remote = phoneNow();
    if (remote) S.running = true; // the remote's clock runs from the first slide; there is no Start button on a phone
    // the remote's Back names its parent, Slides (UI issue U97); the computer keeps Back to the deck's editor
    bar = remote
      ? mountBar(root, { titled: true, title: deck.title, back, backLabel: 'Slides', tools: remoteTools({ timer: S.timer }) })
      : mountBar(root, { titled: true, title: deck.title, back: `deck?d=${encodeURIComponent(deck.id)}${mockQ}`, tools: presentTools() });
    const s = cur(); const sum = sumOf(s);
    if (!sum.openedAt) sum.openedAt = Date.now();
    show(remote ? remoteHtml(deck, S.i, sum, { here: S.here }) : presenterHtml(deck, S.i, sum, { ...stageOpts(), ...panelOpts(), timer: S.timer, running: S.running }));
    document.documentElement.classList.toggle('sl-remote-on', remote); // the frame's tab bar steps away on this focus screen
    push();
  }
  window.matchMedia?.(PHONE_MEDIA).addEventListener?.('change', () => { if (S.v === 'present') drawPresent(); });
  let liveT = 0;
  function drawLive(force = false) {
    if (S.v !== 'present') return;
    const now = performance.now();
    if (now - liveT < 240 && S.sim && !force) return; // a run redraws at most four times a second
    liveT = now;
    const s = cur(); const sum = sumOf(s);
    const rl = view.querySelector('[data-rlive]');
    if (rl) { rl.innerHTML = remoteLiveHtml(s, sum, S.here); paint(rl); push(); return; } // the remote: only the room's ring and count
    const st = view.querySelector('[data-stage]');
    if (st) { const keep = [...(st.querySelector('.sl-react')?.children || [])]; st.innerHTML = stageHtml(s, sum, { ...stageOpts(), mode: 'stage' }); keep.forEach((k) => st.querySelector('.sl-react')?.appendChild(k)); paint(st); }
    const p = view.querySelector('[data-panel]');
    if (p && (force || !S.sim || !p.contains(document.activeElement))) {
      const had = p.contains(document.activeElement) ? document.activeElement.dataset.act : '';
      p.innerHTML = panelHtml(deck, s, sum, panelOpts()); paint(p);
      if (had) p.querySelector(`[data-act="${had}"]`)?.focus({ preventScroll: true });
    }
    else if (p) { const n = p.querySelector('[data-n]'); if (n) n.textContent = sum.n.toLocaleString('en-IN'); }
    push();
  }
  function floatReaction(k) {
    const box = view.querySelector('.sl-react');
    if (!box || box.childElementCount >= 6) return;
    const b = document.createElement('i');
    b.className = 'sl-rb';
    b.innerHTML = svg(k, '');
    b.style.setProperty('--x', `${Math.round(Math.random() * 60)}%`);
    box.appendChild(b);
    setTimeout(() => b.remove(), 2400);
  }
  const step = (d) => { const n = S.i + d; if (n < 0 || n >= deck.slides.length) return; stopSim(true); S.i = n; drawPresent(); };
  view.addEventListener('click', async (e) => {
    const j = e.target.closest('[data-jump]');
    if (j) { stopSim(true); S.i = Number(j.dataset.jump); return drawPresent(); }
    const qd = e.target.closest('[data-qdone]');
    if (qd) { const qq = sumOf(cur()).qs.find((x) => x.id === qd.dataset.qdone); if (qq) { qq.done = !qq.done; drawLive(); } return; }
    const up = e.target.closest('[data-up]');
    if (up) { const t = sumOf(cur()).thoughts.find((x) => x.id === up.dataset.up); if (t) { t.up = true; drawLive(); showToast('On the screen, with no name', { undo: () => { t.up = false; drawLive(); } }); } return; }
    const hd = e.target.closest('[data-hide]');
    if (hd) return toggleHide(hd.dataset.hide);
    const th = e.target.closest('.sl-th[data-slide]');
    if (th) return select(th.dataset.slide);
    const sg = e.target.closest('[data-seg]');
    if (sg) {
      if (sg.dataset.seg === 'theme') { const was = deck.theme; deck = setDeck(deck, 'theme', sg.dataset.v); save(); drawEdit(); if (was !== deck.theme) showToast(`${sg.getAttribute('aria-label').replace(/ theme$/, '')} theme on the whole deck`, { undo: () => { deck = setDeck(deck, 'theme', was); save(); drawEdit(); } }); return; }
      deck = setField(deck, S.sel, sg.dataset.seg, sg.dataset.v); save(); redrawSlide(); redrawInspector(); return;
    }
    const a = e.target.closest('[data-act]');
    if (!a) return;
    const act = a.dataset.act;
    if (act === 'add') { const b = a.getBoundingClientRect(); return addMenu(b.left, b.bottom + 4, deck.slides.length); }
    if (act === 'addOption') { deck = setField(deck, S.sel, 'addOption'); save(); redrawSlide(); return redrawInspector(); }
    if (act === 'show') { const sm = sumOf(cur()); sm.show = !sm.show; return drawLive(); }
    if (act === 'close') { const sm = sumOf(cur()); sm.closed = !sm.closed; stopSim(true); return drawLive(); }
    if (act === 'reset') { const was = sumOf(cur()); stopSim(true); S.sums.set(cur().id, blank(cur(), hubs)); S.sums.get(cur().id).openedAt = Date.now(); drawPresent(); return showToast('Answers cleared for this question', { undo: () => { S.sums.set(cur().id, was); drawPresent(); } }); }
    if (act === 'csv') return downloadCsv();
    if (act === 'next' || act === 'prev') return step(act === 'next' ? 1 : -1);
    if (act === 'screen') return void window.open(`deck?d=${encodeURIComponent(deck.id)}&v=screen${mockQ}`, 'aisin-slides-screen', 'noopener');
    if (act === 'pmore') {
      const b = a.getBoundingClientRect();
      const items = [{ key: 'reset', label: 'Clear answers' }, { key: 'csv', label: 'Export CSV' }, ...(api.mock ? ['-', { key: 'sim', label: S.sim ? 'Stop the simulation' : 'Simulate 500 phones (sample)' }] : [])];
      return openMenu(b.left, b.bottom + 4, items, (k) => { closeMenu(); const x = document.createElement('button'); x.dataset.act = k; view.append(x); x.click(); x.remove(); }, { back: a });
    }
    if (act === 'rmore') return remoteMore(a);
  });
  // the remote's More, in the bar beside the time: what the desktop presenter shows as buttons, as one sheet
  function remoteMore(a) {
    const sm = sumOf(cur());
    const b = a.getBoundingClientRect();
    const items = [{ key: 'show', label: sm.show ? 'Hide results' : 'Show results' }, { key: 'close', label: sm.closed ? 'Open voting' : 'Close voting' }, '-', { key: 'screen', label: 'Open projector' }, { key: 'reset', label: 'Clear answers' }, ...(api.mock ? ['-', { key: 'sim', label: S.sim ? 'Stop the simulation' : 'Simulate 500 phones (sample)' }] : [])];
    return openMenu(b.left, b.bottom + 4, items, (k) => { closeMenu(); const x = document.createElement('button'); x.dataset.act = k; view.append(x); x.click(); x.remove(); }, { back: a });
  }
  view.addEventListener('click', (e) => {
    const a = e.target.closest('[data-act]');
    if (!a) return;
    const act = a.dataset.act;
    if (act === 'phase') { const sm = sumOf(cur()); if (sm.phase === 'before') startAfter(sm); else sm.phase = 'before'; return drawPresent(); }
    if (act === 'savewall') return showToast(api.mock ? 'Saved into the class doc (sample: nothing leaves this page)' : OFF.team);
    if (act === 'named') { S.named = a.checked; return drawLive(); }
    if (act === 'team') { S.team = a.checked; return drawLive(); }
    if (act === 'sim') return S.sim ? stopSim() : simulate();
    if (act === 'timer') { S.running = !S.running; a.textContent = S.running ? 'Pause' : 'Start'; return; }
  });
  // the toolbar's tools live in the frame's toolbar (outside view)
  bar.tools?.ownerDocument.addEventListener('click', (e) => {
    const a = e.target.closest('#v2-topr [data-act], .fx-tools [data-act]');
    if (!a) return;
    if (a.dataset.act === 'present') { S.i = Math.max(0, deck.slides.findIndex((s) => s.id === S.sel)); return go('present'); }
    if (a.dataset.act === 'golive') return goLive();
    if (a.dataset.act === 'rmore') return remoteMore(a);
    if (a.dataset.act === 'edit') { stopSim(true); return go('edit'); }
    if (a.dataset.act === 'screen') { window.open(`deck?d=${encodeURIComponent(deck.id)}&v=screen${mockQ}`, 'aisin-slides-screen', 'noopener'); }
  });
  function toggleHide(key) {
    const sm = sumOf(cur());
    if (sm.hidden.has(key)) sm.hidden.delete(key); else sm.hidden.add(key);
    drawLive();
    if (sm.hidden.has(key)) showToast('Hidden from the screen', { undo: () => { sm.hidden.delete(key); drawLive(); } });
  }
  // right-click on what the room sent: hide it (with Undo), pin a question, mark it answered, bring up a thought
  bindMenu(view, '[data-ctx="word"], [data-ctx="question"], [data-ctx="claim"], [data-ctx="line"], [data-ctx="thought"]', (t) => {
    const c = t.dataset.ctx;
    const sm = sumOf(cur());
    if (c === 'question') { const qq = sm.qs.find((x) => x.id === t.dataset.q); return qq ? [{ key: 'pin', label: qq.pin ? 'Unpin' : 'Pin to the top' }, { key: 'done', label: qq.done ? 'Not answered yet' : 'Mark answered' }, '-', { key: 'hide', label: 'Hide', danger: true }] : []; }
    if (c === 'thought') return [{ key: 'bring', label: 'Bring up' }, '-', { key: 'hide', label: 'Hide', danger: true }];
    return [{ key: 'hide', label: sm.hidden.has(hideKey(t)) ? 'Show again' : 'Hide from the screen', danger: !sm.hidden.has(hideKey(t)) }];
  }, (k, t) => {
    const sm = sumOf(cur());
    if (k === 'hide') return toggleHide(hideKey(t));
    if (k === 'pin' || k === 'done') { const qq = sm.qs.find((x) => x.id === t.dataset.q); if (qq) { if (k === 'pin') qq.pin = !qq.pin; else qq.done = !qq.done; drawLive(); } }
    if (k === 'bring') { const th = sm.thoughts.find((x) => x.id === t.dataset.thought); if (th) { th.up = true; drawLive(); } }
  });
  const hideKey = (t) => ({ word: `w:${t.dataset.word}`, question: `q:${t.dataset.q}`, claim: `c:${t.dataset.claim}`, thought: `t:${t.dataset.thought}`, line: `l:${t.dataset.line}` })[t.dataset.ctx];

  function downloadCsv() {
    const s = cur();
    const blob = new Blob([`﻿${toCsv(s, sumOf(s))}`], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `slide-${S.i + 1}-${s.type}.csv`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  // ---------- Simulate 500 (the sample only): 500 phones over about 20 seconds ----------
  async function simulate() {
    if (!api.mock) return;
    const m = await api.sample();
    const s = cur();
    let sum = sumOf(s);
    if (s.type === 'shift' && sum.phase === 'before' && sum.nBefore >= 500) startAfter(sum);
    else if (sum.n >= 500 || (s.type === 'qa' && sum.qs.length) || (s.type === 'claims' && sum.claims.length)) { S.sums.set(s.id, blank(s, hubs)); sum = sumOf(s); }
    sum.closed = false; sum.openedAt = Date.now();
    const r = m.seeded(7);
    const people = m.samplePeople(500, r);
    const ev = m.sampleEvents(people, r);
    const meter = { frames: 0, maxFrame: 0, long: 0, draws: 0, t0: performance.now(), last: performance.now() };
    let po = null;
    try { po = new PerformanceObserver((l) => l.getEntries().forEach(() => { meter.long++; })); po.observe({ type: 'longtask', buffered: false }); } catch { po = null; }
    let k = 0;
    S.sim = { po, raf: 0, s };
    drawLive(true);
    const frame = (now) => {
      if (!S.sim) return;
      const dt = now - meter.last; meter.last = now; if (meter.frames > 2) meter.maxFrame = Math.max(meter.maxFrame, dt); meter.frames++;
      const el = now - meter.t0;
      while (k < ev.length && ev[k].t <= el) { const e = ev[k++]; answer(sum, s, e.p, m.sampleAnswer(s, e.p, e.i, sum, r)); }
      for (let j = 0; j < 3; j++) { const p = people[Math.floor(r.rand() * people.length)]; if (S.react(p.id, el) && r.rand() < 0.03) floatReaction(['clap', 'heart', 'idea'][Math.floor(r.rand() * 3)]); }
      if (k >= ev.length) return finish(meter, sum);
      meter.draws++;
      drawLive();
      S.sim.raf = requestAnimationFrame(frame);
    };
    S.sim.raf = requestAnimationFrame(frame);
  }
  function finish(meter, sum) {
    S.sim?.po?.disconnect();
    S.sim = null;
    if (cur().type === 'quiz') sum.closed = true;
    S.meter = [['Answers', sum.n.toLocaleString('en-IN')], ['Longest frame', `${Math.round(meter.maxFrame)} ms`], ['Long tasks (over 50 ms)', String(meter.long)], ['Repeat taps stopped', String(sum.dup)], ...(sum.filtered ? [['Held back by the filter', String(sum.filtered)]] : [])];
    liveT = 0; drawLive(true);
    showToast(`${sum.n} answers in. ${sum.dup} repeat taps stopped.`);
  }
  function stopSim(quiet) {
    if (!S.sim) return;
    cancelAnimationFrame(S.sim.raf); S.sim.po?.disconnect(); S.sim = null;
    if (!quiet) { liveT = 0; drawLive(true); showToast('Simulation stopped'); }
  }

  // ---------- the projector ----------
  let screenState = null;
  function drawScreen() {
    root.classList.add('sl-screenmode');
    const m = screenState;
    const s = m ? m.slide : deck.slides[0];
    const sum = m ? m.sum : sumOf(s);
    const html = `<div class="sl-screen"><div class="sl-frame" data-theme="${m ? m.theme : deck.theme}" data-stage>${stageHtml(s, sum, { ...(m ? m.opts : {}), code: deck.code, joinAt: joinAt(), mode: 'stage', place: S.place })}</div><button type="button" class="fx-btn sl-screen-x" data-act="exitscreen">Exit</button></div>`;
    const st = view.querySelector('[data-stage]');
    if (st && m) { st.dataset.theme = m.theme; st.innerHTML = stageHtml(s, sum, { ...m.opts, code: deck.code, joinAt: joinAt(), mode: 'stage', place: S.place }); paint(st.parentElement); }
    else show(html);
  }
  view.addEventListener('click', (e) => { if (e.target.closest('[data-act="exitscreen"]')) { if (window.opener) window.close(); else go('present'); } });

  // ---------- go live ----------
  function goLive() {
    const probs = problems(deck);
    openDialog(root, goLiveHtml(deck, { askName: S.askName, problems: probs, joinAt: joinAt() }), (act, dlg, close) => {
      if (act === 'askname') { S.askName = !S.askName; dlg.querySelector('[data-act="askname"]').setAttribute('aria-checked', String(S.askName)); }
      if (act === 'start') {
        // a day (and a time) from the kit calendar and menu: empty starts now
        const when = [dlg.querySelector('#sl-when')?.value, dlg.querySelector('#sl-when-t')?.value].filter(Boolean).join('T');
        close();
        if (when) return showToast(api.mock ? 'Scheduled. The room opens at that time (sample: nothing is saved).' : OFF.team);
        S.i = 0; go('present');
      }
    }, 'sl-live');
  }

  // ---------- keys ----------
  document.addEventListener('keydown', (e) => {
    if (typing(e) || e.metaKey || e.ctrlKey) return;
    if (S.v === 'present') {
      if (e.key === 'ArrowRight' || e.key === 'PageDown' || (e.key === ' ' && !e.target.closest('button'))) { e.preventDefault(); step(1); }
      else if (e.key === 'ArrowLeft' || e.key === 'PageUp') { e.preventDefault(); step(-1); }
      else if (e.key === 'r' || e.key === 'R') { const sm = sumOf(cur()); sm.show = !sm.show; drawLive(); }
      else if (e.key === 't' || e.key === 'T') { S.running = !S.running; const b = view.querySelector('[data-act="timer"]'); if (b) b.textContent = S.running ? 'Pause' : 'Start'; }
      else if (e.key === 'Escape' && !document.querySelector('dialog[open], .pt-menu')) { stopSim(true); go('edit'); }
    } else if (S.v === 'edit' && e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
      const t = e.target.closest?.('.sl-th[data-slide]');
      if (!t) return;
      e.preventDefault();
      const i = deck.slides.findIndex((s) => s.id === t.dataset.slide);
      deck = moveSlide(deck, t.dataset.slide, i + (e.key === 'ArrowUp' ? -1 : 1)); save(); select(t.dataset.slide);
    } else if (S.v === 'edit' && (e.key === 'ArrowUp' || e.key === 'ArrowDown') && e.target.closest?.('.sl-th[data-slide]')) {
      e.preventDefault();
      const i = deck.slides.findIndex((s) => s.id === S.sel) + (e.key === 'ArrowUp' ? -1 : 1);
      if (deck.slides[i]) select(deck.slides[i].id);
    }
  });

  // the timer, the quiz clock and the takeaway pages: one tick a second
  setInterval(() => {
    if (S.v !== 'present') return;
    if (S.running) { S.timer++; const c = view.querySelector('[data-clock]') || document.querySelector('#v2-topr [data-clock], .fx-tools [data-clock]'); if (c) c.textContent = `${String(Math.floor(S.timer / 60)).padStart(2, '0')}:${String(S.timer % 60).padStart(2, '0')}`; }
    const s = cur(); const sm = sumOf(s);
    if (s.type === 'quiz' && !S.sim) drawLive();
    if (s.type === 'takeaway' && sm.lines.length > 12 && Date.now() % 8000 < 1000) { sm.page = (sm.page || 0) + 1; if (sm.page * 12 >= sm.lines.length) sm.page = 0; drawLive(); }
  }, 1000);

  function go(v) {
    closeMenu();
    S.v = v;
    const u = new URL(location.href);
    if (v === 'edit') u.searchParams.delete('v'); else u.searchParams.set('v', v);
    history.replaceState(null, '', u.pathname + u.search);
    root.classList.toggle('sl-screenmode', v === 'screen');
    if (v !== 'present') document.documentElement.classList.remove('sl-remote-on');
    if (v === 'edit') drawEdit();
    else if (v === 'present') drawPresent();
    else { drawScreen(); room?.send({ kind: 'hello' }); }
  }
  go(S.v);
}
