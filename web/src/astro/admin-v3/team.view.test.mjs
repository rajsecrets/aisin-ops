// node --test src/astro/admin-v3/team.view.test.mjs   The new Admin (v3), Team: draws the sample, escapes every
// value, offers only what the server allows, keeps every power of admin v2 reachable, and has no em or en dashes.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { OPERATOR } from '../../../../shared/schemas/cohort-limits.js';
import { esc } from '../../static/esc.js';
import * as V2 from '../admin-v2/team.client.js';
import { POWER_GROUPS, canGrant, presetChoices, viewOf } from '../admin-v2/team.logic.js';
import staffMock from './team.mock.js';
import * as V from './team.view.js';

V.useEscape(esc);
const here = (f) => new URL(f, import.meta.url);
const COHORTS = [
  { id: 'cohort-1', name: 'Cohort 1', open: false },
  { id: 'cohort-2', name: 'Cohort 2', open: true },
  { id: 'cohort-3', name: 'Cohort 3', open: true },
];
const C2 = COHORTS[1];
const ADMIN = { uid: 'mock-admin', admin: true };
const OP_ME = { uid: 'mock-op', admin: false, powers: { 'cohort-2': ['inviteOperators', 'review', 'decide'] } };

async function sample(q = 'mock=1') {
  const data = await V2.mockApi(new URLSearchParams(q)).list();
  return data;
}
function vmFor(data, key, o = {}) {
  const faces = V.facesOf({ me: data.me, who: data.me.admin ? staffMock.who : null, operators: data.operators, members: data.me.admin ? staffMock.members : [], invites: data.me.admin ? staffMock.invites : [] });
  const face = faces.find((f) => f.key === key);
  const draft = o.draft || (face.kind === 'operator' ? { ...viewOf(face.powers || {}, 'cohort-2', data.cohorts), choices: { ...viewOf(face.powers || {}, 'cohort-2', data.cohorts).choices }, preset: '' } : { canShortlist: face.canShortlist });
  return {
    view: o.view || 'person', faces, face, me: data.me, cohort: data.cohorts.find((c) => c.id === 'cohort-2'), cohorts: data.cohorts, draft,
    can: V.staffCan(data.me.admin, face, staffMock.members), removable: true, addedBy: 'Kavya Rao', since: 'Thu 5 Nov', lastActive: '18 Nov, 10:00 am',
    error: '', log: null, sheet: o.sheet || null, about: o.about === true, group: o.group, allFaces: o.allFaces === true, starts: V.inviteStarts(data.me, 'cohort-2'), busy: false, canInvite: true, roles: data.me.admin ? ['operator', 'reviewer', 'admin'] : ['operator'], dirty: o.dirty === true, note: '',
  };
}

test('the team table: owner, admins, operators, reviewers, then invites; a face, the name, the role, what they can do', async () => {
  const data = await sample();
  const vm = vmFor(data, 'op:mock-neha');
  const html = V.renderPage(vm);
  const names = [...html.matchAll(/<span class="tm-nm">.*?<b>([^<]+)<\/b>/g)].map((m) => m[1].split(' ')[0]);
  assert.deepEqual(names, ['Kavya', 'Rohit', 'Arjun', 'Meera', 'Neha', 'Anil', 'Priya']);
  assert.match(html, /class="tm-th"[^>]*><span>Name<\/span><span>Role<\/span><span>Can do<\/span>/);
  assert.match(html, /class="tm-cd">\d+ powers? in Cohort 2<\/span>/, 'an operator says how many powers they hold here');
  assert.match(html, /data-face="op:mock-neha" data-ctx="person"[^>]* aria-pressed="true"/);
  assert.match(html, /aria-label="Kavya Rao, Owner, you\. /);
  assert.match(html, /aria-label="Priya Nair, Invited, \w+\. Joins when they sign in"/);
  assert.doesNotMatch(html, /data-face="new"/);
  assert.doesNotMatch(html, /All \d/);
});

test('everyone shows as a face, never folded and never initials', async () => {
  const data = await sample();
  const vm = vmFor(data, 'inv:priya@example.com');
  const extra = ['a', 'b', 'c'].map((x) => ({ key: `op:x${x}`, kind: 'operator', role: 'operator', name: `Extra ${x}`, email: `${x}@example.com`, you: false }));
  const faces = [...vm.faces.slice(0, 6), ...extra, vm.face];
  const html = V.facesHtml(faces, 'inv:priya@example.com');
  assert.match(html, /data-face="inv:priya@example.com" data-ctx="person"[^>]* aria-pressed="true"/);
  assert.equal((html.match(/data-face="/g) || []).length, 10, 'everyone shows, never n more');
  assert.doesNotMatch(html, /all-faces|\+3/);
  assert.doesNotMatch(html, /<i aria-hidden="true">[A-Z]{1,2}<\/i>/, 'no initials');
  assert.equal((V.facesHtml(faces, 'inv:priya@example.com', true).match(/data-face="/g) || []).length, 10);
  assert.doesNotMatch(V.facesHtml(faces, '', true), /all-faces/);
});

test('one operator: the name, one quiet line, six switches, All powers, About folded, Remove access last', async () => {
  const data = await sample();
  const html = V.renderPage(vmFor(data, 'op:mock-neha'));
  assert.match(html, /<h1 id="tm-h" tabindex="-1">Neha Kapoor<\/h1><p>Operator, since Thu 5 Nov<\/p>/);
  assert.match(html, /Can do in Cohort 2/);
  const sw = [...html.matchAll(/<b id="tm-c-(\w+)">([^<]+)<\/b>/g)].map((m) => m[2]);
  assert.deepEqual(sw, ['Read applications', 'Decide and send letters', 'Mark attendance', 'Move classes', 'Send emails', 'Change groups']);
  assert.equal((html.match(/role="switch"/g) || []).length, 6);
  assert.match(html, /data-act="powers"><span><b>All powers<\/b><\/span><span class="ax-end">13 on<\/span>/);
  // About is one row; the facts show only when it is open
  assert.match(html, /data-act="about" aria-expanded="false"><span><b>About Neha<\/b>/);
  assert.doesNotMatch(html, /tm-fact/);
  const open = V.renderPage(vmFor(data, 'op:mock-neha', { about: true }));
  assert.match(open, /data-act="about" aria-expanded="true"/);
  assert.match(open, /<span>2-step sign-in<\/span><span class="ax-end">On<\/span>/);
  assert.match(open, /<span>Email<\/span><span class="ax-end">neha@/);
  // Remove access is the last row and is quiet
  assert.match(html, /tm-act tm-quiet" data-act="ask-remove"><span><b>Remove access<\/b>/);
  assert.ok(html.lastIndexOf('ask-remove') > html.lastIndexOf('data-act="about"'));
  assert.doesNotMatch(html, /class="tm-confirm|Reason \(kept/);
});

test('All powers: every power admin v2 can change, one group open at a time, with the scope and the preset', async () => {
  const data = await sample();
  const first = V.renderPage(vmFor(data, 'op:mock-neha', { view: 'powers' }));
  const heads = [...first.matchAll(/data-act="group"[^>]*data-group="([^"]+)" aria-expanded="(true|false)"/g)].map((m) => [m[1], m[2]]);
  assert.deepEqual(heads, POWER_GROUPS.map((g, i) => [g.id, String(i === 0)]), 'the first group is open');
  assert.equal(V.openGroup({ group: '' }), '', 'a group the person closed stays closed');
  assert.equal(V.openGroup({}), POWER_GROUPS[0].id);
  assert.equal(V.openGroup({ group: 'nope' }), POWER_GROUPS[0].id);
  const seen = new Set();
  for (const g of POWER_GROUPS) {
    const html = V.renderPage(vmFor(data, 'op:mock-neha', { view: 'powers', group: g.id }));
    assert.equal((html.match(/aria-expanded="true"/g) || []).length, 1, g.id);
    assert.equal((html.match(/data-act="toggle"/g) || []).length, g.powers.length, g.id);
    for (const p of g.powers) {
      assert.match(html, new RegExp(`data-act="toggle" data-power="${p}"`), p);
      seen.add(p);
    }
  }
  for (const p of OPERATOR.powers) assert.ok(seen.has(p), `${p} is reachable`);
  assert.equal((V.renderPage(vmFor(data, 'op:mock-neha', { view: 'powers', group: '' })).match(/data-act="toggle"/g) || []).length, 0);
  const html = V.renderPage(vmFor(data, 'op:mock-neha', { view: 'powers', group: 'people' }));
  assert.match(html, /class="pt-pick tm-input tm-where" value="(all|cohort)" [^>]*aria-label="[^"]+: where" data-in="scope" data-power="[a-zA-Z]+"/, 'where a power reaches is the kit menu');
  assert.match(html, /class="pt-pick tm-input tm-select" id="tm-preset" value="" [^>]*data-in="preset"/);
  assert.match(html, /data-act="future"/);
  for (const g of POWER_GROUPS) for (const p of g.powers) assert.ok(V.WORDS[p]?.label, p);
});

test('locks follow the server: an operator viewer never gets a switch the server refuses', () => {
  const person = { powers: { 'cohort-2': ['review', 'people'] }, grants: { 'cohort-2~review': { mine: true }, 'cohort-2~people': { mine: false } } };
  const L = (power, me = OP_ME, cohort = C2) => V.lockReason({ me, person, power, choice: viewOf(person.powers, cohort.id, COHORTS).choices[power], cohort, cohorts: COHORTS });
  assert.equal(L('review'), '', 'their own grant: free');
  assert.equal(L('people'), 'Granted by someone else. Ask an admin.');
  assert.equal(L('decide'), '', 'held with Invite operators');
  assert.equal(L('settings'), 'You do not hold this power.');
  assert.equal(L('people', ADMIN), '');
  assert.equal(L('review', ADMIN, COHORTS[0]), "This cohort's team access has ended.");
  for (const p of OPERATOR.powers) assert.equal(L(p) === 'You do not hold this power.', !canGrant(OP_ME, p, 'cohort-2') && !person.powers['cohort-2'].includes(p), p);
  assert.equal(V.allOk(OP_ME, 'review', false, COHORTS), false, 'all cohorts needs a * grant');
  assert.equal(V.allOk(ADMIN, 'review', true, COHORTS), true);
});

test('owners, admins, reviewers: only what firebase-team.js and the rules allow', () => {
  const members = staffMock.members;
  const f = (o) => ({ kind: 'staff', you: false, ...o });
  assert.deepEqual(V.staffCan(true, f({ role: 'reviewer' }), members), { shortlist: true, makeAdmin: true, makeReviewer: false, remove: true, withdraw: false, why: '' });
  assert.equal(V.staffCan(true, f({ role: 'admin' }), members).makeReviewer, true, 'two admins: one may step down');
  const one = members.filter((m) => m.uid !== 'mock-rohit');
  const last = V.staffCan(true, f({ role: 'admin' }), one);
  assert.equal(last.makeReviewer, false);
  assert.equal(last.remove, false);
  assert.match(last.why, /one admin/);
  assert.equal(V.staffCan(true, f({ role: 'owner' }), members).remove, false);
  const self = V.staffCan(true, f({ role: 'admin', you: true }), members);
  assert.ok(!self.remove && !self.makeReviewer && !self.shortlist);
  assert.ok(Object.entries(V.staffCan(false, f({ role: 'reviewer' }), members)).every(([k, v]) => k === 'why' || v === false), 'an operator changes no staff');
  assert.equal(V.staffCan(true, { kind: 'invite', role: 'reviewer' }, members).withdraw, true);
  assert.equal(V.adminCount([{ role: 'owner' }, { role: 'admin' }], true), 2);
});


test('a reviewer, an admin, an invite, and yourself: a Role row, never an inline question', async () => {
  const data = await sample();
  const rev = V.renderPage(vmFor(data, 'st:mock-anil'));
  assert.match(rev, /<b id="tm-shortlist">Can shortlist<\/b>/);
  assert.match(rev, /data-act="shortlist" aria-checked="false"/);
  assert.match(rev, /data-act="ask-role"><span><b>Role<\/b><\/span><span class="ax-end">Reviewer<\/span>/);
  assert.match(rev, /data-act="ask-remove"/);
  assert.doesNotMatch(rev, /ask-make-admin|ask-remove-staff|Always on/);
  const adm = V.renderPage(vmFor(data, 'st:mock-rohit'));
  assert.match(adm, /data-act="ask-role"><span><b>Role<\/b><\/span><span class="ax-end">Admin<\/span>/);
  assert.doesNotMatch(adm, /role="switch"/);
  const inv = V.renderPage(vmFor(data, 'inv:priya@example.com'));
  assert.match(inv, /Invited as reviewer on /);
  assert.match(inv, /data-act="ask-role"/);
  assert.match(inv, /data-act="ask-remove"><span><b>Cancel the invite<\/b>/);
  const you = V.renderPage(vmFor(data, 'st:mock-admin'));
  assert.match(you, /Owner\. This is you, so someone else changes your access\./);
  assert.doesNotMatch(you, /data-act="ask-/);
});

test('the sheets: Invite someone, Role, and the question before access ends', async () => {
  const data = await sample();
  const base = vmFor(data, 'op:mock-neha');
  assert.equal(V.sheetHtml(base), '', 'no sheet open, nothing drawn');
  const inv = V.sheetHtml({ ...base, sheet: { kind: 'invite', role: 'operator', email: 'a@b.co', name: '', start: base.starts[0].id, error: '' } });
  assert.match(inv, /<h2 id="tm-sheet-h" tabindex="-1">Invite someone<\/h2>/);
  assert.match(inv, /id="tm-email"[^>]*value="a@b\.co" data-in="email" data-autofocus/);
  assert.equal((inv.match(/type="radio" name="tm-role"/g) || []).length, 3, 'an admin may give all three roles');
  assert.match(inv, /id="tm-start" value="[^"]*" [^>]*data-in="start"/);
  assert.doesNotMatch(inv, /id="tm-name"/, 'an operator needs no name');
  assert.match(inv, /data-act="invite-go">Invite</, 'one button word for every role (first-run test)');
  assert.match(inv, /Tell them to sign in to this Admin with this email address/);
  assert.doesNotMatch(inv, /No email is sent|verified account/);
  const rev = V.sheetHtml({ ...base, sheet: { kind: 'invite', role: 'reviewer', email: '', name: 'Zed', canShortlist: true, error: '' } });
  assert.match(rev, /id="tm-name"/);
  assert.match(rev, /data-act="sheet-shortlist" aria-checked="true"/);
  assert.match(rev, /data-act="invite-go">Invite</);
  assert.doesNotMatch(rev, /tm-start/);
  // an operator viewer may only invite operators
  const asOp = await sample('mock=1&as=operator');
  const opSheet = V.sheetHtml({ ...vmFor(asOp, 'op:mock-neha'), roles: ['operator'], sheet: { kind: 'invite', role: 'operator', email: '', error: '' } });
  assert.equal((opSheet.match(/type="radio"/g) || []).length, 1, 'an operator viewer is offered one role');
  const role = V.sheetHtml({ ...vmFor(data, 'st:mock-anil'), sheet: { kind: 'role', role: 'reviewer', error: '' } });
  assert.match(role, /Role for Anil/);
  assert.match(role, /value="admin" data-in="role"><span>/);
  assert.match(role, /value="reviewer" data-in="role" checked/);
  assert.match(role, /data-act="role-go">Change role</);
  const rm = V.sheetHtml({ ...base, sheet: { kind: 'remove', reason: '', error: 'No.' } });
  assert.match(rm, /Remove Neha Kapoor\?/);
  assert.match(rm, /id="tm-reason"/);
  assert.match(rm, /<p class="tm-err" role="alert">No\.<\/p>/);
  assert.match(rm, /data-act="sheet-close" data-autofocus>Cancel<\/button><button[^>]*data-act="remove-go">Remove access</);
  const cancel = V.sheetHtml({ ...vmFor(data, 'inv:priya@example.com'), sheet: { kind: 'remove', error: '' } });
  assert.match(cancel, /Cancel the invite for priya@example\.com\?/);
  assert.match(cancel, />Keep it<\/button>/);
  assert.doesNotMatch(cancel, /tm-reason/);
  const busy = V.sheetHtml({ ...base, sheet: { kind: 'remove', error: '', busy: true } });
  assert.match(busy, /aria-busy="true">Working</);
});

test('invite starts only hand out what the viewer holds', async () => {
  const data = await sample();
  const all = V.inviteStarts(data.me, 'cohort-2');
  assert.ok(all.length > 0);
  for (const st of all) for (const [p, c] of Object.entries(st.choices)) if (c === 'cohort') assert.ok(canGrant(data.me, p, 'cohort-2'), p);
  const none = V.inviteStarts({ uid: 'x', admin: false, powers: {} }, 'cohort-2');
  assert.deepEqual(none, [], 'a viewer who holds nothing hands out nothing');
  const some = V.inviteStarts(OP_ME, 'cohort-2');
  for (const st of some) assert.ok(V.countOn(st.choices) > 0 && V.countOn(st.choices) <= 3);
});

test('the toolbar: one main button, Cancel and Save changes only while a change waits', async () => {
  const data = await sample();
  const calm = V.barHtml(vmFor(data, 'op:mock-neha'));
  assert.equal((calm.match(/<button/g) || []).length, 1);
  // on a phone it is the shared round plus (ui/phone.css pt-fab), not a floating pill of its own; Save stays a word
  assert.match(calm, /p-button-primary tm-btn tm-main pt-fab" data-act="invite">Invite someone</);
  assert.doesNotMatch(V.barHtml(vmFor(data, 'op:mock-neha', { dirty: true })), /pt-fab/);
  // the phone's large title at rest: Team, at the top of the list (a screen reader heading on a computer)
  assert.match(V.renderPage(vmFor(data, 'op:mock-neha')), /<h1 class="tm-plt">Team<\/h1><div class="tm-tbl"/);
  assert.match(readFileSync(new URL('./team.css', import.meta.url), 'utf8'), /\.tm-plt \{ position: absolute; width: 1px; height: 1px;[^}]*clip-path: inset\(50%\)/);
  const dirty = V.barHtml(vmFor(data, 'op:mock-neha', { dirty: true }));
  assert.match(dirty, /data-act="cancel">Cancel<\/button>/);
  assert.match(dirty, /data-act="save">Save changes</);
  assert.doesNotMatch(dirty, /Invite someone/);
  assert.equal(V.barHtml({ ...vmFor(data, 'op:mock-neha'), canInvite: false }), '');
  assert.equal(V.barHtml({ view: 'loading' }), '');
  assert.match(V.subHtml(vmFor(data, 'op:mock-neha', { view: 'powers' })), /data-act="back"><svg[^>]*>[\s\S]*<span>Neha<\/span>/);
  assert.equal(V.subHtml(vmFor(data, 'op:mock-neha')), '');
});

test('an operator viewer sees operators and themself, never the staff', async () => {
  const data = await sample('mock=1&as=operator');
  const faces = V.facesOf({ me: data.me, operators: data.operators });
  assert.ok(faces.every((f) => f.role === 'operator'));
  assert.equal(faces.filter((f) => f.you).length, 1);
});

test('every value is escaped', async () => {
  const data = await sample();
  const bad = '<img src=x onerror=alert(1)>"\'';
  data.operators[0] = { ...data.operators[0], name: bad, email: `${bad}@x.y` };
  data.cohorts = data.cohorts.map((c) => ({ ...c, name: bad }));
  const vm = vmFor(data, `op:${data.operators[0].uid}`);
  vm.error = bad;
  vm.log = { line: bad, when: bad };
  vm.addedBy = bad;
  for (const html of [V.renderPage(vm), V.renderPage({ ...vm, view: 'powers' }), V.subHtml({ ...vm, view: 'powers' }), V.sheetHtml({ ...vm, sheet: { kind: 'remove', reason: bad, error: bad } }), V.sheetHtml({ ...vm, sheet: { kind: 'invite', role: 'operator', email: bad, name: bad, start: bad, error: bad } }), V.renderPage({ ...vm, view: 'message', error: bad })]) {
    assert.doesNotMatch(html, /<img src=x/); // faces are <img class="avatar ...">, user text is never raw
    assert.match(html, /&lt;img/);
  }
  assert.throws(() => V.useEscape((s) => s), TypeError);
});

test('the hooks: admin v2 Team still mounts the same, and lends its calls to v3', () => {
  assert.equal(typeof V2.mountTeam, 'function');
  assert.equal(typeof V2.mountFromPage, 'function');
  assert.equal(typeof V2.liveApi, 'function');
  assert.equal(typeof V2.mockApi, 'function');
  const client = readFileSync(here('./team.client.js'), 'utf8');
  assert.match(client, /import \{ liveApi, mockApi \} from '\.\.\/admin-v2\/team\.client\.js'/);
  for (const fn of ['whoAmI', 'listTeam', 'invite', 'revokeInvite', 'setRole', 'setCanShortlist', 'removeMember']) assert.match(client, new RegExp(`\\.${fn}\\(`), fn);
  const page = readFileSync(here('../pages/admin-v3/team.astro'), 'utf8');
  // one docked sidebar on every page (M1 and M7, approved 24 Nov 2026): Team no longer opens with it hidden
  assert.match(page, /<AdminApple [^>]*heading="Team"/);
  assert.doesNotMatch(page, /sidebar="hidden"/);
  assert.match(readFileSync(here('./team.astro'), 'utf8'), /id="team-v3"/);
});

test('no em or en dashes, Satoshi only', () => {
  for (const f of ['team.view.js', 'team.client.js', 'team.css', 'team.astro', 'team.mock.js', 'team.view.test.mjs', '../pages/admin-v3/team.astro']) {
    const s = readFileSync(here(`./${f}`), 'utf8');
    assert.doesNotMatch(s, /[\u2013\u2014]/, f);
  }
  const css = readFileSync(here('./team.css'), 'utf8');
  assert.doesNotMatch(css, /font-family:(?!\s*var\(--f\))/);
  assert.doesNotMatch(css, /prefers-color-scheme/);
  assert.doesNotMatch(JSON.stringify([V.COMMON, V.WORDS, V.ROLE_WORDS]), /[\u2013\u2014]/);
});

test('the client wiring: every sheet action is handled, every save keeps its call, nothing asks inline', () => {
  const client = readFileSync(here('./team.client.js'), 'utf8');
  const view = readFileSync(here('./team.view.js'), 'utf8');
  // every data-act the view draws has a handler in the client
  const acts = new Set([...view.matchAll(/data-act="([a-z-]+)"/g)].map((m) => m[1]).concat([...view.matchAll(/act: '([a-z-]+)'/g)].map((m) => m[1]), [...view.matchAll(/'(invite-go|role-go|remove-go|sheet-close)'/g)].map((m) => m[1])));
  for (const a of acts) assert.ok(client.includes(`'${a}'`), `the client handles ${a}`);
  for (const call of ['api.setPowers', 'api.remove', 'staffApi.invite', 'staffApi.revokeInvite', 'staffApi.setRole', 'staffApi.setCanShortlist', 'staffApi.removeMember']) assert.ok(client.includes(call), call);
  assert.match(client, /makeSheet\(doc, \{ cls: 'tm-sheet'/);
  assert.doesNotMatch(client, /S\.confirm|key === 'new'|saveNew/);
  // the sheet refuses a second tap while a save runs
  assert.match(client, /if \(!b \|\| !S\.sheet \|\| S\.sheet\.busy\) return;/);
  assert.doesNotMatch(readFileSync(here('./team.sheet.js'), 'utf8'), /[\u2013\u2014]/);
});
