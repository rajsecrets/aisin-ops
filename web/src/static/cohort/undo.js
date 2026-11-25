// The shared Undo toast (task T16, LOGIC 3.3 rule 5). A plain ES module, no framework, no imports: admin v2 screens
// and member pages (Decline my place, Leave the course, cancel a one-week switch) all load it.
//
//   import { showUndo, withUndo } from '/cohort/undo.js';   (src/static/ is served at the site root)
//   const t = showUndo({ holdId, seconds, message: 'Sending 12 decisions', cancel: (id) => callFn('cancelUndo', { holdId: id }) });
//   const outcome = await t.settled;   // 'done' | 'undone' | 'late' | 'error' | 'dismissed'
//
//   // or start the held action and show the toast in one step:
//   await withUndo({ start: () => callFn('sendDecisionBatch', {...}), cancel, message: 'Sending 12 decisions' });
//
// The server owns the clock: `seconds` is what the server says is left (secondsLeft), counted from when the answer
// arrived, so a skewed device clock cannot show the wrong time. The Undo button goes away at 0; the server still
// accepts a cancel that reaches it before the action starts, and says 'too-late' otherwise.
//
// Accessibility (WCAG 2.2 AA): the toast never takes focus. It is announced once in a polite live region ("Sending 12
// decisions. Undo within 10 seconds, or press Ctrl Z or Cmd Z."); the counting number is hidden from screen readers so it
// is not read every second. Control Z (Command Z on a Mac) undoes the newest toast while focus is not in a text
// field. The hold length is a team setting from 5 to 600 seconds (undo.seconds), so the time limit is adjustable
// (2.2.1). Buttons are 44 pixels high. The slide-in runs only with prefers-reduced-motion: no-preference.
// Text goes in with textContent only, never innerHTML.

export const UNDO_TEXT = Object.freeze({
  undo: 'Undo',
  undoing: 'Undoing',
  undone: 'Undone. Nothing was sent.',
  late: 'Too late to undo: it has already started.',
  error: 'Could not undo. Check your connection and try again.',
  done: 'Done.',
  dismiss: 'Dismiss',
  // keys: false on a touch screen, where there is no keyboard to press (COPY-REVIEW 6)
  hint: (s, keys = true) => `Undo within ${s} ${s === 1 ? 'second' : 'seconds'}${keys ? ', or press Ctrl Z or Cmd Z' : ''}.`,
  paused: 'Paused',
});

// Brand tokens only (src/styles/brand.css). The calm pass (mockups/cohort-admin/apple-pass-2, calm.css .toast): a
// raised pill with a hairline ring and a soft float, a green tick, ink words and a plain crimson Undo (law 11: crimson
// only on what you can press).
export const UNDO_CSS = `
.undo-toasts{position:fixed;z-index:120;left:50%;bottom:24px;transform:translateX(-50%);display:grid;gap:8px;justify-items:center;pointer-events:none;width:max-content;max-width:calc(100vw - 32px)}
.undo-toast{pointer-events:auto;display:flex;align-items:center;gap:4px;min-height:52px;padding:4px 4px 4px 18px;border-radius:999px;background:var(--card);color:var(--ink);box-shadow:0 0 0 .5px var(--line),0 1px 1px color-mix(in srgb,var(--ink) 4%,transparent),0 12px 40px -12px color-mix(in srgb,var(--ink) 30%,transparent);font:400 15px/1.4 var(--sans)}
.undo-toast::before{content:"";flex:none;width:6px;height:11px;margin:-3px 12px 0 2px;border:solid var(--success);border-width:0 2px 2px 0;transform:rotate(45deg)}
.undo-toast .undo-msg{flex:1 1 auto}
.undo-toast .undo-count{min-width:2ch;text-align:right;font-variant-numeric:tabular-nums;color:var(--ink-3);margin-left:12px;font-size:13px}
.undo-toast .undo-btn{min-height:44px;padding:0 14px;border:0;border-radius:999px;background:none;color:var(--red);font:700 15px var(--sans);cursor:pointer;margin-left:4px}
.undo-toast .undo-btn:hover{background:color-mix(in srgb,var(--ink) 5%,transparent)}
.undo-toast .undo-btn[disabled]{cursor:default;color:var(--ink-3)}
.undo-toast .undo-x{width:44px;height:44px;border:0;background:none;color:var(--ink-3);cursor:pointer;border-radius:50%;display:grid;place-items:center;font:400 20px/1 var(--sans)}
.undo-toast .undo-x:hover{background:color-mix(in srgb,var(--ink) 5%,transparent);color:var(--ink)}
.undo-toast :focus-visible{outline:2px solid var(--focus,var(--red));outline-offset:2px}
:root[data-theme="dark"] .undo-toast{background:color-mix(in srgb,var(--card) 93%,var(--ink));box-shadow:0 0 0 .5px var(--line),0 16px 40px -12px color-mix(in srgb,var(--paper) 85%,transparent)}
:root[data-theme="dark"] .undo-toast .undo-btn{color:var(--red-on-dark)}
.undo-live{position:absolute;width:1px;height:1px;margin:-1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap;border:0}
@media (max-width:480px){.undo-toasts{left:16px;right:16px;bottom:92px;transform:none;width:auto;max-width:none;justify-items:stretch}.undo-toast{border-radius:26px}}
@media (prefers-reduced-motion:no-preference){.undo-toast{animation:undo-in .26s var(--ease)}@keyframes undo-in{from{opacity:0;transform:translateY(12px)}}}
`;

const STATES = new Set(['counting', 'undoing', 'undone', 'late', 'error', 'done', 'dismissed']);

// The toast's logic without the page: counting -> undoing -> undone | late | error, or counting -> done.
// `clock` returns milliseconds (performance.now in the browser). Pure, so node --test can drive it.
export function createUndoController({ holdId, seconds, cancel, clock = () => Date.now() } = {}) {
  if (typeof holdId !== 'string' || !holdId) throw new TypeError('holdId is needed');
  if (typeof cancel !== 'function') throw new TypeError('cancel is needed');
  const total = Math.max(0, Math.floor(Number(seconds) || 0));
  const deadline = clock() + total * 1000;
  let state = total > 0 ? 'counting' : 'done';
  const listeners = new Set();
  let resolve;
  const settled = new Promise((r) => {
    resolve = r;
  });
  const set = (next) => {
    if (!STATES.has(next) || next === state) return;
    state = next;
    for (const fn of listeners) fn(state);
    if (next !== 'counting' && next !== 'undoing' && next !== 'error') resolve(next);
  };
  if (state === 'done') resolve('done');

  return {
    holdId,
    settled,
    get state() {
      return state;
    },
    left() {
      return state === 'counting' || state === 'error' ? Math.max(0, Math.ceil((deadline - clock()) / 1000)) : 0;
    },
    // call about every 250 ms; moves to done at 0 (also from a failed Undo: the action has gone ahead)
    tick() {
      if ((state === 'counting' || state === 'error') && deadline - clock() <= 0) set('done');
      return this.left();
    },
    async undo() {
      if (state !== 'counting' && state !== 'error') return state;
      set('undoing');
      try {
        const r = await cancel(holdId);
        set(r && r.ok === true ? 'undone' : r && r.reason === 'too-late' ? 'late' : 'error');
      } catch (e) {
        // a refusal from the server that is not a network fault is final; a network fault may be tried again
        set(e && (e.code === 'functions/permission-denied' || e.code === 'functions/not-found') ? 'late' : 'error');
      }
      return state;
    },
    dismiss() {
      if (state === 'counting' || state === 'error') set('dismissed');
    },
    on(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
}

const styled = new WeakSet();
function addStyles(doc) {
  if (styled.has(doc)) return;
  styled.add(doc);
  const view = doc.defaultView;
  // a constructed sheet is not inline style, so a strict style-src CSP allows it; a <style> tag is the fallback
  if (view && 'adoptedStyleSheets' in doc && typeof view.CSSStyleSheet === 'function') {
    try {
      const sheet = new view.CSSStyleSheet();
      sheet.replaceSync(UNDO_CSS);
      doc.adoptedStyleSheets = [...doc.adoptedStyleSheets, sheet];
      return;
    } catch {
      // fall through
    }
  }
  const s = doc.createElement('style');
  s.textContent = UNDO_CSS;
  doc.head.appendChild(s);
}

function region(doc) {
  let r = doc.getElementById('undo-toasts');
  if (!r) {
    r = doc.createElement('div');
    r.id = 'undo-toasts';
    r.className = 'undo-toasts';
    doc.body.appendChild(r);
    const live = doc.createElement('div');
    live.id = 'undo-live';
    live.className = 'undo-live';
    live.setAttribute('aria-live', 'polite');
    live.setAttribute('aria-atomic', 'true');
    doc.body.appendChild(live);
  }
  return r;
}

const say = (doc, text) => {
  const live = doc.getElementById('undo-live');
  if (!live) return;
  live.textContent = '';
  // a fresh text node after a clear is announced again even when the words repeat
  setTimeout(() => {
    live.textContent = text;
  }, 50);
};

const stack = []; // newest last, for Control Z
const keysOn = new WeakSet();
function listenKeys(doc) {
  if (keysOn.has(doc)) return;
  keysOn.add(doc);
  doc.addEventListener('keydown', (e) => {
    if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || String(e.key).toLowerCase() !== 'z') return;
    const t = e.target;
    const editing = t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName || ''));
    const top = stack[stack.length - 1];
    if (editing || !top || (top.state !== 'counting' && top.state !== 'error')) return;
    e.preventDefault();
    top.undo();
  });
}

// Show the toast. Returns the controller (state, settled, undo, dismiss).
export function showUndo({
  holdId,
  seconds,
  message,
  cancel,
  text = {},
  doc = globalThis.document,
  clock = () => globalThis.performance?.now?.() ?? Date.now(),
  linger = 4000,
} = {}) {
  const T = { ...UNDO_TEXT, ...text };
  const c = createUndoController({ holdId, seconds, cancel, clock });
  if (!doc) return c;
  addStyles(doc);
  listenKeys(doc);
  const box = doc.createElement('div');
  box.className = 'undo-toast';
  box.setAttribute('role', 'group');
  box.setAttribute('aria-label', String(message ?? ''));
  const msg = doc.createElement('span');
  msg.className = 'undo-msg';
  msg.textContent = String(message ?? '');
  const count = doc.createElement('span');
  count.className = 'undo-count';
  count.setAttribute('aria-hidden', 'true');
  const btn = doc.createElement('button');
  btn.type = 'button';
  btn.className = 'undo-btn';
  btn.textContent = T.undo;
  const x = doc.createElement('button');
  x.type = 'button';
  x.className = 'undo-x';
  x.setAttribute('aria-label', T.dismiss);
  x.textContent = '×';
  box.append(msg, count, btn, x);
  // where focus was when the toast came: it goes back there if the toast closes while focus is inside (A11Y F-08)
  const opener = doc.activeElement;
  const within = (n) => !!n && typeof box.contains === 'function' && box.contains(n);
  region(doc).appendChild(box);
  stack.push(c);

  let timer = null;
  const stop = () => {
    if (timer != null) clearInterval(timer);
    timer = null;
  };
  const remove = () => {
    stop();
    const hadFocus = within(doc.activeElement);
    box.remove();
    if (hadFocus && opener && opener !== doc.body && opener.isConnected) opener.focus?.();
    const i = stack.indexOf(c);
    if (i >= 0) stack.splice(i, 1);
  };
  const finish = (words) => {
    stop();
    msg.textContent = words;
    count.textContent = '';
    btn.hidden = true;
    say(doc, words);
    setTimeout(remove, linger);
  };
  const run = () => {
    stop();
    paint();
    timer = setInterval(() => {
      c.tick();
      paint();
    }, 250);
  };
  const paint = () => {
    count.textContent = c.state === 'counting' || c.state === 'error' ? String(c.left()) : '';
  };

  c.on((state) => {
    if (state === 'undoing') {
      stop();
      btn.disabled = true;
      btn.textContent = T.undoing;
      count.textContent = '';
    } else if (state === 'undone') finish(T.undone);
    else if (state === 'late') finish(T.late);
    else if (state === 'done') finish(T.done);
    else if (state === 'dismissed') remove();
    else if (state === 'error') {
      // the action may still be held: let the person try again, and say so
      btn.disabled = false;
      btn.textContent = T.undo;
      msg.textContent = T.error;
      say(doc, T.error);
      run();
    }
  });
  // hovered or focused: the count stops and says Paused, so nobody has to race it (2.2.1); the server's deadline still
  // decides, so an Undo after it says too late
  let inside = false;
  const pause = () => {
    if (inside || !(c.state === 'counting' || c.state === 'error')) return;
    inside = true;
    stop();
    count.textContent = T.paused;
  };
  const resume = (e) => {
    if (!inside || within(e?.relatedTarget) || box.matches?.(':hover') || within(doc.activeElement)) return;
    inside = false;
    if (c.state === 'counting' || c.state === 'error') run();
  };
  box.addEventListener?.('focusin', pause);
  box.addEventListener?.('mouseenter', pause);
  box.addEventListener?.('focusout', resume);
  box.addEventListener?.('mouseleave', resume);
  btn.addEventListener('click', () => c.undo());
  x.addEventListener('click', () => (c.state === 'counting' || c.state === 'error' ? c.dismiss() : remove()));

  if (c.state === 'done') finish(T.done);
  else {
    const keys = typeof globalThis.matchMedia === 'function' ? globalThis.matchMedia('(pointer: fine)').matches : true;
    say(doc, `${String(message ?? '')}. ${T.hint(c.left(), keys)}`);
    run();
  }
  return c;
}

// Start a held action, then show its toast. start() resolves to the hold the server made: { holdId, secondsLeft }
// (or { holdId, seconds }). Resolves to the outcome.
export async function withUndo({ start, cancel, message, text, doc, clock, linger } = {}) {
  const h = await start();
  if (!h || typeof h.holdId !== 'string') throw new TypeError('start() must resolve to a hold with a holdId');
  const seconds = Number.isFinite(h.secondsLeft) ? h.secondsLeft : h.seconds;
  return showUndo({ holdId: h.holdId, seconds, message, cancel, text, doc, clock, linger }).settled;
}
