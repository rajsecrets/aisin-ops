// Report a problem, the /report page: the request it builds (the contract's shape, accepted by the callable's own
// check), the device and browser lines, the page it reports, and the markup (approved words, text only, the trap).
// Run: node --test web/src/astro/report/report.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { validateReport } from '../../../../firebase/functions/src/report/contract.js';
import { pageOrigins } from '../../../../firebase/functions/src/report/report.js';
import * as L from './report.logic.js';
import * as V from './report.view.js';

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';
const WIN = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const EDGE = `${WIN} Edg/131.0.0.0`;
const ANDROID = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';

test('device and browser, as plain short lines', () => {
  assert.equal(L.deviceOf(IPHONE), 'iPhone, iOS 18');
  assert.equal(L.browserOf(IPHONE), 'Safari 18');
  assert.equal(L.deviceOf(WIN), 'Windows');
  assert.equal(L.browserOf(WIN), 'Chrome 131');
  assert.equal(L.browserOf(EDGE), 'Edge 131');
  assert.equal(L.deviceOf(ANDROID), 'Android 14');
  assert.equal(L.deviceOf(''), '');
});

test('the page: ?from= on this app, else the referrer without its query, never another kind of address', () => {
  const o = 'https://app.aisafetyindia.org';
  assert.equal(L.pageFrom('?from=/account/course', '', o), `${o}/account/course`);
  assert.equal(L.pageFrom('?from=/account?x=1', '', o), `${o}/account`);
  assert.equal(L.pageFrom('?from=//evil.com', 'https://aisafetyindia.org/events?utm=x#y', o), 'https://aisafetyindia.org/events');
  assert.equal(L.pageFrom('?from=javascript:alert(1)', '', o), '');
  assert.equal(L.pageFrom('', 'javascript:alert(1)', o), '');
});

test('the request has the contract shape, and the callable accepts it', () => {
  const origins = pageOrigins('aisafetyindia-nov2026');
  const visitor = L.buildRequest({ text: '  The Join button does nothing. ', email: 'me@example.com', website: '', openedMs: 5400.4, details: true,
    page: 'https://aisafetyindia.org/events', ua: IPHONE, width: 390, height: 844 });
  assert.deepEqual(visitor, { version: 1, text: 'The Join button does nothing.', email: 'me@example.com', website: '', openedMs: 5400,
    context: { page: 'https://aisafetyindia.org/events', device: 'iPhone, iOS 18', browser: 'Safari 18', viewport: '390x844' } });
  assert.equal(validateReport(visitor, { origins }).trap, false);
  const member = L.buildRequest({ text: 'x', email: 'typed@example.com', openedMs: 4000, details: false, signedIn: true });
  assert.equal(member.email, '', 'a member never sends a typed address');
  assert.equal(member.context, null, 'details switched off: no context');
  assert.equal(validateReport(member, { origins }).ok, true);
});

test('errors: too many, closed for the day, or anything else', () => {
  assert.equal(L.errorKind('functions/resource-exhausted'), 'busy');
  assert.equal(L.errorKind('unavailable'), 'closed');
  assert.equal(L.errorKind('functions/internal'), 'error');
  assert.match(L.mailtoHref('It <broke>', 'https://aisafetyindia.org/x'), /^mailto:contact@aisafetyindia\.org\?subject=Report%20a%20problem&body=It%20%3Cbroke%3E/);
});

test('the sheet: the approved words, the trap off screen, text only, Send waits for words', () => {
  const h = V.sheetHtml({ signedIn: false, sent: { page: '<img src=x onerror=alert(1)>' } });
  assert.match(h, />Report a problem</);
  assert.match(h, /placeholder="What happened\? Ideas are welcome too\."/);
  assert.match(h, /Only the AI Safety India team sees this\./);
  assert.match(h, /Your email, if you want a reply/);
  assert.match(h, /class="rp-trap" aria-hidden="true">.*id="rp-website"[^>]*tabindex="-1" autocomplete="off"/s);
  assert.match(h, /id="rp-send" aria-disabled="true"/);
  assert.match(h, /role="switch" aria-checked="true"/, 'details on by default');
  assert.doesNotMatch(h, /<img/, 'a reported value is text');
  assert.doesNotMatch(h, /screenshot|images/i, 'text only for now');
  assert.match(V.sheetHtml({ signedIn: true }), /id="rp-email-row" hidden/);
  assert.equal(V.thanksLine(true, 'a@b.co'), 'We read every report. If we fix it or need more, we will email a@b.co.');
  assert.match(V.bannerHtml('offline'), /You are offline/);
  assert.match(V.bannerHtml('busy'), /Too many reports/);
});

test('fonts and dashes: the two brand fonts only, no en or em dash in the page files', () => {
  for (const f of ['report.css', 'report.view.js', 'report.logic.js', 'report.client.js', 'Report.astro']) {
    const s = readFileSync(new URL(f, import.meta.url), 'utf8');
    assert.doesNotMatch(s, /[–—]/, f);
    assert.doesNotMatch(s, /Baskervville|font-style:\s*italic/, f);
  }
});
