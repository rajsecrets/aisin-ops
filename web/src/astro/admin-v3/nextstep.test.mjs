// The new Admin (v3), the links between the steps: the one rule (nextstep.js). Every row of the rule in
// docs/build/ADMIN-V3-NEXTSTEP-PLAN.md, the words, hostile values, links only to pages of this app, no dashes.
//   node --test --test-concurrency=1 web/src/astro/admin-v3/nextstep.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { esc } from '../../static/esc.js';
import * as NS from './nextstep.js';

NS.useEscape(esc);
const DASHES = new RegExp(`[${String.fromCharCode(0x2013, 0x2014)}]`); // en and em dash, by code so this file has none
const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const done = (n = 128) => ({ total: n, undecided: 0 });

test('the steps are Applications, Groups, Classes, Feedback, Certificates, each a page of this app', () => {
  assert.deepEqual(NS.STEPS.map((s) => s.name), ['Applications', 'Groups', 'Classes', 'Feedback', 'Certificates']);
  for (const s of NS.STEPS) assert.match(s.href, /^\/admin-v3\/[a-z]+$/);
  assert.equal(NS.STEPS.find((s) => s.name === 'Classes').id, 'sessions', 'Classes is the sessions page');
});

test('Applications: finished and the letters sent (Onboarding) points to Groups, with the reason', () => {
  const n = NS.nextNote('applications', { status: 'Onboarding', applications: done(128) });
  assert.equal(n.say, 'All 128 applications have a decision.');
  assert.equal(n.label, 'Next: Groups');
  assert.equal(n.href, '/admin-v3/groups');
  assert.equal(n.next, 'groups');
  assert.equal(NS.nextNote('applications', { status: 'Onboarding', applications: done(1) }).say, 'The application has a decision.');
});

test('Applications: no line while anything is undecided, before the letters, after the first class, or when a fact is missing', () => {
  const on = { status: 'Onboarding', applications: done() };
  assert.ok(NS.nextNote('applications', on));
  assert.equal(NS.nextNote('applications', { ...on, applications: { total: 128, undecided: 1 } }), null);
  for (const status of ['Planning', 'Applications open', 'Reviewing', 'Running', 'Closing', 'Closed', 'Archived', '', undefined, 'Bogus']) {
    assert.equal(NS.nextNote('applications', { ...on, status }), null, `status ${status}`);
  }
  assert.equal(NS.nextNote('applications', { status: 'Onboarding', applications: done(0) }), null, 'no applications at all is not "all decided"');
  assert.equal(NS.nextNote('applications', { status: 'Onboarding' }), null, 'unknown means no line');
  assert.equal(NS.nextNote('applications', { status: 'Onboarding', applications: { total: '128', undecided: 0 } }), null, 'a number only');
  assert.equal(NS.nextNote('applications', { status: 'Onboarding', applications: { total: -1, undecided: 0 } }), null);
  assert.equal(NS.nextNote('applications', { status: 'Onboarding', applications: { total: 1.5, undecided: 0 } }), null);
  assert.equal(NS.nextNote('applications', { status: 'Onboarding', applications: { total: NaN, undecided: 0 } }), null);
});

test('Groups: all published before the first class points to Classes; anything Suggested, or a running cohort, does not', () => {
  const n = NS.nextNote('groups', { status: 'Onboarding', groups: { suggested: 0, published: 5 } });
  assert.equal(n.say, 'Groups are published.');
  assert.equal(n.label, 'Next: Classes');
  assert.equal(n.href, '/admin-v3/sessions');
  assert.equal(NS.nextNote('groups', { status: 'Onboarding', groups: { suggested: 1, published: 4 } }), null);
  assert.equal(NS.nextNote('groups', { status: 'Onboarding', groups: { suggested: 0, published: 0 } }), null, 'nothing published');
  for (const status of ['Reviewing', 'Running', 'Closing', 'Closed', '']) assert.equal(NS.nextNote('groups', { status, groups: { suggested: 0, published: 5 } }), null, status);
  assert.equal(NS.nextNote('groups', { status: 'Onboarding' }), null);
});

test('Classes never gets a line: Feedback opens with the first class, so there is no gap', () => {
  for (const status of NS.STATUSES) assert.equal(NS.nextNote('sessions', { status, groups: { suggested: 0, published: 5 }, applications: done() }), null, status);
});

test('Feedback: every group finished (Closing) points to Certificates', () => {
  const n = NS.nextNote('feedback', { status: 'Closing' });
  assert.equal(n.say, 'All classes are finished.');
  assert.equal(n.label, 'Next: Certificates');
  assert.equal(n.href, '/admin-v3/certificates');
  for (const status of ['Onboarding', 'Running', 'Closed', 'Archived', '', undefined]) assert.equal(NS.nextNote('feedback', { status }), null, String(status));
});

test('Certificates is the last step: no next. Decisions and unknown pages: none', () => {
  for (const status of NS.STATUSES) assert.equal(NS.nextNote('certificates', { status }), null, status);
  assert.equal(NS.nextNote('decisions', { status: 'Onboarding', applications: done() }), null);
  assert.equal(NS.nextNote('nope', { status: 'Closing' }), null);
  assert.equal(NS.nextNote('feedback'), null);
  assert.equal(NS.nextNote('applications', undefined), null);
});

test('isFinished: Closing, Closed and Archived only', () => {
  assert.deepEqual(NS.STATUSES.filter(NS.isFinished), ['Closing', 'Closed', 'Archived']);
});

test('nextHtml: the reason, then one grey pill that opens that page; the aria label says both', () => {
  const html = NS.nextHtml(NS.nextNote('groups', { status: 'Onboarding', groups: { suggested: 0, published: 2 } }));
  assert.match(html, /^<p class="nx-line" data-next><span>Groups are published\.<\/span><a class="nx-pill" href="\/admin-v3\/sessions" aria-label="Groups are published\. Next: Classes">Next: Classes<svg/);
  assert.equal(NS.nextHtml(null), '');
  assert.equal(NS.nextHtml(undefined), '');
});

test('nextHtml: hostile words are escaped and a link never leaves the app', () => {
  const evil = '<img src=x onerror=alert(1)>"\'&';
  const html = NS.nextHtml({ say: evil, label: evil, href: '/admin-v3/groups' });
  assert.doesNotMatch(html, /<img/);
  assert.doesNotMatch(html, /onerror=alert\(1\)>/);
  assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/);
  for (const bad of ['javascript:alert(1)', '//evil.example/x', '\\\\evil', 'https://evil.example', 'data:text/html,x']) {
    assert.match(NS.nextHtml({ say: 'a', label: 'b', href: bad }), /href="#"/, String(bad));
  }
  for (const none of ['', undefined, null]) assert.doesNotMatch(NS.nextHtml({ say: 'a', label: 'b', href: none }), /<a /);
  assert.match(NS.nextHtml({ say: 'a', label: 'b', href: '/admin-v3/people?x=1&y="2"' }), /href="\/admin-v3\/people\?x=1&amp;y=&quot;2&quot;"/);
});

test('useEscape refuses anything that is not esc()', () => {
  assert.throws(() => NS.useEscape((s) => s), TypeError);
  assert.throws(() => NS.useEscape(null), TypeError);
});

// a tiny wrapper: enough of an element for putNext
function wrapper(h1 = true, existing = '') {
  const w = {
    html: existing,
    hasH1: h1,
    querySelectorAll: () => ({ forEach: (f) => { if (w.html.includes('data-next')) f({ remove: () => { w.html = w.html.replace(/<p class="nx-line"[^]*?<\/p>/, ''); } }); } }),
    querySelector: () => (w.hasH1 ? { insertAdjacentHTML: (_where, h) => { w.html = `H1${h}${w.html}`; w.where = 'afterend'; } } : null),
    insertAdjacentHTML: (where, h) => { w.html = h + w.html; w.where = where; },
  };
  return w;
}

test('putNext: after the hidden title, replaces an old line, removes it when there is none, ignores no wrapper', () => {
  const note = NS.nextNote('feedback', { status: 'Closing' });
  const w = wrapper(true);
  NS.putNext(w, note);
  assert.equal(w.where, 'afterend');
  assert.match(w.html, /^H1<p class="nx-line" data-next>/);
  NS.putNext(w, note);
  assert.equal((w.html.match(/data-next/g) || []).length, 1, 'never two lines');
  NS.putNext(w, null);
  assert.doesNotMatch(w.html, /data-next/);
  const bare = wrapper(false);
  NS.putNext(bare, note);
  assert.equal(bare.where, 'afterbegin');
  assert.doesNotThrow(() => NS.putNext(null, note));
  assert.doesNotThrow(() => NS.putNext({}, note));
});

test('reviewStatus: only in review mode (?mock=1), never on the live host, only a real status', () => {
  assert.equal(NS.reviewStatus('?mock=1&cohortstatus=Onboarding', 'localhost'), 'Onboarding');
  assert.equal(NS.reviewStatus('?mock=1&cohortstatus=Closing', 'test.aisafetyindia.org'), 'Closing');
  assert.equal(NS.reviewStatus('?cohortstatus=Onboarding', 'localhost'), null, 'no mock, no stand-in');
  assert.equal(NS.reviewStatus('?mock=1&cohortstatus=Onboarding', 'aisafetyindia.org'), null);
  assert.equal(NS.reviewStatus('?mock=1&cohortstatus=Onboarding', 'apps.aisafetyindia.org'), null);
  assert.equal(NS.reviewStatus('?mock=1&cohortstatus=Onboarding', 'www.aisafetyindia.com.'), null);
  assert.equal(NS.reviewStatus('?mock=1&cohortstatus=<b>', 'localhost'), null);
  assert.equal(NS.reviewStatus('?mock=1&cohortstatus=onboarding', 'localhost'), null, 'exact words only');
  assert.equal(NS.reviewStatus('?mock=1', 'localhost'), null);
  assert.equal(NS.reviewStatus(undefined, undefined), null);
});

test('statusNow: the stand-in wins in review, else the frame cohort, else nothing', () => {
  assert.equal(NS.statusNow({ status: 'Running' }, 'Closing'), 'Closing');
  assert.equal(NS.statusNow({ status: 'Running' }, null), 'Running');
  assert.equal(NS.statusNow(null, null), '');
  assert.equal(NS.statusNow(undefined), '');
});

test('decisionCounts: an interview is not a decision, a withdrawal is not an application', () => {
  assert.deepEqual(NS.decisionCounts(['accepted', 'waitlist', 'rejected']), { total: 3, undecided: 0 });
  assert.deepEqual(NS.decisionCounts(['accepted', 'interview', 'review', 'received', 'shortlisted', 'withdrawn']), { total: 5, undecided: 4 });
  assert.deepEqual(NS.decisionCounts([]), { total: 0, undecided: 0 });
  assert.deepEqual(NS.decisionCounts(undefined), { total: 0, undecided: 0 });
  assert.deepEqual(NS.decisionCounts(['withdrawn']), { total: 0, undecided: 0 });
});

test('Publish groups words: how many people are told, one decision, ten seconds of Undo', () => {
  const w = NS.publishWords({ groups: 5, told: 32 });
  assert.equal(w.title, 'Publish 5 groups?');
  assert.equal(w.body, '32 people will be told their group and class time.');
  assert.equal(w.ok, 'Tell 32 people');
  assert.equal(w.quiet, 'Nothing is sent until you press Tell. You can undo for 10 seconds after.');
  assert.equal(w.toast, 'Telling 32 people.');
  assert.equal(w.done, '32 people were told.');
  assert.equal(w.undone, 'Publish undone. Nothing was sent.');
  const one = NS.publishWords({ groups: 1, told: 1 });
  assert.equal(one.title, 'Publish 1 group?');
  assert.equal(one.ok, 'Tell 1 person');
  assert.equal(one.done, '1 person was told.');
  assert.equal(NS.UNDO_SECONDS, 10);
});

test('Publish groups: why it is blocked, in plain words; an unknown reason or hostile message never leaks', () => {
  for (const r of ['not-permitted', 'before-deadline', 'facilitators', 'size', 'clashes', 'preview', 'track-name']) {
    assert.ok(NS.publishWhy(r).length > 20, r);
    assert.equal(NS.publishFailed(r), NS.publishWhy(r));
  }
  assert.equal(NS.publishWhy('nope'), 'These groups cannot be published yet.');
  const generic = 'Could not publish. Nothing was sent. Try again, or ask an admin if it happens again.';
  for (const m of ['<img src=x onerror=1>', '__proto__', 'constructor', 'toString', 'hasOwnProperty', '', undefined, null, 42, { a: 1 }]) assert.equal(NS.publishFailed(m), generic, String(m));
});

test('Issue certificates words: who gets one and who does not, with the count, and the same Undo', () => {
  const w = NS.issueWords({ gets: 38, not: 4 });
  assert.equal(w.title, 'Issue 38 certificates?');
  assert.equal(w.body, '38 people get a certificate. 4 people do not get one.');
  assert.equal(w.ok, 'Issue 38 certificates');
  assert.equal(w.quiet, 'Nothing is issued until you press Issue. You can undo for 10 seconds after.');
  assert.equal(w.toast, '38 certificates issued.');
  const one = NS.issueWords({ gets: 1, not: 1 });
  assert.equal(one.title, 'Issue 1 certificate?');
  assert.equal(one.body, '1 person gets a certificate. 1 person does not get one.');
  assert.equal(NS.issueWords({ gets: 2, not: 0 }).body, '2 people get a certificate.');
});

test('no dash of any kind in the words, the module, its styles or its plan; no promise of an email', () => {
  const words = [NS.publishWords({ groups: 5, told: 32 }), NS.publishWords({ groups: 1, told: 1 }), NS.issueWords({ gets: 38, not: 4 }), NS.issueWords({ gets: 1, not: 0 })];
  for (const w of words) for (const t of Object.values(w)) assert.doesNotMatch(t, DASHES);
  for (const r of ['not-permitted', 'before-deadline', 'facilitators', 'size', 'clashes', 'preview', 'track-name']) assert.doesNotMatch(NS.publishWhy(r), DASHES);
  for (const f of ['./nextstep.js', './nextstep.css', '../../../../docs/build/ADMIN-V3-NEXTSTEP-PLAN.md']) assert.doesNotMatch(read(f), DASHES, f);
  // certificates are not emailed by the real issue, so the words never say they are
  for (const w of words.slice(2)) for (const t of Object.values(w)) assert.doesNotMatch(t, /email|mail/i);
});

test('the module is pure: no network, no database, no server call, no clock', () => {
  const src = read('./nextstep.js');
  for (const bad of [/\bfetch\(/, /firebase/i, /httpsCallable/, /Date\.now/, /new Date\(/, /localStorage/, /\.innerHTML\s*=/]) assert.doesNotMatch(src, bad, String(bad));
});

// ---------- security review fixes ----------

const KIT = read('../admin-v2/inbox.kit.js');
const person = (powers, role = 'operator') => ({ me: { role, powers: { '*': powers } } });

test('the Next pill is a link only for someone who can open the next page; else the grey sentence alone', () => {
  const facts = { status: 'Closing' };
  const yes = NS.nextNote('feedback', { ...facts, shell: person(['certificates']) });
  assert.equal(yes.href, '/admin-v3/certificates');
  assert.equal(NS.nextNote('feedback', { ...facts, shell: person([], 'admin') }).href, '/admin-v3/certificates');
  for (const shell of [person(['people']), person([]), null, {}]) {
    const n = NS.nextNote('feedback', { ...facts, shell });
    assert.equal(n.href, null);
    const html = NS.nextHtml(n);
    assert.match(html, /^<p class="nx-line" data-next><span>All classes are finished\.<\/span><\/p>$/);
    assert.doesNotMatch(html, /<a /);
  }
  const g = { status: 'Onboarding', applications: { total: 3, undecided: 0 } };
  assert.equal(NS.nextNote('applications', { ...g, shell: person(['review']) }).href, null);
  assert.equal(NS.nextNote('applications', { ...g, shell: person(['groups']) }).href, '/admin-v3/groups');
  // groups to classes: Classes has no power of its own, so the link stays
  assert.equal(NS.nextNote('groups', { status: 'Onboarding', groups: { suggested: 0, published: 1 }, shell: person([]) }).href, '/admin-v3/sessions');
  assert.equal(NS.mayOpen(person([]), 'certificates'), false);
});

test('Publish groups: the words count only the people of tracks that were published (a partial publish)', () => {
  const src = read('./groups.client.js');
  assert.match(src, /told \+= t\.told;/);
  assert.match(src, /NS\.publishWords\(\{ groups: p\.groups, told \}\)/);
  assert.doesNotMatch(src, /publishWords\(\{ groups: p\.groups, told: p\.told \}\)/);
  // told is added after the call returned, so a track whose call threw is never counted
  assert.ok(src.indexOf('await st.api.publish') < src.indexOf('told += t.told;'));
  assert.equal(NS.publishWords({ groups: 2, told: 12 }).done, '12 people were told.');
});

test('the live host pattern is written once: nextstep.js and groups.client.js import it from the kit', () => {
  // the kit's LIVE_HOST is the one list of shared/sites.js (isLiveHost), not a pattern of its own
  assert.match(KIT, /export const LIVE_HOST = \{ test: \(h\) => isLiveHost\(h\) \};/);
  assert.match(KIT, /import \{ isLiveHost \} from '\.\.\/\.\.\/\.\.\/\.\.\/shared\/sites\.js';/);
  const pat = /\/\^\(\(www\|apps\?\)\\.\)\?aisafetyindia/;
  assert.doesNotMatch(read('./nextstep.js'), pat);
  assert.doesNotMatch(read('./groups.client.js'), pat);
  assert.match(read('./nextstep.js'), /import \{[^}]*LIVE_HOST[^}]*\} from '\.\.\/admin-v2\/inbox\.kit\.js'/);
  assert.match(read('./groups.client.js'), /K\.LIVE_HOST\.test/);
  // the review stand-in is off on every live host the kit names
  for (const h of ['aisafetyindia.org', 'apps.aisafetyindia.org', 'www.aisafetyindia.com', 'aisafetyindia.org.']) assert.equal(NS.reviewStatus('?mock=1&cohortstatus=Closing', h), null, h);
  assert.equal(NS.reviewStatus('?mock=1&cohortstatus=Closing', 'localhost'), 'Closing');
});
