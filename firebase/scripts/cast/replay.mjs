// replayCast(): bring a freshly seeded cast (build.mjs, day 0) up to "now" when week 1 started in the past, so the
// local portal opens mid-cohort with a real history: the fast clock walks forward through every session that has
// started, and at each step the cast does what stories.md says through the REAL callables (signed in on the Auth
// emulator as that person), while the clock hook fires every due job of the T04 ledger in between (windows open,
// close and go final, check-in deadlines, at risk and out of reach, Needs you items, emails into mail/).
//
//   await replayCast({ cast, clock, db, until = Date.now(), log })
//     cast   buildCast() output      clock  the clock hook ({ move(ms) }, testkit/clock-server.js)
//     db     firebase-admin Firestore of the EMULATOR (reads only: group members and visitors at a session)
//   -> { steps, calls, failed: [text] }   a failed call is logged and the replay goes on
//
// Where the replay departs from stories.md so the state "today" shows each kind of work (all noted in its log):
//   - Prateek Jain misses Technical C weeks 1 and 2 (the story: 2 and 3), so his removal waits in Needs you now
//   - Technical B week 2 gets no check-in (missing check-in item); Governance F week 2 is checked in Not held
//     (a new date is due); Kabir checks in Governance E week 2 Held with a note for Rohan
//   - Rahul Verma and Oliver Bennett leave through Leave the course (the seed has no decision offers to decline)
// Emulator only: the callables go to 127.0.0.1 and the guard of the caller (tools/e2e-cohort.mjs) has run.

import { CAST_PASSWORD } from './people.mjs';
import { GROUPS } from './people.mjs';
import { atLocalTime, addDaysToDate } from '../../../shared/time.js';

const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const AUTH = 'http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo-key';
const FN = 'http://127.0.0.1:5001/demo-aisin/asia-south1';

const NOTES = ['Clear and well paced.', 'The case study helped a lot.', 'Good discussion, a bit rushed at the end.', 'Loved the breakout pairs.', 'More time on the readings next week, please.', ''];

export async function replayCast({ cast, clock, db, until = Date.now(), log = () => {} }) {
  const { cohortId, firstWeekStart, people } = cast;
  const uid = (ref) => `cast-${ref}`;
  const byRef = new Map(people.map((x) => [x.ref, x]));
  const G = (ref) => `${cohortId}-${ref}`;
  const failed = [];
  let calls = 0;

  // ---------- signed-in callables ----------
  const tokens = new Map();
  async function token(ref) {
    const t = tokens.get(ref);
    if (t && Date.now() - t.at < 40 * MIN) return t.id;
    const r = await fetch(AUTH, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: byRef.get(ref).email, password: CAST_PASSWORD, returnSecureToken: true }) });
    const j = await r.json();
    if (!j.idToken) throw new Error(`sign-in ${ref}: ${JSON.stringify(j.error || j)}`);
    tokens.set(ref, { id: j.idToken, at: Date.now() });
    return j.idToken;
  }
  async function call(ref, fn, data, why) {
    calls++;
    try {
      const r = await fetch(`${FN}/${fn}`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${await token(ref)}` }, body: JSON.stringify({ data }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || j.error) {
        const text = `${why}: ${fn} as ${ref} -> ${r.status} ${j.error?.message || ''} ${JSON.stringify(j.error?.details || '')}`.trim();
        failed.push(text);
        log(`  refused ${text}`);
        return null;
      }
      return j.result ?? null;
    } catch (e) {
      failed.push(`${why}: ${fn} as ${ref} -> ${e.message}`);
      log(`  failed ${why}: ${e.message}`);
      return null;
    }
  }

  // ---------- the timeline ----------
  const steps = [];
  const at = (t, what, run) => steps.push({ t, what, run });
  const dayAt = (day, hhmm) => atLocalTime(addDaysToDate(firstWeekStart, day - 1), hhmm, 'Asia/Kolkata');
  const L = cast.docs.find((d) => d.path === `cohorts/${cohortId}`).data.sessionLengthMin;
  const startOf = (g, k) => atLocalTime(addDaysToDate(firstWeekStart, 7 * (k - 1) + g.weekday), g.startLocal, g.tz);

  // who leaves, switches or asks, on the story's day (9:00 or 10:00 IST)
  // the waitlist offers until a week after week 1 starts (waitlist.lastOfferAt in the cohort's dates)
  const offerOf = async (ref) => {
    const q = await db.collection('offers').where('cohortId', '==', cohortId).get();
    const o = q.docs.map((d) => ({ id: d.id, ...d.data() })).filter((x) => [x.personId, x.uid, x.personUid].includes(uid(ref)));
    return o.sort((a, b) => (b.version ?? 0) - (a.version ?? 0))[0] || null;
  };
  at(dayAt(1, '09:00'), 'Rahul Verma leaves before session 1 (his seat goes to the waitlist)', () => call('p03', 'leaveCourse', { cohortId, secondScreen: true }, 'Rahul leaves'));
  at(dayAt(2, '09:00'), 'Oliver Bennett leaves (his seat goes to the waitlist)', () => call('p24', 'leaveCourse', { cohortId, secondScreen: true }, 'Oliver leaves'));
  at(dayAt(2, '10:00'), 'Tenzin Dolma accepts her waitlist offer with her free hours', async () => {
    const o = await offerOf('p46');
    if (!o) return failed.push('Tenzin accepts: no offer for her');
    const x = byRef.get('p46');
    return call('p46', 'confirmPlace', { offerId: o.id, slots: x.plannedAvailability || [], zone: x.zone }, 'Tenzin accepts');
  });
  at(dayAt(5, '10:00'), 'Emily Zhang declines her waitlist offer (if she has one)', async () => {
    const o = await offerOf('p48');
    if (!o || o.state !== 'Sent') return log('  Emily has no open offer');
    return call('p48', 'declinePlace', { offerId: o.id, secondScreen: true }, 'Emily declines');
  });
  at(dayAt(8, '10:00'), 'Daniel asks to switch to Technical D', () => call('p15', 'askGroupSwitch', { cohortId, toGroupId: G('tech-d'), reason: 'The Saturday time suits my work week.', previewShown: true }, 'Daniel switch'));
  at(dayAt(9, '10:00'), 'Gaurav leaves the course', () => call('p32', 'leaveCourse', { cohortId, secondScreen: true }, 'Gaurav leaves'));
  at(dayAt(10, '10:00'), 'Fatima asks to change track', () => call('p21', 'askTrackChange', { cohortId, toGroupId: G('gov-e'), reason: 'My work is moving into policy.', previewShown: true }, 'Fatima asks'));
  at(dayAt(11, '11:00'), 'Meera approves the track change', async () => {
    const q = await db.collection('requests').where('cohortId', '==', cohortId).where('requesterUid', '==', uid('p21')).get();
    const req = q.docs.map((d) => ({ id: d.id, ...d.data() })).find((r) => r.kind === 'switchTrack');
    if (!req) return failed.push('Meera approves: no track change request from Fatima');
    return call('op-meera', 'decideRequest', { requestId: req.id, decision: 'approve', version: req.version, groupId: G('gov-e') }, 'Meera approves');
  });
  at(dayAt(12, '10:00'), 'Kavya books Technical A week 3', () => call('p18', 'bookWeekSwitch', { cohortId, hostSessionId: `${G('tech-a')}-s3` }, 'Kavya books'));

  // every session that has started: the check-in and the feedback forms just after it ends
  const special = {
    // [groupRef]-[k]: { checkIn: result | null (none), by, note, skip: [refs who send no form] }
    'tech-c-1': { skip: ['p20'] },
    'tech-c-2': { skip: ['p19', 'p20'] },
    'tech-b-2': { checkIn: null },
    'gov-f-2': { checkIn: 'NotHeld', note: 'I was unwell; I will offer a new date this week.', noForms: true },
    'gov-e-2': { by: 'op-kabir', note: 'Ran an hour late (19:30 to 21:00 IST). Written for Rohan, who is offline.' },
    'tech-a-3': { skip: ['p05', 'p08'] },
  };
  for (const g of GROUPS) {
    for (let k = 1; k <= 3; k++) {
      const s = startOf(g, k);
      const sid = `${G(g.ref)}-s${k}`;
      const sp = special[`${g.ref}-${k}`] || {};
      const fac = sp.by || g.fac;
      const end = s + L * MIN;
      if (sp.checkIn !== null) {
        at(end + 5 * MIN, `${g.name} week ${k}: check-in ${sp.checkIn || 'Held'}`, () =>
          call(fac, 'submitCheckIn', { sessionId: sid, result: sp.checkIn || 'Held', ...(sp.note ? { note: sp.note } : {}), confirmLow: true }, `${sid} check-in`),
        );
      }
      if (sp.noForms) continue;
      at(end + 20 * MIN, `${g.name} week ${k}: feedback forms`, async () => {
        const grp = (await db.doc(`groups/${G(g.ref)}`).get()).data() || {};
        const ses = (await db.doc(`sessions/${sid}`).get()).data() || {};
        const uids = [...new Set([...(grp.memberUids || []), ...(ses.visitorUids || [])])];
        let i = 0;
        for (const u of uids) {
          const ref = u.replace(/^cast-/, '');
          if ((sp.skip || []).includes(ref)) continue;
          i++;
          const answers = { value: 6 + (i % 5), facilitation: 7 + (i % 4), prep: ['Under 30 min', '30 to 60 min', '1 to 1.5 h'][i % 3] };
          const note = NOTES[i % NOTES.length];
          if (note) answers.worked = note;
          await call(ref, 'sendFeedback', { sessionId: sid, answers, clientId: `cast${sid.replace(/[^A-Za-z0-9]/g, '')}${ref}`.slice(0, 64) }, `${sid} form`);
        }
      });
    }
  }

  // ---------- walk the clock ----------
  const due = steps.filter((x) => x.t <= until).sort((a, b) => a.t - b.t);
  let last = 0;
  const moveTo = async (t) => {
    if (t <= last) return;
    last = t;
    const fired = await clock.move(t);
    if (fired) log(`  ${new Date(t).toISOString()} ${fired} jobs fired`);
  };
  let t0 = due.length ? due[0].t - HOUR : until;
  for (const st of due) {
    // fire the jobs in between in 6 hour steps, so they run near their own time and in order
    for (let t = t0 + 6 * HOUR; t < st.t; t += 6 * HOUR) await moveTo(t);
    await moveTo(st.t);
    log(`${new Date(st.t).toISOString()} ${st.what}`);
    await st.run();
    // a held Leave or switch commits after its 10 second Undo
    await moveTo(st.t + 30 * 1000);
    t0 = st.t;
  }
  for (let t = t0 + 6 * HOUR; t < until; t += 6 * HOUR) await moveTo(t);
  // the replay took a while: end on the wall clock, so the portal runs on real time from here
  await moveTo(Math.max(until, Date.now()));
  return { steps: due.length, calls, failed };
}
