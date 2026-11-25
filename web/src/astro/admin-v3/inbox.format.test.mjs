// The new Admin (v3), Email v2: the writing box's cleaning, its plain text, the saved replies, and the faces of a
// conversation (mockups/m4-email-v2, approved 24 Nov 2026).
//   node --test web/src/astro/admin-v3/inbox.format.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { esc } from '../../static/esc.js';
import * as F from './inbox.format.js';
import * as V from './inbox.view.js';

V.useEscape(esc);
const read = (f) => readFileSync(new URL(f, import.meta.url), 'utf8');

test('Clean: only b, i, u, lists, https links, quotes, br and p are kept, with no other attribute', () => {
  const dirty = '<p style="color:red" onclick="x()">Hi <strong>there</strong> <em>you</em> <u>all</u></p><div>Line</div><ul><li class="a">one</li><li>two</li></ul><ol><li>first</li></ol><blockquote>said</blockquote>a<br>b';
  assert.equal(F.cleanRich(dirty), '<p>Hi <b>there</b> <i>you</i> <u>all</u></p><p>Line</p><ul><li>one</li><li>two</li></ul><ol><li>first</li></ol><blockquote>said</blockquote>a<br>b');
});

test('Clean: script, style, frames and handlers go; unsafe links stay words; words are escaped once', () => {
  const bad = '<script>alert(1)</script><style>p{}</style><iframe src="x"></iframe><img src=x onerror=alert(1)><a href="javascript:alert(1)">js</a><a href="http://x.org">plain http</a><a href="https://user:pw@x.org">login</a><a href="https://ok.org/a?b=1&amp;c=2" onclick="y">ok</a> 5 &lt; 6 &amp; "q"';
  const out = F.cleanRich(bad);
  assert.doesNotMatch(out, /<script|<style|<iframe|<img|onerror|onclick|javascript:|alert\(1\)<|http:\/\/x|user:pw/);
  assert.match(out, /js/);
  assert.match(out, /plain http/);
  assert.match(out, /<a href="https:\/\/ok\.org\/a\?b=1&amp;c=2" rel="noopener noreferrer">ok<\/a>/);
  assert.match(out, /5 &lt; 6 &amp; &quot;q&quot;/);
  assert.doesNotMatch(F.cleanRich('<b>open <i>never closed'), /<b>open <i>never closed$/, 'tags are balanced');
  assert.equal(F.cleanRich('<b>open <i>never closed'), '<b>open <i>never closed</i></b>');
  assert.equal(F.cleanRich('</b>stray</ul>'), 'stray');
  assert.equal(F.cleanRich('<!-- hidden --><p></p>x'), 'x');
  assert.equal(F.safeHref('https://a.org/" onmouseover="x'), '');
  assert.equal(F.safeHref('https://a.org/x'), 'https://a.org/x');
});

test('Plain text: lists, numbers, quotes and links read as a person would type them', () => {
  const t = F.richToText('<p>Hello <b>Ritu</b>,</p><ul><li>one</li><li>two</li></ul><ol><li>first</li><li>second</li></ol><blockquote>you said</blockquote><p>See <a href="https://aisafetyindia.org/apply">the form</a>.</p>');
  assert.equal(t, 'Hello Ritu,\n\n- one\n- two\n\n1. first\n2. second\n\n> you said\n\nSee the form (https://aisafetyindia.org/apply).');
  assert.equal(F.richToText('a<br>b'), 'a\nb');
  assert.equal(F.richToText('<script>x</script>'), '');
  assert.equal(F.textToRich('Hi <b>\n\nTwo\nlines'), '<p>Hi &lt;b&gt;</p><p>Two<br>lines</p>');
  assert.equal(F.richToText(F.textToRich('Same words\n\nback again')), 'Same words\n\nback again');
});

test('Saved replies: chips match the words of the message, the thanks always there, no dates or numbers in them', () => {
  assert.deepEqual(F.savedFor('Is the application still open?').map((r) => r.id), ['apply', 'thanks']);
  assert.deepEqual(F.savedFor('Can we have a call about advising?').map((r) => r.id), ['call', 'thanks']);
  assert.equal(F.savedFor('anything at all').length, 1);
  assert.ok(F.savedFor('apply call volunteer help').length <= 3, 'three at most');
  for (const r of F.SAVED) assert.doesNotMatch(r.text, /\d{1,2}\s?(Nov|Dec|Jan|am|pm)|\b20\d\d\b/, 'no dates or times: those come from Luma');
  const box = V.replyBoxHtml({ name: '<b>Ritu</b>', chips: V.mailChips('apply') });
  assert.match(box, /data-act="saved" data-saved="apply">Here is how to apply/);
  assert.match(box, /From your saved replies/);
  assert.match(box, /Reply to &lt;b&gt;Ritu&lt;\/b&gt;\.\.\./);
});

test('Faces: one per person in a conversation, never the same face for two people, never letters', () => {
  const at = (n) => new Date(Date.UTC(2026, 10, 20, 9, n)).toISOString();
  const msgs = [
    { uid: 1, date: at(1), from: { name: 'Ritu Malhotra', address: 'ritu@example.com' }, to: [], text: 'a' },
    { uid: 2, date: at(2), from: { name: 'Ritu M', address: 'RITU@example.com' }, to: [], text: 'b' },
    { uid: 3, date: at(3), from: { name: 'Dev Anand', address: 'dev@example.com' }, to: [], text: 'c' },
    { uid: 4, date: at(4), from: { name: 'AI Safety India', address: 'team@aisafetyindia.org' }, to: [], text: 'd' },
  ];
  const html = V.threadPaneHtml({ subject: 'S', count: 4 }, msgs, { now: new Date(Date.UTC(2026, 10, 21)), address: 'team@aisafetyindia.org', open: '1' });
  const seeds = [...html.matchAll(/data-avatar-seed="([^"]+)"/g)].map((m) => m[1]);
  assert.ok(seeds.length >= 2);
  const people = new Map();
  [...html.matchAll(/data-avatar-seed="([^"]+)"/g)].forEach((m) => people.set(m[1], true));
  assert.equal(new Set(seeds.filter((s) => s.startsWith('ritu'))).size, 1, 'the same person (any case of the address) keeps one face');
  assert.notEqual(seeds.find((s) => s.startsWith('ritu')), seeds.find((s) => s.startsWith('dev')), 'two people, two faces');
  assert.ok(seeds.includes('maithili'), 'our mail: Maithili’s one fixed face (AGENT-GUIDE rule 10)');
  assert.doesNotMatch(html, />AI<\/i>/, 'our mail: never an initials mark');
  assert.doesNotMatch(html, /class="ib3-av"[^>]*>(RM|DA)</, 'no initials');
  assert.match(html, /class="pt-nm" data-copy="ritu@example.com"/, 'in Email a name copies its address');
  assert.match(html, /data-ctx="msg"/, 'a right click menu on each open message');
});

test('Composer: in place (no dimmed sheet), the Reply switch, the formatting row, the writing box escaped', () => {
  const c = V.composerHtml({ mode: 'reply', to: ['Ritu'], subject: 'Re: x', text: '<script>x</script>\n\nTwo' });
  assert.doesNotMatch(c, /ib3-dim/);
  assert.match(c, /class="ib3-sheet ib3-inline"/);
  assert.match(c, /data-act="kind" data-kind="replyAll" aria-pressed="false">Reply all/);
  for (const k of ['bold', 'italic', 'underline', 'ul', 'ol', 'link', 'quote', 'clear']) assert.match(c, new RegExp(`data-fmt="${k}"`), k);
  assert.match(c, /<div id="ib3-text" class="ib3-write" contenteditable="true" role="textbox"/);
  assert.match(c, /<p>&lt;script&gt;x&lt;\/script&gt;<\/p><p>Two<\/p>/);
  assert.match(V.composerHtml({ mode: 'reply', to: ['R'], subject: 's', rich: '<b>kept</b><img src=x>' }), />\s*<b>kept<\/b><\/div>/, 'a kept draft is cleaned again');
  assert.match(c, /Ctrl Enter/);
  assert.doesNotMatch(V.composerHtml({ mode: 'new', toRaw: '', subject: '' }), /data-kind=/, 'a new email has a title, not the switch');
});

test('Files: the client keeps paste as plain words, Undo before Send, and no dash', () => {
  const client = read('./inbox.client.js');
  assert.match(client, /e\.clipboardData\?\.getData\('text\/plain'\)/);
  assert.match(client, /const UNDO_SEND_MS = 5000/);
  assert.match(client, /if \(await heldBack\(c\)\) return;/);
  assert.match(client, /c\.rich = F\.cleanRich\(box\.innerHTML\)/, 'what is read from the box is cleaned');
  for (const f of ['./inbox.format.js', './inbox.format.test.mjs']) assert.doesNotMatch(read(f), new RegExp(`[${String.fromCharCode(0x2013, 0x2014)}]`), f);
});
