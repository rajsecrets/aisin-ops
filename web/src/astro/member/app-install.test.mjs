// G8: the /app install page's markup (src/astro/member/app-install.view.js) and its CSS rules. node --test.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const V = await import('./app-install.view.js');
const css = readFileSync(new URL('./app-install.css', import.meta.url), 'utf8');
const client = readFileSync(new URL('./app-install.client.js', import.meta.url), 'utf8');
const DASH = new RegExp('[\u2014\u2013]');
const text = (h) => h.replace(/<svg[\s\S]*?<\/svg>/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

test('every review state draws one h1, the three install columns and the reminders block', () => {
  for (const [name, s] of Object.entries(V.STATES)) {
    const h = V.page(s);
    assert.equal((h.match(/<h1\b/g) || []).length, 1, name);
    assert.equal((h.match(/class="apl-col( is-mine)?"/g) || []).length, 3, name);
    assert.equal((h.match(/is-mine/g) || []).length, 1, `${name}: one column is this device`);
    assert.match(h, /data-push="/, name);
    assert.doesNotMatch(h, DASH, `${name}: no em or en dashes`);
    assert.doesNotMatch(h, /undefined|null|NaN|\[object/, name);
  }
});

test('the column for this device comes first', () => {
  for (const d of ['ios', 'android', 'desktop']) {
    const h = V.page({ device: d });
    assert.equal(/data-device="(\w+)"/.exec(h)[1], d);
  }
  assert.equal(V.deviceOf('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15'), 'ios');
  assert.equal(V.deviceOf('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15', 5), 'ios', 'iPad says Macintosh');
  assert.equal(V.deviceOf('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15', 0), 'desktop');
  assert.equal(V.deviceOf('Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/120'), 'android');
});

test('install card: one tap, the two iPhone taps, installed, or how to get it elsewhere', () => {
  assert.match(V.installCard('prompt'), /data-act="install"/);
  const ios = text(V.installCard('ios-hint'));
  assert.match(ios, /Tap Share/);
  assert.match(ios, /Add to Home Screen/);
  assert.match(V.installCard('installed'), /href="\/account\?source=app"/);
  assert.match(V.installCard('unsupported'), /data-act="copy"/);
  assert.match(V.installCard('unsupported', { copied: true }), /Link copied/);
  assert.match(text(V.installCard('checking')), /Checking/);
  assert.match(V.page({ install: 'bogus' }), /cannot install/, 'an unknown kind reads as unsupported');
});

test('reminders: one button for on and off, the right words for each refusal, the email line always', () => {
  const b = (s) => V.pushBlock(s);
  assert.match(b('off'), /data-act="push-on"/);
  assert.match(b('on'), /data-act="push-off"/);
  assert.match(b('on'), /is-on/);
  assert.match(b('busy'), /disabled/);
  assert.match(b('signedOut'), /href="\/signin\?next=%2Fapp"/);
  assert.match(text(b('ios')), /Home Screen \(iOS 16\.4 or later\)/);
  assert.match(text(b('denied')), /browser settings/);
  assert.match(b('error'), /Try again/);
  for (const s of ['denied', 'ios', 'noKey', 'unavailable', 'checking']) assert.doesNotMatch(b(s), /data-act=/, `${s}: nothing to tap`);
  for (const s of V.PUSH_STATES) {
    assert.match(text(b(s)), /also comes by email/, s);
    assert.match(b(s), /role="status" aria-live="polite"/, s);
  }
});

test('copy: plain words, the four things the app does, install steps for all three', () => {
  const t = text(V.page({ install: 'prompt', push: 'off', device: 'android' }));
  for (const [, title] of V.DOES) assert.ok(t.includes(title), title);
  for (const d of ['iPhone and iPad', 'Android', 'Computer']) assert.ok(t.includes(d), d);
  assert.match(t, /No app store/);
  assert.doesNotMatch(t, /PWA|service worker|FCM|token/i, 'no jargon on the page');
});

test('escaping: the only outside value (the state) can not break out of an attribute', () => {
  const h = V.pushBlock('"><img src=x onerror=alert(1)>');
  assert.doesNotMatch(h, /<img/);
});

test('css: brand tokens, display face at 40px and up, 44px targets, focus rings, reduced motion, phone layout', () => {
  // calm pass (apple-pass-2 DESIGN-LAWS.md law 5): the title is 40px in Baskervville, 32px in Libre Baskerville on phones
  assert.match(css, /\.apl-h \{[^}]*font-family: var\(--serif-display\)[^}]*font-size: 40px/);
  const phoneH = /@media \(max-width: 899\.98px\)[\s\S]*?\.apl-h \{([^}]*)\}/.exec(css);
  assert.ok(phoneH && /font-family: var\(--serif\)/.test(phoneH[1]) && /font-size: 32px/.test(phoneH[1]), 'under 40px the title is Libre Baskerville, never Baskervville');
  assert.match(css, /\.apl-btn \{[^}]*min-height: 44px/);
  assert.match(css, /\.apl-back \{[^}]*min-height: 44px/);
  assert.match(css, /:focus-visible \{ outline: 2px solid var\(--focus\)/);
  assert.match(css, /prefers-reduced-motion: reduce/);
  assert.match(css, /font-family: var\(--sans\)/);
  assert.match(css, /font-family: var\(--serif\)/);
  // colours come from tokens: the only literals are white on crimson and the zen card shadow
  const hexes = (css.match(/#[0-9A-Fa-f]{3,8}\b/g) || []).filter((x) => x.toLowerCase() !== '#fff');
  assert.deepEqual(hexes, []);
  assert.doesNotMatch(css, DASH);
});

test('client: review states are off on the live host and the page never writes to Firestore', () => {
  assert.match(client, /LIVE_HOST = \{ test: \(h\) => isLiveHost\(h\) \}/); // the one list of live hosts, shared/sites.js
  assert.match(client, /q\.get\('mock'\) === '1'/);
  for (const s of ['/app/install.js', '/app/push.js', '/app/register.js']) assert.ok(client.includes(s), s);
  assert.doesNotMatch(client, /firebase-firestore|setDoc|addDoc/);
  assert.match(client, /registerPushDevice/);
  assert.match(client, /unregisterPushDevice/);
  assert.doesNotMatch(client, DASH);
});
