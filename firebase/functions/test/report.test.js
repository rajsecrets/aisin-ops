// Report a problem: the contract (src/report/contract.js) and the address keys (src/report/report.js). Pure, offline.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { COPY, LIMITS, VERSION, pagePath, validateReport } from '../src/report/contract.js';
import { addressKeys, callerAddress, pageOrigins } from '../src/report/report.js';

const ORIGINS = pageOrigins('aisafetyindia-nov2026');
const ok = (o = {}) => ({ version: 1, text: 'The Join session button does nothing on my phone.', email: '', website: '', openedMs: 5400,
  context: { page: 'https://aisafetyindia.org/events?x=1#y', device: 'iPhone, iOS 18', browser: 'Safari 18', viewport: '390x844' }, ...o });

test('the approved wording, word for word', () => {
  assert.equal(COPY.title, 'Report a problem');
  assert.equal(COPY.link, 'Report a problem');
  assert.equal(COPY.prompt, 'What happened? Ideas are welcome too.');
  assert.equal(COPY.notice, 'Only the AI Safety India team sees this.');
  assert.equal(VERSION, 1);
  for (const v of Object.values(COPY)) assert.doesNotMatch(typeof v === 'function' ? v('a@b.co') : v, /[–—]/, 'no en or em dashes');
});

test('origins: the live row allows its app and its four website hosts; an unknown project none', () => {
  assert.deepEqual(ORIGINS, ['https://app.aisafetyindia.org', 'https://aisafetyindia.org', 'https://www.aisafetyindia.org', 'https://aisafetyindia.com', 'https://www.aisafetyindia.com']);
  assert.deepEqual(pageOrigins('aisafetyindia-web', 'app'), ['https://apps-test.aisafetyindia.org']);
  assert.ok(!pageOrigins('aisafetyindia-nov2026').some((o) => o.includes('test')), 'the live functions never accept a test host');
  assert.deepEqual(pageOrigins('someone-else'), []);
  assert.ok(pageOrigins('demo-aisin').includes('http://localhost:4321'));
});

test('a good request is accepted; the page loses its query and hash', () => {
  const r = validateReport(ok(), { origins: ORIGINS });
  assert.equal(r.ok, true);
  assert.equal(r.trap, false);
  assert.equal(r.value.context.page, 'https://aisafetyindia.org/events');
  assert.equal(validateReport(ok({ context: null }), { origins: ORIGINS }).value.context, null);
});

test('every field one character over its limit is refused', () => {
  const o = { origins: ORIGINS };
  assert.equal(validateReport(ok({ text: 'x'.repeat(LIMITS.text) }), o).ok, true);
  assert.deepEqual(validateReport(ok({ text: 'x'.repeat(LIMITS.text + 1) }), o), { ok: false, field: 'text' });
  const long = `${'a'.repeat(LIMITS.email - 'b@example.com'.length + 1)}b@example.com`;
  assert.deepEqual(validateReport(ok({ email: long }), o), { ok: false, field: 'email' });
  assert.deepEqual(validateReport(ok({ context: { ...ok().context, device: 'd'.repeat(LIMITS.device + 1) } }), o), { ok: false, field: 'context.device' });
  assert.deepEqual(validateReport(ok({ context: { ...ok().context, browser: 'b'.repeat(LIMITS.browser + 1) } }), o), { ok: false, field: 'context.browser' });
  assert.deepEqual(validateReport(ok({ context: { ...ok().context, page: `https://aisafetyindia.org/${'p'.repeat(LIMITS.page)}` } }), o), { ok: false, field: 'context.page' });
  assert.equal(validateReport(ok({ context: { ...ok().context, page: `https://aisafetyindia.org/${'p'.repeat(LIMITS.page - 1)}` } }), o).ok, true);
});

test('bad shapes are refused with their field', () => {
  const o = { origins: ORIGINS };
  assert.deepEqual(validateReport(null, o), { ok: false, field: 'data' });
  assert.deepEqual(validateReport(ok({ version: 2 }), o), { ok: false, field: 'version' });
  assert.deepEqual(validateReport(ok({ text: '   ' }), o), { ok: false, field: 'text' });
  assert.deepEqual(validateReport(ok({ email: 'not an address' }), o), { ok: false, field: 'email' });
  assert.deepEqual(validateReport(ok({ extra: 1 }), o), { ok: false, field: 'extra' });
  assert.deepEqual(validateReport(ok({ context: { page: '', screenshot: 'x' } }), o), { ok: false, field: 'context.screenshot' });
  assert.deepEqual(validateReport(ok({ context: { viewport: '390 by 844' } }), o), { ok: false, field: 'context.viewport' });
  assert.deepEqual(validateReport(ok({ openedMs: 'soon' }), o), { ok: false, field: 'openedMs' });
});

test('a filled trap or a send under 3 seconds is a trap: told ok, nothing to store', () => {
  assert.deepEqual(validateReport(ok({ website: 'https://spam.example' }), { origins: ORIGINS }), { ok: true, trap: true });
  assert.deepEqual(validateReport(ok({ openedMs: LIMITS.minOpenedMs - 1 }), { origins: ORIGINS }), { ok: true, trap: true });
});

test('a page that is not one of ours is kept as plain text, never as an address', () => {
  assert.equal(pagePath('javascript:alert(1)', ORIGINS), 'javascript:alert(1)');
  assert.equal(pagePath('https://evil.example/x', ORIGINS), 'https://evil.example/x');
  assert.equal(pagePath('https://test.aisafetyindia.org/x', ORIGINS), 'https://test.aisafetyindia.org/x');
  assert.equal(pagePath('https://user:pw@aisafetyindia.org/x', ORIGINS), 'https://user:pw@aisafetyindia.org/x');
  assert.equal(pagePath('https://app.aisafetyindia.org/account?x#y', ORIGINS), 'https://app.aisafetyindia.org/account');
});

test('address keys: IPv4 as is, IPv6 by /64 with a /56 wide key; the last X-Forwarded-For entry wins', () => {
  assert.deepEqual(addressKeys('203.0.113.9'), { a: '203.0.113.9', w: null });
  assert.deepEqual(addressKeys('::ffff:203.0.113.9'), { a: '203.0.113.9', w: null });
  const k = addressKeys('2001:db8:aa:bb12:1:2:3:4');
  assert.equal(k.a, '2001:0db8:00aa:bb12::/64');
  assert.equal(k.w, '2001:0db8:00aa:bb00::/56');
  assert.equal(addressKeys('2001:db8:aa:bb12::9').a, k.a, 'the same /64');
  assert.equal(addressKeys('2001:db8:aa:bbff::9').w, k.w, 'the same /56');
  assert.deepEqual(addressKeys(''), { a: 'unknown', w: null });
  assert.equal(callerAddress({ headers: { 'x-forwarded-for': '6.6.6.6, 203.0.113.9' } }), '203.0.113.9');
});

test('App Check: reportProblem enforces and consumes it like formLoad and formSubmit, skipped only in the emulator', async () => {
  const src = (await import('node:fs')).readFileSync(new URL('../index.js', import.meta.url), 'utf8');
  assert.match(src, /const FORMS_ANSWER = \{ secrets: \[FORMS_KEY\], enforceAppCheck: !FORMS_LOCAL, consumeAppCheckToken: !FORMS_LOCAL \};/);
  assert.match(src, /const FORMS_LOCAL = process\.env\.FUNCTIONS_EMULATOR === 'true' \|\| \/\^demo-\/\.test\(FORMS_PROJECT\);/);
  assert.match(src, /const REPORT_LOCAL = process\.env\.FUNCTIONS_EMULATOR === 'true' \|\| \/\^demo-\/\.test\(REPORT_PROJECT\);/);
  const line = src.split(/\r?\n/).find((l) => l.startsWith('export const reportProblem = ')) || '';
  assert.match(line, /enforceAppCheck: !REPORT_LOCAL, consumeAppCheckToken: !REPORT_LOCAL \}\);$/);
  assert.doesNotMatch(line, /ENFORCE_APP_CHECK/, 'the public callables never follow the admin switch');
});
