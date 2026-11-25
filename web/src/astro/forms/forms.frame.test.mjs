// Forms pages sit in the Suite frame (docs/build/ADMIN-V3-FORMS-FRAME-PLAN.md): which frame each page asks for.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chooseFrame, sampleAs, frameReview } from '../suite/suite.frame.js';

const read = (f) => readFileSync(fileURLToPath(new URL(`../pages/forms/${f}.astro`, import.meta.url)), 'utf8');
const WANT = {
  index: { who: 'either', back: '/', page: 'forms/index.html', title: 'Forms' },
  build: { who: 'either', back: '/forms/', teamBack: '/forms/', page: 'forms/build.html', title: 'Edit form' },
  results: { who: 'either', back: '/forms/', teamBack: '/forms/', page: 'forms/results.html', title: 'Form results' },
  answer: { who: 'guest', back: '/', page: 'forms/answer.html', title: 'Answer a form' },
};

for (const [f, w] of Object.entries(WANT)) {
  test(`forms/${f}: the Suite frame, who=${w.who}, Forms selected, no Bare`, () => {
    const s = read(f);
    assert.doesNotMatch(s, /Bare/);
    assert.match(s, /import AdminApple from '\.\.\/\.\.\/layouts\/AdminApple\.astro'/);
    const tag = s.match(/<AdminApple [^>]*>/)[0];
    assert.match(tag, new RegExp(`who="${w.who}"`));
    assert.match(tag, /suite="forms"/);
    assert.match(tag, /active="apps"/);
    assert.match(tag, /heading="Forms"/);
    assert.match(tag, /base="\.\.\/"/);
    assert.match(tag, new RegExp(`back="${w.back}"`));
    if (w.teamBack) assert.match(tag, new RegExp(`teamBack="${w.teamBack}"`));
    else assert.doesNotMatch(tag, /teamBack/);
    assert.match(tag, new RegExp(`page="${w.page}"`));
    assert.match(tag, new RegExp(`title="${w.title} · AI Safety India"`));
    assert.match(tag, /robots="noindex, nofollow"/);
    assert.match(s, /<meta slot="head" name="referrer" content="no-referrer">/);
    assert.match(s, /<noscript><p class="fx-noscript">/);
    assert.doesNotMatch(s, /style=/);
  });
}

test('the team gets the sidebar on list, builder and results; the answer page is a guest page for everyone', () => {
  const team = { me: { role: 'admin' } };
  for (const f of ['index', 'build', 'results']) assert.equal(chooseFrame({ who: WANT[f].who, data: team, review: frameReview('?mock=1', 'localhost') }).team, true, f);
  for (const f of ['index', 'build', 'results']) assert.equal(chooseFrame({ who: WANT[f].who, data: { me: { role: 'member' } } }).team, false, f);
  assert.equal(chooseFrame({ who: WANT.answer.who, data: team }).team, false);
  assert.equal(chooseFrame({ who: WANT.answer.who, data: team }).asked, false);
});

test('review sample: as=shared is a person who is not on the team, every other address is the team', () => {
  const r = frameReview('?mock=1', 'localhost');
  assert.equal(sampleAs('?mock=1&as=shared', 'forms', r), 'outsider');
  assert.equal(sampleAs('?mock=1', 'forms', r), 'owner');
});

test('the answer column is centred under the toolbar and the noscript line has a class, not a style attribute', () => {
  const css = readFileSync(fileURLToPath(new URL('./forms.answer.css', import.meta.url)), 'utf8');
  assert.match(css, /\.fx \.fx-answer:not\(\.is-phone\) \.fx-acol \{ margin: 0 auto; \}/);
  assert.match(readFileSync(fileURLToPath(new URL('./forms.css', import.meta.url)), 'utf8'), /\.fx-noscript \{/);
});
