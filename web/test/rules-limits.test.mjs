// npm test (no Java): the limits in firebase/firestore.rules against shared/schemas/limits.js, both ways.
//
//   rules -> limits.js   every limit the form blocks of the rules state (SUBMISSIONS, users, applications, cohorts.form)
//                        has an entry in limits.js with the same value
//   limits.js -> rules   every entry of limits.js is either checked against the rules here or listed in PAGE_ONLY
//                        (word limits, the controls, page patterns); a new entry that is neither fails the test
//
// Also the pages that draw the forms today (src/pages/forms.py, hiring.py, auth.py): their character limits, word
// limits, required answers and lists equal limits.js, so the drift between the rules and the UI shows up here too.
// The emulator test firebase/test/schemas.rules.test.mjs then proves Zod and the rules agree at the edges.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import * as L from '../../shared/schemas/limits.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const RAW = readFileSync(join(ROOT, '..', 'firebase', 'firestore.rules'), 'utf8');
// the rules without their // comments (a comment may hold brackets); a // inside a string literal stays
const RULES = RAW.split(/\r?\n/)
  .map((line) => {
    for (let i = 0, q = false; i < line.length - 1; i++) {
      if (line[i] === "'") q = !q;
      else if (!q && line[i] === '/' && line[i + 1] === '/') return line.slice(0, i);
    }
    return line;
  })
  .join(String.fromCharCode(10));
const page = (f) => readFileSync(join(ROOT, 'src', 'pages', f), 'utf8');

// ---------- reading the rules ----------

// the body of `function name(...) { ... }`, braces matched
function fn(name) {
  const at = RULES.search(new RegExp(`function ${name}\\(`));
  assert.ok(at >= 0, `rules: function ${name}() not found`);
  const open = RULES.indexOf('{', at);
  let depth = 0;
  for (let i = open; i < RULES.length; i++) {
    if (RULES[i] === '{') depth++;
    else if (RULES[i] === '}' && --depth === 0) return RULES.slice(open + 1, i);
  }
  throw new Error(`rules: function ${name}() has no end`);
}
// the text of a rules string literal ('...'), as the rules engine reads it
const unquote = (s) => s.replace(/\\\\/g, '\\');
const strings = (s) => [...s.matchAll(/'([^']*)'/g)].map((m) => unquote(m[1]));
const list = (s) => strings(s);
const one = (s, re, what) => {
  const m = s.match(re);
  assert.ok(m, `rules: ${what} not found`);
  return m;
};
const returned = (name) => unquote(one(fn(name), /return '([^']*)'/, `${name}() pattern`)[1]);
const hasOnly = (s, what) => list(one(s, /keys\(\)\.hasOnly\(\[([^\]]*)\]\)/, `${what} hasOnly`)[1]);

// answers helpers in one block of rules text -> { key: { max, required, kind } }; a key both required and optional
// (the volunteer link) is recorded as conditional
function answerCalls(s, v = 'a') {
  const out = {};
  const add = (k, spec) => {
    if (out[k] && spec.required !== undefined && out[k].required !== undefined && out[k].required !== spec.required)
      out[k] = { ...out[k], ...spec, required: false, conditional: true };
    else out[k] = { ...out[k], ...spec };
  };
  for (const m of s.matchAll(new RegExp(`\\b(reqStr|optStr|reqUrl|optUrl)\\(${v}, '(\\w+)', (\\d+)\\)`, 'g'))) {
    add(m[2], { max: +m[3], required: m[1].startsWith('req'), kind: m[1].endsWith('Url') ? 'url' : 'text' });
  }
  for (const m of s.matchAll(new RegExp(`\\boptBool\\(${v}, '(\\w+)'\\)`, 'g'))) add(m[1], { required: false, kind: 'bool' });
  for (const m of s.matchAll(new RegExp(`${v}\\.get\\('(\\w+)', false\\) == true`, 'g'))) add(m[1], { required: true, kind: 'true' });
  for (const m of s.matchAll(new RegExp(`${v}\\.get\\('(\\w+)', ''\\) in joinHubs\\(\\)`, 'g'))) add(m[1], { required: true, kind: 'hub' });
  for (const m of s.matchAll(new RegExp(`${v}\\.(\\w+)\\.matches\\('([^']*)'\\)`, 'g'))) {
    assert.equal(unquote(m[2]), L.PATTERNS.TEL, `rules: ${m[1]} pattern is PATTERNS.TEL`);
    seen.add('PATTERNS.TEL');
    add(m[1], { kind: 'tel' });
  }
  return out;
}

// ---------- reading limits.js: every leaf must be visited or page-only ----------

const seen = new Set();
const leaves = (o, p = '') =>
  Object.entries(o).flatMap(([k, v]) => (v && typeof v === 'object' && !Array.isArray(v) ? leaves(v, `${p}${k}.`) : [`${p}${k}`]));
const at = (path) => path.split('.').reduce((o, k) => (o == null ? undefined : o[k]), L);
const check = (path, rulesValue, msg = path) => {
  const v = at(path);
  assert.notEqual(v, undefined, `limits.js has no ${path} (the rules say ${JSON.stringify(rulesValue)})`);
  if (Array.isArray(v) && Array.isArray(rulesValue)) assert.deepEqual([...v].sort(), [...rulesValue].sort(), msg);
  else assert.deepEqual(v, rulesValue, msg);
  seen.add(path);
};

// limits.js entries that only the pages use (the rules count characters, not words, and draw no controls)
const PAGE_ONLY = [
  /^ANSWERS\.[\w-]+\.\w+\.(words|ui|uiMax)$/,
  /^SCHEMA_VERSION$/,
  /^PATTERNS\.(APPLY_LINK|LOOSE_EMAIL|CUSTOM_QUESTION_ID|REF_ALPHABET)$/,
  /^HAS_UPDATES$/,
  /^VOLUNTEER\.hours$/,
  /^APPLICATION\.uiMin\./,
  /^ANSWERS_MAP\.(MAX_TEXT|MAX_ITEMS|MAX_ITEM|MAX_TOTAL)$/, // MAX_TOTAL: validateAnswers and the Zod schema (v2.10 Y13) // checked by validateAnswers; the rules comment is checked below
  /^PUBLISHED_FORM\.(questionTypes|defaultMax\.\w+|defaultWords)$/,
  /^PASSWORD\./,
];

// ---------- submissions ----------

test('submissions: types, prefixes, patterns and hubs equal limits.js', () => {
  check('SUBMISSION_TYPES', list(fn('subTypes')));
  const prefixes = Object.fromEntries([...fn('subPrefix').matchAll(/'([\w-]+)': '([A-Z]+)'/g)].map((m) => [m[1], m[2]]));
  for (const t of Object.keys(prefixes)) check(`PREFIX.${t}`, prefixes[t]);
  assert.deepEqual(Object.keys(L.PREFIX).sort(), Object.keys(prefixes).sort(), 'PREFIX has exactly the rules types');
  check('PATTERNS.EMAIL', returned('emailRe'));
  check('PATTERNS.EMAIL_CHARS', returned('emailCharsRe')); // v2.10 Y13 (red team B1)
  assert.match(fn('subCreateOk'), /d\.email\.matches\(emailCharsRe\(\)\)/, 'subCreateOk applies emailCharsRe()');
  check('PATTERNS.HTTPS_URL', returned('urlRe'));
  check('JOIN_HUBS', list(fn('joinHubs')));
});

test('submissions: the envelope (subCreateOk) equals limits.js', () => {
  const s = fn('subCreateOk');
  check('PATTERNS.SUBMISSION_ID', unquote(one(s, /id\.matches\('([^']*)'\)/, 'id pattern')[1]));
  check('SUBMISSION.keys', hasOnly(s, 'subCreateOk'));
  check('SUBMISSION.required', list(one(s, /keys\(\)\.hasAll\(\[([^\]]*)\]\)/, 'hasAll')[1]));
  check('SUBMISSION.status', one(s, /d\.status == '(\w+)'/, 'status')[1]);
  check('SUBMISSION.name.min', +one(s, /d\.name\.size\(\) >= (\d+)/, 'name min')[1]);
  check('SUBMISSION.name.max', +one(s, /d\.name\.size\(\) <= (\d+)/, 'name max')[1]);
  check('SUBMISSION.email.max', +one(s, /d\.email\.size\(\) <= (\d+)/, 'email max')[1]);
  check('SUBMISSION.page.max', +one(s, /optStr\(d, 'page', (\d+)\)/, 'page max')[1]);
  check('SUBMISSION.consentKeys', list(one(s, /consents\.keys\(\)\.hasOnly\(\[([^\]]*)\]\)/, 'consents')[1]));
  check('PATTERNS.REF_TAIL', unquote(one(s, /subPrefix\(d\.type\) \+ '([^']*)'/, 'ref tail')[1]));
  const upd = one(RULES, /match \/submissions\/\{id\} \{[\s\S]*?status in \[([^\]]*)\]/, 'staff statuses')[1];
  check('SUBMISSION.staffStatuses', list(upd));
});

test('submissions: every type has exactly the answers, limits and required set of limits.js', () => {
  const body = fn('subAnswersOk');
  const branches = Object.fromEntries(
    body
      .split(/\|\|\s*\(t == |\(t == /)
      .slice(1)
      .map((b) => [one(b, /^'([\w-]+)'/, 'branch type')[1], b]),
  );
  const volunteer = fn('volunteerOk');
  for (const type of L.SUBMISSION_TYPES) {
    assert.ok(branches[type], `rules: subAnswersOk has no branch for ${type}`);
    const text = type === 'volunteer' ? volunteer : branches[type];
    const keys = hasOnly(text, type);
    const calls = answerCalls(text);
    assert.deepEqual(Object.keys(L.ANSWERS[type]).sort(), [...keys].sort(), `${type}: answer keys (rules hasOnly)`);
    assert.deepEqual(Object.keys(calls).sort(), [...keys].sort(), `${type}: every allowed key has a check in the rules`);
    for (const k of keys) {
      const r = calls[k];
      if (r.max !== undefined) check(`ANSWERS.${type}.${k}.max`, r.max, `${type}.${k} max`);
      check(`ANSWERS.${type}.${k}.required`, r.required, `${type}.${k} required`);
      check(`ANSWERS.${type}.${k}.kind`, r.kind, `${type}.${k} kind`);
    }
  }
});

test('volunteer: roles, the open form, the link rule and each role page required answers equal limits.js', () => {
  check('VOLUNTEER.roles', list(fn('volRoles')));
  const v = fn('volunteerOk');
  check('PATTERNS.HIRING_OPEN_PAGE', unquote(one(v, /page\.matches\('([^']*)'\)/, 'open page')[1]));
  check('VOLUNTEER.openRole', one(v, /open && r == '([\w-]+)'/, 'open role')[1]);
  check('VOLUNTEER.linkOptional', list(one(v, /!\(r in \[([^\]]*)\]\)\) \? reqUrl\(a, 'link'/, 'link rule')[1]));
  const roleOk = fn('volRoleOk');
  const required = {};
  for (const part of roleOk.split(/\|\|/)) {
    const m = part.match(/r in \[([^\]]*)\]/) || part.match(/r == ('[\w-]+')/);
    assert.ok(m, `volRoleOk branch: ${part.trim().slice(0, 60)}`);
    const calls = answerCalls(part);
    for (const [k, c] of Object.entries(calls)) {
      assert.equal(c.required, true, `volRoleOk ${k} is required`);
      assert.equal(c.max, L.ANSWERS.volunteer[k].max, `volRoleOk ${k} max`);
      assert.equal(c.kind, L.ANSWERS.volunteer[k].kind, `volRoleOk ${k} kind`);
    }
    for (const r of list(m[1])) required[r] = Object.keys(calls);
  }
  for (const r of Object.keys(required)) check(`VOLUNTEER.roleRequired.${r}`, required[r]);
  assert.deepEqual(Object.keys(L.VOLUNTEER.roleRequired).sort(), Object.keys(required).sort(), 'roleRequired has exactly the rules roles');
});

// ---------- applications and the published form ----------

test('applications: appShapeOk, answersOk and the create rule equal limits.js', () => {
  const s = fn('appShapeOk');
  check('APPLICATION.keys', hasOnly(s, 'appShapeOk'));
  const strs = Object.fromEntries([...s.matchAll(/optStr\(d, '(\w+)', (\d+)\)/g)].map((m) => [m[1], +m[2]]));
  for (const [k, max] of Object.entries(strs)) check(`APPLICATION.strings.${k}`, max);
  assert.deepEqual(Object.keys(L.APPLICATION.strings).sort(), Object.keys(strs).sort(), 'APPLICATION.strings: the same keys');
  check(
    'APPLICATION.bools',
    [...s.matchAll(/optBool\(d, '(\w+)'\)/g)].map((m) => m[1]),
  );
  check('APPLICATION.cohortId.min', +one(s, /d\.cohortId\.size\(\) > (\d+)/, 'cohortId min')[1] + 1);
  check('APPLICATION.cohortId.max', +one(s, /d\.cohortId\.size\(\) <= (\d+)/, 'cohortId max')[1]);
  check('APPLICATION.formVersion.min', +one(s, /d\.formVersion >= (\d+)/, 'formVersion')[1]);

  const create = one(RULES, /match \/applications\/\{appId\} \{([\s\S]*?)allow update/, 'applications create')[1];
  check('PATTERNS.APPLICATION_ID', unquote(one(create, /appId\.matches\('([^']*)'\)/, 'app id')[1]));
  check('APPLICATION.status', one(create, /data\.status == '(\w+)'/, 'status')[1]);
  const req = new Set(['cohortId', 'submittedAt']); // cohortId: appShapeOk 'is string'; submittedAt == request.time
  for (const m of create.matchAll(/request\.resource\.data\.(\w+) == (true|request\.auth\.(uid|token\.email)|'\w+'|request\.time)/g)) {
    if (!/\|\|/.test(create.slice(Math.max(0, m.index - 60), m.index))) req.add(m[1]);
  }
  check('APPLICATION.requiredOnCreate', [...req]);
  check('APPLICATION.defaultSlug', one(fn('applyingSlug'), /raw == '' \? '(\w+)'/, 'default slug')[1]);
  // v2.10 Y13 (red team B4): applyingAs is one of the roles, and appShapeOk checks it
  check('APPLICATION.applyingAs', list(fn('applyingRoles')));
  assert.match(s, /d\.get\('applyingAs', ''\) in applyingRoles\(\)/, 'appShapeOk applies applyingRoles()');

  check('ANSWERS_MAP.maxKeys', +one(fn('answersOk'), /a\.size\(\) <= (\d+)/, 'answers size')[1]);
  const ids = list(fn('answerIds'));
  const re = new RegExp(L.PATTERNS.ANSWER_ID);
  const candidates = [...Array(101).keys()].flatMap((i) => [`q${i}`, `q0${i}`, `Q${i}`]);
  assert.deepEqual(candidates.filter((k) => re.test(k)).sort(), [...ids].sort(), 'PATTERNS.ANSWER_ID matches exactly answerIds()');
  seen.add('PATTERNS.ANSWER_ID');
  // the per-value limits the rules cannot afford are stated in their comment and enforced by validateAnswers
  const { MAX_TEXT, MAX_ITEMS, MAX_ITEM } = L.ANSWERS_MAP;
  assert.match(RAW, new RegExp(`string <= ${MAX_TEXT}, list <= ${MAX_ITEMS} of <= ${MAX_ITEM}`), 'rules comment states the answers limits');
});

test('published form: formOk equals limits.js', () => {
  const s = fn('formOk');
  check('PUBLISHED_FORM.keys', hasOnly(s, 'formOk'));
  check('PUBLISHED_FORM.version.min', +one(s, /f\.version >= (\d+)/, 'version')[1]);
  check('PUBLISHED_FORM.maxSections', +one(s, /f\.sections\.size\(\) <= (\d+)/, 'sections')[1]);
  check('PUBLISHED_FORM.maxQuestions', +one(s, /f\.questions\.size\(\) <= (\d+)/, 'questions')[1]);
});

// ---------- users ----------

test('users: userShapeOk, termsOk and the create and update rules equal limits.js', () => {
  const s = fn('userShapeOk');
  check('USER.keys', hasOnly(s, 'userShapeOk'));
  check('USER.name.max', +one(s, /optStr\(d, 'name', (\d+)\)/, 'name')[1]);
  check('USER.email.max', +one(s, /optStr\(d, 'email', (\d+)\)/, 'email')[1]);
  check('USER.interests.max', +one(s, /d\.interests\.size\(\) <= (\d+)/, 'interests size')[1]);
  check('USER.interests.values', list(one(s, /interests\.toSet\(\)\.hasOnly\(\[([^\]]*)\]\)/, 'interests')[1]));
  check('USER.city.min', +one(s, /d\.city\.size\(\) >= (\d+)/, 'city min')[1]);
  check('USER.city.max', +one(s, /d\.city\.size\(\) <= (\d+)/, 'city max')[1]);
  check('USER.hubs', list(fn('userHubs')));
  check('USER.journeyStep.min', +one(s, /d\.journeyStep >= (\d+)/, 'journeyStep min')[1]);
  check('USER.journeyStep.max', +one(s, /d\.journeyStep <= (\d+)/, 'journeyStep max')[1]);
  check('USER.applicationIds.max', +one(s, /d\.applicationIds\.size\(\) <= (\d+)/, 'applicationIds')[1]);
  check('PATTERNS.TERMS_VERSION', unquote(one(fn('termsOk'), /termsVersion\.matches\('([^']*)'\)/, 'terms version')[1]));
  const users = one(RULES, /match \/users\/\{uid\} \{([\s\S]*?)allow delete/, 'users rules')[1];
  check('USER.journeyStep.onCreate', +one(users, /data\.journeyStep == (\d+)/, 'journeyStep on create')[1]);
  check('USER.frozen', list(one(users, /!changed\(\)\.hasAny\(\[([^\]]*)\]\)/, 'frozen fields')[1]));
  check('USER.serverOnly', list(one(fn('remindersUserCreateOk'), /hasAny\(\[([^\]]*)\]\)/, 'server-only fields')[1]));
  // v2.9 the started marker
  const a = fn('applyStartedShapeOk');
  check('USER.applyStarted.keys', list(one(a, /applyStarted\.keys\(\)\.hasOnly\(\[([^\]]*)\]\)/, 'marker keys')[1]));
  check('USER.applyStarted.cohort', unquote(one(a, /cohort\.matches\('([^']*)'\)/, 'marker cohort')[1]));
  check('USER.applyStarted.step.min', +one(a, /step >= (\d+)/, 'marker step min')[1]);
  check('USER.applyStarted.step.max', +one(a, /step <= (\d+)/, 'marker step max')[1]);
});

// ---------- the other way: nothing in limits.js goes unchecked ----------

test('limits.js -> rules: every entry is checked against the rules or listed as page-only', () => {
  const all = leaves(L);
  const unchecked = all.filter((p) => !seen.has(p) && !PAGE_ONLY.some((r) => r.test(p)));
  assert.deepEqual(unchecked, [], `limits.js entries with no rules counterpart and not page-only: ${unchecked.join(', ')}`);
  const stalePageOnly = PAGE_ONLY.filter((r) => !all.some((p) => r.test(p)));
  assert.deepEqual(stalePageOnly, [], 'every PAGE_ONLY pattern still names an entry');
});

// ---------- the pages that draw the forms today ----------

// forms.py FORMS: per form, the answers it marks required and its word limits
function formsPy() {
  const src = page('forms.py');
  const start = src.indexOf('FORMS = {');
  const end = src.indexOf('\n}\n', start);
  const block = src.slice(start, end);
  const heads = [...block.matchAll(/\n {4}'([\w-]+)': F\(/g)];
  return Object.fromEntries(
    heads.map((h, i) => {
      const body = block.slice(h.index, heads[i + 1]?.index ?? block.length);
      const fields = [...body.matchAll(/F\(kind='(\w+)', id='[\w-]+', key='(\w+)'([^\n]*)/g)].map((m) => ({
        kind: m[1],
        key: m[2],
        rest: m[3],
      }));
      return [h[1], fields];
    }),
  );
}

test('forms.py: LIMITS, word limits, required answers and hubs equal limits.js', { skip: 'stays with the website (public pages and generators are not in the app)' }, () => {
  const src = page('forms.py');
  const lim = JSON.parse(one(src, /\nLIMITS = (\{[\s\S]*?\})\n/, 'forms.py LIMITS')[1].replace(/'/g, '"'));
  const forms = formsPy();
  for (const [type, fields] of Object.entries(forms)) {
    const spec = L.ANSWERS[type];
    assert.ok(spec, `forms.py form ${type} is a limits.js type`);
    const answers = fields.filter((f) => !['name', 'email', 'privacy', 'updates'].includes(f.key));
    const keys = answers.map((f) => f.key).concat(type === 'hub-join' ? ['hub'] : []);
    assert.deepEqual(keys.sort(), Object.keys(spec).sort(), `${type}: the page asks every answer the rules allow`);
    for (const f of answers) {
      const s = spec[f.key];
      assert.equal(/required=True/.test(f.rest), s.required, `${type}.${f.key}: required on the page = in the rules`);
      const w = f.rest.match(/words=(\d+)/);
      assert.equal(w ? +w[1] : undefined, s.words, `${type}.${f.key}: word limit`);
      if (s.max) assert.equal(lim[f.key], s.max, `${type}.${f.key}: forms.py LIMITS`);
    }
    assert.equal(
      fields.some((f) => f.key === 'updates'),
      L.HAS_UPDATES.includes(type),
      `${type}: the news box`,
    );
  }
  assert.equal(lim.hub, L.ANSWERS['hub-join'].hub.uiMax, 'hub: forms.py LIMITS');
  const hubs = Object.keys(JSON.parse(one(src, /\nHUBS = (\{[^}]*\})/, 'forms.py HUBS')[1].replace(/'/g, '"')));
  assert.deepEqual(hubs.sort(), [...L.JOIN_HUBS].sort(), 'forms.py HUBS');
  const prefixes = Object.fromEntries(
    Object.entries(forms).map(([t]) => [t, one(src, new RegExp(`'${t}': F\\(\\s*prefix='(\\w+)'`), `${t} prefix`)[1]]),
  );
  for (const [t, p] of Object.entries(prefixes)) assert.equal(p, L.PREFIX[t], `${t}: prefix`);
});

test('hiring.py: LIMIT, roles, word limits, required role answers and hours equal limits.js', { skip: 'stays with the website (public pages and generators are not in the app)' }, () => {
  const src = page('hiring.py');
  const lim = JSON.parse(one(src, /const LIMIT = (\{[^}]*\})/, 'hiring.py LIMIT')[1].replace(/(\w+):/g, '"$1":'));
  const v = L.ANSWERS.volunteer;
  assert.deepEqual(Object.keys(lim).sort(), Object.keys(v).sort(), 'hiring.py LIMIT keys');
  for (const [k, max] of Object.entries(lim)) assert.equal(max, v[k].max, `volunteer.${k}: hiring.py LIMIT`);
  const roles = [...src.matchAll(/ dict\(slug='([\w-]+)'/g)].map((m) => m[1]);
  assert.deepEqual(roles, L.VOLUNTEER.roles, 'hiring.py ROLES');
  const blocks = src.split(/ dict\(slug='/).slice(1);
  for (const b of blocks) {
    const slug = b.slice(0, b.indexOf("'"));
    const qs = [...b.matchAll(/dict\(kind='(\w+)', name='\w+', key='(\w+)'([^\n]*)/g)].map((m) => ({ kind: m[1], key: m[2], rest: m[3] }));
    const req = qs.filter((q) => q.kind === 'check' || /required=True/.test(q.rest)).map((q) => q.key);
    assert.deepEqual(req.sort(), [...L.VOLUNTEER.roleRequired[slug]].sort(), `${slug}: required role answers`);
    for (const q of qs) {
      const w = q.rest.match(/words=(\d+)/);
      if (w) assert.equal(+w[1], v[q.key].words, `${slug}.${q.key}: word limit`);
    }
    const link = one(b, /link=\('[^']*', '[^']*', (True|False)\)/, `${slug} link`)[1] === 'True';
    assert.equal(link, !L.VOLUNTEER.linkOptional.includes(slug), `${slug}: profile link required`);
  }
  for (const [name, key, words] of [
    ['bg', 'background', 80],
    ['ais', 'aiSafety', 120],
  ]) {
    assert.match(src, new RegExp(`field\\('${name}', '${key}', [^\\n]*?, ${words}\\)`), `hiring.py ${key} word limit`);
    assert.equal(v[key].words, words, `volunteer.${key}: word limit`);
  }
  const hours = list(one(src, /def hours_group[\s\S]*?enumerate\(\[([^\]]*)\]\)/, 'hours')[1]);
  assert.deepEqual(hours, L.VOLUNTEER.hours, 'hiring.py hours');
  assert.match(src, new RegExp(`'${L.VOLUNTEER.openRole}'`), 'the open form offers the open role');
});

test('auth.py: interests, hubs, password length and common passwords equal limits.js', { skip: 'stays with the website (public pages and generators are not in the app)' }, () => {
  const src = page('auth.py');
  const interests = [...one(src, /\nINTERESTS = \[([\s\S]*?)\]\n/, 'INTERESTS')[1].matchAll(/\('(\w+)', I_/g)].map((m) => m[1]);
  assert.deepEqual(interests.sort(), [...L.USER.interests.values].sort(), 'auth.py INTERESTS');
  const hubs = [...one(src, /\nHUB_NAMES = \{([^}]*)\}/, 'HUB_NAMES')[1].matchAll(/'(\w+)':/g)].map((m) => m[1]);
  assert.deepEqual(hubs.sort(), [...L.USER.hubs].sort(), 'auth.py HUB_NAMES');
  const common = list(one(src, /const COMMON = \[([^\]]*)\]/, 'COMMON')[1]);
  assert.deepEqual(common, L.PASSWORD.common, 'auth.py COMMON');
  assert.match(src, new RegExp(`pw\\.length >= ${L.PASSWORD.min} && pw\\.length <= ${L.PASSWORD.max}`), 'auth.py password length');
  assert.match(src, new RegExp(`x\\.length >= ${L.PASSWORD.nameParts}\\)`), 'auth.py name parts');
  assert.match(src, new RegExp(`city\\.length < ${L.USER.city.min} \\|\\| city\\.length > ${L.USER.city.max}`), 'auth.py city length');
});
