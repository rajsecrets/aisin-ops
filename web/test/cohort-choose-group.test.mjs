// node --test test/cohort-choose-group.test.mjs   The /account/choose-group page (task T19): its pure view, loaded from
// the page script between the "view start" and "view end" markers, and house rules on the page files.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'astro', 'member');
const read = (f) => readFileSync(join(DIR, f), 'utf8');
const script = read('choose-group.script.html');
const part = script.slice(script.indexOf('// --- view start'), script.indexOf('// --- view end'));
const V = await import(`data:text/javascript,${encodeURIComponent(part)}`);

const choice = (o = {}) => ({ groupId: 'tB', name: 'Group B', when: "Tuesdays, 1:30 pm GMT (7:00 pm IST, your group's time)", firstSession: 'Tue 15 Dec, 1:30 pm GMT', fits: true, seatsLeft: 1, fromSessionNumber: 1, sessionsLeft: 6, sessionCount: 6, ...o });

test('choose: one radio card per group, in a fieldset with a legend, times as the server wrote them', () => {
  const html = V.viewHtml({ state: 'choose', track: 'Technical AI Safety', pickBy: 'Fri 18 Dec, 1:30 pm GMT', choices: [choice(), choice({ groupId: 'tC', name: 'Group C', fits: false, seatsLeft: 3 })] });
  assert.equal((html.match(/type="radio"/g) || []).length, 2);
  assert.match(html, /<fieldset class="cg-list"><legend class="vh">Groups you can join<\/legend>/);
  assert.match(html, /These are the Technical AI Safety groups with a free seat/);
  assert.match(html, /Please choose by Fri 18 Dec, 1:30 pm GMT\./);
  assert.match(html, /your group&#39;s time/);
  // calm pass (DECLUTTER.md, Choose group): a row shows the seats only when two or fewer are left; the full count is
  // on Check your choice
  assert.match(html, /1 space left/);
  assert.doesNotMatch(html, /3 spaces left/);
  assert.match(V.viewHtml({ state: 'confirm', choice: choice({ seatsLeft: 3 }) }), /3 spaces left/);
  assert.equal((html.match(/Fits your free hours/g) || []).length, 1);
  // U81: one true message: a group fits, so the page never also says the free hours matched no group
  assert.doesNotMatch(html, /did not match a group/);
  assert.match(V.viewHtml({ state: 'choose', choices: [choice({ fits: false })] }), /did not match a group/);
  assert.match(html, /id="cg-go" disabled>/);
  assert.match(html, /<label class="cg-opt" for="cg-0"><input type="radio" name="cg" id="cg-0" value="tB">/);
});

test('choose: a late start says from which session, and that earlier ones do not count', () => {
  // calm pass: the row says "From class 3 of 6"; the full sentence is on Check your choice
  assert.match(V.choiceHtml(choice({ fromSessionNumber: 3 }), 0), /From class 3 of 6/);
  const html = V.viewHtml({ state: 'confirm', choice: choice({ fromSessionNumber: 3 }) });
  assert.match(html, /You join from class 3 of 6\. The classes before it do not count against you\./);
  assert.doesNotMatch(V.choiceHtml(choice(), 0), /From class/);
  assert.doesNotMatch(V.viewHtml({ state: 'confirm', choice: choice() }), /You join from/);
});

test('everything from the server is escaped', () => {
  const html = V.choiceHtml(choice({ name: '<img src=x onerror=alert(1)>', groupId: '"><b>' }), 0);
  assert.doesNotMatch(html, /<img/);
  assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.match(html, /value="&quot;&gt;&lt;b&gt;"/);
  assert.doesNotMatch(V.viewHtml({ state: 'error' }, { error: '<script>' }), /<script>/);
});

test('the other states', () => {
  assert.match(V.viewHtml({ state: 'confirm', choice: choice() }), /Join <b>Group B<\/b>, Tuesdays/);
  assert.match(V.viewHtml({ state: 'placed', name: 'Group B', firstSession: 'Tue 15 Dec, 1:30 pm GMT' }), /You are in Group B\. Your first class is Tue 15 Dec, 1:30 pm GMT\./);
  assert.match(V.viewHtml({ state: 'waiting' }), /The team will confirm your place/);
  assert.match(V.viewHtml({ state: 'team', cohortQuery: '?cohort=c-test' }), /href="\/account\/confirm\?cohort=c-test"/);
  assert.match(V.viewHtml({ state: 'none' }), /You do not need to choose a group right now/);
  assert.match(V.viewHtml({ state: 'choose', choices: [choice()] }, { error: V.errorText('seat-gone') }), /role="alert">That group just filled up/);
});

test('error words: every server reason the page can meet has plain words, anything else a safe default', () => {
  for (const r of ['seat-gone', 'not-a-choice', 'other-track', 'group-closed', 'no-sessions-left', 'already-picked', 'wrong-state']) assert.ok(V.ERRORS[r], r);
  assert.equal(V.errorText('weird'), 'Something went wrong. Please try again.');
});

test('house rules on the page files: no em or en dashes, no fixed zone or date, brand tokens only', () => {
  for (const f of ['choose-group.main.html', 'choose-group.script.html', 'choose-group.css']) {
    const s = read(f);
    assert.ok(!/[\u2014\u2013]/.test(s), f);
    assert.ok(!/Asia\/|Europe\/|America\//.test(s), f);
    assert.ok(!/\b20\d\d-\d\d-\d\d\b/.test(s), f);
  }
  const css = read('choose-group.css');
  assert.ok(!/#[0-9a-f]{3,6}\b/i.test(css), 'colours come from brand.css tokens');
  // the review states are off on the live site, as on the account pages
  assert.match(read('choose-group.main.html'), /if \(\/\*IS_LIVE_HOST\*\/false\) \['mock'/); // member/data.ts writes in the one list of live hosts
});
