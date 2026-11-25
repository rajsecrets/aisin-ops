// npm test   What the instant emails say (src/instant.js), offline. Queueing once and the caps are in
// instant.emulator.test.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import { applicationMails, submissionMails, firstName, nameComma, safeText, defang, refFor, TYPES, capAddress, addrKey, capCheck, validEmail, replyAddress, queueMails } from '../src/instant.js';
import { OWNER_EMAIL, CONFIRM_PER_TYPE_DAY, TEAM_PER_TYPE_DAY, CONFIRM_PER_ADDRESS_DAY, APP_CONFIRM_PER_PERSON_DAY, APP_CONFIRM_PER_COHORT_DAY, APP_TEAM_PER_DAY } from '../src/config.js';
import { bundledTemplate, renderMail, recipients, validEmail as mailerValidEmail } from '../src/mailer.js';
import { createRequire } from 'node:module';

const NOW = new Date('2026-10-20T05:12:00Z');   // 10:42 IST
const STUCK = 'I have an offer for a software role and a place on a research fellowship shortlist. I cannot tell which builds more towards interpretability work.';
const sub = (o = {}) => ({ type: 'advising', status: 'new', name: 'Priya Raghavan', email: 'priya.raghavan@example.com', ref: 'ADV-4K7Q',
  answers: { basedIn: 'Pune, India', stage: 'Early career', side: 'Technical', linkedin: 'https://linkedin.com/in/priya',
    stuck: STUCK, done: 'A long private answer that never reaches the team inbox.' }, createdAt: NOW, ...o });

test('a submission: confirmation to the person, a short notice to the team', () => {
  const [c, t] = submissionMails('s1', sub(), NOW);
  assert.equal(c.id, 'sub-s1-received');
  assert.equal(c.doc.to, 'priya.raghavan@example.com');
  assert.equal(c.doc.template.name, 'form-received-advising');
  // v2.10 Y1 (red team B2): nothing typed is echoed but a safe first name; the track comes from the fixed list
  assert.deepEqual(c.doc.template.data, { first_name: 'Priya', name_comma: ', Priya', type_label: 'advising request', ref: 'ADV-4K7Q', track: 'Technical AI safety', any_sent: true });
  assert.equal(t.id, 'sub-s1-team');
  assert.equal(t.doc.to, OWNER_EMAIL);
  assert.equal(t.doc.replyTo, 'priya.raghavan@example.com');
  const d = t.doc.template.data;
  assert.equal(d.headline, 'New advising request.');
  assert.equal(d.received_at, '20 October, 10:42 IST');
  assert.deepEqual(d.facts.map((f) => [f.label, f.value]), [['Email', 'priya.raghavan@example.com'], ['Based in', 'Pune, India'],
    ['Stage', 'Early career'], ['Side', 'Technical'], ['Reference', 'ADV-4K7Q']]);
  assert.equal(d.action_url, 'https://app.aisafetyindia.org/admin-v2/inbox#f/advising');
});

test('privacy: the team notice has one excerpt of at most 200 characters, never the other answers', () => {
  const long = 'word '.repeat(100);
  const [c, t] = submissionMails('s1', sub({ answers: { ...sub().answers, stuck: long } }), NOW);
  assert.ok(t.doc.template.data.excerpt.length <= 200);
  assert.ok(t.doc.template.data.excerpt.endsWith('...'));
  const team = JSON.stringify(t), all = JSON.stringify([c, t]);
  assert.ok(!team.includes('A long private answer'));
  assert.ok(!JSON.stringify(c).includes('A long private answer'), 'v2.10: the confirmation echoes nothing typed');
  assert.ok(!all.includes('linkedin.com/in/priya'));
});

test('every form type has a template and its own reference prefix', () => {
  for (const [type, T] of Object.entries(TYPES)) {
    const [c] = submissionMails('x', sub({ type, ref: undefined }), NOW);
    assert.equal(c.doc.template.name, `form-received-${type}`);
    assert.match(c.doc.template.data.ref, new RegExp(`^${T.prefix}-[A-Z0-9]{4}$`));
  }
  assert.deepEqual(submissionMails('x', sub({ type: 'spam' }), NOW), []);
  assert.equal(refFor('ADV', 'abc'), refFor('ADV', 'abc'));
});

test('a bad address: no confirmation, the team still hears', () => {
  const m = submissionMails('s1', sub({ email: 'not an email' }), NOW);
  assert.deepEqual(m.map((x) => x.kind), ['team']);
  assert.equal(m[0].doc.replyTo, undefined);
});

test('links and markup in public text are not echoed', () => {
  assert.equal(firstName('http://evil.example'), 'there');
  assert.equal(firstName('win-prize.com'), 'there');
  assert.equal(firstName('Asha Rao'), 'Asha');
  assert.ok(!firstName('<b>Asha</b>').includes('<'));
  assert.equal(safeText('see https://evil.example/x now', 200), 'see [link] now');
});

test('an application: the received template and a team notice', () => {
  const a = { name: 'Asha Rao', email: 'asha@example.com', cohortId: 'cohort-2', trackInterest: 'Technical AI Safety', careerStage: 'Student',
    location: 'Delhi', applyingAs: 'Participant', whyNow: 'Because now.', priorWork: 'secret prior work', submittedAt: NOW };
  const [c, t] = applicationMails('cohort-2_u1_participant', a, { name: 'Cohort 2', closesAt: new Date('2026-10-31T18:29:59Z') }, NOW);
  assert.equal(c.id, 'app-cohort-2_u1_participant-received');
  assert.deepEqual(c.doc.template, { name: 'received', data: { first_name: 'Asha', name_comma: ', Asha', track: 'Technical AI Safety', cohort: 'Cohort 2',
    decision_date: 'Saturday 14 November', action_url: 'https://app.aisafetyindia.org/account' } });
  assert.equal(t.doc.template.name, 'form-new');
  assert.equal(t.doc.template.data.excerpt, 'Because now.');
  assert.ok(!JSON.stringify(t).includes('secret prior work'));
});

test('advising v2 (v2.10): the letter echoes only the track from the fixed list, never background or help', () => {
  const long = 'word '.repeat(120).trim();
  const [c, t] = submissionMails('s9', sub({ answers: { side: 'Governance', done: long, stuck: 'Short.' } }), NOW);
  const d = c.doc.template.data;
  assert.equal(d.track, 'AI governance');
  assert.equal(d.background, undefined);
  assert.equal(d.help, undefined);
  assert.equal(d.any_sent, true);
  assert.ok(!JSON.stringify(t.doc).includes(long.slice(0, 60)));
  const [c2] = submissionMails('s10', sub({ answers: {} }), NOW);
  assert.equal(c2.doc.template.data.any_sent, false);
  const [c3] = submissionMails('s12', sub({ answers: { side: 'Claim at evil.example' } }), NOW);
  assert.equal(c3.doc.template.data.track, '', 'a side not on the list is not echoed');
  const [v] = submissionMails('s11', sub({ type: 'volunteer', ref: 'VOL-AB12', answers: { role: 'Events' } }), NOW);
  assert.equal(v.doc.template.data.any_sent, undefined);
});

test('the forms that replaced Airtable: contact, hub join (with the hub by name), session docs, university groups', () => {
  const [c, t] = submissionMails('h1', sub({ type: 'hub-join', ref: 'HUB-7Q2K', answers: { hub: 'nita', affiliation: 'NIT Agartala', stage: 'Undergraduate', looking: 'Just exploring', why: 'Curious about alignment.' } }), NOW);
  assert.equal(c.doc.template.name, 'form-received-hub-join');
  assert.equal(c.doc.template.data.hub_name, 'AI Safety NITA');
  assert.equal(c.doc.template.data.ref, 'HUB-7Q2K');
  assert.equal(t.doc.template.data.headline, 'New hub join request.');
  assert.ok(t.doc.template.data.facts.some((f) => f.label === 'Hub' && f.value === 'nita'));
  const [, ct] = submissionMails('c1', sub({ type: 'contact', ref: 'CON-4K7Q', answers: { role: 'Engineer', topic: 'Just stay in touch', message: 'Hello there.' } }), NOW);
  assert.equal(ct.doc.template.data.excerpt, 'Hello there.');
  assert.equal(ct.doc.template.data.action_url, 'https://app.aisafetyindia.org/admin-v2/inbox#f/contact');
  for (const type of ['group-docs', 'uni-group']) assert.equal(submissionMails('x', sub({ type, ref: undefined }), NOW)[0].doc.template.name, `form-received-${type}`);
});

// ---------- F3: the per-address cap key is one mailbox, however the address is written ----------

test('the cap key: lower case, +tags dropped everywhere, Gmail dots dropped, googlemail is gmail', () => {
  const same = ['victim@gmail.com', 'Victim@Gmail.com', ' victim@gmail.com ', 'victim+1@gmail.com', 'v.ictim@gmail.com', 'v.i.c.t.i.m+news@GMAIL.COM',
    'victim@googlemail.com', 'vic.tim+x@googlemail.com', 'victim@gmail.com.'];
  for (const a of same) {
    assert.equal(capAddress(a), 'victim@gmail.com', a);
    assert.equal(addrKey(a), addrKey('victim@gmail.com'), a);
  }
  assert.equal(capAddress('Priya+forms@Example.org'), 'priya@example.org', '+tag dropped for every domain');
  assert.equal(capAddress('p.raghavan@example.org'), 'p.raghavan@example.org', 'dots kept outside Gmail');
  assert.notEqual(addrKey('p.raghavan@example.org'), addrKey('praghavan@example.org'));
  assert.notEqual(addrKey('victim@gmail.com'), addrKey('victim2@gmail.com'));
  assert.equal(capAddress('+only@example.org'), '+only@example.org', 'a local part that is only a tag is left alone');
  assert.match(addrKey('victim+1@gmail.com'), /^[0-9a-f]{16}$/);
});

test('the cap key changes only the key: the confirmation still goes to the address as typed', () => {
  const [c] = submissionMails('v1', sub({ email: 'V.ictim+1@GoogleMail.com' }), NOW);
  assert.equal(c.kind, 'confirmation');
  assert.equal(c.addr, 'V.ictim+1@GoogleMail.com');
  assert.equal(c.doc.to, 'V.ictim+1@GoogleMail.com');
});

// ---------- v2.10: the red team proofs, now refused ----------

// B2 / A2: fns/attack.mjs "B-phish" and rt4 emu-abuse.mjs E: scam text in the name and the message
test('B2 A2: a confirmation never carries the scam text, only "there" and the reference', () => {
  const PHISH = 'Your account is locked. Restore it at paypa1-secure.click/login within 24 hours. Call +91 90000 00000.';
  for (const type of Object.keys(TYPES)) {
    const answers = Object.fromEntries(TYPES[type].facts.map(([, k]) => [k, PHISH]).concat([[TYPES[type].excerpt[1], PHISH], ['side', PHISH], ['hub', 'nita']]));
    const [c] = submissionMails('p1', sub({ type, ref: undefined, name: 'Refund-desk-at-paypa1-help.click team', answers }), NOW);
    const body = JSON.stringify(c.doc);
    assert.ok(!/paypa1|90000|locked/.test(body), `${type}: ${body}`);
    assert.equal(c.doc.template.data.first_name, 'there', type);
    assert.equal(c.doc.template.data.summary, undefined, type);
  }
});
test('B2: a safe first name is letters with at most two hyphens or apostrophes, 40 characters at most', () => {
  for (const [n, want] of [['Asha Rao', 'Asha'], ["O'Brien", "O'Brien"], ['Mary-Jane Watson', 'Mary-Jane'], ['\u092a\u094d\u0930\u093f\u092f\u093e', '\u092a\u094d\u0930\u093f\u092f\u093e'],
    ['Refund-desk-at-paypa1-help.click', 'there'], ['win-prize.com', 'there'], ['Aditya: urgent wire', 'there'], ['a-b-c-d', 'there'],
    ['Visit evil.xyz', 'Visit'], ['x'.repeat(41), 'there'], ['Bob2', 'there'], ['<b>Asha</b>', 'there'], ['Asha\u200b', 'Asha']]) assert.equal(firstName(n), want, n);
});
test('B2: safeText removes bare domains, short links and phone numbers too', () => {
  assert.equal(safeText('Claim at aisafetyindia-grants.in/claim or call +91 90000 00000.', 200), 'Claim at [link] or call [number].');
  assert.equal(safeText('bit.ly/3xYz and docs-google.com/drive', 200), '[link] and [link]');
});
// A11: the team notice keeps the words but no live link, and the subject is the form type only (form-new.html <title>)
test('A11: the team notice is defused, its name too; nothing is clickable', () => {
  const [, t] = submissionMails('a11', sub({ type: 'contact', ref: 'CON-4K7Q', name: 'AISIN Grants Desk at grants-desk.click',
    answers: { role: 'x', topic: 'y', message: 'portfolio at https://docs-google.com.example/x and paypa1-secure.click/login' } }), NOW);
  const d = t.doc.template.data;
  assert.equal(d.excerpt, 'portfolio at hxxps://docs-google[.]com[.]example/x and paypa1-secure[.]click/login');
  assert.equal(d.name, 'AISIN Grants Desk at grants-desk[.]click');
  assert.equal(defang('see www.evil.example', 100), 'see www[.]evil[.]example');
  assert.equal(defang('4.5 out of 5. Fine.', 100), '4.5 out of 5. Fine.', 'numbers and sentences stay readable');
});
test('A11: the team notice subject is the form type only, never the typed name', async () => {
  const { readFileSync } = await import('node:fs');
  const subjects = JSON.parse(readFileSync(new URL('../templates/subjects.json', import.meta.url), 'utf8'));
  assert.equal(subjects['form-new'], 'New {{type_label}}');
});
// B1: fns/attack.mjs "F3" and fns/addr.mjs: every written form of victim@example.com is one cap key
test('B1: comments, quotes, soft hyphens, zero widths and a Unicode domain all make the same cap key', () => {
  const same = ['victim(3)@example.com', '(x)victim@example.com', 'victim@(c)example.com', 'victim@example.com(z)', '"victim"@example.com',
    'victim@ex\u00adample.com', 'vic\u200btim@example.com', 'victim@EXAMPLE.com', 'victim((a)b)@example.com', 'victim@\uff45xample.com'];
  for (const a of same) assert.equal(capAddress(a), 'victim@example.com', a);
  assert.equal(capAddress('v@B\u00dcCHER.de'), 'v@xn--bcher-kva.de', 'the domain to punycode');
  for (const a of same.slice(0, 7)) assert.equal(validEmail(a), false, `refused outright: ${a}`);
  assert.equal(validEmail('victim@example.com'), true);
  assert.equal(validEmail("o'brien+x@example.co.in"), true);
});
// B4 B5 A3 A5: the caps, per form type and per person
test('B5 A5: each form type has its own confirmation and team notice budget; applications have their own', () => {
  const full = { byType: { contact: { confirmations: CONFIRM_PER_TYPE_DAY, team: TEAM_PER_TYPE_DAY } } };
  assert.match(capCheck({ kind: 'team', lane: 'contact' }, full)[0], new RegExp(`team notice cap of ${TEAM_PER_TYPE_DAY} for contact`));
  assert.match(capCheck({ kind: 'confirmation', lane: 'contact', addr: 'a@b.co' }, full)[0], new RegExp(`confirmation cap of ${CONFIRM_PER_TYPE_DAY} for contact`));
  assert.equal(capCheck({ kind: 'team', lane: 'advising' }, full)[0], null, 'another form type still has its budget');
  assert.equal(capCheck({ kind: 'team', lane: 'application' }, full)[0], null, 'applications still have theirs');
  assert.equal(capCheck({ kind: 'confirmation', lane: 'application', uid: 'u1', cohort: 'c1' }, full)[0], null);
});
test('B4 A3: at most 3 application confirmations a day to one person, at most 2 for one cohort', () => {
  const q = { byUid: {}, byCohort: {} };
  const add = (u) => { for (const f of ['byUid', 'byCohort']) for (const [k, n] of Object.entries(u[f])) q[f][k] = (q[f][k] || 0) + n; };
  const m = (cohort, uid = 'alice') => ({ kind: 'confirmation', lane: 'application', uid, cohort });
  for (let i = 0; i < APP_CONFIRM_PER_COHORT_DAY; i++) { const [r, u] = capCheck(m('c1'), q); assert.equal(r, null); add(u); }
  assert.match(capCheck(m('c1'), q)[0], /for one cohort/, 'a third role in one cohort is refused');
  for (let i = APP_CONFIRM_PER_COHORT_DAY; i < APP_CONFIRM_PER_PERSON_DAY; i++) { const [r, u] = capCheck(m(`c${i}`), q); assert.equal(r, null); add(u); }
  assert.match(capCheck(m('c9'), q)[0], /more than 3 application confirmations to one person/);
  assert.equal(capCheck(m('c1', 'bob'), q)[0], null, 'another person is not affected');
});
test('B4: an application confirmation echoes the track only from the form list', () => {
  const a = { name: 'Win-prize.com', email: 'a@example.com', cohortId: 'c2', trackInterest: 'Claim at evil.example', userId: 'u1', submittedAt: NOW };
  const [c] = applicationMails('c2_u1_participant', a, {}, NOW);
  assert.equal(c.doc.template.data.track, 'the programme');
  assert.equal(c.doc.template.data.first_name, 'there');
  assert.equal(c.lane, 'application');
});

// ---------- v2.10: the red team proofs through the real code paths ----------

// The red team's phishing samples (firebase.md B2, abuse.md A2): anything that could become a link or a number to call
const PHISH = ['paypa1-secure.click/login', 'aisafetyindia-grants.in/claim', 'Refund-desk-at-paypa1-help.click', '+91 90000 00000',
  '9000000000', 'bit.ly/3xYz', 'docs-google.com/drive/folders/1AbC', 'https://evil.example/x', 'www.win-prize.com', 't.co/abc', 'wa.me/919000000000'];
const SCAM = `Your AISIN scholarship of Rs 45,000 is approved. Claim within 24h at ${PHISH.join(' or ')}.`;
// what must not survive in a confirmation, as lower case fragments
const BAD = ['paypa1', 'grants.in', 'refund', '90000', '45,000', 'bit.ly', 'docs-google', 'evil.example', 'win-prize', 't.co/', 'wa.me', 'scholarship'];
const render = (m) => { const r = renderMail(m.doc, bundledTemplate(m.doc.template.name)); return [r.subject, r.html, r.text].join('\n').toLowerCase(); };

test('B2 A2: every confirmation, rendered with the real bundled template, carries none of the phishing samples', () => {
  for (const name of [SCAM, ...PHISH, `${PHISH[2]} team`, 'Aditya: urgent wire', 'Call 9000000000']) {
    for (const type of Object.keys(TYPES)) {
      const answers = Object.fromEntries(TYPES[type].facts.map(([, k]) => [k, SCAM]).concat([[TYPES[type].excerpt[1], SCAM], ['side', SCAM], ['hub', SCAM],
        ['stuck', SCAM], ['background', SCAM], ['help', SCAM], ['message', SCAM]]));
      const [c, t] = submissionMails('p1', sub({ type, ref: undefined, name, answers, email: 'victim0@example.net' }), NOW);
      assert.equal(c.kind, 'confirmation');
      const out = render(c);
      for (const b of BAD) assert.ok(!out.includes(b), `${type} confirmation echoes "${b}" (name ${name})`);
      // the team notice keeps the words, defused: no live link to an attacker host, subject the form type only
      const team = renderMail(t.doc, bundledTemplate('form-new'));
      assert.equal(team.subject, `New ${TYPES[type].label}`);
      for (const host of ['paypa1-secure.click', 'aisafetyindia-grants.in', 'evil.example', 'bit.ly', 'docs-google.com']) {
        assert.ok(!team.html.includes(host) && !team.text.includes(host), `${type} team notice has a live ${host}`);
      }
      assert.ok(!/href="[^"]*(paypa1|evil|bit\.ly|grants)/i.test(team.html), 'no link to the attacker in the html');
    }
  }
});

test('B2 A3: an application confirmation, rendered, carries no phishing either (name, track and answers are typed)', () => {
  for (const name of [SCAM, ...PHISH]) {
    const a = { name, email: 'alice@example.com', cohortId: 'cohort-2', trackInterest: SCAM, careerStage: SCAM, location: SCAM, applyingAs: 'Participant',
      whyNow: SCAM, userId: 'alice', submittedAt: NOW };
    const [c] = applicationMails('cohort-2_alice_participant', a, { name: 'Cohort 2' }, NOW);
    const out = render(c);
    for (const b of BAD) assert.ok(!out.includes(b), `received echoes "${b}" (name ${name})`);
  }
});

test('B2: the first name is letters, a hyphen or an apostrophe, 40 at most, never a domain or digits', () => {
  for (const n of PHISH) assert.equal(firstName(n), 'there', n);
  for (const n of ['Asha1', 'A5ha', '12345', 'asha.rao', 'asha@x', 'asha_rao', 'Asha!', 'xn--80ak6aa92e', 'Asha․com', 'Asha．com'])
    assert.equal(firstName(n), 'there', n);
  assert.equal(firstName('a'.repeat(40)), 'a'.repeat(40));
  assert.equal(firstName("D'Souza-Rao Kumar"), "D'Souza-Rao");
});

test('A11: replyTo only for an address that is plain after normalisation; the variants get none', () => {
  assert.equal(replyAddress('asha@example.com'), 'asha@example.com');
  for (const v of ['victim(1)@example.com', 'victim@ex­ample.com', ' asha@example.com', 'asha@ｅxample.com', '"v"@example.com', 'v@example.com:', 'not an email', null]) {
    assert.equal(replyAddress(v), null, String(v));
    const [t] = submissionMails('r1', sub({ email: v }), NOW).filter((m) => m.kind === 'team');
    assert.equal(t.doc.replyTo, undefined, String(v));
    const [at] = applicationMails('c_u_participant', { name: 'Asha', email: v, cohortId: 'c', userId: 'u' }, {}, NOW).filter((m) => m.kind === 'team');
    assert.equal(at.doc.replyTo, undefined, String(v));
  }
});

// fns/addr.mjs, without the emulator: nodemailer's own parser says where each variant would really go. Every variant
// is either refused outright (by instant.js and by the mailer) or has the same cap key as the box it reaches.
test('B1: the red team address variants: refused, or one cap key with the real recipient', () => {
  const ap = createRequire(import.meta.url)('nodemailer/lib/addressparser');
  const variants = ['victim@example.com', 'victim(1)@example.com', 'victim(2)@example.com', '(x)victim@example.com', 'victim@(c)example.com',
    'victim@example.com(z)', 'victim@example.com.', 'victim@EXAMPLE.COM', 'Victim@example.com', '"victim"@example.com', 'victim%40example.com@example.com',
    'victim@example.com:', "victim'@example.com", 'victim@[example.com]', 'victim@ex­ample.com', 'vic​tim@example.com', 'victim+x@example.com'];
  for (let n = 3; n <= 11; n++) variants.push(`victim(${n})@example.com`);
  const keys = new Set();
  for (const v of variants) {
    const rcpt = ap(v).map((x) => x.address).filter(Boolean);
    const ok = validEmail(v);
    assert.equal(mailerValidEmail(v), ok, `instant.js and the mailer agree on ${JSON.stringify(v)}`);
    if (!ok) { assert.equal(recipients({ to: v }), null, `the mailer refuses to send to ${JSON.stringify(v)}`); continue; }
    assert.equal(rcpt.length, 1, v);
    assert.equal(capAddress(v), capAddress(rcpt[0]), `cap key of ${JSON.stringify(v)} is the key of what nodemailer sends to`);
    if (capAddress(rcpt[0]).startsWith('victim@')) keys.add(addrKey(v));
  }
  // every accepted spelling of the victim's box is one key; the comment and soft hyphen spellings are refused, and key the same
  assert.equal(keys.size, 1);
  for (let n = 1; n <= 11; n++) assert.equal(addrKey(`victim(${n})@example.com`), addrKey('victim@example.com'));
  assert.equal(addrKey('victim@ex­ample.com'), addrKey('victim@example.com'));
});

// queueMails offline, with a minimal in-memory Firestore that knows create() and increment (the emulator suite runs the same).
function memDb() {
  const store = new Map();
  const isInc = (v) => v && typeof v === 'object' && '__inc' in v;
  const merge = (a, b) => {
    const o = { ...(a || {}) };
    for (const [k, v] of Object.entries(b)) o[k] = isInc(v) ? (o[k] || 0) + v.__inc : v && typeof v === 'object' && !(v instanceof Date) ? merge(o[k], v) : v;
    return o;
  };
  const snap = (p) => ({ exists: store.has(p), data: () => store.get(p) });
  const ref = (p) => ({ path: p, get: async () => snap(p) });
  return {
    store, doc: ref, collection: (c) => ({ doc: (id) => ref(`${c}/${id}`) }),
    async runTransaction(fn) {
      const w = [];
      const r = await fn({ get: async (x) => snap(x.path), set: (x, d) => w.push(['set', x.path, d]), create: (x, d) => w.push(['create', x.path, d]) });
      for (const [op, p, d] of w) store.set(p, op === 'set' ? merge(store.get(p), d) : d);
      return r;
    },
  };
}
const FV = { increment: (n) => ({ __inc: n }), serverTimestamp: () => NOW };
const TS = { fromMillis: (ms) => new Date(ms) };
const queue = (db, mails) => queueMails(db, mails, { FieldValue: FV, Timestamp: TS, now: NOW, by: 'test' });

test('B1 F3: fourteen submissions to victim@example.com in its many spellings queue at most 3 confirmations', async () => {
  const db = memDb();
  const emails = ['victim@example.com', 'victim@example.com', ...Array.from({ length: 10 }, (_, i) => `victim(${i + 1})@example.com`),
    'victim@ex­ample.com', 'Victim+1@EXAMPLE.com', 'VICTIM@example.com'];
  const queued = [];
  for (const [i, email] of emails.entries()) queued.push(...(await queue(db, submissionMails(`f${i}`, sub({ type: 'contact', ref: undefined, email, answers: { message: 'hi' } }), NOW))).queued);
  assert.equal(queued.filter((id) => id.endsWith('-received')).length, CONFIRM_PER_ADDRESS_DAY);
});

test('B4 A3 RT5: 120 applications by one account queue 3 confirmations, and the team notices stop at their own cap', async () => {
  const db = memDb();
  const queued = [];
  for (let i = 0; i < 120; i++) {
    const cohort = `cohort-${i % 4}`;
    const a = { name: 'Alice', email: 'alice@example.com', cohortId: cohort, userId: 'alice', applyingAs: `Participant${i}`, submittedAt: NOW };
    queued.push(...(await queue(db, applicationMails(`${cohort}_alice_r${i}`, a, {}, NOW))).queued);
  }
  assert.equal(queued.filter((id) => id.endsWith('-received')).length, APP_CONFIRM_PER_PERSON_DAY);
  assert.equal(queued.filter((id) => id.endsWith('-team')).length, APP_TEAM_PER_DAY);
  // a real form submission still gets its confirmation and its team notice (separate budgets)
  const r = await queue(db, submissionMails('real', sub({ type: 'contact', ref: undefined, email: 'real@example.org', answers: { message: 'hi' } }), NOW));
  assert.deepEqual(r.queued.sort(), ['sub-real-received', 'sub-real-team']);
});

test('B5 A5: a flood on one form type leaves the other types and applications their confirmations and notices', async () => {
  const db = memDb();
  for (let i = 0; i < 400; i++) await queue(db, submissionMails(`s${i}`, sub({ type: 'contact', ref: undefined, email: `spam${i}@example.net`, answers: { message: 'x' } }), NOW));
  const quota = db.store.get('mailQuota/2026-10-20');
  assert.deepEqual(quota.byType.contact, { confirmations: CONFIRM_PER_TYPE_DAY, team: TEAM_PER_TYPE_DAY });
  const real = await queue(db, submissionMails('adv', sub({ ref: undefined }), NOW));
  assert.deepEqual(real.queued.sort(), ['sub-adv-received', 'sub-adv-team']);
  const app = await queue(db, applicationMails('c_bob_participant', { name: 'Bob', email: 'bob@example.com', cohortId: 'c', userId: 'bob', submittedAt: NOW }, {}, NOW));
  assert.deepEqual(app.queued.sort(), ['app-c_bob_participant-received', 'app-c_bob_participant-team']);
  assert.ok(!JSON.stringify(quota).includes('@'), 'mailQuota holds hashes, never an address');
});

// v2.10 (owner): an unsafe name reads "Thank you." rather than "Thank you, there."; a plain name still reads "Thank you, Asha."
test('name_comma: ", Asha" for a plain name, "" for an unsafe one', () => {
  for (const [n, want] of [['Asha Rao', ', Asha'], ['Refund-desk-at-paypa1-help.click', ''], ['Bob2', ''], ['', '']]) assert.equal(nameComma(n), want, n);
  const [c] = submissionMails('c9', sub({ type: 'contact', name: 'win-prize.com', ref: 'CON-9X9X', answers: { role: 'x', topic: 'y', message: 'z' } }), NOW);
  assert.equal(c.doc.template.data.name_comma, '');
});
