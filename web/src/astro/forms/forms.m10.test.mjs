// AISIN Forms, the approved round (mockups/m10-forms, 24 Nov 2026): the Responses grid and its peek, logic rules as
// full width rows with our own menus (no native select), and Automations as the one sentence version (never "Builder").
// Things the server does not give yet show one plain line on the live path, and the sample works fully.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { renderAutomations, testRunHtml, fill, fillHtml, withChips, autoTools } from './automations.view.js';
import { readFileSync } from 'node:fs';
import { renderOpen, renderState } from './answer.view.js';
import { inspectorInner, logicHtml, builderTools, cleanRules } from './builder.view.js';
import { answerCopy, answerKey } from './device.js';
import { SAMPLE_AUTOMATIONS, SAMPLE_RULES, sampleResponses } from './forms.mock.js';
import { LATER } from './ui.js';
import { peekHtml, renderRows, responseColumns, bodyTabs, resultsTools } from './results.view.js';

const NOW = Date.UTC(2026, 10, 24, 6, 0);
const QS = [
  { id: 'q1', type: 'single', label: 'Which idea stuck with you?', options: ['The boat that circled forever', 'Something else'] },
  { id: 'q2', type: 'short', label: 'One word for this week' },
  { id: 'q3', type: 'long', label: 'What should Rahul do more of?' },
  { id: 'q4', type: 'multi', label: 'Which parts helped?', options: ['The reading', 'The clips'] },
  { id: 'q5', type: 'checkbox', label: 'Happy to be asked?' },
];

test('Responses: one compact row per answer, choices as Tonal pills, long answers only in the peek, faces not initials', () => {
  const rows = sampleResponses();
  const h = renderRows(rows, QS, { now: NOW, density: 'short' });
  assert.match(h, /pt-table pt-d-short pt-frozen/);
  assert.equal((h.match(/<tr class="pt-row/g) || []).length, rows.length);
  assert.match(h, /pt-tag pt-c-/);
  assert.doesNotMatch(h, /What should Rahul do more of/, 'long answers stay out of the grid');
  assert.doesNotMatch(h, />MS<|>LD</, 'never initials');
  const cols = responseColumns(QS).map((c) => c.key);
  assert.deepEqual(cols, ['name', 'q1', 'q2', 'q4', 'q5', 'sentAt']);
});

test('Responses on the live path: one plain line, never sample rows', () => {
  const h = renderRows(null, QS, { now: NOW });
  assert.match(h, new RegExp(LATER.responses.slice(0, 30)));
  assert.doesNotMatch(h, /<table/);
  assert.doesNotMatch(bodyTabs({ view: 'rows' }), /data-density/, 'the row height is in the More menu, not a second bar');
  assert.doesNotMatch(resultsTools({ formId: 'f', summary: { total: 2 }, rows: false }), /data-act="more"/, 'no More menu without rows');
  assert.match(resultsTools({ formId: 'f', summary: { total: 2 }, rows: true }), /data-act="more"/);
});

test('the answer peek: every question, hostile text escaped, long answers in reading type', () => {
  const r = { id: 'x', uid: 'u', name: '<img src=x onerror=alert(1)>', city: 'Goa', sentAt: NOW, answers: { q1: 'Something else', q3: '<script>bad()</script>', q4: ['The clips'] } };
  const h = peekHtml(r, QS, { now: NOW });
  assert.doesNotMatch(h, /<img src=x|<script>/);
  assert.match(h, /&lt;script&gt;bad\(\)&lt;\/script&gt;/);
  assert.match(h, /class="fx-ans"/);
  assert.match(h, /No answer/, 'an empty answer says so');
});

test('the toolbar views: Questions, Answers and Automations everywhere, never "Builder"', () => {
  const b = builderTools({ formId: 'f1', form: { answerCount: 4, liveVersion: 1 }, dirty: false });
  const r = resultsTools({ formId: 'f1', summary: { total: 4 } });
  const a = autoTools({ formId: 'f1', count: 4 });
  for (const t of [b, r, a]) {
    assert.match(t, />Questions</);
    assert.match(t, />Answers<b>4<\/b></);
    assert.match(t, />Automations</);
    assert.doesNotMatch(t, /Builder/);
  }
});

test('logic: full width rows, our own menu buttons, no native select; live says the rules arrive later', () => {
  const rules = JSON.parse(JSON.stringify(SAMPLE_RULES));
  const h = logicHtml(QS[2], rules, QS);
  assert.match(h, /Show when/);
  assert.match(h, /data-act="rq"[^>]*><span>Which idea stuck with you\?<\/span>/, 'the full question, never cut');
  assert.match(h, /data-act="rop"/);
  assert.match(h, /pt-tag[^>]*>Something else</, 'the answer as a Tonal pill');
  assert.match(h, /aria-checked="true"[^>]*>All match/);
  assert.match(logicHtml(QS[2], null, QS), new RegExp(LATER.rules));
  assert.match(logicHtml(QS[0], {}, QS), /Rules can use the questions above this one/);
  const insp = inspectorInner({ ...QS[0], help: '', required: true, options: QS[0].options }, { published: false, n: 1, rules, questions: QS });
  assert.doesNotMatch(insp, /<select/, 'no native select in the inspector');
  assert.match(insp, /data-act="typemenu"/);
});

test('Automations: one sentence per automation with tappable words; live says it arrives later; nothing is sent', () => {
  const list = JSON.parse(JSON.stringify(SAMPLE_AUTOMATIONS));
  const h = renderAutomations(list, { open: 'a1' });
  assert.equal((h.match(/class="fx-acard/g) || []).length, list.length);
  assert.match(h, /When <button type="button" class="fx-word" data-word="when"/);
  assert.match(h, /2 of 4 on\. Nothing is sent yet\./);
  assert.match(h, /As Meera sees it/);
  assert.match(h, /New automation/);
  assert.doesNotMatch(h, /Builder|<select/);
  assert.match(renderAutomations(null), new RegExp(LATER.automations.slice(0, 30)));
  assert.match(testRunHtml(list[0]), /Test run: nothing is sent/);
  assert.equal(fill('Hi {first name}, {unknown}'), 'Hi Meera, {unknown}');
  assert.match(withChips('<b>{first name}</b>'), /&lt;b&gt;<span class="fx-chip">first name<\/span>&lt;\/b&gt;/);
});

test('security: merge fields fill own keys only, and every value is escaped in a preview', () => {
  assert.equal(fill('{constructor} {first name}', { 'first name': 'Ana' }), '{constructor} Ana');
  const h = fillHtml('Hi {first name}<b>', { 'first name': '<img src=x onerror=alert(1)>' });
  assert.doesNotMatch(h, /<img|<b>/);
  assert.match(h, /&lt;img src=x onerror=alert\(1\)&gt;&lt;b&gt;/);
});

test('security: kept answers are keyed by form and person, and can be removed from the device', () => {
  assert.equal(answerKey('f1', 'u1'), 'aisin.forms.answer.v1.f1.u1');
  assert.equal(answerKey('f1', null), 'aisin.forms.answer.v1.f1.anon');
  const m = new Map();
  const st = { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
  answerCopy(st, 'f1', 'alice').save({ version: 1, clientId: 'c', answers: { q1: 'mine' } });
  assert.equal(answerCopy(st, 'f1', 'bob').get(), null, 'the next person on a shared device sees nothing');
  assert.equal(answerCopy(st, 'f1', null).get(), null);
  const v = { version: 1, sections: [{ id: 's1', title: '' }], questions: [{ id: 'q1', section: 's1', type: 'short', label: 'Q', required: false }] };
  assert.match(renderOpen({ form: {}, version: v, answers: { q1: 'mine' }, errors: {}, phone: false, now: 0, kept: true }), /data-act="forget">Remove my answers from this device</);
  assert.doesNotMatch(renderOpen({ form: {}, version: v, answers: {}, errors: {}, phone: false, now: 0, kept: false }), /data-act="forget"/);
  assert.match(renderOpen({ form: {}, version: v, answers: { q1: 'mine' }, errors: {}, phone: true, step: 0, now: 0, kept: true }), /data-act="forget"/);
  assert.match(renderState('closed', {}, { now: 0, kept: true, home: '/' }), /data-act="forget"/);
});

test('security: no live page imports the sample file at load; the live words are plain', () => {
  for (const f of ['api.js', 'list.view.js', 'list.js', 'results.view.js', 'results.client.js', 'builder.view.js', 'builder.client.js', 'automations.view.js', 'automations.client.js', 'answer.view.js', 'answer.client.js', 'ui.js']) {
    const src = readFileSync(new URL(`./${f}`, import.meta.url), 'utf8');
    assert.doesNotMatch(src, /^import[^\n]*forms\.mock\.js/m, `${f} must not import the sample at load`);
  }
  for (const v of Object.values(LATER)) assert.doesNotMatch(v, /server|update|review|sample|mock|preview/i, v);
});

test('security: logic rules are plain data checked against the fixed operators and the form\'s own ids', () => {
  const raw = JSON.parse('{"q3":{"join":"any","rules":[{"q":"q1","op":"is","value":"Yes"},{"q":"q1","op":"eval","value":"x"},{"q":"zz","op":"is","value":"y"},{"q":"q2","op":"not","value":{"a":1}}]},"__proto__":{"q4":{}},"q9":{"rules":[]}}');
  assert.deepEqual(cleanRules(raw, QS), { q3: { join: 'any', rules: [{ q: 'q1', op: 'is', value: 'Yes' }, { q: 'q2', op: 'not', value: '' }] } });
  assert.equal(cleanRules(null, QS), null);
  assert.deepEqual(cleanRules('x', QS), {});
});

test('rule 8: long answers are the kit rich text box on the answer page and in the editor preview; Responses render Markdown safely', async () => {
  const { field } = await import('./answer.view.js');
  const { renderBuilder } = await import('./builder.view.js');
  const { renderResults } = await import('./results.view.js');
  const q = { id: 'q3', section: 's1', type: 'long', label: 'Why now?', required: true, maxWords: 50 };
  const f = field(q, '- one\n- **two**', null);
  assert.match(f, /class="pt-rt"/);
  assert.match(f, /role="textbox"/);
  assert.match(f, /aria-labelledby="a-q3-l"/);
  assert.doesNotMatch(f, /<textarea/);
  assert.match(f, /<li>one<\/li>/);
  assert.match(f, /2 of 50 words/, 'words, not markup');
  const b = renderBuilder({ form: {}, draft: { title: 'T', purpose: '', sections: [{ id: 's1', title: 'P' }], questions: [{ ...q, help: '', options: [] }] }, selected: 'q3', now: NOW });
  assert.match(b, /class="fx-row fx-rtpreview" inert><div class="pt-rt"/);
  const r = { id: 'x', uid: 'u', name: 'A', sentAt: NOW, answers: { q3: '- **Bold** <script>x()</script>\n- [link](javascript:alert(1))' } };
  const pk = peekHtml(r, [{ id: 'q3', type: 'long', label: 'Why now?' }], { now: NOW });
  assert.match(pk, /<b>Bold<\/b>/);
  assert.doesNotMatch(pk, /<script>|javascript:/);
  const sum = renderResults({ form: { title: 'F', state: 'open' }, summary: { total: 1, questions: [{ id: 'q3', n: 1, type: 'long', label: 'Why now?', kind: 'words', words: ['*hi* <img src=x onerror=1>'], more: 0 }] } }, { now: NOW });
  assert.match(sum, /<i>hi<\/i>/);
  assert.doesNotMatch(sum, /<img src=x/);
});

test('show when: rules show and hide questions as answers change, only the fixed operators, nothing evaluated', async () => {
  const { cleanRules, shownIds, visibleVersion, keptAnswers, ruleMatches } = await import('./showwhen.js');
  const qs = [{ id: 'q1' }, { id: 'q2' }, { id: 'q3' }, { id: 'q4' }];
  const rules = cleanRules({
    q3: { join: 'all', rules: [{ q: 'q1', op: 'is', value: 'Something else' }] },
    q4: { join: 'any', rules: [{ q: 'q3', op: 'has', value: 'boat' }, { q: 'q2', op: 'any', value: 'Yes, Maybe' }] },
    q2: { rules: [{ q: 'q1', op: 'constructor', value: 'x' }, { q: 'nope', op: 'is', value: 'x' }] },
  }, qs);
  assert.deepEqual(rules.q2.rules, [], 'an unknown operator or question is dropped');
  assert.deepEqual([...shownIds(qs, rules, {})], ['q1', 'q2']);
  assert.deepEqual([...shownIds(qs, rules, { q1: 'Something else' })], ['q1', 'q2', 'q3']);
  assert.deepEqual([...shownIds(qs, rules, { q1: 'Something else', q3: 'The Boat that circled' })], ['q1', 'q2', 'q3', 'q4']);
  // a hidden question counts as unanswered, so its followers hide too
  assert.deepEqual([...shownIds(qs, rules, { q1: 'Other', q3: 'boat' })], ['q1', 'q2']);
  assert.deepEqual([...shownIds(qs, rules, { q2: 'maybe' })], ['q1', 'q2', 'q4']);
  assert.equal(ruleMatches({ q: 'q1', op: 'not', value: 'x' }, {}), true);
  assert.equal(ruleMatches({ q: 'q1', op: 'is', value: 'a' }, { q1: ['a', 'b'] }), true);
  assert.equal(ruleMatches({ q: 'q1', op: '__proto__', value: 'a' }, { q1: 'a' }), false);
  assert.deepEqual(visibleVersion({ questions: qs }, rules, {}).questions.map((q) => q.id), ['q1', 'q2']);
  assert.deepEqual(keptAnswers({ questions: qs }, rules, { q1: 'Other', q3: 'boat' }), { q1: 'Other' }, 'a hidden answer is not sent');
  // no rules from the server (live today): the whole form shows and every answer is sent
  assert.equal(cleanRules(null, qs), null);
  assert.equal(visibleVersion({ questions: qs }, null, {}).questions.length, 4);
  assert.deepEqual(keptAnswers({ questions: qs }, null, { q3: 'x' }), { q3: 'x' });
});

test('Settings dates: the kit calendar, the same saved value', async () => {
  const { whenWords, time24 } = await import('./ui.js');
  assert.equal(whenWords('2027-01-05T10:00'), 'Tue 5 Jan 2027, 10:00 am');
  assert.equal(whenWords('2027-01-05T21:30'), 'Tue 5 Jan 2027, 9:30 pm');
  assert.equal(whenWords(''), 'No date');
  assert.equal(time24('9:30 pm'), '21:30');
  assert.equal(time24('12:00 am'), '00:00');
  assert.equal(time24(''), '');
  const { renderSettings } = await import('./builder.view.js');
  const { localInput } = await import('./ui.js');
  const html = renderSettings({ opensAt: Date.UTC(2027, 0, 5, 4, 30) }, { localInput });
  assert.doesNotMatch(html, /type="datetime-local"/, 'no browser date-time box');
  assert.match(html, /data-act="pickwhen" data-name="opensAt"/);
  assert.match(html, /type="hidden" name="opensAt" value="\d{4}-\d{2}-\d{2}T\d{2}:\d{2}"/);
  assert.match(html, /type="hidden" name="closesAt" value=""/);
});
