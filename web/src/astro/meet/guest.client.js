// Meet, the guest pages in the browser (/meet/answer and /meet/book). A guest page of the Admin frame: no sign in, no
// sidebar, nothing of the Admin's files loaded (the voice is ../ui/voice.js, a pure kit file with no imports,
// made safe for guest pages). The sample runs only with ?mock=1 on this computer or a test host (suite/review.js);
// live, the links say plainly that they are not open yet, because the meetPublic function is written in the plan but
// not deployed. Nothing is sent: the confirmation says what the voice (Maithili by default) will send.
import { whenReady } from '../forms/fx.frame.js';
import { reviewAllowed } from '../suite/review.js';
import { openMenu } from '../ui/ctx.js';
import { upgradeFaces } from '../ui/face.js';
import { VOICE_DEFAULT, voiceName, voiceSign } from '../ui/voice.js';
import * as T from './time.js';
import * as P from './poll.js';
import * as V from './guest.view.js';
import '../ui/parts.css';
import './meet.css';

const NOT_OPEN = ['This link is not open yet', 'Meet links open when the team finishes setting them up. Ask the person who sent it for another way to reply.'];
const sampleOn = (loc) => new URLSearchParams(loc.search).get('mock') === '1' && reviewAllowed(loc.hostname);
const narrowNow = () => (globalThis.innerWidth || 1024) < 720;
const guessZone = () => {
  try {
    return T.cleanZone(Intl.DateTimeFormat().resolvedOptions().timeZone);
  } catch {
    return T.HOME_ZONE;
  }
};

async function start(root) {
  if (!(await whenReady())) return null;
  root.classList.add('mt');
  // the sample is reviewed from the Admin's Calendar (Find a time): give it the frame's round Back there. A guest on the
  // live page has no Back (there is nowhere of theirs to go back to).
  if (sampleOn(location)) {
    const slot = document.querySelector('.suite-slot');
    if (slot && !document.getElementById('suite-back')) {
      const a = document.createElement('a');
      a.className = 'p-toolbar-circle suite-back';
      a.id = 'suite-back';
      a.href = '/admin-v3/calendar?mock=1';
      a.setAttribute('aria-label', 'Back to the Calendar');
      a.innerHTML = '<svg class="ax-ic" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M15 5l-7 7 7 7"/></svg>';
      slot.replaceWith(a);
    }
  }
  return { mock: sampleOn(location), today: new Date(Date.now() + 5.5 * 36e5).toISOString().slice(0, 10), now: Date.now() };
}

// ---------- /meet/answer ----------
export async function bootAnswer(root) {
  const env = await start(root);
  if (!env) return;
  const code = new URLSearchParams(location.search).get('code') || '';
  if (!env.mock) {
    root.innerHTML = V.message(...(P.CODE_RE.test(code) ? NOT_OPEN : ['This link is not complete', 'Check that you copied the whole link.']));
    return;
  }
  const p = (await import('./guest.sample.js')).samplePoll(env.today, env.now);
  const g = { zone: guessZone(), view: 'paint', sel: new Set(), name: '', mine: null, drag: null, press: null, open: -1, err: '', narrow: narrowNow() };
  const people = () => [{ id: 'owner', name: p.owner.name, zone: p.zone, slots: p.me.slots }, ...p.answers];
  const draw = () => {
    const w = root.querySelector('#mt-wrap');
    const sc = w ? w.scrollTop : null;
    root.innerHTML = V.answerHtml(p, g, people());
    upgradeFaces(root);
    const w2 = root.querySelector('#mt-wrap');
    // first open: the first open time of the poll (the morning when there is none), the whole day above and below it
    const first = Math.min(...g.L.bands.flat().map((b) => b[0]));
    if (w2) w2.scrollTop = sc ?? Math.max(0, ((Number.isFinite(first) ? first : 8 * 60) - g.lo - 30) * g.ppm);
    const n = root.querySelector('#mt-gname');
    if (n) {
      n.addEventListener('input', () => {
        g.name = n.value;
        root.querySelector('[data-gsave]').disabled = !g.name.trim();
      });
      n.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') save();
      });
    }
  };
  const redrawGrid = () => {
    const w = root.querySelector('#mt-wrap');
    if (!w) return;
    const sc = w.scrollTop;
    w.innerHTML = V.gridHtml(p, g, people());
    w.scrollTop = sc;
  };
  const hit = (e) => {
    const c = root.querySelector('.mt-cols');
    const r = c.getBoundingClientRect();
    const n = g.L.cols.length;
    const ci = Math.max(0, Math.min(n - 1, Math.floor(((e.clientX - r.left) / r.width) * n)));
    const min = Math.max(0, Math.min(1439, (e.clientY - r.top) / g.ppm + g.lo));
    return { ci, min, seg: g.L.segs.find((s) => s.ci === ci && s.from <= min && s.to > min) || null };
  };
  const dragStart = (h) => {
    g.drag = { c0: h.ci, a: h.seg, add: !g.sel.has(h.seg.slot), preview: g.sel };
    dragStep(h);
  };
  const dragStep = (h) => {
    const d = g.drag;
    const cur = h.seg || { from: h.min, to: h.min + 1 };
    const lo = Math.min(d.a.from, cur.from);
    const hi = Math.max(d.a.to, cur.to);
    const next = new Set(g.sel);
    for (const s of T.slotsInRect(g.L.segs, d.c0, h.ci, lo, hi)) if (d.add) next.add(s); else next.delete(s);
    d.preview = next;
    redrawGrid();
  };
  const save = () => {
    const a = P.cleanAnswer(p, { id: g.mine?.id, name: g.name, zone: g.zone, slots: g.sel });
    if (a.error) {
      g.err = a.error;
      return draw();
    }
    if (g.mine) Object.assign(g.mine, { ...a, at: Date.now() });
    else p.answers.push((g.mine = { id: `g${Date.now()}`, ...a, at: Date.now() }));
    g.view = 'results';
    g.err = '';
    g.open = -1;
    draw();
  };
  root.addEventListener('pointerdown', (e) => {
    if (g.view !== 'paint' || e.button > 0 || !e.target.closest('.mt-col')) return;
    const h = hit(e);
    if (!h.seg) return;
    if (e.pointerType === 'touch') {
      // a phone scrolls with a swipe; hold to paint (Focus Dial meet-site), a tap toggles one slot
      g.press = { x: e.clientX, y: e.clientY, h, timer: setTimeout(() => {
        const pr = g.press;
        g.press = null;
        if (pr) dragStart(pr.h);
      }, 300) };
      return;
    }
    e.preventDefault();
    dragStart(h);
  });
  root.addEventListener('pointermove', (e) => {
    if (g.press && Math.hypot(e.clientX - g.press.x, e.clientY - g.press.y) > 8) {
      clearTimeout(g.press.timer);
      g.press = null;
    }
    if (!g.drag) return;
    e.preventDefault();
    dragStep(hit(e));
  });
  const end = () => {
    if (g.press) {
      const pr = g.press;
      clearTimeout(pr.timer);
      g.press = null;
      const k = pr.h.seg.slot;
      g.sel = new Set(g.sel);
      if (g.sel.has(k)) g.sel.delete(k);
      else g.sel.add(k);
      return redrawGrid();
    }
    if (!g.drag) return;
    g.sel = g.drag.preview;
    g.drag = null;
    redrawGrid();
  };
  root.addEventListener('pointerup', end);
  root.addEventListener('pointercancel', () => {
    if (g.press) clearTimeout(g.press.timer);
    g.press = null;
    g.drag = null;
    redrawGrid();
  });
  // a held finger must not scroll the page while painting
  root.addEventListener('touchmove', (e) => {
    if (g.drag) e.preventDefault();
  }, { passive: false });
  root.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b || b.disabled) return;
    if (b.dataset.gsave) return save();
    if (b.dataset.gedit) {
      g.view = 'paint';
      g.sel = new Set(g.mine.slots);
      g.name = g.mine.name;
      return draw();
    }
    if (b.dataset.gbest != null) {
      const i = Number(b.dataset.gbest);
      g.open = g.open === i ? -1 : i;
      return draw();
    }
    if (b.dataset.gzone) {
      const r = b.getBoundingClientRect();
      const list = [...new Set([g.zone, p.zone, ...p.answers.map((a) => a.zone), ...V.ZONES])];
      openMenu(r.left, r.bottom + 4, list.map((z) => ({ key: z, label: `${T.cityOf(z)} (${T.gmtLabel(T.offsetMin(z, env.now))})` })), (z) => {
        g.zone = T.cleanZone(z);
        draw();
      }, { back: b });
    }
  });
  addEventListener('resize', () => {
    if (narrowNow() !== g.narrow) {
      g.narrow = narrowNow();
      draw();
    }
  });
  draw();
}

// ---------- /meet/book ----------
export async function bootBook(root) {
  const env = await start(root);
  if (!env) return;
  if (!env.mock) {
    root.innerHTML = V.message(...NOT_OPEN);
    return;
  }
  const page = (await import('./guest.sample.js')).samplePage(env.today);
  // a guest's own browser never holds the team's voice setting: the default until the server sends it with the page
  const v = VOICE_DEFAULT;
  const voice = { name: voiceName(v), sign: voiceSign(v) };
  const days = P.bookingDays(page.rule, env.today, page.busy, env.now, 5);
  const b = { zone: guessZone(), day: days[0] || env.today, slot: null, done: null, err: '', name: '', email: '' };
  const draw = (focus = '') => {
    const slots = P.bookingSlots(page.rule, b.day, page.busy, env.now);
    root.innerHTML = V.bookHtml(page, b, days, slots, voice);
    upgradeFaces(root);
    const f = root.querySelector('#mt-bform');
    if (f) {
      f.addEventListener('input', () => {
        b.name = f.querySelector('#mt-bname').value;
        b.email = f.querySelector('#mt-bemail').value;
      });
      f.addEventListener('submit', (e) => {
        e.preventDefault();
        const name = b.name.replace(/[\u0000-\u001f<>]/g, '').trim();
        const email = b.email.trim();
        if (!name) b.err = 'Write your name.';
        else if (!P.EMAIL_RE.test(email)) b.err = 'Enter an email address like name@example.com.';
        else if (P.bookedThisWeek(page.bookings, email, b.slot)) b.err = 'This email already has a booking this week.';
        else {
          page.bookings.push({ email, start: b.slot });
          page.busy.push([b.slot, b.slot + page.lengthMin * T.MIN]);
          b.done = { when: `${T.dayWords(b.zone, b.slot)}, ${T.spanOf(b.zone, b.slot, b.slot + page.lengthMin * T.MIN)}`, email };
          b.err = '';
          return draw();
        }
        draw('#mt-bname');
      });
    }
    if (focus) root.querySelector(focus)?.focus();
  };
  root.addEventListener('click', (e) => {
    const t = e.target.closest('button');
    if (!t) return;
    if (t.dataset.bday) {
      b.day = t.dataset.bday;
      b.slot = null;
      return draw();
    }
    if (t.dataset.bslot) {
      b.slot = Number(t.dataset.bslot);
      return draw('#mt-bname');
    }
    if (t.dataset.again) {
      b.done = null;
      b.slot = null;
      return draw();
    }
    if (t.dataset.bzone) {
      const r = t.getBoundingClientRect();
      openMenu(r.left, r.bottom + 4, V.ZONES.map((z) => ({ key: z, label: `${T.cityOf(z)} (${T.gmtLabel(T.offsetMin(z, env.now))})` })), (z) => {
        b.zone = T.cleanZone(z);
        draw();
      }, { back: t });
    }
  });
  draw();
}
