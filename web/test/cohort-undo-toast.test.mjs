// node --test test/cohort-undo-toast.test.mjs   (the Undo toast, src/static/cohort/undo.js, with a tiny fake DOM)
import test from 'node:test';
import assert from 'node:assert/strict';
import { createUndoController, showUndo, withUndo, UNDO_TEXT, UNDO_CSS } from '../src/static/cohort/undo.js';

const HOLD = `u${'a'.repeat(40)}`;
const flush = () => new Promise((r) => setImmediate(r));

function clockAt(t = 0) {
  return { now: () => t, add: (ms) => (t += ms) };
}

// just enough DOM for the toast: elements, text, attributes, events, getElementById
function fakeDoc() {
  const byId = new Map();
  const listeners = {};
  const el = (tag) => {
    const node = {
      tagName: tag.toUpperCase(),
      children: [],
      attrs: {},
      handlers: {},
      parent: null,
      hidden: false,
      disabled: false,
      _text: '',
      get textContent() {
        return this._text + this.children.map((c) => c.textContent).join('');
      },
      set textContent(v) {
        this._text = String(v);
        this.children = [];
      },
      set id(v) {
        this.attrs.id = v;
        byId.set(v, this);
      },
      get id() {
        return this.attrs.id;
      },
      setAttribute(k, v) {
        this.attrs[k] = String(v);
      },
      getAttribute(k) {
        return this.attrs[k];
      },
      appendChild(c) {
        c.parent = this;
        this.children.push(c);
        return c;
      },
      append(...cs) {
        for (const c of cs) this.appendChild(c);
      },
      remove() {
        if (this.parent) this.parent.children = this.parent.children.filter((c) => c !== this);
        this.parent = null;
      },
      addEventListener(type, fn) {
        this.handlers[type] = fn;
      },
      click() {
        this.handlers.click?.({});
      },
      get innerHTML() {
        throw new Error('innerHTML must not be used');
      },
      set innerHTML(_v) {
        throw new Error('innerHTML must not be used');
      },
    };
    return node;
  };
  const doc = {
    head: el('head'),
    body: el('body'),
    defaultView: null,
    createElement: el,
    getElementById: (id) => byId.get(id) ?? null,
    addEventListener: (type, fn) => {
      listeners[type] = fn;
    },
    key: (init) => {
      let prevented = false;
      listeners.keydown?.({ target: doc.body, preventDefault: () => (prevented = true), ...init });
      return prevented;
    },
  };
  return doc;
}
const find = (node, cls) => {
  if (node.className === cls) return node;
  for (const c of node.children) {
    const f = find(c, cls);
    if (f) return f;
  }
  return null;
};

test('the controller counts down and ends as done', async () => {
  const k = clockAt();
  const c = createUndoController({ holdId: HOLD, seconds: 10, cancel: async () => ({ ok: true }), clock: k.now });
  assert.equal(c.state, 'counting');
  assert.equal(c.left(), 10);
  k.add(3500);
  assert.equal(c.tick(), 7);
  k.add(6500);
  c.tick();
  assert.equal(c.state, 'done');
  assert.equal(await c.settled, 'done');
  assert.equal(await c.undo(), 'done', 'no undo after the end');
});

test('Undo calls cancel with the hold id and settles as undone', async () => {
  const seen = [];
  const c = createUndoController({ holdId: HOLD, seconds: 10, cancel: async (id) => (seen.push(id), { ok: true }) });
  const p = c.undo();
  assert.equal(c.state, 'undoing');
  assert.equal(await p, 'undone');
  assert.deepEqual(seen, [HOLD]);
  assert.equal(await c.settled, 'undone');
});

test('the server saying too late, or a refusal, settles as late', async () => {
  const a = createUndoController({ holdId: HOLD, seconds: 5, cancel: async () => ({ ok: false, reason: 'too-late' }) });
  assert.equal(await a.undo(), 'late');
  const b = createUndoController({
    holdId: HOLD,
    seconds: 5,
    cancel: async () => {
      throw Object.assign(new Error('no'), { code: 'functions/permission-denied' });
    },
  });
  assert.equal(await b.undo(), 'late');
});

test('a network fault leaves Undo open to try again', async () => {
  let n = 0;
  const c = createUndoController({
    holdId: HOLD,
    seconds: 10,
    cancel: async () => {
      if (++n === 1) throw new Error('offline');
      return { ok: true };
    },
  });
  assert.equal(await c.undo(), 'error');
  assert.equal(await c.undo(), 'undone');
  assert.equal(await c.settled, 'undone', 'settled only resolves once, on the final outcome');
});

test('zero seconds is done at once', async () => {
  const c = createUndoController({ holdId: HOLD, seconds: 0, cancel: async () => ({ ok: true }) });
  assert.equal(c.state, 'done');
  assert.equal(await c.settled, 'done');
});

test('the toast shows the message, a hidden count and an Undo button, and announces once', async () => {
  const doc = fakeDoc();
  const k = clockAt();
  const t = showUndo({ holdId: HOLD, seconds: 10, message: 'Sending 12 decisions', cancel: async () => ({ ok: true }), doc, clock: k.now, linger: 1 });
  const box = find(doc.body, 'undo-toast');
  assert.ok(box);
  assert.equal(box.getAttribute('role'), 'group');
  assert.equal(find(box, 'undo-msg').textContent, 'Sending 12 decisions');
  assert.equal(find(box, 'undo-count').getAttribute('aria-hidden'), 'true');
  assert.equal(find(box, 'undo-count').textContent, '10');
  assert.equal(find(box, 'undo-btn').textContent, 'Undo');
  assert.equal(find(box, 'undo-x').getAttribute('aria-label'), 'Dismiss');
  const live = doc.getElementById('undo-live');
  assert.equal(live.getAttribute('aria-live'), 'polite');
  await new Promise((r) => setTimeout(r, 70));
  assert.equal(live.textContent, `Sending 12 decisions. ${UNDO_TEXT.hint(10)}`);
  find(box, 'undo-btn').click();
  assert.equal(await t.settled, 'undone');
  assert.equal(find(box, 'undo-msg').textContent, UNDO_TEXT.undone);
  assert.equal(find(box, 'undo-btn').hidden, true);
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(find(doc.body, 'undo-toast'), null, 'removed after it lingers');
});

test('Control Z undoes the newest toast, but not while typing', async () => {
  const doc = fakeDoc();
  const calls = [];
  const t = showUndo({ holdId: HOLD, seconds: 10, message: 'Removing Asha', cancel: async (id) => (calls.push(id), { ok: true }), doc, linger: 1 });
  assert.equal(doc.key({ key: 'z', ctrlKey: true, target: { tagName: 'TEXTAREA' } }), false);
  assert.equal(calls.length, 0);
  assert.equal(doc.key({ key: 'z', ctrlKey: true, shiftKey: true }), false, 'Control Shift Z is redo, left alone');
  assert.equal(doc.key({ key: 'Z', metaKey: true }), true);
  assert.equal(await t.settled, 'undone');
  assert.deepEqual(calls, [HOLD]);
  await flush();
});

test('withUndo starts the action and uses the time the server says is left', async () => {
  const doc = fakeDoc();
  const k = clockAt();
  const p = withUndo({
    start: async () => ({ holdId: HOLD, seconds: 10, secondsLeft: 4 }),
    cancel: async () => ({ ok: true }),
    message: 'Publishing groups',
    doc,
    clock: k.now,
    linger: 1,
  });
  await flush();
  assert.equal(find(doc.body, 'undo-count').textContent, '4');
  k.add(4000);
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(await p, 'done');
  await assert.rejects(withUndo({ start: async () => ({}), cancel: async () => ({}), doc }), TypeError);
});

test('house rules: no dashes, brand tokens only, reduced motion respected', () => {
  const words = [...Object.values(UNDO_TEXT).filter((v) => typeof v === 'string'), UNDO_TEXT.hint(1), UNDO_TEXT.hint(10)].join(' ');
  assert.doesNotMatch(words + UNDO_CSS, new RegExp(`[${String.fromCharCode(0x2014, 0x2013)}]`));
  assert.match(UNDO_TEXT.hint(1), /1 second,/);
  assert.match(UNDO_CSS, /prefers-reduced-motion:no-preference\)\{\.undo-toast\{animation/);
  assert.doesNotMatch(UNDO_CSS.replace(/rgba\([^)]*\)/g, ''), /#[0-9a-fA-F]{3,8}\b/, 'colours come from brand.css tokens');
  assert.match(UNDO_CSS, /min-height:44px/);
});

test('a failed Undo that runs out of time ends as done (the action went ahead)', async () => {
  const k = clockAt();
  const c = createUndoController({ holdId: HOLD, seconds: 3, cancel: async () => { throw new Error('offline'); }, clock: k.now });
  assert.equal(await c.undo(), 'error');
  assert.equal(c.left(), 3);
  k.add(3000);
  c.tick();
  assert.equal(await c.settled, 'done');
});
