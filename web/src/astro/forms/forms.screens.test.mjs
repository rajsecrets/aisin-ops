// node --test --test-concurrency=1 web/src/astro/forms/forms.screens.test.mjs
// The screens of Forms in the Admin look (docs/build/ADMIN-V3-FORMS-PLAN.md, ADMIN-V3-SUITE-PLAN.md F1 to F10 and the known
// bugs of hard part 12). No browser: the pure views are drawn and read.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import test from 'node:test';
import { renderOpen, renderState, renderThanks, renderLoading } from './answer.view.js';
import { builderTools, closeLine, draftFrom, inspectorInner, moreHtml, renderBuilder, renderConfirm, renderSettings, setType } from './builder.view.js';
import { closesShort, listTools, phoneList, renderError, renderList, renderSkeleton } from './list.view.js';
import { renderResults, resultsTools, stateLine } from './results.view.js';

const here = (p) => new URL(p, import.meta.url);
const count = (s, re) => (s.match(re) || []).length;
const text = (s) => s.replace(/<[^>]*>/g, ' ').replace(/&[a-z#0-9]+;/g, ' ').replace(/\s+/g, ' ').trim();
const XSS = '<img src=x onerror=alert(1)>';
const NOW = Date.UTC(2026, 10, 20, 6, 0);
const FORM = { title: 'Week 3 feedback', purpose: 'Two minutes.', notice: 'Answers go to the course team.', thanks: 'Thanks for the answers.', closesAt: NOW + 3 * 864e5, liveVersion: 2, answerCount: 18, state: 'Live', idTypes: { q1: 'single' } };
const VERSION = {
  version: 2,
  sections: [{ id: 's1', title: 'The session' }, { id: 's2', title: 'Your facilitator' }],
  questions: [
    { id: 'q1', section: 's1', type: 'single', label: 'Which idea?', options: ['A', 'B'], required: true },
    { id: 'q2', section: 's1', type: 'select', label: 'Pick one', options: ['X', 'Y'], required: true },
    { id: 'q3', section: 's2', type: 'long', label: 'What next?', help: 'Say more.', required: true, maxWords: 300 },
    { id: 'q4', section: 's2', type: 'multi', label: 'Which parts?', options: ['P', 'Q'], required: false },
    { id: 'q5', section: 's2', type: 'checkbox', label: 'Happy to be asked?', required: false },
  ],
};
const open = (extra = {}) => ({ form: FORM, version: VERSION, answers: {}, errors: {}, phone: false, now: NOW, ...extra });

// ---------- F1 the list ----------
test('F1: the home is the calm Live card and one compact table; New form for the team only (mockups/m10-forms)', () => {
  const forms = [
    { id: 'a', title: 'Live one', liveVersion: 1, closesAt: NOW + 3 * 864e5, answerCount: 19, updatedAt: 3 },
    { id: 'b', title: 'Draft one', liveVersion: null, answerCount: 0, updatedAt: 2 },
    { id: 'c', title: 'Closed one', liveVersion: 1, closesAt: NOW - 1, answerCount: 7, updatedAt: 1 },
    { id: 'd', title: 'Withdrawn one', liveVersion: 1, state: 'Withdrawn', answerCount: 2, updatedAt: 0 },
  ];
  // live: no home numbers from the server yet, so the card shows only the real count
  const h = renderList(forms, { now: NOW, canCreate: true });
  assert.equal(count(h, /class="fx-hero"/g), 1, 'one Live card');
  assert.match(h, /<h2 class="fx-htitle">Live one<\/h2>/);
  assert.match(h, /Open, closes in 3 days/);
  assert.match(h, /<b>19<\/b> answers(?!, <b>)/, 'no "today" without the server');
  assert.doesNotMatch(h, /started but not sent|Newest/, 'nothing invented on the live path');
  assert.equal(count(h, /<table class="pt-table/g), 1, 'every form in one kit table');
  assert.equal(count(h, /<tr class="pt-row/g), 3, 'the form on the card is not in the table again');
  assert.match(h, /Other forms/);
  assert.doesNotMatch(h, />Live one<\/a>/);
  assert.ok(h.indexOf('>Draft one</a>') < h.indexOf('>Closed one</a>'), 'newest first');
  for (const w of ['>Draft<', '>Closed<', '>Withdrawn<']) assert.ok(h.includes(w), w);
  const two = renderList([...forms, { id: 'e', title: 'Second live', liveVersion: 1, closesAt: NOW + 864e5, answerCount: 1, updatedAt: 4 }], { now: NOW, canCreate: true });
  assert.match(two, /pt-tag pt-c-grey">Live</, 'Live as a quiet grey pill (no green state colour)');
  assert.match(two, /1<span class="vh"> answer<\/span>/);
  assert.doesNotMatch(h, /href="(?!build\?|results\?)/, 'links stay inside Forms');
  // review: the sample's home numbers appear
  const hm = renderList(forms, { now: NOW, canCreate: true, home: { today: 3, started: 6, reminder: 'A reminder goes Fri 28 Nov', newest: [{ uid: 'u1', name: 'Harsh Vardhan', when: '20 min ago' }] } });
  assert.match(hm, /<b>3<\/b> today/);
  assert.match(hm, /<b>6<\/b> started but not sent\. A reminder goes Fri 28 Nov\./);
  assert.match(hm, /Newest: Harsh, 20 min ago/);
  assert.doesNotMatch(hm, />HV</, 'faces, never initials');
  assert.match(listTools(forms, true), /data-act="new"/);
  assert.equal(listTools(forms, false), '', 'a person a form was shared with has no New form');
  assert.equal(listTools([], true), '', 'the empty state holds New form, so the toolbar does not repeat it');
});

test('F1: empty, loading and error states: one title, one line, at most one button, no raw error', () => {
  const empty = renderList([], { now: NOW, canCreate: true });
  assert.equal(count(empty, /<h1/g), 1);
  assert.equal(count(empty, /<p>/g), 1);
  assert.equal(count(empty, /<button/g), 1);
  assert.match(empty, /No forms yet/);
  const guest = renderList([], { now: NOW, canCreate: false });
  assert.equal(count(guest, /<button/g), 0);
  assert.match(guest, /Forms shared with you appear here/);
  const err = renderError();
  assert.match(err, /The forms could not load/);
  assert.match(err, /data-act="retry"/);
  assert.equal(count(err, /<button/g), 1);
  const sk = renderSkeleton();
  assert.match(sk, /aria-busy="true"/);
  assert.doesNotMatch(text(sk), /Loading/i);
});

// ---------- F8 to F10 the answer pages ----------
test('F8: desktop answer page: one group per question, marks, no "Question n" caption, one crimson button', () => {
  const h = renderOpen(open());
  assert.equal(count(h, /class="fx-group/g), 5, 'one white group per question');
  assert.doesNotMatch(h, /Question \d/);
  assert.match(h, /fx-mark/);
  assert.match(h, /role="radiogroup"/);
  assert.match(h, /role="checkbox"/);
  assert.equal(count(h, /data-act="send"/g), 1);
  assert.equal(count(h, /is-main/g), 1, 'Send is the one filled button');
  assert.match(h, /Closes /);
  assert.match(h, /Your answers stay on this device until they are sent\./);
  assert.match(h, /data-hp/, 'the honeypot stays');
  assert.doesNotMatch(h, /<img|<picture|appicon|class="time"/);
  assert.equal(count(h, /<h1/g), 1);
});

test('F8: a hostile value, an error and the six error words', () => {
  const h = renderOpen(open({ answers: { q3: XSS, q1: XSS }, errors: { q1: 'required', q3: 'tooManyWords', q2: 'option', q4: 'type', q5: 'tooLong' } }));
  assert.doesNotMatch(h, /<img/);
  assert.match(h, /aria-invalid="true"/);
  assert.match(h, /aria-describedby="a-q1-e"/);
  assert.match(h, /This one needs an answer\./);
  assert.match(h, /This is over the word limit\./);
  assert.match(h, /Choose one of the options\./);
  assert.equal(count(h, /class="fx-err"/g), 5, 'one line under each group with an error');
  assert.match(h, /fx-group is-invalid/);
});

test('F8: the phone shows one question, a thin progress bar, and Back and Next docked; Send on the last', () => {
  const first = renderOpen(open({ phone: true, step: 0 }));
  assert.match(first, /role="progressbar"/);
  assert.match(first, /aria-valuenow="1"/);
  assert.match(first, /aria-valuemax="5"/);
  assert.match(first, /aria-label="Question 1 of 5"/);
  assert.match(first, /data-w="20"/);
  assert.equal(count(first, /class="fx-group/g), 1);
  assert.match(first, /data-act="next"/);
  assert.match(first, /data-act="back"/);
  assert.match(first, /is-hidden/, 'Back is hidden on the first question');
  assert.doesNotMatch(first, /data-act="send"/);
  const last = renderOpen(open({ phone: true, step: 4 }));
  assert.match(last, /data-act="send"/);
  assert.doesNotMatch(last, /data-act="next"/);
  assert.match(last, /Answers go to the course team\./);
  assert.match(last, /data-w="100"/);
  assert.doesNotMatch(first + last, /style=/, 'the bar width is data-w, set through the CSSOM');
});

test('F9: sent is one calm group with a tick, the thank you line and Done; no logo, no closes line', () => {
  const h = renderThanks({ form: FORM, now: NOW }, { home: 'https://example.org/' });
  assert.equal(count(h, /<h1/g), 1);
  assert.match(h, /Thank you\./);
  assert.match(h, /Thanks for the answers\./);
  assert.match(h, /href="https:\/\/example\.org\/"/);
  assert.match(h, /fx-tick-mark/);
  assert.doesNotMatch(h, /<img|<picture|logo|The form closes|kicker/);
  assert.match(renderThanks({ form: {}, now: NOW }, { home: '/' }), /Your answers are in\./);
});

test('F10: every state has one title, one quiet line and at most one button; the words stay', () => {
  const WORDS = { notYet: 'Not open yet', closed: 'This form has closed', answered: 'You have answered', signIn: 'Sign in to answer', verify: 'Confirm your email', notMember: 'For one cohort only', missing: 'This form does not exist', error: 'Something went wrong' };
  const BUTTON = { signIn: 'Sign in', notMember: 'Sign in', error: 'Try again', closed: 'Go to the site', missing: 'Go to the site', notYet: '', answered: '', verify: '' };
  for (const [k, title] of Object.entries(WORDS)) {
    for (const kept of [false, true]) {
      const h = renderState(k, { title: 'F', opensAt: NOW + 864e5, closesAt: NOW - 864e5 }, { now: NOW, signInHref: '/signin', home: 'https://example.org/', kept });
      assert.equal(count(h, /<h1/g), 1, k);
      assert.equal(count(h, /<p>/g), 1, `${k}: one quiet line even with kept answers`);
      assert.ok(count(h, /class="fx-btn/g) <= 1, k);
      assert.ok(h.includes(title), k);
      if (BUTTON[k]) assert.ok(h.includes(BUTTON[k]), `${k}: ${BUTTON[k]}`);
      else assert.equal(count(h, /class="fx-btn/g), 0, k);
      assert.equal(h.includes('Your answers are still on this device.'), kept, k);
      assert.doesNotMatch(h, /<svg|appicon|class="time"/, `${k}: no big icon, no crimson time`);
    }
  }
  assert.doesNotMatch(text(renderLoading()), /Loading/i, 'no "Loading the form" words');
  assert.match(renderLoading(), /aria-busy="true"/);
  assert.match(renderState('notYet', { opensAt: NOW + 864e5 }, { now: NOW }), /This form opens \w{3} \d+ \w{3}/);
});

// ---------- F2 to F6 the builder ----------
test('F2: the toolbar tools: the Questions and Answers switch is always there; Publish or Copy link; no Share word', () => {
  const live = builderTools({ formId: 'f', form: FORM, dirty: false });
  assert.match(live, /aria-current="page">Questions/);
  assert.match(live, /results\?f=f[^"]*">Answers<b>18<\/b>/);
  assert.match(live, /data-act="share">Copy link/);
  assert.doesNotMatch(live, />Share</);
  assert.match(builderTools({ formId: 'f', form: FORM, dirty: true }), /data-act="publish">Publish/);
  assert.match(builderTools({ formId: 'f', form: { ...FORM, liveVersion: null }, dirty: false }), /data-act="publish">Publish/, 'a form never published has only Publish');
  assert.equal(count(live, /is-main/g), 1);
  assert.match(live, /data-act="more"/);
  assert.match(live, /aria-expanded="false"/);
});

test('F2: the switch is never hidden by width (the old build hid it at 760 and under)', () => {
  for (const f of readdirSync(here('.')).filter((n) => n.endsWith('.css'))) {
    let c = readFileSync(here(f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    // the results page on a phone (approved m27, 25 Nov 2026): the switch's places move into the one More, which is shown there
    // the builder on a phone (U27): the switch's Answers and Automations are the first items of More there
    if (f === 'forms.build.css') {
      assert.match(c, /#v2-topr \.fx-mi-ph, \.fx \.fx-mi-ph \{ display: flex; min-height: 44px; \}/, 'More holds the switch on a phone');
      c = c.replace('#v2-topr .fx-seg { display: none; }', '');
    }
    // Automations on a phone (U65): Back names Forms, the forms list reaches Answers; the plus stays
    if (f === 'forms.auto.css') c = c.replace('#v2-topr .fx-seg { display: none; }', '');
    if (f === 'forms.results.css') {
      assert.match(c, /#v2-topr \.fx-pmore \{ display: inline-flex;/, 'the phone More replaces the switch');
      c = c.replace('#v2-topr .fx-seg, ', '');
    }
    assert.doesNotMatch(c, /\.fx-seg[^{}]*\{[^}]*display\s*:\s*none/, f);
    assert.doesNotMatch(c, /hide-sm/, f);
  }
});

test('F2: the page body: plain fields, a quiet close line, one group per question, the settings dialog', () => {
  const draft = draftFrom(FORM, VERSION);
  const h = renderBuilder({ formId: 'f', form: FORM, draft, selected: 'q1', now: NOW });
  assert.equal(count(h, /<article class="fx-group fx-qgroup/g), 5);
  assert.match(h, /fx-qgroup is-sel" data-card="q1"/);
  assert.match(h, /<dialog class="fx-dialog fx-insp" id="insp"/);
  assert.match(h, /data-f="title"/);
  assert.match(h, /data-f="purpose"/);
  assert.match(h, /data-act="settings">Live, closes /);
  assert.doesNotMatch(h, /of 60/, 'the limit line shows only near the limit');
  assert.doesNotMatch(h, /appicon|class="sheetbar"/);
  const many = { ...draft, questions: Array.from({ length: 52 }, (_, i) => ({ ...draft.questions[0], id: `q${i + 1}` })) };
  assert.match(renderBuilder({ formId: 'f', form: FORM, draft: many, selected: 'q1', now: NOW }), /52 of 60 questions/);
  assert.equal(closeLine({ liveVersion: null }, NOW), 'Draft, no close time');
  assert.match(closeLine(FORM, NOW), /^Live, closes /);
  const bad = renderBuilder({ formId: 'f', form: FORM, draft, selected: 'q1', problems: [XSS], now: NOW });
  assert.doesNotMatch(bad, /<img/);
  assert.match(bad, /Fix these first, then publish:/);
});

test('F2: the remove button of an option is always in the markup (not hover only)', () => {
  const h = renderBuilder({ formId: 'f', form: FORM, draft: draftFrom(FORM, VERSION), selected: 'q1', now: NOW });
  assert.equal(count(h, /data-act="delopt"/g), 6, 'two options of three choice questions');
  assert.doesNotMatch(readFileSync(here('forms.build.css'), 'utf8'), /:hover[^{]*\.fx-ib[^{]*\{[^}]*opacity/);
});

test('F3: each kind of question has its own preview: round, square, chevron, one quiet row, a square row', () => {
  const draft = draftFrom(FORM, VERSION);
  const h = renderBuilder({ formId: 'f', form: FORM, draft, selected: 'q1', now: NOW });
  const card = (id) => h.split(`data-card="${id}"`)[1].split('</article>')[0];
  const single = card('q1');
  const select = card('q2');
  assert.match(single, /<span class="fx-mark" aria-hidden/);
  assert.doesNotMatch(single, /is-chev|is-sq/);
  assert.match(select, /fx-mark is-chev/);
  assert.notEqual(single.replace(/q1/g, 'q'), select.replace(/q2/g, 'q'), 'Dropdown does not look like One choice');
  assert.match(card('q4'), /fx-mark is-sq/);
  assert.match(card('q5'), /Ticked or not/);
  assert.match(card('q3'), /Answers are written here/);
  const d2 = draftFrom(FORM, VERSION);
  for (const t of ['short', 'email', 'link']) {
    setType(d2, 'q3', t);
    assert.match(renderBuilder({ formId: 'f', form: FORM, draft: d2, selected: 'q3', now: NOW }).split('data-card="q3"')[1].split('</article>')[0], { short: /A short answer/, email: /name@example\.com/, link: /aisafetyindia\.org or a full link/ }[t]);
  }
});

test('F2: the settings of a question: Type, Required, limits, help; moving, copying and deleting live in right-click and drag; no answer id shown', () => {
  const d = draftFrom(FORM, VERSION);
  const h = inspectorInner(d.questions[0], { published: true, n: 1 });
  assert.match(h, /Question 1/);
  assert.doesNotMatch(h, /Answer id|fx-idnote/, 'no developer text (U41, 25 Nov 2026)');
  assert.doesNotMatch(h, /<h2/, 'the question is not repeated as a heading');
  for (const a of ['up', 'down', 'dup', 'del']) assert.doesNotMatch(h, new RegExp(`data-act="${a}"`), 'no Arrange buttons in the side panel (declutter 25 Nov)');
  assert.match(h, /A deleted question leaves the form when you publish\./);
  assert.match(inspectorInner(d.questions[2], { published: false, n: 3 }), /Most words/);
  assert.equal(inspectorInner(null, { n: 0 }), '');
  assert.match(inspectorInner({ ...d.questions[0], label: XSS, help: XSS }, { published: false, n: 1 }), /&lt;img/);
});

test('F4: the More menu is drawn again each time it opens: Discard is there when the draft changed', () => {
  const clean = moreHtml({ formId: 'f', form: FORM, dirty: false });
  const dirty = moreHtml({ formId: 'f', form: FORM, dirty: true });
  assert.doesNotMatch(clean, /Discard/);
  assert.match(dirty, /data-act="discard"/);
  assert.ok(count(dirty, /class="fx-mi"/g) <= 3);
  assert.match(dirty, /Settings/);
  assert.match(dirty, /target="_blank" rel="noopener"><span>Open the live form/);
  // the phone's rows (U27): Answers and Automations, shown only under 760 px where the toolbar has no switch
  assert.equal(count(dirty, /class="fx-mi fx-mi-ph"/g), 2);
  assert.match(dirty, /href="results\?f=f"><span>Answers, 18<\/span>/);
  const desk = dirty.replace(/<a class="fx-mi fx-mi-ph"[^]*?<\/a>/g, '');
  assert.doesNotMatch(desk, /Answers,|Copy the answer link|danger/, 'the rows that repeated the toolbar are gone; Discard is not red');
  assert.equal(count(moreHtml({ formId: 'f', form: { liveVersion: null }, dirty: true }), /class="fx-mi"/g), 1, 'a draft has only Settings');
  const client = readFileSync(here('builder.client.js'), 'utf8');
  assert.match(client, /case 'more': \{[\s\S]*?moreHtml\(/, 'the click on More draws the menu');
});

test('F5: Settings is a dialog with Cancel, a title and Save; three groups; one locked note', () => {
  const h = renderSettings({ ...FORM, who: 'signedIn', cohortId: 'c2', answerCount: 0 }, { localInput: () => '' });
  assert.match(h, /data-act="cancel">Cancel/);
  assert.match(h, /<b id="st-h">Settings/);
  assert.match(h, /data-act="savesettings">Save/);
  for (const l of ['Who can answer', 'Times', 'Words']) assert.ok(h.includes(l), l);
  assert.equal(count(h, /name="who"/g), 3);
  assert.doesNotMatch(h, /honeypot|server's clock|Empty means/);
  assert.doesNotMatch(h, /Fixed now that answers are in/);
  const locked = renderSettings({ ...FORM, who: 'open', cohortId: 'c2', answerCount: 3 }, { localInput: () => '' });
  assert.match(locked, /Fixed now that answers are in\./);
  assert.equal(count(locked, /fx-note/g), 1, 'one quiet note');
  assert.equal(count(locked, /disabled/g), 4, 'three radios and the switch are fixed');
  assert.match(locked, /name="oneEach"[^>]*disabled/);
  assert.equal(count(renderSettings({ ...FORM }, { localInput: () => '' }), /name="who"/g), 2, 'no cohort option without a cohort');
});

test('F6: the confirms: the title is the situation, Cancel at the left, Publish is filled, Discard is plain', () => {
  const pub = renderConfirm('Publish version 3?', 'New answers use version 3.', 'Publish');
  const dis = renderConfirm('Discard your changes?', 'The form goes back.', 'Discard', false);
  assert.match(pub, /<h2 id="al-h">Publish version 3\?/);
  assert.match(pub, /fx-btn is-main" data-act="confirm">Publish/);
  assert.doesNotMatch(dis, /is-main/);
  assert.match(dis, /data-act="confirm">Discard/);
  assert.ok(pub.indexOf('Cancel') < pub.indexOf('Publish</button>'), 'Cancel at the left');
  assert.match(pub, /role="alertdialog"/);
});

test('every sheet is a dialog opened with showModal (or show for the column), and Esc is the browser\'s', () => {
  const frame = readFileSync(here('fx.frame.js'), 'utf8');
  assert.match(frame, /createElement\('dialog'\)/);
  assert.match(frame, /\.showModal\(\)/);
  const client = readFileSync(here('builder.client.js'), 'utf8');
  assert.match(client, /showModal\(\)/);
  assert.match(client, /d\.show\(\)/);
  assert.doesNotMatch(client, /class="sheet"|className = 'sheet'/);
});

// ---------- F7 the results ----------
const RES = {
  form: { title: 'Week 3', state: 'open', closesAt: NOW + 4 * 864e5 },
  role: 'edit',
  summary: { total: 18, questions: [
    { id: 'q1', n: 1, type: 'single', label: 'Which idea?', kind: 'choice', answered: 18, options: [{ label: 'A', count: 12 }, { label: 'B', count: 6 }] },
    { id: 'q3', n: 2, type: 'long', label: 'What next?', kind: 'words', words: ['one', 'two', 'three', 'four', 'five', 'six', XSS], more: 3 },
    { id: 'q4', n: 3, type: 'multi', label: 'Parts', kind: 'choice', answered: 4, options: [{ label: 'P', count: 3 }, { label: 'Q', count: 1 }] },
    { id: 'q6', n: 4, type: 'single', label: 'Nothing yet', kind: 'choice', answered: 0, options: [{ label: 'Z', count: 0 }] },
  ] },
};
test('F7: one big number, one quiet line, one group per question, bars as rows with the top option marked', () => {
  const h = renderResults(RES, { now: NOW });
  assert.equal(count(h, /class="fx-bignum"/g), 1);
  assert.match(h, /<p class="fx-bignum">18<\/p><p class="fx-biglbl">answers in<\/p>/);
  assert.match(h, /Live, closes [^<]*, 4 days left/);
  assert.equal(count(h, /<section/g), 4);
  assert.match(h, /Question 1, one choice/);
  assert.equal(count(h, /fx-barrow/g), 2 + 2);
  assert.equal(count(h, /is-top/g), 2, 'the top option of each question');
  assert.match(h, /data-w="67"/);
  assert.match(h, /data-w="33"/);
  assert.match(h, /aria-label="12 of 18, 67 percent"/);
  assert.doesNotMatch(h, /style=|animation|teal|kicker|days left<\/span>/);
  assert.equal(count(h, /day left|days left/g), 1, 'the days left join the quiet line, no second number');
});

test('F7: written answers are rows, five shown, then Show all; a hostile answer stays text', () => {
  const h = renderResults(RES, { now: NOW });
  assert.equal(count(h, /data-extra/g), 2);
  assert.match(h, /data-act="showall"><span class="fx-rt">Show all 7/);
  assert.match(h, /And 3 more in the CSV\./);
  assert.doesNotMatch(h, /<img/);
  assert.match(h, /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.match(h, /People could choose more than one\. 4 people answered\./);
  assert.match(h, /No answers to this one yet\./);
});

test('F7: facilitator scope line, no answers, state words, and the toolbar tools', () => {
  assert.match(renderResults({ ...RES, role: 'resultsGroup' }, { now: NOW }), /Answers from the groups you lead\./);
  assert.doesNotMatch(renderResults(RES, { now: NOW }), /groups you lead/);
  const none = renderResults({ ...RES, summary: { total: 0, questions: [] } }, { now: NOW });
  assert.match(none, /No answers yet/);
  assert.match(none, /Share the form and the answers appear here as they come in\./);
  assert.match(none, /answers in/);
  assert.match(renderResults({ ...RES, summary: { total: 1, questions: [] } }, { now: NOW }), /answer in</);
  assert.match(stateLine({ state: 'closed', closesAt: NOW }, NOW), /^Closed /);
  assert.equal(stateLine({ state: 'notYet' }, NOW), 'Not open yet');
  assert.equal(stateLine({ state: 'x' }, NOW), 'Not live');
  assert.match(stateLine({ state: 'open', closesAt: null }, NOW), /^Live, no close time$/);
  const t = resultsTools({ formId: 'f', summary: { total: 18 }, mockQ: '&mock=1' });
  assert.match(t, /build\?f=f&amp;mock=1">Questions/);
  assert.match(t, /aria-current="page">Answers<b>18/);
  assert.match(t, /data-act="csv">Download CSV/);
  assert.match(resultsTools({ formId: 'f', summary: { total: 0 } }), /data-act="csv" disabled/);
  assert.match(resultsTools({ formId: 'f', summary: { total: 1 }, exporting: true }), /is-loading/);
});

// ---------- all of it ----------
test('no view writes a style attribute, a dash, a theme or an app icon; every link stays in this app or the site', () => {
  for (const f of ['answer.view.js', 'builder.view.js', 'results.view.js', 'list.view.js', 'list.js', 'fx.frame.js']) {
    const s = readFileSync(here(f), 'utf8');
    assert.doesNotMatch(s, /style="|appIcon|appicon|prefers-color-scheme/, f);
    for (const m of s.matchAll(/href="(https?:[^"]*)"/g)) assert.fail(`${f}: an outside link ${m[1]}`);
  }
});

test('the page wrappers still import forms.css and each client boots once (the later frame step changes only the wrappers)', () => {
  for (const [page, client] of [['index', 'list.js'], ['answer', 'answer.client.js'], ['build', 'builder.client.js'], ['results', 'results.client.js']]) {
    const src = readFileSync(here(`../pages/forms/${page}.astro`), 'utf8');
    assert.match(src, /forms\/forms\.css/, page);
    assert.match(src, new RegExp(`forms/${client.replace('.', '\\.')}`), page);
    const c = readFileSync(here(client), 'utf8');
    assert.match(c, /export async function boot\(root\)/, client);
    assert.match(c, /whenReady\(\)/, `${client} waits for the frame`);
    assert.match(c, /mountBar\(/, `${client} draws or fills the toolbar`);
  }
});

// ---------- the phone (mockups/m27-phone-declutter/forms.html, approved 25 Nov 2026) ----------
test('Forms list on a phone: the large title, Open and Not live yet as rows, answers as the quiet line, when it closes at the end; New form stays on a computer', () => {
  const forms = [
    { id: 'a', title: 'Week 3 feedback', liveVersion: 1, closesAt: NOW + 2 * 864e5, answerCount: 18, updatedAt: 3 },
    { id: 'b', title: 'Course reflection', liveVersion: null, answerCount: 0, updatedAt: 2 },
    { id: 'e', title: 'Delhi meetup sign up', liveVersion: 1, closesAt: NOW + 11 * 864e5, answerCount: 42, updatedAt: 1 },
  ];
  const h = phoneList(forms, { now: NOW, canCreate: true, home: { today: 5 } });
  assert.match(h, /<h1 class="fx-plt">Forms<\/h1>/);
  assert.deepEqual([...h.matchAll(/<p class="fx-psh">([^<]+)</g)].map((m) => m[1]), ['Open', 'Not live yet'], 'two short groups, no Closed when none');
  const names = [...h.matchAll(/<b>([^<]+)<\/b>/g)].map((m) => m[1]);
  assert.deepEqual(names, ['Delhi meetup sign up', 'Week 3 feedback', 'Course reflection'], 'the most answers first');
  assert.match(h, /<b>Delhi meetup sign up<\/b><span>42 answers, 5 today<\/span><\/span><span class="fx-pe">11 days</);
  assert.match(h, /<b>Week 3 feedback<\/b><span>18 answers<\/span>/);
  assert.match(h, /<b>Course reflection<\/b><span>Draft<\/span><\/span><svg/, 'a draft has no close time at the end');
  assert.match(h, /href="results\?f=a"/, 'a live form opens its answers');
  assert.match(h, /href="build\?f=b"/, 'a draft opens its questions');
  assert.match(h, /New forms are made on a computer\./);
  assert.doesNotMatch(h, /data-act="new"|<table|is-main/, 'no New form and no table on the phone');
  assert.doesNotMatch(phoneList(forms, { now: NOW, canCreate: false }), /made on a computer/);
  assert.match(phoneList([...forms, { id: 'c', title: 'Old', liveVersion: 1, closesAt: NOW - 1, answerCount: 7 }], { now: NOW }), /<p class="fx-psh">Closed</);
  assert.equal(closesShort(NOW + 2 * 864e5, NOW), new Intl.DateTimeFormat('en-IN', { weekday: 'short' }).format(new Date(NOW + 2 * 864e5)));
  assert.equal(closesShort(NOW + 60000, NOW), 'Today');
  assert.equal(closesShort(null, NOW), '');
  // the page draws both: the phone block and the desktop card and table; forms.list.css shows one by the width
  const all = renderList(forms, { now: NOW, canCreate: true });
  assert.match(all, /<div class="fx-ph">/);
  assert.match(all, /class="fx-hero"/);
  assert.doesNotMatch(h, new RegExp(`[${String.fromCharCode(0x2013, 0x2014)}]`));
  const css = readFileSync(here('forms.list.css'), 'utf8');
  assert.match(readFileSync(here('forms.css'), 'utf8'), /\.fx-ph \{ display: none; \}\n@media \(max-width: 760px\)/, 'hidden above the phone width');
  assert.match(css, /#v2-topr \[data-act="new"\] \{ display: none; \}/);
  const xss = phoneList([{ id: XSS, title: XSS, liveVersion: 1, answerCount: 1 }], { now: NOW, mockQ: XSS });
  assert.doesNotMatch(xss, /<img/);
});

test('Forms issues of 25 Nov: answer cards fit the phone (U63), the answer page shows the form name (U64), Automations fits a phone (U65), no space before a comma and the name in the toolbar (U66)', () => {
  const ans = readFileSync(here('forms.answer.css'), 'utf8');
  assert.doesNotMatch(ans, /margin: 0 -8px 0 -32px/, 'no negative margin pulls the cards off the screen');
  assert.match(ans, /\.fx\.fx-in-frame \.fx-main\.fx-answer \{ margin: 0; padding: 0; \}/);
  assert.match(renderOpen(open()), /<h1 class="fx-atitle">Week 3 feedback<\/h1>/);
  assert.match(renderOpen(open({ phone: true, step: 0 })), /<h1 class="fx-atitle">Week 3 feedback<\/h1>/);
  const auto = readFileSync(here('forms.auto.css'), 'utf8');
  assert.match(auto, /\.fx \.fx-comma \{ margin-left: -4px; \}/);
  assert.match(auto, /\.fx \.fx-ahd \.fx-btn \{ width: 44px; min-width: 44px; height: 44px;/);
  const view = readFileSync(here('automations.view.js'), 'utf8');
  assert.match(view, /<\/button>`|\)\}<span class="fx-comma">,<\/span> email /);
  assert.match(view, /<span class="fx-addw">New automation<\/span>/);
  const client = readFileSync(here('automations.client.js'), 'utf8');
  assert.match(readFileSync(here('fx.frame.js'), 'utf8'), /t\?\.classList\.toggle\('fx-titled', !!titled\)/, 'titled shows the form name in the toolbar');
  assert.match(client, /mountBar\(root, \{ title, titled: true, back: [\s\S]*?backLabel: phone \? 'Forms' : ''/);
});
