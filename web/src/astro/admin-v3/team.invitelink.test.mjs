// node --test src/astro/admin-v3/team.invitelink.test.mjs   Copy invite link (25 Nov 2026): the Team invite row's one
// action, the toast words, copy and share, and every state of the /join page. No dashes, no token kept on the page.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { esc } from '../../static/esc.js';
import * as V2 from '../admin-v2/team.client.js';
import staffMock from './team.mock.js';
import * as V from './team.view.js';
import { SAMPLE_LINK, dayOf, deliverLink, linkWords, maskEmail, mockInviteLink, shareText } from './team.invitelink.js';
import { DEAD, STATES, inviteLine, inviteSub, joinHtml } from './join.view.js';
import { sampleView } from './join.client.js';

V.useEscape(esc);
const here = (f) => new URL(f, import.meta.url);
const DASH = new RegExp("[\u2013\u2014]");
const R = { url: SAMPLE_LINK, expiresAt: '2026-12-02T06:00:00.000Z', maskedEmail: 'p***@example.org' };

async function vmFor(key, o = {}) {
  const data = await V2.mockApi(new URLSearchParams('mock=1')).list();
  const faces = V.facesOf({ me: data.me, who: staffMock.who, operators: data.operators, members: staffMock.members, invites: staffMock.invites });
  const face = faces.find((f) => f.key === key);
  return {
    view: 'person', faces, face, me: data.me, cohort: data.cohorts.find((c) => c.id === 'cohort-2'), cohorts: data.cohorts, draft: { choices: {} },
    can: V.staffCan(true, face, staffMock.members), removable: false, addedBy: 'Kavya Rao', since: 'Mon 23 Nov', lastActive: '', error: '', log: null,
    sheet: null, about: false, starts: [], busy: false, canInvite: true, roles: ['operator', 'reviewer', 'admin'], dirty: false, note: '', linkBusy: false, ...o,
  };
}

test('words: the toast says the same thing for every role, with the masked email and the day', () => {
  assert.equal(maskEmail('Priya@Example.org'), 'p***@example.org');
  assert.equal(dayOf('2026-12-02T06:00:00.000Z', 'Asia/Kolkata'), 'Wed 2 Dec');
  assert.equal(linkWords(R, 'Asia/Kolkata'), 'Link copied. It works once, for p***@example.org, until Wed 2 Dec.');
  assert.equal(linkWords({ ...R, maskedEmail: 'a***@example.org' }, 'Asia/Kolkata'), 'Link copied. It works once, for a***@example.org, until Wed 2 Dec.');
  assert.doesNotMatch(shareText(R, 'Asia/Kolkata'), DASH);
  assert.doesNotMatch(shareText(R, 'Asia/Kolkata'), /#t=/, 'the share text never repeats the token');
});

test('Team: a pending invite shows Copy invite link as its first action, above Role and Cancel the invite', async () => {
  const html = V.personHtml(await vmFor('inv:priya@example.com'));
  const order = [...html.matchAll(/data-act="([\w-]+)"/g)].map((m) => m[1]).filter((a) => ['copy-link', 'ask-role', 'ask-remove'].includes(a));
  assert.deepEqual(order, ['copy-link', 'ask-role', 'ask-remove']);
  assert.match(html, /<b>Copy invite link<\/b><p>Send it yourself\. It works once, for p\*\*\*@example\.com, for 7 days\.<\/p>/);
  assert.match(html, /Send them their invite link, or they join when they sign in with this email\./);
  assert.doesNotMatch(html, /#t=|example\.org\/join/, 'no link is ever drawn on the page');
  assert.doesNotMatch(html, DASH);
  const busy = V.personHtml(await vmFor('inv:priya@example.com', { linkBusy: true }));
  assert.match(busy, /data-act="copy-link" aria-busy="true"><span><b>Making the link<\/b>/);
});

test('Team: only an invite has the action; an admin, a reviewer and an operator do not', async () => {
  for (const key of ['st:mock-rohit', 'st:mock-anil']) {
    const vm = await vmFor(key, { draft: { canShortlist: false } });
    assert.ok(vm.face, key);
    assert.doesNotMatch(V.personHtml(vm), /copy-link/, key);
  }
  const data = await V2.mockApi(new URLSearchParams('mock=1')).list();
  const op = data.operators[0];
  const vm = await vmFor(`op:${op.uid}`, { draft: { choices: {} } });
  assert.doesNotMatch(V.personHtml(vm), /copy-link/);
});

test('Team: the right-click menu and the phone swipe carry Copy invite link for an admin (team.client.js)', () => {
  const src = readFileSync(here('./team.client.js'), 'utf8');
  assert.match(src, /if \(kind === 'invite' && me\(\)\.admin\) items\.push\(\{ key: 'link', label: 'Copy invite link' \}\);/);
  assert.match(src, /if \(key === 'link'\) return act\(el, 'copy-link'/);
  assert.match(src, /else if \(act === 'copy-link'\) copyLink\(\);/);
  assert.match(src, /deliverLink\(\(\) => staffApi\.inviteLink\(f\.email\), \{ share: phone\(\), toast: showToast, zone: homeZone \}\)/);
  assert.match(src, /inviteLink: mockInviteLink\(/, 'the sample has a fake link');
});

test('sample link: fake, on example.org, only for an invite the sample has', async () => {
  const make = mockInviteLink((e) => e === 'priya@example.com', () => Date.UTC(2026, 10, 25, 6));
  const r = await make('priya@example.com');
  assert.equal(r.url, 'https://example.org/join#t=sample');
  assert.equal(r.maskedEmail, 'p***@example.com');
  assert.equal(dayOf(r.expiresAt, 'Asia/Kolkata'), 'Wed 2 Dec');
  await assert.rejects(make('nobody@example.com'), /no invite/);
});

test('copy: ClipboardItem with a promise first, then plain text; the toast says what happened', async () => {
  const toasts = [];
  const toast = (t) => toasts.push(t);
  let wrote = null;
  class Item { constructor(o) { this.o = o; } }
  const nav = { clipboard: { write: async ([it]) => { wrote = await (await it.o['text/plain']).text(); }, writeText: async () => { throw new Error('not used'); } } };
  assert.equal(await deliverLink(async () => R, { nav, toast, zone: 'Asia/Kolkata', Item }), 'copied');
  assert.equal(wrote, SAMPLE_LINK);
  assert.deepEqual(toasts, ['Link copied. It works once, for p***@example.org, until Wed 2 Dec.']);

  // no ClipboardItem: plain text
  toasts.length = 0;
  let text = null;
  assert.equal(await deliverLink(async () => R, { nav: { clipboard: { writeText: async (t) => { text = t; } } }, toast, zone: 'Asia/Kolkata', Item: undefined }), 'copied');
  assert.equal(text, SAMPLE_LINK);

  // the server refused: its plain words, nothing copied
  toasts.length = 0;
  const no = Object.assign(new Error('Too many tries. Wait an hour and try again.'), { code: 'resource-exhausted' });
  assert.equal(await deliverLink(async () => { throw no; }, { nav, toast, zone: 'Asia/Kolkata', Item }), 'error');
  assert.deepEqual(toasts, ['Too many tries. Wait an hour and try again.']);

  // an unplain server message is never shown as it is
  toasts.length = 0;
  await deliverLink(async () => { throw new Error('internal'); }, { nav: { clipboard: { writeText: async () => {} } }, toast, Item: undefined });
  assert.deepEqual(toasts, ['Could not make the link. Try again, or reload the page.']);
});

test('share: a phone with the Share sheet shares the link; closing the sheet says nothing; a failed share copies', async () => {
  const toasts = [];
  const toast = (t) => toasts.push(t);
  let shared = null;
  const nav = { share: async (d) => { shared = d; }, clipboard: { writeText: async () => {} } };
  assert.equal(await deliverLink(async () => R, { share: true, nav, toast, zone: 'Asia/Kolkata', Item: undefined }), 'shared');
  assert.equal(shared.url, SAMPLE_LINK);
  assert.equal(shared.title, 'Your invite to the AI Safety India Admin');
  assert.deepEqual(toasts, ['Link shared. It works once, for p***@example.org, until Wed 2 Dec.']);
  toasts.length = 0;
  const closed = { share: async () => { throw Object.assign(new Error('x'), { name: 'AbortError' }); }, clipboard: { writeText: async () => {} } };
  assert.equal(await deliverLink(async () => R, { share: true, nav: closed, toast, Item: undefined }), 'closed');
  assert.deepEqual(toasts, []);
  const broken = { share: async () => { throw Object.assign(new Error('x'), { name: 'NotAllowedError' }); }, clipboard: { writeText: async () => {} } };
  assert.equal(await deliverLink(async () => R, { share: true, nav: broken, toast, zone: 'Asia/Kolkata', Item: undefined }), 'copied');
  // no Share sheet on this phone: copy
  assert.equal(await deliverLink(async () => R, { share: true, nav: { clipboard: { writeText: async () => {} } }, toast, Item: undefined }), 'copied');
});

test('/join: every state draws a title, one line and at most one main button, escaped, with no dashes', () => {
  const info = { inviter: '<b>Kavya</b>', org: 'AI Safety India', role: 'reviewer', maskedEmail: 'p***@example.org', expiresAt: R.expiresAt };
  for (const state of STATES) {
    const html = joinHtml({ state, info, me: { email: 'priya@example.org' }, zone: 'Asia/Kolkata', signInHref: '/signin?next=%2Fjoin', adminHref: '/admin-v3/today' }, esc);
    assert.match(html, /<h1 id="jn-h" tabindex="-1"/, state);
    assert.ok((html.match(/is-main/g) || []).length <= 1, `${state}: one main button at most`);
    assert.doesNotMatch(html, /<b>Kavya<\/b>/, `${state}: escaped`);
    assert.doesNotMatch(html, DASH, state);
  }
  assert.equal(inviteLine({ inviter: 'Kavya Rao', org: 'AI Safety India' }), 'Kavya Rao invited you to the AI Safety India Admin');
  assert.equal(inviteSub(info, 'Asia/Kolkata'), 'As a reviewer, with p***@example.org. The link works once, until Wed 2 Dec.');
  const ok = joinHtml({ state: 'ok', info, zone: 'Asia/Kolkata', signInHref: '/signin?next=%2Fjoin' }, esc);
  assert.match(ok, /href="\/signin\?next=%2Fjoin">Sign in<\/a>/);
  assert.equal((ok.match(/p\*\*\*@example\.org/g) || []).length, 1, 'the email is said once');
  const ready = joinHtml({ state: 'ready', info, me: { email: 'priya@example.org' }, zone: 'Asia/Kolkata' }, esc);
  assert.match(ready, /data-act="join"[^>]*>Join as a reviewer<\/button>/);
  assert.match(ready, /data-act="switch">Use another email<\/button>/);
  const wrong = joinHtml({ state: 'wrong-email', info, me: { email: 'mallory@example.org' }, message: 'This invite is for p***@example.org. Sign in with that email, or ask for a new invite.' }, esc);
  assert.match(wrong, /<p>This invite is for p\*\*\*@example\.org\. Sign in with that email, or ask for a new invite\.<\/p>/);
  for (const s of ['expired', 'used', 'cancelled']) assert.match(joinHtml({ state: s }, esc), new RegExp(`<h1 id="jn-h" tabindex="-1">${DEAD[s][0]}</h1>`));
});

test('/join sample states: join-ok, join-expired and join-wrong-email (and the rest) draw with fictional people', () => {
  assert.equal(sampleView('join-ok').state, 'ok');
  assert.equal(sampleView('join-expired').state, 'expired');
  assert.equal(sampleView('join-wrong-email').state, 'wrong-email');
  assert.match(sampleView('join-wrong-email').message, /^This invite is for p\*\*\*@example\.org\./);
  assert.equal(sampleView('anything').state, 'ok');
  assert.equal(sampleView('join-ready').info.inviter, 'Kavya Rao');
});

test('/join page: the token stays in the fragment, leaves the address bar, and goes only to the two callables', () => {
  const page = readFileSync(here('../pages/join.astro'), 'utf8');
  assert.match(page, /who="guest"/);
  assert.match(page, /name="referrer" content="no-referrer"/);
  const src = readFileSync(here('./join.client.js'), 'utf8');
  assert.match(src, /history\.replaceState\(history\.state, '', loc\.pathname \+ loc\.search\)/);
  // kept in this tab's sessionStorage only, with its 30 minute end (R5-8, join.client.test.mjs)
  assert.match(src, /makeKeep\(store = \(\(\) => \{ try \{ return sessionStorage; \}/);
  assert.match(src, /store\?\.setItem\(KEEP, JSON\.stringify\(\{ token: t, until: now\(\) \+ KEEP_MS \}\)\)/);
  assert.doesNotMatch(src, /localStorage/);
  const calls = [...src.matchAll(/call\('(\w+)'/g)].map((m) => m[1]).sort();
  assert.deepEqual(calls, ['inviteLinkAccept', 'inviteLinkPeek']);
  assert.doesNotMatch(src, /console\.(log|info|warn)\([^)]*token/);
});
