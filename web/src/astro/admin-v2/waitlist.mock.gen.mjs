// Writes waitlist.mock.json (the review states of the waitlist screen) from buildView in
// firebase/functions/src/cohort/waitlist.js, so every time in it comes from shared/time.js. Made-up people.
//   node src/astro/admin-v2/waitlist.mock.gen.mjs
import { registerHooks } from 'node:module';
import { writeFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
const ROOT = fileURLToPath(new URL('../../../', import.meta.url)).split(String.fromCharCode(92)).join('/');
const BUNDLE = pathToFileURL(`${ROOT}firebase/functions/shared/`).href, SOURCE = pathToFileURL(`${ROOT}shared/`).href;
registerHooks({ resolve(s, c, n) { if (c.parentURL && s.startsWith('.')) { const u = new URL(s, c.parentURL).href; if (u.startsWith(BUNDLE)) return n(SOURCE + u.slice(BUNDLE.length), c); } return n(s, c); } });
const { buildView, key } = await import(pathToFileURL(`${ROOT}firebase/functions/src/cohort/waitlist.js`).href);
const H = 3600e3, ZONE = 'Asia/Kolkata';
const FIRST = Date.parse('2030-01-10T03:30:00Z'), LAST = FIRST + 10 * 24 * H;
const cohort = { id: 'cohort-demo', name: 'Demo cohort', homeZone: ZONE, tracks: [{ id: 'tech', name: 'Technical AI Safety' }, { id: 'gov', name: 'AI Governance' }],
  settings: { windows: { 'waitlist.firstOfferAt': new Date(FIRST).toISOString(), 'waitlist.lastOfferAt': new Date(LAST).toISOString() }, automations: {} } };
const P = { tech: [['Meera Joshi', 'Asia/Kolkata'], ['Arjun Rao', 'Asia/Kolkata'], ['Sara Khan', 'Asia/Karachi'], ['Tom Ellis', 'Europe/London'], ['Nisha Verma', 'Asia/Kolkata'], ['Kabir Sen', 'Asia/Kolkata'], ['Leela Das', 'Asia/Dubai'], ['Omar Farooq', 'Asia/Karachi'], ['Priya Nair', 'Asia/Kolkata']],
  gov: [['Ritu Malhotra', 'Asia/Kolkata'], ['Dev Anand', 'Asia/Singapore'], ['Hana Ito', 'Asia/Kolkata']] };
function scene(track, state) {
  const now = state === 'before' ? FIRST - 30 * H : state === 'closed' ? LAST + 5 * H : FIRST + 26 * H;
  const names = new Map(), entries = [], offers = [], members = [];
  const people = state === 'empty' ? [] : P[track];
  people.forEach(([n, tz], i) => { names.set(`u${i}`, { name: n, tz }); entries.push({ id: `${track}${i}`, personId: `u${i}`, rank: i + 1, state: 'Waiting', offeredCount: 0 }); });
  const seats = track === 'tech' ? 24 : 12;
  for (let i = 0; i < seats; i++) { offers.push({ id: `d${i}`, kind: 'decision', state: 'Confirmed' }); members.push({ role: 'participant', status: 'Confirmed' }); }
  const offer = (e, st, sentAgo, reminders) => { const sentAt = now - sentAgo * H; const id = `wl_${e.id}_1`; offers.push({ id, kind: 'waitlist', state: st, sentAt, expiresAt: sentAt + 48 * H, reminderAts: [sentAt + 24 * H, sentAt + 42 * H], remindersSent: reminders }); Object.assign(e, { lastOfferId: id, offeredCount: 1 }); };
  const approvals = [];
  if (people.length && state !== 'before') {
    if (track === 'tech') {
      entries[0].state = 'Joined'; offer(entries[0], 'Confirmed', 40, [1]); offers.find((o) => o.id === 'd0').state = 'Declined'; members.pop(); members.push({ role: 'participant', status: 'Confirmed' });
      entries[1].state = 'Passed'; offer(entries[1], 'Expired', 60, [1, 2]); offers.find((o) => o.id === 'd1').state = 'Declined'; members.pop();
      entries[2].state = 'Offered'; offer(entries[2], 'Sent', 26, [1]); offers.find((o) => o.id === 'd2').state = 'Declined'; members.pop();
    } else { entries[0].state = 'Offered'; offer(entries[0], 'Sent', 3, []); offers.find((o) => o.id === 'd0').state = 'Declined'; members.pop(); }
  }
  if (state === 'ask' && people.length) { offers.find((o) => o.id === 'd5').state = 'Declined'; members.pop(); offers.find((o) => o.id === 'd6').state = 'Declined'; members.pop(); approvals.push({ id: key('waitlistOffer', cohort.id, track), kind: 'waitlistOffer', payload: { seats: 2 } }); cohort.settings.automations['auto.waitlistOffer'] = 'AskFirst'; }
  if (state === 'paused') approvals.push({ id: key('lowConfirmRate', cohort.id, track), kind: 'lowConfirmRate', payload: { confirmedShare: 62, bounceShare: 4, minShare: 70 } });
  if (state === 'closed') entries.filter((e) => e.state === 'Waiting').forEach((e) => { e.state = 'Closed'; });
  if (state === 'open' && track === 'tech') entries[6].state = 'Removed';
  const list = { releasedAt: state === 'before' || state === 'paused' ? null : FIRST, pausedAt: state === 'paused' ? FIRST : null };
  const v = buildView({ cohort, trackId: track, list, entries, offers, members, names, zone: ZONE, home: ZONE, now, approvals });
  for (const a of v.approvals) if (a.kind === 'waitlistOffer') a.payload.seats = v.seats.free;
  cohort.settings.automations = {};
  return v;
}
const states = ['open', 'ask', 'paused', 'before', 'closed', 'empty'];
const views = Object.fromEntries(states.map((s) => [s, { tech: scene('tech', s), gov: scene('gov', s) }]));
const out = { mock: true, _note: 'Review states for the waitlist screen. Made-up people. Generated from buildView in firebase/functions/src/cohort/waitlist.js; every time is from shared/time.js.', cohortId: cohort.id, tracks: cohort.tracks.map((t) => ({ id: t.id, name: t.name, count: views.open[t.id].counts.Waiting + views.open[t.id].counts.Offered })), views };
writeFileSync(`${ROOT}src/astro/admin-v2/waitlist.mock.json`, `${JSON.stringify(out, null, 1)}\n`);
console.log('ok', Object.keys(views).length);
