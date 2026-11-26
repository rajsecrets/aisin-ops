// node --test web/src/astro/forms/forms.room.test.mjs
// Show it in the room (docs/build/PHONE-PLAN.md section 10; mockups/m28-phone-innovation/room.html, approved 25 Nov 2026):
// one big code of the form's public link, the form's name, a live count, Share the link. The code is drawn only for this
// site's own answer page; the name and the count are escaped; the count is one document read, never a listener.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { sameSiteLink } from '../ui/link.js';
import { qrCodeSvg, qrDecode, qrFromSvg } from '../ui/qr.js';
import { canShowInRoom, countWords, keepRecent, kickerOf, linkWords, recentLine, roomHtml, roomLink, ROOM_POLL_MS } from './room.view.js';

const here = (p) => new URL(p, import.meta.url);
const DASH = new RegExp(`[${String.fromCharCode(0x2013, 0x2014)}]`);
const XSS = '<img src=x onerror=alert(1)>';
const SITE = 'https://apps.aisafetyindia.org';
const BASE = `${SITE}/forms/?mock=1&as=owner`;
const NOW = Date.UTC(2026, 11, 1, 16, 10);
const meetup = { id: 'sampleFormEvent1', title: 'Delhi meetup sign up', kind: 'event', who: 'open', liveVersion: 1, state: 'Live', answerCount: 42, closesAt: NOW + 10 * 864e5 };

test('the link: the form\'s public answer page on this site, with its id and nothing else', () => {
  assert.equal(roomLink('sampleFormEvent1', BASE, SITE), `${SITE}/forms/answer?f=sampleFormEvent1`);
  assert.equal(roomLink('abc', 'http://localhost:8784/forms/', 'http://localhost:8784'), 'http://localhost:8784/forms/answer?f=abc');
  assert.equal(roomLink('abc', `${SITE}/forms/`, 'https://evil.example'), '', 'another origin draws no code');
  assert.equal(roomLink('abc', 'javascript:alert(1)//', SITE), '');
  assert.equal(roomLink('a"b', BASE, SITE), '', 'an odd id');
  assert.equal(roomLink('a&x=1', BASE, SITE), '', 'no second parameter');
  assert.equal(roomLink('', BASE, SITE), '');
  assert.equal(roomLink('abc', `${SITE}/docs/`, SITE), '', 'only the Forms answer page');
  assert.equal(linkWords(`${SITE}/forms/answer?f=a`), 'apps.aisafetyindia.org/forms/answer?f=a');
  // the kit rule under it (ui/link.js)
  assert.equal(sameSiteLink('/forms/answer?f=a', SITE), `${SITE}/forms/answer?f=a`);
  assert.equal(sameSiteLink('https://evil.example/forms/answer?f=a', SITE), '');
  assert.equal(sameSiteLink('//evil.example/x', SITE), '', 'a protocol relative link is another site');
  assert.equal(sameSiteLink(`https://user:pw@apps.aisafetyindia.org/x`, SITE), '');
  assert.equal(sameSiteLink('http://apps.aisafetyindia.org/x', SITE), '', 'http is not the same origin as https');
  assert.equal(sameSiteLink('data:text/html,hi', SITE), '');
  assert.equal(sameSiteLink('/x"><script>', SITE), '');
  assert.equal(sameSiteLink('/x', 'not a url'), '');
});

test('the drawn code reads back to exactly that link', () => {
  const link = roomLink(meetup.id, BASE, SITE);
  const h = roomHtml({ form: meetup, link, code: qrCodeSvg(link, { label: 'Code' }), count: 42 });
  const svg = /<svg[\s\S]*<\/svg>/.exec(h)[0];
  assert.equal(qrDecode(qrFromSvg(svg)), link);
});

test('the screen: Done, the kicker, the name as the one title, the code, the address, the count, Share the link', () => {
  const link = roomLink(meetup.id, BASE, SITE);
  const h = roomHtml({ form: meetup, link, code: '<svg data-n="21"></svg>', count: 42, recent: '3 in the last minute' });
  assert.match(h, /^<div class="pt-room" role="dialog" aria-modal="true" aria-labelledby="pt-room-t" data-room-root>/);
  assert.match(h, /<button type="button" class="pt-room-done" data-room="close">Done<\/button>/);
  assert.match(h, /<p class="pt-room-k">Scan to sign up<\/p>\n<h1 class="pt-room-t" id="pt-room-t">Delhi meetup sign up<\/h1>/);
  assert.match(h, /<div class="pt-room-code"><svg data-n="21"><\/svg><\/div><p class="pt-room-link">apps\.aisafetyindia\.org\/forms\/answer\?f=sampleFormEvent1<\/p>/);
  assert.match(h, /<b data-room-n>42<\/b> <span data-room-w>signed up<\/span><span class="pt-room-r" data-room-r>3 in the last minute<\/span>/);
  assert.match(h, /data-room="share"><svg[^>]*>.*<\/svg>Share the link<\/button>/);
  assert.equal((h.match(/<h1/g) || []).length, 1);
  assert.doesNotMatch(h, DASH);
  assert.doesNotMatch(h, /style=/);
  // a form that is not an event
  assert.equal(kickerOf({ kind: 'checkin' }), 'Scan to answer');
  assert.equal(countWords(1, { kind: 'checkin' }), 'answer');
  assert.equal(countWords(18, { kind: 'checkin' }), 'answers');
});

test('the name and the count are escaped; a bad count shows 0; no link draws no code and no Share', () => {
  const h = roomHtml({ form: { ...meetup, title: XSS }, link: `${SITE}/forms/answer?f=a`, code: '', count: 7, recent: XSS });
  assert.doesNotMatch(h, /<img/);
  assert.match(h, /&lt;img src=x onerror=alert\(1\)&gt;<\/h1>/);
  assert.match(h, /data-room-r>&lt;img/);
  assert.match(roomHtml({ form: meetup, link: 'x', code: '', count: '<b>9</b>' }), /<b data-room-n>0<\/b>/);
  assert.match(roomHtml({ form: meetup, link: 'x', code: '', count: -3 }), /<b data-room-n>0<\/b>/);
  const none = roomHtml({ form: meetup, link: '', code: '<svg></svg>', count: 3 });
  assert.doesNotMatch(none, /<svg|data-room="share"/);
  assert.match(none, /no code to show/);
});

test('only a live form open to anyone with the link is offered', () => {
  assert.equal(canShowInRoom(meetup, NOW), true);
  assert.equal(canShowInRoom({ ...meetup, who: 'cohort' }, NOW), false, 'a form that asks for a sign in');
  assert.equal(canShowInRoom({ ...meetup, liveVersion: null, state: 'Draft' }, NOW), false, 'a draft');
  assert.equal(canShowInRoom({ ...meetup, closesAt: NOW - 1 }, NOW), false, 'closed');
  assert.equal(canShowInRoom({ ...meetup, trashed: true }, NOW), false);
  assert.equal(canShowInRoom(undefined, NOW), false);
});

test('"n in the last minute" from the counts the screen has read', () => {
  assert.equal(recentLine([{ t: NOW, n: 42 }], NOW), '');
  assert.equal(recentLine([{ t: NOW - 20000, n: 42 }, { t: NOW, n: 45 }], NOW), '3 in the last minute', 'newer than a minute: since it opened');
  const seen = [{ t: NOW - 90000, n: 30 }, { t: NOW - 61000, n: 40 }, { t: NOW - 30000, n: 44 }, { t: NOW, n: 47 }];
  assert.equal(recentLine(seen, NOW), '7 in the last minute');
  assert.deepEqual(keepRecent(seen, NOW).map((s) => s.n), [40, 44, 47], 'one read before the minute is kept');
  assert.equal(recentLine(keepRecent(seen, NOW), NOW), '7 in the last minute');
});

test('the count path: one document read on a timer, never a listener on the answers (a room of 500)', () => {
  const api = readFileSync(here('api.js'), 'utf8');
  const live = api.slice(api.indexOf('async answerCount(id) {'), api.indexOf('create: (d) =>'));
  assert.match(live, /S\.getDoc\(S\.doc\(db, 'forms', id\)\)/);
  assert.doesNotMatch(live, /onSnapshot|getDocs|collection|responses|answers'/);
  const client = readFileSync(here('room.client.js'), 'utf8');
  assert.doesNotMatch(client, /onSnapshot|getDocs|firebase|collection\(/, 'the screen reads the count through api.answerCount only');
  assert.match(client, /api\.answerCount\(form\.id\)/);
  assert.match(client, /setInterval\(tick, api\.mock \? SAMPLE_TICK_MS : ROOM_POLL_MS\)/);
  assert.match(client, /if \(busy \|\| doc\.hidden\) return;/, 'no read while hidden, never two at once');
  assert.match(client, /clearInterval\(timer\)/);
  assert.ok(ROOM_POLL_MS >= 5000);
});

test('the sample count ticks from 42 up to 60 and holds there', async () => {
  globalThis.window = { location: { search: '?mock=1', hostname: 'localhost' } };
  try {
    const { makeApi } = await import('./api.js');
    const api = makeApi({ search: '?mock=1&as=owner', hostname: 'localhost' });
    const real = Date.now;
    let t = real();
    Date.now = () => t;
    try {
      assert.equal(await api.answerCount('sampleFormEvent1'), 42);
      t += 2600 * 3;
      assert.equal(await api.answerCount('sampleFormEvent1'), 45);
      t += 2600 * 100;
      assert.equal(await api.answerCount('sampleFormEvent1'), 60);
      assert.equal(await api.answerCount('sampleFormWeek3'), 18);
    } finally {
      Date.now = real;
    }
  } finally {
    delete globalThis.window;
  }
});

test('the way in and the screen: Share uses the phone\'s share sheet, else copies; Done, Esc and Back close; light only', () => {
  const list = readFileSync(here('list.js'), 'utf8');
  assert.match(list, /canShowInRoom\(f, Date\.now\(\)\) \? \[\{ key: 'room', label: 'Show it in the room' \}\]/);
  assert.match(list, /import\('\.\/room\.client\.js'\)/, 'loaded only when opened');
  const client = readFileSync(here('room.client.js'), 'utf8');
  assert.match(client, /navigator\.share\(\{ title: form\.title \|\| 'Form', url: link \}\)/);
  assert.match(client, /clipboard\.writeText\(link\)/);
  assert.match(client, /e\.key !== 'Escape'/);
  assert.match(client, /pushState\(\{ ptRoom: true \}, '', '#room'\)/);
  assert.match(client, /c\.inert = true/);
  assert.match(client, /wakeLock\.request\('screen'\)/);
  const css = readFileSync(here('../ui/room.css'), 'utf8');
  assert.doesNotMatch(css, /prefers-color-scheme|#(?!1D1D1F|515154|9B1C2E|FFFFFF)[0-9A-Fa-f]{6}\b/i, 'light, the inks, crimson and white only');
  assert.match(css, /\.pt-room-done \{ min-width: 44px; height: 44px;/);
  assert.match(css, /html\.pt-room-on \.pt-pt, html\.pt-room-on \.ax-now \{ visibility: hidden; \}/);
  assert.match(css, /@media \(orientation: landscape\)/);
  for (const f of ['room.view.js', 'room.client.js', 'forms.room.test.mjs', '../ui/room.css']) assert.doesNotMatch(readFileSync(here(f), 'utf8'), DASH, f);
});
