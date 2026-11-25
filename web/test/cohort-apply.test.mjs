// 2.11 (T06): no hard-coded cohort. The apply page, admin Settings and the account pages read the cohort from its record;
// the public pages carry the server's cohort marks (<!--ssr:cohort-*-->, server/cohort-public.js) around built words.
// Also the track choice on the apply form. Reads src/ and dist/ (npm run build first).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { applicationsState, windowOf } from '../../shared/logic/applications.js';
import { formatTime, zonedParts } from '../../shared/time.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const read = (...p) => readFileSync(join(ROOT, ...p), 'utf8');

// a top-level function of a file, by name, made callable (it uses nothing outside itself but the named deps, which the
// module imports from shared/: windowOf and applicationsState from shared/logic/applications.js)
function fnOf(src, name, deps = {}) {
  const m = src.match(new RegExp(`(?:export )?function ${name}\\([\\s\\S]*?\\n\\}\\n`));
  assert.ok(m, `function ${name} not found`);
  return new Function(...Object.keys(deps), `${m[0].replace(/^export /, '')}; return ${name};`)(...Object.values(deps));
}
const ts = (ms) => ({ toMillis: () => ms });
const DAY = 864e5;
const NOW = Date.UTC(2027, 0, 10);

describe('which cohort the apply page applies to (firebase/firebase-apply.js pickOpen)', () => {
  const pickOpen = fnOf(read('..', 'firebase', 'firebase-apply.js'), 'pickOpen', { windowOf });
  test('the open cohort whose window holds now', () => {
    const list = [
      { id: 'c-old', data: { status: 'closed', opensAt: ts(NOW - 90 * DAY) } },
      { id: 'c-now', data: { status: 'open', opensAt: ts(NOW - DAY), closesAt: ts(NOW + DAY) } },
      { id: 'c-draft', data: { status: 'draft' } },
    ];
    assert.equal(pickOpen(list, NOW).id, 'c-now');
  });
  test('not before it opens, not after it closes; none open is null', () => {
    assert.equal(pickOpen([{ id: 'a', data: { status: 'open', opensAt: ts(NOW + 1) } }], NOW), null);
    assert.equal(pickOpen([{ id: 'a', data: { status: 'open', closesAt: ts(NOW - 1) } }], NOW), null);
    assert.equal(pickOpen([{ id: 'a', data: { status: 'closed' } }], NOW), null);
    assert.equal(pickOpen([], NOW), null);
    assert.equal(pickOpen(null, NOW), null);
  });
  test('open with no dates counts; two open: the latest to open, then the id, whatever the order', () => {
    assert.equal(pickOpen([{ id: 'a', data: { status: 'open' } }], NOW).id, 'a');
    const two = [
      { id: 'b', data: { status: 'open', opensAt: ts(NOW - 5 * DAY) } },
      { id: 'a', data: { status: 'open', opensAt: ts(NOW - 2 * DAY) } },
    ];
    assert.equal(pickOpen(two, NOW).id, 'a');
    assert.equal(pickOpen([...two].reverse(), NOW).id, 'a');
    const tie = [{ id: 'z', data: { status: 'open' } }, { id: 'm', data: { status: 'open' } }];
    assert.equal(pickOpen(tie, NOW).id, 'm');
  });
  test('a bad id or a missing record is never picked', () => {
    assert.equal(pickOpen([{ id: 'a/b', data: { status: 'open' } }, { id: 'x', data: null }, null], NOW), null);
  });
  // the applications switch (plan sections 2, 8 and 10)
  test('accepts Applications open with openAt and closeAt; still accepts the v1 Cohort 2 shape', () => {
    assert.equal(pickOpen([{ id: 'c3', data: { status: 'Applications open', openAt: ts(NOW - DAY), closeAt: ts(NOW + DAY) } }], NOW).id, 'c3');
    assert.equal(pickOpen([{ id: 'c2', data: { status: 'open', opensAt: ts(NOW - DAY), closesAt: ts(NOW + DAY), startDate: '2027-02-01' } }], NOW).id, 'c2');
    assert.equal(pickOpen([{ id: 'c3', data: { status: 'Applications open', openAt: ts(NOW - DAY), closeAt: ts(NOW) } }], NOW), null, 'closed at closeAt');
    assert.equal(pickOpen([{ id: 'c3', data: { status: 'Planning', openAt: ts(NOW - DAY), closeAt: ts(NOW + DAY) } }], NOW), null, 'Planning is not open');
    assert.equal(pickOpen([{ id: 'c3', data: { status: 'Applications open', openAt: ts(NOW - DAY), closeAt: ts(NOW - 1), closesAt: ts(NOW + DAY) } }], NOW), null, 'the new name wins');
  });
  test('ignores a scheduled cohort; pickScheduled finds the soonest one', () => {
    const js = read('..', 'firebase', 'firebase-apply.js');
    const pickScheduled = fnOf(js, 'pickScheduled', { windowOf });
    const later = { id: 'c4', data: { status: 'Applications open', openAt: ts(NOW + 9 * DAY), closeAt: ts(NOW + 20 * DAY) } };
    const soon = { id: 'c3', data: { status: 'Applications open', openAt: ts(NOW + DAY), closeAt: ts(NOW + 9 * DAY) } };
    assert.equal(pickOpen([soon, later], NOW), null);
    assert.equal(pickScheduled([later, soon], NOW).id, 'c3');
    assert.equal(pickScheduled([{ id: 'c2', data: { status: 'open', opensAt: ts(NOW - DAY) } }], NOW), null);
    assert.equal(pickScheduled([{ id: 'c5', data: { status: 'Planning', openAt: ts(NOW + DAY) } }], NOW), null);
  });
  test('the deadline line over the form: the close time, and Last days to apply in the last 3 days', () => {
    const js = read('..', 'firebase', 'firebase-apply.js');
    const WEEKDAY = { mon: 'Mon', tue: 'Tue', wed: 'Wed', thu: 'Thu', fri: 'Fri', sat: 'Sat', sun: 'Sun' };
    const MONTH = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const whenWords = fnOf(js, 'whenWords', { zonedParts, formatTime, WEEKDAY, MONTH });
    const deadlineLine = fnOf(js, 'deadlineLine', { applicationsState, whenWords });
    const close = Date.UTC(2026, 11, 7, 18, 29); // Mon 7 Dec 2026, 11:59 pm IST
    const c = { status: 'Applications open', openAt: ts(close - 30 * DAY), closeAt: ts(close) };
    assert.equal(whenWords(close, 'Asia/Kolkata'), 'Mon 7 Dec 2026, 11:59 pm IST');
    assert.equal(deadlineLine(c, close - 4 * DAY, 'Asia/Kolkata'), 'Applications close Mon 7 Dec 2026, 11:59 pm IST');
    assert.equal(deadlineLine(c, close - 3 * DAY, 'Asia/Kolkata'), 'Last days to apply. Applications close Mon 7 Dec 2026, 11:59 pm IST');
    assert.equal(deadlineLine(c, close, 'Asia/Kolkata'), '');
    assert.equal(deadlineLine({ status: 'open' }, close, 'Asia/Kolkata'), '', 'no close date: no line');
  });
  test('the page shows the scheduled line in the closed card and the deadline over the form', () => {
    const page = read('src', 'astro', 'member', 'apply.main.html');
    assert.match(page, /<p class="sub" id="ap-sched"[^>]*hidden><\/p>\n\s*<p class="sub">No cohort is taking applications right now\./);
    assert.match(page, /<p class="ap-due" id="ap-due"[^>]*hidden><\/p>\n\s*<\/header>/);
    assert.match(page, /if \(COH && COH\.deadline\) \{ \$\('#ap-due'\)\.textContent = COH\.deadline;/);
    assert.match(page, /const line = await SUBMIT\.scheduled\(\)/);
  });
  test('the module names no cohort, reads ?cohort=<id> and lists the open ones', () => {
    const js = read('..', 'firebase', 'firebase-apply.js');
    assert.ok(!/cohort-2|Cohort 2/.test(js));
    assert.match(js, /new URLSearchParams\(location\.search\)\.get\('cohort'\)/);
    assert.match(js, /where\('status', 'in', \[\.\.\.TAKING\]\)/);
    assert.match(js, /import \{ applicationsState, TAKING, windowOf \} from '\.\.\/shared\/logic\/applications\.js';/);
    assert.match(js, /get cohortId\(\) \{ return COHORT; \}/);
  });
});

// 2.11: the old admin Settings page (and its pickCohort) left the site; the new admin picks the cohort in its shell
// (src/astro/admin-v2/shell.js pickCohort, src/astro/admin-v2/shell.test.mjs)

describe('the apply page: track choice from the cohort record', () => {
  const page = read('src', 'astro', 'member', 'apply.main.html');
  const DEFAULT_FORM = JSON.parse(page.match(/const DEFAULT_FORM = (\{.*?\});\n/s)[1]);
  const block = page.match(/ {2}let COH = null, TRACKS = \[\];\n[\s\S]*?\n {2}const trackIdOf = [^\n]*\n/);
  assert.ok(block, 'the track block');
  const make = () =>
    new Function('DEFAULT_FORM', 'PRETTY', `${block[0]}; return { withTracks, trackIdOf, tracks: () => TRACKS };`)(structuredClone(DEFAULT_FORM), {});
  const TRACKS = [
    { id: 'technical', name: 'Technical AI Safety', description: 'How AI systems fail.' },
    { id: 'policy-lab', name: 'AI Policy Lab', description: 'A short policy brief with a mentor.' },
  ];
  test('a v1 cohort (no tracks) keeps the form as it is', () => {
    const m = make();
    assert.equal(m.withTracks(null, { tracks: [] }), null);
    assert.equal(m.withTracks(DEFAULT_FORM, null), DEFAULT_FORM);
    assert.deepEqual(m.tracks(), []);
  });
  test('the built-in form asks for one of the cohort\'s tracks, with no Not sure yet', () => {
    const m = make();
    const f = m.withTracks(null, { tracks: TRACKS });
    const q = f.questions.find((x) => x.id === 'trackInterest');
    assert.deepEqual(q.options, ['Technical AI Safety', 'AI Policy Lab']);
    assert.equal(q.section, 'path');
    assert.equal(q.required, true);
    assert.equal(q.label, 'Which track do you want to take?');
    assert.equal(m.trackIdOf('AI Policy Lab'), 'policy-lab');
    assert.equal(m.trackIdOf('Not sure yet'), '');
    assert.equal(f.questions.filter((x) => x.id === 'trackInterest').length, 1);
    assert.deepEqual(DEFAULT_FORM.questions.find((x) => x.id === 'trackInterest').options, ['Technical AI Safety', 'AI Governance', 'Not sure yet'], 'the default is not changed');
  });
  test('a published form without the question gets it first in its first section; bad tracks are skipped', () => {
    const m = make();
    const pub = { version: 3, sections: [{ id: 'start', title: 'Start' }], questions: [{ id: 'name', section: 'start', type: 'short', label: 'Name' }] };
    const f = m.withTracks(pub, { tracks: [{ id: 'Bad Id', name: 'X' }, { id: 'gov', name: '  ' }, { id: 'gov', name: 'AI Governance' }] });
    assert.equal(f.questions[0].id, 'trackInterest');
    assert.equal(f.questions[0].section, 'start');
    assert.deepEqual(f.questions[0].options, ['AI Governance']);
    assert.equal(f.questions[0].label, 'Your track');
    assert.equal(pub.questions.length, 1, 'the published form itself is not changed');
  });
  test('the page names no cohort; the name, start date and tracks come from SUBMIT.cohort()', () => {
    assert.ok(!/cohort-2|Cohort 2|Cohort&nbsp;2|__COHORT_STARTS__/.test(page));
    assert.match(page, /SUBMIT\.cohort \? SUBMIT\.cohort\(\) : null/);
    assert.match(page, /useForm\(withTracks\(published, COH\)\)/);
    assert.match(page, /<h1 id="ap-h">Apply to <span data-cname>the next cohort<\/span><\/h1>/);
    // the track's id goes with the application only for a v2 cohort (firestore.rules appShapeOk must allow trackId)
    assert.match(page, /COH\.system === 'v2' && trackIdOf\(out\.trackInterest\)\) out\.trackId = /);
  });
});

// the marks server/cohort-public.js fills (MARK_RE there): name, status, opens, closes, starts, tracks, optionally .<trackId>
const MARK = /<!--ssr:(cohort-[a-z]+(?:\.[a-z][a-z0-9-]{0,39})?)-->([\s\S]*?)<!--\/ssr:\1-->/g;
const NAMES = /^cohort-(name|status|opens|closes|starts|tracks)(\.[a-z][a-z0-9-]{0,39})?$/;

describe('the built pages: no Cohort 2, cohort marks well formed', { skip: 'stays with the website (public pages and generators are not in the app)' }, () => {
  const pages = ['index.html', 'technical-ai-safety.html', 'ai-governance.html', 'results.html', 'theory-of-change.html', 'apply.html',
    'account.html', 'account/application.html', 'account/journey.html', 'account/settings.html', 'signup.html', 'admin-v2/forms.html'];
  for (const p of pages) {
    test(p, () => {
      const html = read('dist', p);
      // not T06's: the share cards' alt text (src/templates/og-pages.html, drawn into the PNGs) and the homepage's start
      // section, which writes the name of src/data/facts.json cohorts[0] (src/astro/lib/start.ts)
      const ours = html.replace(/<meta (property|name)="(og|twitter):image:alt" content="[^"]*">/g, '')
        .replace(/<div class="st-acts">[\s\S]*?<\/div>/g, '');
      assert.ok(!/Apply (to|for) Cohort 2|cohort-2|Cohort&nbsp;2|in Cohort 2|Cohort 2 ·|· Cohort 2/.test(ours), `${p}: a hard-coded Cohort 2`);
      const opens = [...html.matchAll(/<!--ssr:(cohort-[^>]*?)-->/g)].map((m) => m[1]);
      const pairs = [...html.matchAll(MARK)];
      assert.equal(pairs.length, opens.length, `${p}: every cohort mark is closed`);
      for (const [all, name, text] of pairs) {
        assert.match(name, NAMES, `${p}: ${name}`);
        assert.ok(text.trim() && !/[<>]/.test(text), `${p}: ${name} holds plain built words`);
        assert.ok(!all.includes('"'), `${p}: ${name} sits in text, not in an attribute`);
      }
      // never inside JSON-LD, a <title> or an attribute
      for (const ld of html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)) assert.ok(!ld[1].includes('<!--ssr:'), `${p}: a mark in JSON-LD`);
      assert.ok(!/<title>[^<]*<!--ssr:/.test(html), `${p}: a mark in the title`);
      assert.ok(!/="[^"]*<!--ssr:cohort/.test(html), `${p}: a mark in an attribute`);
    });
  }
  test('the course pages mark their own track; the homepage and results mark the cohort', () => {
    const marks = (p) => [...read('dist', p).matchAll(MARK)].map((m) => m[1]);
    assert.ok(marks('technical-ai-safety.html').includes('cohort-name.technical') && marks('technical-ai-safety.html').includes('cohort-status.technical'));
    assert.ok(marks('ai-governance.html').includes('cohort-name.governance') && marks('ai-governance.html').includes('cohort-starts.governance'));
    assert.ok(marks('index.html').includes('cohort-status'));
    assert.ok(marks('results.html').includes('cohort-name') && marks('results.html').includes('cohort-status'));
  });
});
