import test from 'node:test';
import assert from 'node:assert/strict';
import { normaliseLink, isLink, LINK_HINT } from './link.js';

test('link: what people type becomes a safe https address', () => {
  assert.deepEqual(normaliseLink('aisafetyindia.org'), { ok: true, url: 'https://aisafetyindia.org' });
  assert.deepEqual(normaliseLink('www.aisafetyindia.org/apply'), { ok: true, url: 'https://www.aisafetyindia.org/apply' });
  assert.deepEqual(normaliseLink('github.com/a/b?x=1#y'), { ok: true, url: 'https://github.com/a/b?x=1#y' });
  assert.deepEqual(normaliseLink('docs.google.com/document/d/abc/edit'), { ok: true, url: 'https://docs.google.com/document/d/abc/edit' });
  assert.deepEqual(normaliseLink('HTTP://Example.com'), { ok: true, url: 'http://Example.com' });
  assert.deepEqual(normaliseLink(' https://x.io '), { ok: true, url: 'https://x.io' });
  assert.equal(normaliseLink('asdfadsf.com').ok, true, 'any real looking domain is a link');
  assert.equal(normaliseLink('münchen.de').ok, true, 'international names');
});

test('link: what is not a link is refused, with a plain hint', () => {
  for (const bad of ['asdf', 'javascript:alert(1)', 'data:text/html,x', 'vbscript:x', 'file:///c/x', 'mailto:a@b.co', 'a b.com', '<x>.com', '"x".com', 'localhost', 'http://localhost:3000', '127.0.0.1', 'https://user:pw@x.com', 'x.c', '']) {
    assert.equal(isLink(bad), false, bad);
  }
  assert.equal(LINK_HINT, 'Enter a link like aisafetyindia.org');
});
