// The rich text field (owner, 24 Nov 2026): Markdown shortcuts, paste cleaning, the Markdown round trip, the strict
// HTML allowlist against hostile input, and word counting.
import assert from 'node:assert/strict';
import test from 'node:test';
import { checkField, fieldHtml } from './fields.js';
import { cleanHtml, countMdWords, htmlToMd, keyAction, lineShortcut, pasteToMd, richHtml, safeLink, STYLES, toHtml } from './richtext.js';

test('shortcuts: "- " and "* " start bullets, "1. " numbers; keys for bold, italic, link and lists', () => {
  assert.equal(lineShortcut('-'), 'ul');
  assert.equal(lineShortcut('*'), 'ul');
  assert.equal(lineShortcut('1.'), 'ol');
  assert.equal(lineShortcut('12.'), 'ol');
  assert.equal(lineShortcut('a-'), '');
  assert.equal(lineShortcut(''), '');
  const k = (key, o = {}) => keyAction({ key, ctrlKey: true, ...o });
  assert.equal(k('b'), 'bold');
  assert.equal(k('i'), 'italic');
  assert.equal(k('k'), 'link');
  assert.equal(keyAction({ key: 'B', metaKey: true }), 'bold', 'Cmd works on a Mac');
  assert.equal(k('8', { shiftKey: true }), 'ul');
  assert.equal(k('*', { shiftKey: true }), 'ul');
  assert.equal(k('7', { shiftKey: true }), 'ol');
  assert.equal(k('&', { shiftKey: true }), 'ol');
  assert.equal(keyAction({ key: 'b' }), '', 'plain b types a b');
  assert.equal(k('b', { altKey: true }), '');
});

test('paste: clean text keeps line breaks and simple lists', () => {
  assert.equal(pasteToMd('• one\n• two'), '- one\n- two');
  assert.equal(pasteToMd('* one\r\n* two'), '- one\n- two');
  assert.equal(pasteToMd('1) first\n2) second'), '1. first\n2. second');
  assert.equal(pasteToMd('a\n\n\n\nb  '), 'a\n\nb');
  assert.equal(toHtml(pasteToMd('Hello\nthere\n- x')), '<p>Hello<br>there</p><ul><li>x</li></ul>');
  // HTML pasted as plain text is only text
  assert.equal(toHtml(pasteToMd('<b>hi</b>')), '<p>&lt;b&gt;hi&lt;/b&gt;</p>');
});

test('Markdown round trip: what we store comes back the same through the editor', () => {
  const samples = [
    'I work on **policy** and _evals_.',
    '- one\n- two\n- three',
    '1. first\n2. second',
    'Before\n\n- a\n- b\n\nAfter',
    'Read [our page](https://aisafetyindia.org/apply) first.',
    'Line one\nLine two',
  ];
  for (const md of samples) assert.equal(htmlToMd(toHtml(md)), md, md);
  // what a browser makes in a contenteditable comes out as the same Markdown
  assert.equal(htmlToMd('<div>one</div><div>two</div>'), 'one\n\ntwo');
  assert.equal(htmlToMd('<ul><li>a</li><li><strong>b</strong></li></ul>'), '- a\n- **b**');
  assert.equal(htmlToMd('x<br>y'), 'x\ny');
  assert.equal(htmlToMd('point<b> bold</b>'), 'point **bold**', 'spaces move outside the marks');
});

test('allowlist: hostile input never survives, only b, i, ul, ol, li, p, br and https links', () => {
  const bad = [
    '<script>alert(1)</script>ok',
    '<b onclick="x()">hi</b>',
    '<a href="javascript:alert(1)">click</a>',
    '<a href="JaVaScRiPt:alert(1)">c</a>',
    '<a href="data:text/html,<script>">c</a>',
    '<a href="https://ok.org" onmouseover="x()">fine</a>',
    '<img src=x onerror=alert(1)>pic',
    '<svg><script>alert(1)</script></svg>after',
    '<style>body{display:none}</style>shown',
    '<iframe src="https://evil.example"></iframe>gone',
    '<p style="color:red">styled</p>',
    '<b><i><u><s>nested</s></u></i></b>',
    '"><script>alert(1)</script>',
    '<a href="https://x.org/&quot;onmouseover=&quot;alert(1)">q</a>',
  ];
  for (const h of bad) {
    const out = cleanHtml(h);
    assert.doesNotMatch(out, /<script|<img|<svg|<iframe|<style|<u>|<s>|on\w+=|javascript:|data:|style=/i, `${h} -> ${out}`);
    const tags = [...out.matchAll(/<\/?([a-z]+)/g)].map((m) => m[1]);
    for (const t of tags) assert.ok(['b', 'i', 'ul', 'ol', 'li', 'p', 'br', 'a'].includes(t), `${t} in ${out}`);
  }
  assert.equal(cleanHtml('<script>alert(1)</script>ok'), '<p>ok</p>');
  assert.equal(cleanHtml('<a href="javascript:alert(1)">click</a>'), '<p>click</p>');
  assert.match(cleanHtml('<a href="https://ok.org">fine</a>'), /^<p><a href="https:\/\/ok\.org" rel="noopener noreferrer nofollow" target="_blank">fine<\/a><\/p>$/);
  // Markdown with hostile links and raw HTML is escaped too
  assert.doesNotMatch(toHtml('[x](javascript:alert(1))'), /<a/);
  assert.equal(toHtml('<img src=x onerror=1>'), '<p>&lt;img src=x onerror=1&gt;</p>');
  assert.equal(safeLink('http://plain.org'), '', 'https only');
  assert.equal(safeLink('https://a.org/x y'), '');
});

test('word counter counts words, not markup', () => {
  assert.equal(countMdWords('**big** idea'), 2);
  assert.equal(countMdWords('- one\n- two words\n1. three'), 4);
  assert.equal(countMdWords('see [our page](https://x.org/a/b)'), 3);
  assert.equal(countMdWords(''), 0);
  assert.equal(checkField({ label: 'Why now?', kind: 'longtext', maxWords: 2 }, '- one\n- two'), '');
  assert.match(checkField({ label: 'Why now?', kind: 'longtext', maxWords: 2 }, 'one two three'), /Keep it to 2 words/);
  assert.equal(checkField({ label: 'Why now?', kind: 'longtext' }, ''), 'Please answer this question');
});

test('markup: a textbox with a label, a toolbar with pressed states, Markdown in a hidden input; fields use it', () => {
  const h = richHtml({ id: 'why', label: 'Why now?', value: '- a <b>' });
  assert.match(h, /role="textbox" aria-multiline="true"/);
  assert.match(h, /role="toolbar"/);
  for (const k of ['bold', 'italic', 'ul', 'ol', 'link']) assert.match(h, new RegExp(`data-rt-cmd="${k}" aria-pressed="false"`));
  assert.match(h, /<input type="hidden" name="why" value="- a &lt;b&gt;">/);
  assert.match(h, /<ul><li>a &lt;b&gt;<\/li><\/ul>/);
  const f = fieldHtml({ id: 'q', label: 'Your story', kind: 'longtext', maxWords: 300, help: 'A few lines' });
  assert.match(f, /aria-labelledby="q-label"/);
  assert.match(f, /aria-describedby="q-help q-err q-count"/);
  assert.match(f, /0 of 300 words/);
  assert.doesNotMatch(f, /<textarea/);
  assert.doesNotMatch(h + f, new RegExp(`[${String.fromCharCode(0x2013)}${String.fromCharCode(0x2014)}]`), 'no dashes');
});

test('styles: the Selection bubble by default (Aa, a hidden floating bar, a link popover); Composer as the option', () => {
  assert.deepEqual(STYLES, ['bubble', 'composer']);
  const b = richHtml({ id: 'why', label: 'Why now?' });
  assert.match(b, /class="pt-rt" data-rt="why" data-rt-style="bubble"/);
  assert.match(b, /<button type="button" class="pt-rt-aa" aria-expanded="false" aria-label="Formatting for Why now\?"[^>]*>Aa<\/button>/);
  assert.match(b, /class="pt-rt-bar pt-rt-float" role="toolbar"[^>]* hidden>/, 'no toolbar on screen until words are selected');
  assert.match(b, /class="pt-rt-link pt-rt-pop" role="dialog" aria-label="Add a link" hidden>/);
  assert.match(b, /placeholder="aisafetyindia.org or a full link"/);
  assert.match(b, /Enter adds it, Esc cancels/);
  assert.doesNotMatch(b, /pt-rt-count|pt-rt-no|Cancel</, 'one field and one button in the popover; no count in the bubble');
  assert.match(richHtml({ id: 'x', style: 'odd' }), /data-rt-style="bubble"/, 'unknown styles fall back to the bubble');
  const c = richHtml({ id: 'long', label: 'Your story', style: 'composer', value: 'one **two** three' });
  assert.match(c, /class="pt-rt" data-rt="long" data-rt-style="composer"/);
  assert.match(c, /<div class="pt-rt-row"><button type="button" class="pt-rt-aa"[^>]*>Aa<\/button><div class="pt-rt-bar pt-rt-quiet" role="toolbar"[^>]* hidden>/);
  assert.match(c, /<span class="pt-rt-count" aria-live="polite">3 words<\/span>/);
  assert.match(richHtml({ id: 'o', style: 'composer', value: 'hi' }), />1 word</);
  // a form chooses the style through fields.js
  assert.match(fieldHtml({ id: 'e', label: 'Essay', kind: 'longtext', style: 'composer' }), /data-rt-style="composer"/);
  assert.match(fieldHtml({ id: 'e', label: 'Essay', kind: 'longtext' }), /data-rt-style="bubble"/);
});

test('hints and titles: no dashes, no lone hyphen as a word, the link tool between italic and bullets', () => {
  const all = richHtml({ id: 'a' }) + richHtml({ id: 'b', style: 'composer' });
  const shown = all.replace(/<svg[\s\S]*?<\/svg>/g, '');
  assert.doesNotMatch(shown, new RegExp(`[${String.fromCharCode(0x2013)}${String.fromCharCode(0x2014)}]`));
  assert.doesNotMatch(shown, / - /, 'say "dash", never show a lone hyphen');
  assert.match(all, /title="Bullets, Ctrl Shift 8, or start a line with a dash"/);
  const order = [...richHtml({ id: 'c' }).matchAll(/data-rt-cmd="(\w+)" aria-pressed/g)].map((m) => m[1]);
  assert.deepEqual(order, ['bold', 'italic', 'link', 'ul', 'ol']);
  assert.match(all, /title="Add the link, Enter"/);
});
