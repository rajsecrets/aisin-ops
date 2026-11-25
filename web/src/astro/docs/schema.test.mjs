// node --test web/src/astro/docs/schema.test.mjs
// Editor hardening (security review E1, E2, Y2): pinned prosemirror-view, link schemes checked at render and parse,
// paste as plain text under the byte cap, and the block set.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { getSchema } from '@tiptap/core';
import { CAPS, byteLength, extensions, htmlToText, pasteToBlocks, safeHref } from './schema.js';

const ROOT = fileURLToPath(new URL('../../../../', import.meta.url));
const BAD = ['javascript:alert(1)', 'JaVaScRiPt:alert(1)', 'java\tscript:alert(1)', ' javascript:alert(1)', '\u0000javascript:alert(1)', 'java\u200bscript:alert(1)', 'data:text/html,<script>alert(1)</script>', 'vbscript:msgbox(1)', 'file:///etc/passwd', 'ftp://x.org', 'blob:https://x.org/1', ''];

const ver = (v) => v.split('.').map(Number);
const atLeast = (v, min) => {
  const a = ver(v);
  const b = ver(min);
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i];
  return true;
};

test('the lock file holds prosemirror-view 1.42.3 or later and patched Tiptap link and core', () => {
  const lock = JSON.parse(readFileSync(`${ROOT}package-lock.json`, 'utf8'));
  const v = (name) => lock.packages[`node_modules/${name}`]?.version;
  assert.ok(atLeast(v('prosemirror-view'), '1.42.3'), `prosemirror-view ${v('prosemirror-view')}`);
  assert.ok(atLeast(v('@tiptap/extension-link'), '2.10.4'), `link ${v('@tiptap/extension-link')}`);
  assert.ok(atLeast(v('@tiptap/core'), '2.5.6'));
  assert.ok(atLeast(v('prosemirror-model'), '1.22.1'));
  // no second, older copy anywhere in the tree
  for (const [k, p] of Object.entries(lock.packages)) if (k.endsWith('node_modules/prosemirror-view')) assert.ok(atLeast(p.version, '1.42.3'), k);
  const pkg = JSON.parse(readFileSync(`${ROOT}package.json`, 'utf8'));
  for (const [k, val] of Object.entries(pkg.devDependencies)) if (/tiptap|^yjs$|^y-protocols$/.test(k)) assert.match(val, /^\d+\.\d+\.\d+$/, `${k} pinned exactly`);
});

test('safeHref allows only http, https and mailto', () => {
  assert.equal(safeHref('https://aisafetyindia.org/x'), 'https://aisafetyindia.org/x');
  assert.equal(safeHref('http://example.org'), 'http://example.org/');
  assert.equal(safeHref('mailto:team@aisafetyindia.org'), 'mailto:team@aisafetyindia.org');
  assert.equal(safeHref('aisafetyindia.org'), 'https://aisafetyindia.org/');
  assert.equal(safeHref('team@aisafetyindia.org'), 'mailto:team@aisafetyindia.org');
  for (const b of BAD) assert.equal(safeHref(b), null, JSON.stringify(b));
  assert.equal(safeHref(null), null);
  assert.equal(safeHref({}), null);
});

test('the link mark re-checks the scheme when it renders (a forged Yjs update skips paste)', () => {
  const schema = getSchema(extensions(null));
  const link = schema.marks.link;
  for (const b of BAD) {
    const out = link.spec.toDOM(link.create({ href: b }), true);
    assert.equal(out[0], 'span', `renders ${JSON.stringify(b)} as text`);
    assert.ok(!JSON.stringify(out).includes('script'), JSON.stringify(out));
  }
  const ok = link.spec.toDOM(link.create({ href: 'https://example.org' }), true);
  assert.equal(ok[0], 'a');
  assert.equal(ok[1].href, 'https://example.org/');
  assert.equal(ok[1].rel, 'noopener noreferrer nofollow');
});

test('the link mark refuses a bad scheme when parsing HTML', () => {
  const schema = getSchema(extensions(null));
  const rule = schema.marks.link.spec.parseDOM.find((r) => r.tag === 'a[href]');
  const el = (href) => ({ getAttribute: (n) => (n === 'href' ? href : null) });
  for (const b of BAD) assert.equal(rule.getAttrs(el(b)), false, JSON.stringify(b));
  assert.notEqual(rule.getAttrs(el('https://example.org')), false);
});

test('the block set is exactly the spec Musts', () => {
  const schema = getSchema(extensions(null));
  assert.deepEqual(Object.keys(schema.nodes).sort(), ['bulletList', 'doc', 'heading', 'listItem', 'orderedList', 'paragraph', 'text']);
  assert.deepEqual(Object.keys(schema.marks).sort(), ['bold', 'italic', 'link']);
});

test('pasted HTML becomes plain text: no script, style, image or attribute survives', () => {
  const html = '<p style="color:red" onclick="x()">Hello <b>there</b></p><script>alert(1)</script><style>p{}</style><img src=x onerror=alert(1)><a href="javascript:alert(1)">link</a><!-- <script>bad()</script> -->';
  const t = htmlToText(html);
  assert.equal(t, 'Hello there\nlink');
  const { content } = pasteToBlocks(t, 1000);
  assert.deepEqual(content, [
    { type: 'paragraph', content: [{ type: 'text', text: 'Hello there' }] },
    { type: 'paragraph', content: [{ type: 'text', text: 'link' }] },
  ]);
  assert.ok(!JSON.stringify(content).includes('marks'));
});

test('a paste is capped in bytes, on a character boundary, with control characters dropped', () => {
  const hindi = 'नमस्ते '.repeat(5000); // three bytes a character
  const { content, truncated } = pasteToBlocks(hindi, CAPS.row.paste);
  assert.ok(truncated);
  const out = content.map((p) => p.content?.[0].text || '').join('\n');
  assert.ok(byteLength(out) <= CAPS.row.paste);
  assert.ok(!out.includes('�'));
  assert.equal(pasteToBlocks('a\u0007b\u001bc', 100).content[0].content[0].text, 'abc');
  assert.equal(pasteToBlocks('short', 100).truncated, false);
});

test('the paste caps sit under the update caps of each part', () => {
  for (const k of ['main', 'row', 'private']) assert.ok(CAPS[k].paste < CAPS[k].update * 0.7, k);
  assert.ok(CAPS.row.update <= 32768 && CAPS.private.update <= 32768);
});
