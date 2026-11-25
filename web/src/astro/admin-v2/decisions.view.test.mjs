// Task T12: the Decisions screen's markup (decisions.view.js), its sample data and its page files.
//   node --test src/astro/admin-v2/decisions.view.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, test } from 'node:test';

const V = await import('./decisions.view.js');
const { esc: sharedEsc } = await import('../../static/esc.js');
const here = (f) => readFileSync(new URL(f, import.meta.url), 'utf8');
const MOCK = JSON.parse(here('./decisions.mock.json'));
const NOW = 1_000_000;
const tas = () => structuredClone(MOCK.tracks[0]);

describe('the Decisions screen markup', () => {
  test('its escape is the shared one', () => {
    for (const v of [`<a href="x" title='y'>&</a>`, null, undefined, 0, 'plain']) assert.equal(V.esc(v), sharedEsc(v));
  });
  test('a ready track: counts, chip and Check and send for someone who may send', () => {
    const h = V.trackCard(tas(), { now: NOW, canSend: true });
    assert.match(h, /data-state="ready"/);
    assert.match(h, /Ready to send/);
    assert.match(h, /data-act="open" data-track="technical"/);
    // calm pass: the counts are one line in the row; the sheet keeps them as a list
    assert.match(h, /12 accepted, 5 waitlist, 6 not this time, 2 interview, 1 facilitator/);
    assert.match(V.countsRow(tas().counts), /<dt>Not this time<\/dt><dd>6<\/dd>.*<dt>Facilitators<\/dt><dd>1<\/dd>/);
  });
  test('someone without approve sees why, not the button', () => {
    const h = V.trackCard(tas(), { now: NOW, canSend: false });
    assert.doesNotMatch(h, /data-act="open"/);
    assert.match(h, /Decide places and Approve/);
  });
  test('blocked: the reason in words and no send button', () => {
    const t = { ...tas(), blocks: [{ code: 'unscored', n: 4 }] };
    const h = V.trackCard(t, { now: NOW, canSend: true });
    assert.equal(V.cardState(t, NOW), 'blocked');
    assert.match(h, /4 applications still to score/);
    assert.doesNotMatch(h, /data-act="open"/);
  });
  test('over seats alone still opens the sheet, where the sender confirms', () => {
    const t = { ...tas(), blocks: [{ code: 'overSeats', n: 2 }] };
    assert.match(V.trackCard(t, { now: NOW, canSend: true }), /data-act="open"/);
    const s = V.sheet({ ...t, cohort: MOCK.cohort }, { typed: 'Technical AI Safety' });
    assert.match(s, /id="dz-over"/);
    assert.match(s, /data-act="send" disabled/);
    assert.doesNotMatch(V.sheet({ ...t, cohort: MOCK.cohort }, { typed: 'Technical AI Safety', overSeatsConfirmed: true }), /data-act="send" disabled/);
  });
  test('held: a countdown and Undo; Off: its own state', () => {
    const t = { ...tas(), held: { batchId: 'b1', runAt: NOW + 7_200 } };
    const h = V.trackCard(t, { now: NOW, canSend: true });
    assert.match(h, /Sending 26 decisions in 8 seconds\./);
    assert.match(h, /data-act="undo" data-batch="b1"/);
    assert.equal(V.cardState({ ...tas(), mode: 'off', blocks: [{ code: 'off' }] }, NOW), 'off');
    assert.equal(V.cardState({ ...t }, NOW + 9_000), 'sending');
  });
  test('the sheet: track in the band, what each email says, the deadline, the people folded by outcome', () => {
    const s = V.sheet({ ...tas(), cohort: MOCK.cohort }, {});
    assert.match(s, /role="dialog" aria-modal="true"/);
    assert.match(s, /<div class="dz-band"><span>Cohort Sample<\/span><b>Technical AI Safety<\/b><\/div>/);
    assert.match(s, /Accepted people confirm by <b>Wed 13 Jan, 11:59 pm IST<\/b>/);
    assert.match(s, /Their place on the list is never shown/);
    assert.match(s, /<summary>Waitlist <span>5<\/span><\/summary>/);
    assert.match(s, /<b class="dz-rank">1<\/b>Dev Malhotra/);
    assert.match(s, /scored but not decided/);
  });
  test('Send stays off until the track name is typed (G-B1); case and spaces do not matter', () => {
    const p = { ...tas(), cohort: MOCK.cohort };
    assert.match(V.sheet(p, { typed: '' }), /data-act="send" disabled/);
    assert.match(V.sheet(p, { typed: 'AI Governance' }), /data-act="send" disabled/);
    assert.doesNotMatch(V.sheet(p, { typed: '  technical   ai safety ' }), /data-act="send" disabled/);
    assert.equal(V.typedOk('', { name: '' }), false);
  });
  test('names from the data are escaped', () => {
    const p = { ...tas(), cohort: { name: '<b>x</b>' }, people: [{ id: 'z', name: '<img src=x onerror=alert(1)>', outcome: 'accepted', role: 'participant' }] };
    const s = V.sheet(p, { typed: '"><script>' });
    assert.doesNotMatch(s, /<img src=x/);
    assert.doesNotMatch(s, /<b>x<\/b>/);
    assert.doesNotMatch(s, /"><script>/);
  });
  test('long lists show 200 and say how many more', () => {
    const people = Array.from({ length: 230 }, (_, i) => ({ id: `p${i}`, name: `P ${i}`, outcome: 'rejected', role: 'participant' }));
    assert.match(V.sheet({ ...tas(), cohort: MOCK.cohort, people }, {}), /and 30 more/);
  });
  test('every block and warning code the server sends has its own words', () => {
    const codes = ['v1', 'off', 'noZone', 'unscored', 'unknownStatus', 'bothRoles', 'noDeadline', 'deadlinePassed', 'noBookingLink', 'held', 'empty', 'tooMany', 'overSeats', 'undecided', 'waitingInterview', 'testMode'];
    const fallback = V.noteText({ code: 'nope' });
    for (const code of codes) assert.notEqual(V.noteText({ code, n: 2 }), fallback, code);
    assert.equal(V.noteText({ code: 'unscored', n: 1 }), '1 application still to score. Decisions wait until every one in the track is scored.');
  });
  test('the toast and error words', () => {
    assert.match(V.toast({ total: 1, trackName: 'AI Governance', left: 9, batchId: 'b' }), /Sending 1 decision for AI Governance in 9 s\..*Undo/);
    assert.equal(V.errorText({ message: 'internal' }), 'Something went wrong. Nothing was sent. Try again in a minute.');
    assert.equal(V.errorText({ message: 'Type the track name, X, to send.' }), 'Type the track name, X, to send.');
  });
  test('the page lists every track and a cohort with none says so', () => {
    const h = V.page({ cohort: MOCK.cohort, tracks: MOCK.tracks, canSend: true }, { now: NOW });
    assert.equal((h.match(/class="dz-card"/g) || []).length, 2);
    assert.match(V.page({ cohort: MOCK.cohort, tracks: [] }, { now: NOW }), /no tracks yet/);
  });
});

describe('the page files', () => {
  const files = ['decisions.view.js', 'decisions.client.js', 'decisions.body.html', 'decisions.css', 'decisions.mock.json', 'INTEGRATION-T12.md'];
  test('no em or en dash anywhere', () => {
    for (const f of files) assert.doesNotMatch(here(`./${f}`), /[—–]/, f);
    assert.doesNotMatch(readFileSync(new URL('../../../../firebase/functions/src/cohort/decisions.js', import.meta.url), 'utf8'), /[—–]/);
  });
  test('the body holds __DATA__ and __SCRIPT__ exactly once each', () => {
    const b = here('./decisions.body.html');
    assert.equal(b.split('__DATA__').length, 2);
    assert.equal(b.split('__SCRIPT__').length, 2);
  });
  test('view and client join into one module that parses (no imports at the top of either)', async () => {
    const src = `${here('./decisions.view.js')}\n${here('./decisions.client.js')}`;
    assert.doesNotMatch(src, /^import /m);
    const { Script } = await import('node:vm');
    // parse only: as a function body with the exports turned into plain declarations
    assert.doesNotThrow(() => new Script(`(async () => {${src.replace(/^export /gm, '')}\n})`));
  });
  test('the sample data is fictional and has no email addresses', () => {
    assert.doesNotMatch(here('./decisions.mock.json'), /@/);
    assert.equal(MOCK.tracks[0].people.length, MOCK.tracks[0].total);
  });
  test('the stylesheet uses brand tokens, no raw crimson', () => {
    assert.doesNotMatch(here('./decisions.css'), /#9B1C2E/i);
  });
});
