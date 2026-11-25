// v2.1 auto-bullets (docs/design/V2.1_BRIEF.md "Long answers"): src/static/bullets.js on a fake textarea, the word
// counters that skip a bullet marker (the form scripts and shared/schemas countWords), and the Applications screen's richText(), which
// turns "- " lines into a real list with every piece of text escaped first. npm test
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import vm from 'node:vm';
import { countWords } from '../../shared/schemas/primitives.js';
import { ROOT } from '../tools/astro-pages.mjs';

const read = (...p) => readFileSync(join(ROOT, ...p), 'utf8');
const BULLETS = read('src', 'static', 'bullets.js');

// a textarea with just what bullets.js uses
class Area {
  constructor(value, caret = value.length, { bullets = true } = {}) {
    this.value = value;
    this.selectionStart = this.selectionEnd = caret;
    this.bullets = bullets;
    this.readOnly = this.disabled = false;
    this.fired = [];
  }
  matches(sel) {
    return sel === 'textarea[data-bullets]' && this.bullets;
  }
  focus() {
    this.doc.active = this;
  }
  setSelectionRange(s, e) {
    this.selectionStart = s;
    this.selectionEnd = e;
  }
  setRangeText(text, s, e, mode) {
    this.value = this.value.slice(0, s) + text + this.value.slice(e);
    this.selectionStart = this.selectionEnd = mode === 'end' ? s + text.length : s;
  }
  dispatchEvent(ev) {
    this.fired.push(ev.type);
  }
}

// loads bullets.js into a fresh page; exec: whether document.execCommand works (it is missing otherwise)
function page({ exec = true } = {}) {
  const on = {};
  const doc = {
    active: null,
    log: [],
    addEventListener: (type, fn) => {
      on[type] = fn;
    },
  };
  if (exec)
    doc.execCommand = (cmd, _ui, text) => {
      const t = doc.active;
      doc.log.push(cmd);
      t.setRangeText(cmd === 'insertText' ? text : '', t.selectionStart, t.selectionEnd, 'end');
      return true;
    };
  vm.runInNewContext(BULLETS, { document: doc, Event: class { constructor(type) { this.type = type; } } });
  const area = (v, c, o) => Object.assign(new Area(v, c, o), { doc });
  // a key press: bullets.js first, then the browser's own newline if nothing stopped it
  const enter = (t, mods = {}) => {
    const ev = { key: 'Enter', target: t, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, ...mods };
    on.keydown(ev);
    if (!ev.defaultPrevented) t.setRangeText('\n', t.selectionStart, t.selectionEnd, 'end');
    return ev.defaultPrevented;
  };
  // typing one character: the browser inserts it, then fires input
  const type = (t, s, mods = {}) => {
    for (const ch of s) {
      t.setRangeText(ch, t.selectionStart, t.selectionEnd, 'end');
      on.input({ target: t, data: ch, inputType: 'insertText', isComposing: false, ...mods });
    }
  };
  return { doc, area, enter, type };
}

describe('bullets.js', () => {
  test('is plain, self-contained and CSP-safe: no eval, no Function, no innerHTML, no imports', () => {
    assert.doesNotMatch(BULLETS, /\beval\b|new Function|innerHTML|\bimport\b|\u2014/);
    assert.ok(BULLETS.length < 4000, `${BULLETS.length} bytes`);
  });
  for (const exec of [true, false]) {
    const how = exec ? 'execCommand' : 'setRangeText fallback';
    test(`${how}: "* " at a line start becomes "- ", and "- " stays`, () => {
      const { area, type } = page({ exec });
      const t = area('');
      type(t, '* idea');
      assert.equal(t.value, '- idea');
      const u = area('first\n');
      type(u, '  * x');
      assert.equal(u.value, 'first\n  - x');
      const w = area('');
      type(w, 'a * b');
      assert.equal(w.value, 'a * b', 'only at the start of a line');
    });
    test(`${how}: Enter on a bullet starts the next one, with its indent`, () => {
      const { area, enter, type } = page({ exec });
      const t = area('');
      type(t, '- one');
      assert.ok(enter(t));
      type(t, 'two');
      assert.equal(t.value, '- one\n- two');
      const u = area('  - nested');
      enter(u);
      assert.equal(u.value, '  - nested\n  - ');
      assert.equal(u.selectionStart, u.value.length);
    });
    test(`${how}: Enter on an empty bullet removes the marker and ends the list`, () => {
      const { area, enter, type } = page({ exec });
      const t = area('- one');
      enter(t);
      assert.equal(t.value, '- one\n- ');
      enter(t);
      assert.equal(t.value, '- one\n');
      assert.equal(t.selectionStart, t.value.length);
      type(t, 'after');
      enter(t);
      assert.equal(t.value, '- one\nafter\n', 'a plain line gets a plain newline');
    });
    test(`${how}: Enter in the middle of a bullet splits it into two bullets`, () => {
      const { area, enter } = page({ exec });
      const t = area('- onetwo', 5);
      enter(t);
      assert.equal(t.value, '- one\n- two');
    });
  }
  test('execCommand is used when it works (so Ctrl+Z undoes), the fallback fires input for counters and drafts', () => {
    const a = page({ exec: true });
    const t = a.area('- x');
    a.enter(t);
    assert.deepEqual(a.doc.log, ['insertText']);
    assert.deepEqual(t.fired, []);
    const b = page({ exec: false });
    const u = b.area('- x');
    b.enter(u);
    assert.deepEqual(u.fired, ['input']);
    b.enter(u);
    assert.equal(u.value, '- x\n');
    assert.deepEqual(u.fired, ['input', 'input']);
  });
  test('never fires while an IME is composing, with a modifier, before the marker, or on other textareas', () => {
    const { area, enter, type } = page();
    assert.equal(enter(area('- a'), { isComposing: true }), false);
    assert.equal(enter(area('- a'), { keyCode: 229 }), false);
    assert.equal(enter(area('- a'), { shiftKey: true }), false);
    assert.equal(enter(area('- a', 1)), false, 'caret inside the marker');
    assert.equal(enter(area('- a', 3, { bullets: false })), false);
    const t = area('');
    type(t, '* ', { isComposing: true });
    assert.equal(t.value, '* ');
    const ro = area('- a');
    ro.readOnly = true;
    assert.equal(enter(ro), false);
    const sel = area('- abc');
    sel.setSelectionRange(2, 4);
    assert.equal(enter(sel), false, 'a selection is left to the browser');
  });
});

describe('word counters skip bullet markers', { skip: 'stays with the website (public pages and generators are not in the app)' }, () => {
  const pick = (file) => {
    const m = /const words = (s => .*?\.length);/.exec(read(...file));
    assert.ok(m, `${file.join('/')}: no words()`);
    return vm.runInNewContext(m[1]);
  };
  const counters = {
    'scripts/forms.js': pick(['src', 'astro', 'scripts', 'forms.js']),
    'scripts/volunteer-form.js': pick(['src', 'astro', 'scripts', 'volunteer-form.js']),
    'forms.py': pick(['src', 'pages', 'forms.py']),
    'hiring.py': pick(['src', 'pages', 'hiring.py']),
    'shared countWords': countWords,
  };
  for (const [name, words] of Object.entries(counters))
    test(name, () => {
      assert.equal(words('- one two\n- three\n* four'), 4);
      assert.equal(words('  - indented\n-\n- '), 1);
      assert.equal(words('plain - dash in a sentence'), 6, 'a dash inside a line is a word, as before');
      assert.equal(words('-5 degrees and *bold*'), 4, 'a marker needs a space after it');
      assert.equal(words(''), 0);
    });
});


// 2.11: the old admin page left the site; its richText() lives on in the new Applications screen (without links:
// nothing a person typed becomes a link there at all)
describe('Applications richText() (src/astro/admin-v2/applications.view.js): bullets as a real list, escaped', async () => {
  const { richText } = await import('../src/astro/admin-v2/applications.view.js');
  const NL = String.fromCharCode(10);
  const lines = (...l) => l.join(NL);
  test('plain text stays one paragraph, as before', () => {
    assert.equal(richText('Just a sentence.'), '<p>Just a sentence.</p>');
  });
  test('"- " and "* " lines become one <ul>, with paragraphs around it', () => {
    assert.equal(richText(lines('Before', '- one', '* two', 'After')), '<p>Before</p><ul><li>one</li><li>two</li></ul><p>After</p>');
    assert.equal(richText(lines('- a', '- ', '- b')), '<ul><li>a</li><li>b</li></ul>', 'an empty bullet is dropped');
  });
  test('markup in an answer is escaped, in paragraphs and in list items', () => {
    const h = richText(lines('<script>alert(1)</script>', '- <script>__pwn()</script>', '* <img src=x onerror="__pwn()">'));
    assert.doesNotMatch(h, /<script|<img/);
    assert.match(h, /<li>&lt;script&gt;__pwn\(\)&lt;\/script&gt;<\/li>/);
    assert.match(h, /<li>&lt;img src=x onerror=&quot;__pwn\(\)&quot;&gt;<\/li>/);
    assert.match(h, /^<p>&lt;script&gt;alert\(1\)&lt;\/script&gt;<\/p>/);
  });
  test('nothing typed becomes a link, javascript: least of all', () => {
    const h = richText(lines('- see https://example.com/x', '- javascript:alert(1)'));
    assert.doesNotMatch(h, /<a\b|href=/);
  });
});
