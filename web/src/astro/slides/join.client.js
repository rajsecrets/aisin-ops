// AISIN Slides, the phone: /slides/join (a guest page: no Admin file, no account). Type the room code, a first name if
// you like, then answer the question on the big screen. One answer per person per question: a second tap is refused by
// the room, never counted twice. Reactions go one every 3 seconds. In the sample (?mock=1) the code 482 913 joins the
// presenter tab of this browser; with no presenter open the phone shows the room's second question on its own.
import { whenReady } from '../forms/fx.frame.js';
import { OFF, makeApi } from './api.js';
import { codeWords, normCode } from './model.js';
import { paint } from './paint.js';
import { answer, blank, placeOf, reactLimiter } from './tally.js';
import { phoneHtml } from './view.js';
import '../ui/parts.css';
import '../forms/forms.css';
import './slides.css';

const pid = () => {
  try {
    let v = sessionStorage.getItem('aisin:slides:phone');
    if (!v) { v = Array.from(crypto.getRandomValues(new Uint8Array(9)), (b) => b.toString(16).padStart(2, '0')).join(''); sessionStorage.setItem('aisin:slides:phone', v); }
    return v;
  } catch { return Math.random().toString(16).slice(2); }
};

export async function boot(root) {
  const api = makeApi();
  if (!(await whenReady())) return;
  root.classList.add('sl');
  const view = document.createElement('div');
  view.className = 'sl-phwrap';
  root.append(view);
  const me = { id: pid(), name: '' };
  const st = { step: api.off ? 'off' : 'code', text: OFF.join, code: '', err: '' };
  // a code in the link: written as the big screen writes it (482 913), and joined at once, no Join tap (UI issue U75)
  const linkCode = new URLSearchParams(location.search).get('code') || '';
  st.code = codeWords(linkCode) || linkCode.slice(0, 7);
  const mine = new Map(); // slideId -> what I sent
  const limit = reactLimiter(3000);
  let room = null, alone = null, focusNext = true;
  const draw = () => {
    const m = st.slide ? mine.get(st.slide.id) : null;
    view.innerHTML = phoneHtml({ ...st, mine: m?.v ?? st.mine, sent: !!m, sending: m?.sending, retry: m?.retry });
    paint(view);
    if (focusNext) view.querySelector('[data-focus]')?.focus({ preventScroll: true });
    focusNext = false;
  };
  const show = (m) => {
    const changed = !st.slide || st.slide.id !== m.slide.id;
    st.title = m.title; st.slide = m.slide; st.sum = m.sum; st.closed = !!m.sum?.closed; st.reveal = !!m.sum?.show; st.step = 'answer';
    if (changed) { st.mine = null; st.pin = null; st.group = 'Open'; st.err = ''; focusNext = true; }
    if (m.slide.type === 'quiz' && mine.has(m.slide.id) && m.sum) st.place = placeOf(m.sum, m.slide, `phone-${me.id}`); else if (changed) st.place = null;
    const writing = view.contains(document.activeElement) && document.activeElement.matches('input, textarea');
    if (changed || !writing) draw();
  };
  async function join(code) {
    const c = normCode(code);
    if (!c) { st.err = 'The code is six numbers, like the one on the big screen.'; focusNext = true; return draw(); }
    const r = await api.findRoom(c);
    if (!r) { st.err = 'No room is open with that code. Check the big screen.'; focusNext = true; return draw(); }
    st.title = r.title; st.err = ''; st.step = 'name'; focusNext = true; draw();
    room = api.room(r.deckId);
    room?.on((m) => {
      if (m.kind === 'state' && st.step !== 'name') { alone = null; show(m); }
      if (m.kind === 'state' && st.step === 'name') st.pending = m;
      if (m.kind === 'ack' && m.to === me.id) { const x = mine.get(m.slideId); if (x) { x.sending = false; if (!m.ok) { mine.delete(m.slideId); st.err = 'That did not count: you already answered this one.'; } draw(); } }
    });
    // no presenter in this browser: the sample's second question, answered here alone
    if (api.mock) {
      const d = await api.getDeck(r.deckId);
      const s = d.slides[1] || d.slides[0];
      alone = { title: d.title, slide: s, sum: blank(s, []) };
    }
  }
  const ready = () => {
    st.step = 'answer';
    room?.send({ kind: 'hello' });
    setTimeout(() => { if (st.slide) return; if (st.pending) show(st.pending); else if (alone) show(alone); else { st.step = 'wait'; draw(); } }, 400);
  };
  function send(v) {
    const s = st.slide;
    if (!s || mine.has(s.id) || st.closed) return;
    mine.set(s.id, { v, sending: true });
    st.mine = v;
    draw();
    if (alone && alone.slide.id === s.id) {
      const ok = answer(alone.sum, s, { id: `phone-${me.id}`, name: me.name, hub: 'Online' }, v);
      setTimeout(() => { const x = mine.get(s.id); if (x) x.sending = false; if (!ok) mine.delete(s.id); draw(); }, 200);
      return;
    }
    room?.send({ kind: 'answer', slideId: s.id, p: me, v });
    // a quiet retry when the room did not answer in 2 seconds; the room refuses a second copy
    setTimeout(() => { const x = mine.get(s.id); if (x?.sending) { x.retry = true; room?.send({ kind: 'answer', slideId: s.id, p: me, v }); draw(); } }, 2000);
  }
  view.addEventListener('submit', (e) => {
    e.preventDefault();
    const f = e.target.dataset.form;
    if (f === 'code') { st.code = view.querySelector('#sl-code').value; join(st.code); }
    if (f === 'name') { me.name = view.querySelector('#sl-name').value.trim().slice(0, 30); st.name = me.name; ready(); }
  });
  view.addEventListener('click', (e) => {
    const b = e.target.closest('[data-pick], [data-act], [data-group], [data-lift], [data-react]');
    if (!b || b.disabled) return;
    const s = st.slide;
    if (b.dataset.act === 'anon') { me.name = ''; return ready(); }
    if (b.dataset.react) {
      if (!limit('me', Date.now())) return;
      room?.send({ kind: 'react', p: me, k: b.dataset.react });
      b.classList.add('is-sent'); setTimeout(() => b.classList.remove('is-sent'), 600);
      return;
    }
    if (!s) return;
    if (b.dataset.pick != null) return send(s.type === 'scale' ? Number(b.dataset.pick) : { i: Number(b.dataset.pick), ms: Date.now() - (st.sum?.openedAt || Date.now()) });
    if (b.dataset.group) { st.group = b.dataset.group; return draw(); }
    if (b.dataset.lift) {
      if (st.lifted?.includes(b.dataset.lift)) return;
      st.lifted = [...(st.lifted || []), b.dataset.lift];
      room?.send({ kind: 'answer', slideId: s.id, p: me, v: { up: b.dataset.lift } });
      return draw();
    }
    const act = b.dataset.act;
    if (act === 'range') return send(Number(view.querySelector('#sl-range').value));
    if (act === 'map') {
      const r = b.getBoundingClientRect();
      st.pin = [Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)), Math.max(0, Math.min(1, (e.clientY - r.top) / r.height))];
      return draw();
    }
    if (act === 'pin' && st.pin) return send(st.pin);
    if (act === 'text') {
      const t = view.querySelector('#sl-text').value.trim();
      if (!t) return;
      if (s.type === 'qa') { room?.send({ kind: 'answer', slideId: s.id, p: me, v: { text: t } }); view.querySelector('#sl-text').value = ''; mine.set(s.id, { v: null }); return draw(); }
      if (s.type === 'claims') return send({ claim: t, group: st.group || 'Open' });
      return send(t);
    }
  });
  view.addEventListener('keydown', (e) => { if ((e.key === 'Enter' || e.key === ' ') && e.target.closest('[data-act="map"]')) { e.preventDefault(); st.pin = [0.5, 0.5]; draw(); } });
  draw();
  if (st.step === 'code' && normCode(linkCode)) join(linkCode);
}
