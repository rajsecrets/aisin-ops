// AISIN Forms web modules: the device copy, the builder model and the escaping of every answer (review F5).
// node --test web/src/astro/forms/forms.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { answerCopy, draftCopy } from './device.js';
import { addQuestion, addSection, builderTools, closeLine, draftFrom, duplicate, inspectorInner, isDirty, moreHtml, remove, setType, renderBuilder, renderConfirm, renderSettings } from './builder.view.js';
import { renderOpen, renderState, renderThanks } from './answer.view.js';
import { renderResults, resultsTools } from './results.view.js';
import { renderError, renderList } from './list.view.js';
import { mockAllowed, newClientId, plainError, when } from './ui.js';
import { whenReady } from './fx.frame.js';
import { ROWS, makeSites } from '../../../../shared/sites.js';
import { CLIENT_ID } from '../../../../firebase/functions/src/forms/logic.js';

const mem = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; };
const broken = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); }, removeItem() { throw new Error('blocked'); } };
const XSS = '<img src=x onerror=alert(1)>';

test('the answer copy is kept until cleared, and blocked storage never throws', () => {
  const c = answerCopy(mem(), 'f1');
  c.save({ version: 2, clientId: 'abc', answers: { q1: 'x' } });
  assert.deepEqual(c.get().answers, { q1: 'x' });
  c.clear();
  assert.equal(c.get(), null);
  const b = answerCopy(broken, 'f1');
  assert.equal(b.save({ version: 1, clientId: 'a', answers: {} }), false);
  assert.equal(b.get(), null);
  const d = draftCopy(mem(), 'f1');
  d.save(null, { title: 't' });
  assert.equal(d.get().base, null);
});

test('clientId: 128 random bits the server accepts', () => {
  const id = newClientId();
  assert.match(id, CLIENT_ID);
  assert.notEqual(id, newClientId());
});

test('builder model: ids are never handed out twice, a type change keeps options sane', () => {
  const form = { title: 'T', idTypes: { q1: 'short', q2: 'long', q3: 'single' } };
  const d = draftFrom(form, { sections: [{ id: 's1', title: 'A' }], questions: [{ id: 'q1', section: 's1', type: 'short', label: 'One', required: true }] });
  assert.equal(addQuestion(d, form), 'q4', 'q2 and q3 were published once, so they are not reused');
  assert.equal(duplicate(d, form, 'q1'), 'q5');
  setType(d, 'q1', 'single');
  assert.deepEqual(d.questions.find((q) => q.id === 'q1').options, ['Option 1', 'Option 2']);
  setType(d, 'q1', 'short');
  assert.deepEqual(d.questions.find((q) => q.id === 'q1').options, []);
  assert.ok(addSection(d, form));
  assert.equal(d.sections.length, 2);
  remove(d, d.questions[d.questions.length - 1].id);
  assert.equal(d.sections.length, 1, 'an empty part goes with its last question');
  assert.equal(isDirty(d, null), true);
  assert.equal(isDirty(d, JSON.parse(JSON.stringify(d))), false);
});

test('every person-written string is escaped on every screen (F5)', () => {
  const v = { version: 1, sections: [{ id: 's1', title: XSS }], questions: [{ id: 'q1', section: 's1', type: 'single', label: XSS, options: [XSS], required: true }, { id: 'q2', section: 's1', type: 'long', label: 'L', required: false }] };
  const form = { title: XSS, purpose: XSS, notice: XSS, thanks: XSS, opensAt: 1, closesAt: 2 };
  const draft = { title: XSS, purpose: XSS, sections: v.sections, questions: v.questions.map((q) => ({ ...q, options: q.options || [], help: XSS })) };
  const html = [
    renderOpen({ form, version: v, answers: { q2: XSS }, phone: false, now: 0 }),
    renderOpen({ form: { title: XSS, notice: XSS }, version: v, answers: {}, phone: true, step: 0, now: 0 }),
    renderOpen({ form, version: v, answers: {}, errors: { q1: XSS }, banner: { bad: true, text: XSS, retry: true }, phone: false, now: 0 }),
    renderThanks({ form }, { home: XSS }),
    ...['notYet', 'closed', 'answered', 'signIn', 'verify', 'notMember', 'missing', 'error'].map((k) => renderState(k, form, { now: 0, signInHref: XSS, home: XSS, kept: true })),
    renderResults({ form: { title: XSS, state: 'open' }, role: 'edit', summary: { total: 1, questions: [{ id: 'q1', n: 1, type: 'long', label: XSS, kind: 'words', words: [XSS, XSS, XSS, XSS, XSS, XSS], more: 0 }, { id: 'q2', n: 2, type: 'single', label: 'x', kind: 'choice', options: [{ label: XSS, count: 1 }] }] } }, { now: 0 }),
    renderBuilder({ formId: 'f', form: { title: XSS }, draft, selected: 'q1', dirty: true, problems: [XSS], now: 0 }),
    inspectorInner(draft.questions[0], { published: true, n: 1 }),
    builderTools({ formId: XSS, form: { title: XSS, answerCount: 1, liveVersion: 1 }, dirty: true, mockQ: XSS, savedWord: XSS }),
    moreHtml({ formId: XSS, form: { liveVersion: 1 }, dirty: true, mockQ: XSS }),
    resultsTools({ formId: XSS, summary: { total: 1 }, mockQ: XSS }),
    renderSettings({ title: XSS, notice: XSS, thanks: XSS, who: 'open' }, { localInput: () => '' }),
    renderConfirm(XSS, XSS, XSS),
    renderList([{ id: XSS, title: XSS, liveVersion: 1 }], { now: 0, mockQ: XSS }),
    renderError(),
    closeLine({ closesAt: 1 }, 0),
  ].join('');
  assert.doesNotMatch(html, /<img/);
  assert.doesNotMatch(html, /onerror=alert\(1\)>/);
  assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/);
});

test('times read the way the suite writes them; review states never on the live hosts', () => {
  assert.equal(when(Date.UTC(2026, 10, 13, 15, 30), Date.UTC(2026, 10, 9), 'Asia/Kolkata'), 'Fri 13 Nov, 9:00 pm');
  assert.equal(mockAllowed('aisafetyindia.org'), false);
  assert.equal(mockAllowed('app.aisafetyindia.org'), false);
  assert.equal(mockAllowed('localhost'), true);
  assert.equal(mockAllowed('www.aisafetyindia.com'), false);
  assert.equal(mockAllowed('apps-test.aisafetyindia.org'), true);
  assert.equal(mockAllowed('test.aisafetyindia.org'), true);
  // a moved domain is a ROWS change: the new live host turns review mode off with no edit here
  const moved = makeSites([{ ...ROWS[0], canonical: 'https://www.aisafetyindia.in', hosts: ['aisafetyindia.in', 'www.aisafetyindia.in'], redirects: ['aisafetyindia.in'] }, ROWS[1]]);
  assert.equal(mockAllowed('aisafetyindia.in', moved), false);
  assert.equal(mockAllowed('app.aisafetyindia.org', moved), false);
});

test('failed calls show our own sentence by code, never SDK or server text', () => {
  for (const code of ['', 'internal', 'unavailable', 'permission-denied', 'failed-precondition', 'invalid-argument']) {
    const m = plainError(code, 'closed');
    assert.match(m, /^[A-Z][^<>]*\.$/);
    assert.doesNotMatch(m, /Failed to fetch|functions\/|<|Error/);
  }
  assert.match(plainError('unavailable'), /No connection/);
  assert.match(plainError('failed-precondition', 'closed'), /closed/);
});

test('whenReady: boots only on the frame ready or empty state, never on gate, error or silence', async () => {
  const mk = (state) => {
    const v2 = { dataset: state ? { state } : {}, _cb: null };
    const doc = { getElementById: (id) => (id === 'v2' ? v2 : id === 'v2-topr' ? {} : null) };
    return { v2, doc };
  };
  for (const [st, want] of [['ready', true], ['empty', true], ['gate', false], ['error', false], ['offline', false]]) assert.equal(await whenReady(mk(st).doc), want, st);
  assert.equal(await whenReady({ getElementById: () => null }), true);
  globalThis.MutationObserver = class { constructor(f) { this.f = f; mk.last = this; } observe() {} disconnect() {} };
  const { v2, doc } = mk('loading');
  const p = whenReady(doc);
  v2.dataset.state = 'gate';
  mk.last.f();
  assert.equal(await p, false);
});

test('question ids and limits are escaped in attributes (a tampered draft cannot add one)', () => {
  const bad = '"><img src=x onerror=alert(1)>';
  const q = { id: bad, section: 's1', type: 'short', label: 'L', options: [], required: false, maxChars: bad };
  const draft = { title: 'T', purpose: '', sections: [{ id: 's1', title: 'S' }], questions: [q] };
  const html = renderBuilder({ formId: 'f', form: { title: 'T' }, draft, selected: bad, problems: [], now: 0 })
    + inspectorInner(q, { published: false, n: 1 })
    + renderOpen({ form: { title: 'T' }, version: { sections: [{ id: 's1', title: 'S' }], questions: [q, { ...q, id: 'q2', type: 'long', maxWords: bad }, { ...q, type: 'single', options: ['a'] }] }, answers: {}, phone: false, now: 0 });
  assert.doesNotMatch(html, /<img/);
  assert.doesNotMatch(html, /"><img/);
});

test('no em or en dashes, no italics, Satoshi only in the Forms files', () => {
  const dir = new URL('./', import.meta.url);
  for (const f of readdirSync(dir).filter((n) => /\.(js|css|mjs)$/.test(n) && !/\.test\.mjs$/.test(n))) {
    const s = readFileSync(new URL(f, dir), 'utf8');
    assert.doesNotMatch(s, /[\u2013\u2014]/, f);
    assert.doesNotMatch(s, /font-style:\s*italic|<em>|<i>[a-z]/i, f);
    for (const m of s.matchAll(/font-family:\s*([^;]+)/g)) assert.match(m[1], /^\s*(var\(--f\)|inherit)\s*$/, `${f}: ${m[1]}`);
    // the one approved serif lives in forms.css as --fx-serif (the Live card title); nowhere else
    const t = f === 'forms.css' ? s.replace(/--fx-serif:[^;]+;/, '').replace(/the one serif in Forms[^*]*\*\//, '') : s;
    assert.doesNotMatch(t.replace(/var\(--fx-serif\)/g, ''), /Libre|Baskerville|Georgia|(?<!sans-)serif/i, `${f}: Forms is Satoshi only`);
  }
});
