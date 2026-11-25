// Firestore rules tests for hotfix 1.5.2: the rules require exactly what each form requires (H6, D1), one hub list per
// field (D2), one email pattern and one link rule (D4), and the sign-up terms on users/{uid} (H5, D8).
// Emulator only (demo-aisin). From the repo root: npm run test:rules
//
// Every form type gets: a valid document passes, each required answer missing fails, and every text answer at its
// limit passes and one character over fails. The static checks at the end keep the rules' lists equal to the pages'.

import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { initializeTestEnvironment, assertSucceeds, assertFails } from '@firebase/rules-unit-testing';
import { doc, setDoc, updateDoc, deleteField, serverTimestamp, Timestamp } from 'firebase/firestore';
// v2.10 (red team B3): submissions take only Firestore auto ids (20 letters and digits); sid('s1') is a fixed one
const sid = (s) => (String(s).replace(/[^A-Za-z0-9]/g, '') + 'Z'.repeat(20)).slice(0, 20);

const here = dirname(fileURLToPath(import.meta.url));
const ROOT = join(here, '..', '..');
const RULES = readFileSync(join(here, '..', 'firestore.rules'), 'utf8');
const PROJECT = process.env.GCLOUD_PROJECT && process.env.GCLOUD_PROJECT.startsWith('demo-') ? process.env.GCLOUD_PROJECT : 'demo-aisin';
if (!PROJECT.startsWith('demo-')) throw new Error('Rules tests run against a demo- project only.');

let env;
before(async () => {
  const [host, port] = (process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080').split(':');
  env = await initializeTestEnvironment({ projectId: PROJECT, firestore: { host, port: Number(port), rules: RULES } });
});
after(async () => { await env?.cleanup(); });
beforeEach(async () => { await env.clearFirestore(); });

const anon = () => env.unauthenticatedContext().firestore();
let n = 0;
const put = (d) => setDoc(doc(anon(), 'submissions', sid('t' + n++)), d);
const sub = (type, answers, o = {}) => ({ type, status: 'new', name: 'Priya Raghavan', email: 'priya@example.com', answers,
  consents: { privacy: true, updates: false, at: serverTimestamp() }, createdAt: serverTimestamp(), ...o });
const without = (o, k) => { const c = { ...o }; delete c[k]; return c; };
// a value of exactly len characters of the right kind for the key
const URL_KEYS = new Set(['linkedin', 'planLink', 'link', 'website', 'workLink']);
const fill = (k, len) => k === 'whatsapp' ? '+' + '9'.repeat(len - 1)
  : URL_KEYS.has(k) ? 'https://x.in/' + 'a'.repeat(len - 13) : 'x'.repeat(len);

// type -> { page, answers (every answer filled, valid), required (the form's required answers), max (char limits) }
const FACIL = 'facilitator-technical-ai-safety';
const SPEC = {
  advising: { page: '/career-advising', ref: 'ADV-4K7Q',
    answers: { basedIn: 'Pune, India', linkedin: 'https://linkedin.com/in/p', stage: 'Student', side: 'Technical', done: 'Reading.',
      stuck: 'Which path?', planLink: 'https://docs.example.com/plan', heardFrom: 'Search' },
    required: ['basedIn', 'stage', 'side', 'done', 'stuck'],
    max: { basedIn: 150, linkedin: 300, stage: 100, side: 50, done: 4000, stuck: 4000, planLink: 300, heardFrom: 300 } },
  project: { page: '/projects-and-tools', ref: 'PRJ-4K7Q',
    answers: { kind: 'Tool', title: 'Eval harness', question: 'Can we?', doneLooksLike: 'A tool.', help: 'A mentor', link: 'https://github.com/x/y',
      affiliation: 'IIT Delhi', role: 'Student', credit: true },
    required: ['kind', 'title', 'question', 'doneLooksLike', 'role'],
    max: { kind: 100, title: 200, question: 4000, doneLooksLike: 4000, help: 4000, link: 300, affiliation: 200, role: 100 } },
  org: { page: '/add-organisation', ref: 'ORG-4K7Q',
    answers: { orgName: 'Kerala Responsible AI Lab', kind: 'Responsible AI initiative', city: 'Kochi', website: 'https://example.com/krail',
      oneLine: 'Workshops on safe AI.', role: 'Founder', listOk: true },
    required: ['orgName', 'kind', 'city', 'website', 'oneLine', 'role', 'listOk'],
    max: { orgName: 200, kind: 100, city: 150, website: 300, oneLine: 300, role: 100 } },
  contact: { page: '/contact', ref: 'CON-4K7Q',
    answers: { role: 'PhD student', link: 'https://example.com', topic: 'Just stay in touch', message: 'Hello.' },
    required: ['role', 'topic', 'message'], max: { role: 100, link: 300, topic: 100, message: 4000 } },
  'hub-join': { page: '/hubs/ais-nita', ref: 'HUB-4K7Q',
    answers: { hub: 'nita', affiliation: 'NIT Agartala', link: 'https://github.com/p', stage: 'Undergraduate', looking: 'Just exploring', why: 'Curious.', ideas: 'Evals.' },
    required: ['hub', 'affiliation', 'stage', 'looking', 'why'],
    max: { affiliation: 200, link: 300, stage: 100, looking: 100, why: 4000, ideas: 4000 } },
  'group-docs': { page: '/run-a-group', ref: 'DOC-4K7Q',
    answers: { group: 'AI Safety DU', city: 'Delhi', docs: 'AI Safety Atlas' }, required: ['group', 'city', 'docs'],
    max: { group: 200, city: 150, docs: 200 } },
  'uni-group': { page: '/university-groups', ref: 'UNI-4K7Q',
    answers: { whatsapp: '+91 98765 43210', university: 'IIT Madras', city: 'Chennai', plan: 'A reading group.', whyYou: 'I run the AI club.', heardFrom: 'Search' },
    required: ['whatsapp', 'university', 'city', 'plan', 'whyYou'],
    max: { whatsapp: 20, university: 200, city: 150, plan: 4000, whyYou: 4000, heardFrom: 300 } },
  // a role page with every volunteer key filled: the limits of all thirteen answers in one document
  volunteer: { page: '/hiring/' + FACIL, ref: 'VOL-4K7Q',
    answers: { role: FACIL, hours: '5 to 8', city: 'Pune', link: 'https://linkedin.com/in/p', background: 'ML engineer.', courses: 'ARENA',
      aiSafety: 'BlueDot', led: 'A reading group.', areas: 'Evals', workLink: 'https://arxiv.org/abs/1', tools: 'Canva', brandWork: 'Posters.', formats: 'YouTube Shorts' },
    required: ['role', 'hours', 'city', 'link', 'background', 'courses', 'led'],
    max: { hours: 50, city: 150, link: 300, background: 4000, courses: 4000, aiSafety: 4000, led: 4000, areas: 300, workLink: 300, tools: 300, brandWork: 4000, formats: 200 } },
};
const make = (type, answers, o = {}) => sub(type, answers, { ref: SPEC[type].ref, page: SPEC[type].page, ...o });

describe('every form: valid passes, each required answer missing fails, limits and limits + 1', () => {
  for (const [type, s] of Object.entries(SPEC)) {
    test(type, async () => {
      await assertSucceeds(put(make(type, s.answers)), type + ' valid');
      for (const k of s.required) await assertFails(put(make(type, without(s.answers, k))), `${type}: no ${k}`);
      for (const k of s.required.filter((k) => typeof s.answers[k] === 'string')) await assertFails(put(make(type, { ...s.answers, [k]: '' })), `${type}: empty ${k}`);
      for (const [k, max] of Object.entries(s.max)) {
        await assertSucceeds(put(make(type, { ...s.answers, [k]: fill(k, max) })), `${type}: ${k} at ${max}`);
        await assertFails(put(make(type, { ...s.answers, [k]: fill(k, max + 1) })), `${type}: ${k} at ${max + 1}`);
      }
    });
  }
  test('optional answers may be left out', async () => {
    const opt = { advising: ['linkedin', 'planLink', 'heardFrom'], project: ['help', 'link', 'affiliation', 'credit'], contact: ['link'],
      'hub-join': ['link', 'ideas'], 'uni-group': ['heardFrom'] };
    for (const [type, keys] of Object.entries(opt)) {
      const a = { ...SPEC[type].answers }; keys.forEach((k) => delete a[k]);
      await assertSucceeds(put(make(type, a)), type + ' without its optional answers');
    }
  });
  test('org: "I can share these details" must be ticked', async () => {
    await assertFails(put(make('org', { ...SPEC.org.answers, listOk: false })));
    await assertFails(put(make('org', { ...SPEC.org.answers, listOk: 'yes' })));
  });
});

describe('volunteer: the open form and each role page require what their form asks', () => {
  const base = { hours: '3 to 5', city: 'Pune', background: 'Designer.' };
  const vol = (page, answers) => sub('volunteer', answers, { ref: 'VOL-4K7Q', page });
  // role -> [the answers its page requires beyond the base, whether the profile link is required]
  const ROLES = {
    'facilitator-technical-ai-safety': [{ courses: 'ARENA', led: 'A seminar.' }, true],
    'facilitator-ai-governance': [{ courses: 'Another equivalent', led: 'A moot.' }, true],
    'research-mentor-technical-ai-safety': [{ areas: 'Evals', workLink: 'https://arxiv.org/abs/1' }, true],
    'research-mentor-ai-governance': [{ areas: 'Global AI governance', workLink: 'https://x.in/memo' }, true],
    'graphic-designer': [{ workLink: 'https://behance.net/p', tools: 'Canva' }, false],
    'video-editor': [{ workLink: 'https://vimeo.com/1', tools: 'Filmora', formats: 'Long-form video' }, false],
  };
  test('each role page', async () => {
    for (const [role, [extra, linkReq]] of Object.entries(ROLES)) {
      const page = '/hiring/' + role, a = { role, ...base, link: 'https://linkedin.com/in/p', ...extra };
      await assertSucceeds(put(vol(page, a)), role);
      for (const k of ['role', 'hours', 'city', 'background', ...Object.keys(extra)]) await assertFails(put(vol(page, without(a, k))), `${role}: no ${k}`);
      if (linkReq) await assertFails(put(vol(page, without(a, 'link'))), `${role}: no link`);
      else await assertSucceeds(put(vol(page, without(a, 'link'))), `${role}: the link is optional`);
      await assertFails(put(vol(page, { ...a, role: 'not-sure-yet' })), `${role}: not-sure-yet is the open form's`);
    }
  });
  test('the open form: any role or Not sure yet, a link, no role questions needed', async () => {
    const a = { role: 'not-sure-yet', ...base, link: 'https://linkedin.com/in/p' };
    for (const page of ['/hiring/open', '/hiring/open.html']) {
      await assertSucceeds(put(vol(page, a)), page);
      await assertSucceeds(put(vol(page, { ...a, role: 'graphic-designer' })), page + ' with a role picked');
      for (const k of ['role', 'hours', 'city', 'background', 'link']) await assertFails(put(vol(page, without(a, k))), `${page}: no ${k}`);
    }
    await assertFails(put(vol('/hiring/open', { ...a, role: 'astronaut' })), 'not a role');
    await assertFails(put(vol('/hiring/video-editor', a)), 'a role page cannot skip its questions');
    await assertFails(put(sub('volunteer', a, { ref: 'VOL-4K7Q' })), 'no page: treated as a role page');
  });
});

describe('one email pattern and one link rule (D4)', () => {
  const a = SPEC.contact.answers;
  test('email', async () => {
    for (const e of ['priya@example.com', 'p.r+forms@mail.example.co.in']) await assertSucceeds(put(make('contact', a, { email: e })), e);
    for (const e of ['priya@example', 'priya example@x.in', 'priya\t@x.in', 'a@b.c, d@e.f', 'a;b@x.in', '<a@x.in>', '@x.in', 'a@.in'])
      await assertFails(put(make('contact', a, { email: e })), JSON.stringify(e));
  });
  test('links are https, with a dot, no spaces, on every link answer', async () => {
    for (const bad of ['http://example.com', 'example.com', 'https://localhost', 'https://x.in/a b', 'javascript:alert(1)']) {
      await assertFails(put(make('contact', { ...a, link: bad })), 'contact ' + bad);
      await assertFails(put(make('advising', { ...SPEC.advising.answers, linkedin: bad })), 'advising linkedin ' + bad);
      await assertFails(put(make('advising', { ...SPEC.advising.answers, planLink: bad })), 'advising planLink ' + bad);
      await assertFails(put(make('project', { ...SPEC.project.answers, link: bad })), 'project ' + bad);
      await assertFails(put(make('org', { ...SPEC.org.answers, website: bad })), 'org ' + bad);
      await assertFails(put(make('hub-join', { ...SPEC['hub-join'].answers, link: bad })), 'hub ' + bad);
      await assertFails(put(make('volunteer', { ...SPEC.volunteer.answers, link: bad })), 'volunteer link ' + bad);
      await assertFails(put(make('volunteer', { ...SPEC.volunteer.answers, workLink: bad })), 'volunteer workLink ' + bad);
    }
  });
});

describe('hubs (D2)', () => {
  test('hub join: the hubs with a join form only', async () => {
    for (const hub of ['nita', 'delhi']) await assertSucceeds(put(make('hub-join', { ...SPEC['hub-join'].answers, hub })), hub);
    for (const hub of ['bengaluru', 'agartala', 'mumbai', '']) await assertFails(put(make('hub-join', { ...SPEC['hub-join'].answers, hub })), hub);
  });
  test('users.hub: the stored values stay valid', async () => {
    const db = env.authenticatedContext('alice', { email: 'alice@example.com', email_verified: true }).firestore();
    for (const hub of ['delhi', 'bengaluru', 'agartala', '']) {
      await env.clearFirestore();
      await assertSucceeds(setDoc(doc(db, 'users', 'alice'), { name: 'Alice', email: 'alice@example.com', hub, city: 'Agartala', createdAt: serverTimestamp(), journeyStep: 1 }), hub);
    }
    await env.clearFirestore();
    await assertFails(setDoc(doc(db, 'users', 'alice'), { name: 'Alice', hub: 'nita', createdAt: serverTimestamp(), journeyStep: 1 }));
  });
});

describe('users/{uid}: sign-up terms (H5)', () => {
  const me = () => env.authenticatedContext('alice', { email: 'alice@example.com', email_verified: false }).firestore();
  // exactly what AUTH.signUp (firebase/firebase-auth.js) writes
  const signUpDoc = (o = {}) => ({ name: 'Alice', email: 'alice@example.com', journeyStep: 1, createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
    termsAcceptedAt: serverTimestamp(), termsVersion: '2026-10-20', ...o });
  const seed = (d) => env.withSecurityRulesDisabled(async (ctx) => setDoc(doc(ctx.firestore(), 'users', 'alice'), d));

  test('sign up writes the terms with the profile; the later profile steps keep them', async () => {
    await assertSucceeds(setDoc(doc(me(), 'users', 'alice'), signUpDoc()));
    await assertSucceeds(setDoc(doc(me(), 'users', 'alice'), { name: 'Alice', email: 'alice@example.com', interests: ['technical'], city: 'Agartala', hub: 'agartala', updatedAt: serverTimestamp() }, { merge: true }));
    await assertSucceeds(setDoc(doc(me(), 'users', 'alice'), { emailOptOut: true, emailOptOutAt: serverTimestamp(), updatedAt: serverTimestamp() }, { merge: true }));
  });
  test('a profile without the terms (Google, an older account, the apply page) is still fine', async () => {
    await assertSucceeds(setDoc(doc(me(), 'users', 'alice'), without(without(signUpDoc(), 'termsAcceptedAt'), 'termsVersion')));
  });
  test('refused on create: a client time, half of the pair, a version that is not a date', async () => {
    for (const [d, why] of [
      [signUpDoc({ termsAcceptedAt: Timestamp.fromMillis(0) }), 'client time'],
      [signUpDoc({ termsAcceptedAt: 'yes' }), 'not a time'],
      [without(signUpDoc(), 'termsVersion'), 'time without version'],
      [without(signUpDoc(), 'termsAcceptedAt'), 'version without time'],
      [signUpDoc({ termsVersion: 'latest' }), 'version format'],
      [signUpDoc({ termsVersion: 202610 }), 'version type'],
    ]) {
      await env.clearFirestore();
      await assertFails(setDoc(doc(me(), 'users', 'alice'), d), why);
    }
  });
  test('never changed, added or removed later', async () => {
    const T = Timestamp.fromMillis(1760000000000);
    await seed({ name: 'Alice', email: 'alice@example.com', journeyStep: 1, createdAt: T, termsAcceptedAt: T, termsVersion: '2026-10-20' });
    await assertSucceeds(updateDoc(doc(me(), 'users', 'alice'), { city: 'Delhi', updatedAt: serverTimestamp() }), 'other fields still change');
    await assertFails(updateDoc(doc(me(), 'users', 'alice'), { termsVersion: '2027-01-01' }), 'new version');
    await assertFails(updateDoc(doc(me(), 'users', 'alice'), { termsAcceptedAt: serverTimestamp() }), 'new time');
    await assertFails(updateDoc(doc(me(), 'users', 'alice'), { termsAcceptedAt: deleteField(), termsVersion: deleteField() }), 'removed');
    await assertFails(setDoc(doc(me(), 'users', 'alice'), { name: 'Alice', email: 'alice@example.com', journeyStep: 1, createdAt: T, city: 'Delhi', updatedAt: serverTimestamp() }), 'overwritten without them');
    await env.clearFirestore();
    await seed({ name: 'Alice', email: 'alice@example.com', journeyStep: 1, createdAt: T });
    await assertFails(updateDoc(doc(me(), 'users', 'alice'), { termsAcceptedAt: serverTimestamp(), termsVersion: '2026-10-20' }), 'added after create');
  });
});

// ---------- static: the rules' lists are the pages' lists (no emulator needed for these) ----------
describe('the rules and the pages agree', () => {
  const read = (p) => readFileSync(join(ROOT, p), 'utf8');
  const list = (src, name) => {
    const m = new RegExp(`function ${name}\\(\\)\\s*\\{\\s*return \\[([^\\]]*)\\]`).exec(src);
    assert.ok(m, name + ' not found');
    return [...m[1].matchAll(/'([^']*)'/g)].map((x) => x[1]).sort();
  };
  const pyDictKeys = (src, name) => {
    const m = new RegExp(`^${name} = \\{([^}]*)\\}`, 'm').exec(src);
    assert.ok(m, name + ' not found');
    return [...m[1].matchAll(/'([\w-]+)':/g)].map((x) => x[1]).sort();
  };
  test('hub join hubs are forms.py HUBS; users hubs are auth.py HUB_NAMES and firebase-auth.js', { skip: 'stays with the website (the Python form generators are not in the app)' }, () => {
    assert.deepEqual(list(RULES, 'joinHubs'), pyDictKeys(read('src/pages/forms.py'), 'HUBS'));
    assert.deepEqual(list(RULES, 'userHubs'), pyDictKeys(read('src/pages/auth.py'), 'HUB_NAMES'));
    const fa = /const HUBS = \[([^\]]*)\]/.exec(read('firebase/firebase-auth.js'));
    assert.ok(fa, 'firebase-auth.js HUBS');
    assert.deepEqual([...fa[1].matchAll(/'([^']*)'/g)].map((x) => x[1]).sort(), list(RULES, 'userHubs'));
  });
  test('volunteer roles are hiring.py ROLES', { skip: 'stays with the website (the Python form generators are not in the app)' }, () => {
    const slugs = [...read('src/pages/hiring.py').matchAll(/dict\(slug='([a-z-]+)'/g)].map((m) => m[1]).sort();
    assert.deepEqual(list(RULES, 'volRoles'), slugs);
  });
  test('one email pattern and one link pattern in the forms, sign in and the rules', { skip: 'stays with the website (the Python form generators are not in the app)' }, () => {
    const EMAIL = String.raw`^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$`, URL = String.raw`^https:\/\/\S+\.\S+$`;
    const js = read('firebase/firebase-forms.js');
    assert.ok(js.includes(`EMAIL_RE = /${EMAIL}/`), 'firebase-forms.js EMAIL_RE');
    assert.ok(js.includes(`URL_RE = /${URL}/`), 'firebase-forms.js URL_RE');
    for (const p of ['src/pages/forms.py', 'src/pages/hiring.py', 'src/pages/auth.py']) {
      const s = read(p).replace(/\\\\/g, '\\');       // hiring.py writes its script in a normal Python string
      assert.ok(s.includes(`/${EMAIL}/`), p + ': the email pattern');
    }
    for (const p of ['src/pages/forms.py', 'src/pages/hiring.py']) assert.ok(read(p).replace(/\\\\/g, '\\').includes(`/${URL}/`), p + ': the link pattern');
    assert.ok(RULES.includes(String.raw`'^[^\\s@,;<>]+@[^\\s@,;<>]+[.][^\\s@,;<>]+$'`), 'rules emailRe');
    assert.ok(RULES.includes(String.raw`'^https://\\S+[.]\\S+$'`), 'rules urlRe');
  });
});
