// node --test web/src/astro/forms/forms.phone.test.mjs
// Forms results on a phone (mockups/m27-phone-declutter/forms.html, approved 25 Nov 2026): the form name as the large
// title with its state as one quiet line, one segmented control (Summary, People), bars with counts with the most common
// answer first, People as rows (face, name, the answer as the quiet line, the time at the end), and Download CSV,
// Automations and Close the form in More. The desktop drawing is untouched.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { sampleResults } from './api.js';
import { sampleResponses } from './forms.mock.js';
import { phoneMore, phoneMoreItems, phoneResults, phoneState, renderResults, resultsTools, rowAnswer, shortWhen } from './results.view.js';

const here = (p) => new URL(p, import.meta.url);
const DASH = new RegExp(`[${String.fromCharCode(0x2013, 0x2014)}]`);
const XSS = '<img src=x onerror=alert(1)>';
const r = sampleResults();
const rows = sampleResponses();
const NOW = r.serverNow;

test('Results on a phone: the large title, the quiet state line, one segmented control', () => {
  const h = phoneResults(r, rows, { now: NOW });
  assert.match(h, /^<div class="fx-ph fx-rph"><h1 class="fx-plt">Week 3 feedback<\/h1><p class="fx-pq">Live, closes [A-Z][a-z]{2} \d{1,2} [A-Z][a-z]{2}<\/p>/);
  assert.equal(phoneState(r.form, NOW), `Live, closes ${phoneState(r.form, NOW).slice(13)}`);
  assert.doesNotMatch(phoneState(r.form, NOW), /pm|am|left/, 'the day only on a phone');
  assert.equal(phoneState({ state: 'closed', closesAt: null }, NOW), 'Closed');
  assert.match(h, /<div class="fx-pseg" role="group" aria-label="Show"><button type="button" data-pv="summary" aria-pressed="true">Summary<\/button><button type="button" data-pv="people" aria-pressed="false">People<span>18<\/span><\/button><\/div>/);
  assert.equal((h.match(/<h1/g) || []).length, 1);
  assert.doesNotMatch(h, /<table|is-main|fx-seg"/, 'no table, no crimson button, no desktop switch');
  assert.doesNotMatch(h, DASH);
});

test('Summary: bars with counts, the most common answer first; words as one line; long answers as rows with Show all', () => {
  const h = phoneResults(r, rows, { now: NOW });
  const q4 = h.slice(h.indexOf('Which parts helped?'));
  const order = [...q4.matchAll(/<div class="fx-pbar"><span>([^<]+)<\/span><b[^>]*>(\d+)<\/b>/g)].map((m) => [m[1], Number(m[2])]);
  assert.deepEqual(order.slice(0, 3), [['The clips', 13], ['The group talk', 10], ['The reading', 8]], 'sorted by count');
  assert.match(h, /<p class="fx-psh"><span>Which idea stuck with you\?<\/span><span>18 answers<\/span><\/p>/);
  assert.match(h, /<b aria-label="12 of 18">12<\/b><i aria-hidden="true"><i class="fx-pfill" data-w="67"><\/i><\/i>/);
  assert.match(h, /<p class="fx-pwords">Slippery, Clear, Dense, Fun<span>, and 5 more in the CSV<\/span><\/p>/);
  assert.match(h, /data-showall-box/);
  assert.equal((h.match(/hidden data-extra/g) || []).length, 0, 'five long answers: no fold');
  // typed tags and formulas stay text (a fixture here, never in the sample people see)
  const q3 = r.summary.questions.find((q) => q.id === 'q3');
  const fx = phoneResults({ ...r, summary: { ...r.summary, questions: [{ ...q3, words: ['<b>not bold</b> stays as typed', '=SUM(A1) is only text here'] }] } }, rows, { now: NOW });
  assert.doesNotMatch(fx, /<b>not bold<\/b>/, 'typed tags stay text');
  assert.match(fx, /=SUM\(A1\) is only text here/);
  assert.doesNotMatch(JSON.stringify(r), /not bold|SUM\(A1\)/, 'the sample has real answers only');
});

test('People: face, name, the answer as the quiet line, the time at the end; a row is a button that opens the answers', () => {
  const h = phoneResults(r, rows, { now: NOW, view: 'people' });
  assert.match(h, /data-pv="people" aria-pressed="true"/);
  assert.equal((h.match(/<button type="button" class="fx-pr" data-person="/g) || []).length, 18);
  assert.match(h, /data-person="r01"><img class="avatar pt-face"[^>]*><span class="fx-ptx"><b>Meera Shah<\/b><span>The boat that circled forever<\/span><\/span><span class="fx-pe">[^<]+<\/span><\/button>/);
  assert.equal(rowAnswer({ answers: { q2: 'Clear' } }, r.summary.questions), 'Clear', 'a short answer when there is no choice');
  assert.equal(rowAnswer({ answers: {} }, r.summary.questions), '');
  assert.match(phoneResults(r, null, { now: NOW, view: 'people' }), /coming soon/, 'the live path says the rows come later');
  const t = Date.UTC(2026, 10, 23, 13, 32);
  assert.equal(shortWhen(t, t + 60000, 'Asia/Kolkata'), '7:02 pm');
  assert.equal(shortWhen(t, t + 3 * 864e5, 'Asia/Kolkata'), 'Mon 23 Nov');
  const x = phoneResults(r, [{ id: XSS, name: XSS, sentAt: NOW, answers: { q1: XSS } }], { now: NOW, view: 'people' });
  assert.doesNotMatch(x, /<img src=x/);
});

test('More: Download CSV, Automations and Close the form (only for an editor of an open form); the toolbar keeps one More on a phone', () => {
  assert.deepEqual(phoneMoreItems(r).map((i) => (typeof i === 'string' ? i : i.label)), ['Download CSV', 'Automations', '-', 'Close the form']);
  assert.deepEqual(phoneMoreItems({ ...r, role: 'results' }).map((i) => i.label || i), ['Download CSV', 'Automations']);
  assert.deepEqual(phoneMoreItems({ ...r, form: { ...r.form, state: 'closed' } }).map((i) => i.label || i), ['Download CSV', 'Automations']);
  assert.equal(phoneMoreItems({ ...r, summary: { total: 0, questions: [] } })[0].disabled, true);
  assert.match(phoneMore(), /class="fx-ib fx-pmore" data-act="pmore" aria-label="More" aria-haspopup="menu"/);
  const css = readFileSync(here('forms.results.css'), 'utf8');
  assert.match(css, /\.fx-pmore \{ display: none; \}\n@media \(max-width: 760px\)/, 'More only on a phone');
  assert.match(css, /#v2-topr \.fx-seg, #v2-topr \[data-act="csv"\], #v2-topr \[data-act="more"\] \{ display: none; \}/, 'the toolbar is not cut at the left (U28)');
  assert.match(css, /#v2-topr \.fx-pmore \{ display: inline-flex; width: 44px; height: 44px; \}/);
  assert.match(css, /\.fx \.fx-pseg button \{[^}]*min-height: 44px/);
  // the desktop is as it was
  assert.match(resultsTools({ formId: 'f', summary: r.summary }), /data-act="csv">Download CSV/);
  assert.match(renderResults(r, { now: NOW }), /fx-bignum">18</);
  const client = readFileSync(here('results.client.js'), 'utf8');
  assert.match(client, /api\.settings\(\{ formId, closesAt: at \}\)/, 'Close the form sets the close time to now');
  assert.match(client, /backLabel: phone\(\) \? 'Forms' : ''/, 'Back names the parent on a phone');
  assert.match(client, /openSheet\(\{ title: 'Answers', html: peekHtml\(row/, 'a person opens in a sheet');
});
