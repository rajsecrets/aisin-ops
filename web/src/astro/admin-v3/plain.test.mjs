// The plain-sentence filter every Admin v3 page uses before it shows a server message.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { plain } from './plain.js';

test('plain: a sentence passes, a code or a stack word gets the fallback', () => {
  assert.equal(plain('That group is full.', 'F'), 'That group is full.');
  assert.equal(plain('  Try again in a minute.  ', 'F'), 'Try again in a minute.');
  for (const raw of ['internal', 'unavailable', 'functions/not-found', 'It threw a TypeError.', 'Cannot read properties of undefined.', 'Nope.', 'No full stop here', '', null, 42, 'a. '.repeat(120)]) assert.equal(plain(raw, 'F'), 'F', String(raw));
  assert.equal(plain('x'), '', 'the fallback is empty by default');
});

test('plain: every page that shows a server error uses it', () => {
  for (const f of ['people.view.js', 'people.client.js', 'sessions.view.js', 'sessions.sheet.view.js', 'inbox.view.js', 'feedback.view.js', 'today.view.js']) {
    assert.match(readFileSync(new URL(`./${f}`, import.meta.url), 'utf8'), /from '\.\/plain\.js'/, f);
  }
});
