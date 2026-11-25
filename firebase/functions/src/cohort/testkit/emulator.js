// The fakes and the fast clock for the cohort functions while they run in the LOCAL functions emulator (task W9, the
// real-life run of mockups/cohort-admin/TEST-BRIEF.md section 3). The coordinator wires these in index.js only when
// inEmulator() is true; deployed functions never load this file.
//
//   import { inEmulator, emulatorServices } from './src/cohort/testkit/emulator.js'
//   if (inEmulator()) {
//     const fx = await emulatorServices({ db: getFirestore() })
//     fx.now()          the fast clock (UTC ms) the run moves through E2E_CLOCK_URL (tools/e2e-cohort.mjs)
//     await fx.sync()   re-read the clock; call at the start of every handler (cheap, cached for 250 ms)
//     fx.google         { calendar, meet } fakes (T20)       fx.slack   the T21 fake Slack client
//     fx.push           { send } fake push (T29 shape)       fx.mail    { send, queueMail } into mail/{id} (the outbox)
//   }
// Every call on a fake is also written to _testkit_calls/{id} in the emulator Firestore so the run can read it.
//
// Safety: emulatorServices() throws unless FUNCTIONS_EMULATOR is "true", the project is demo-aisin and every emulator
// host is local (guard.js). Nothing here can reach Google, Slack, FCM or a mail server: there is no client to reach them.

import { assertSafeEnv, projectOf, DEMO_PROJECT, TestkitEnvError } from './guard.js';

export const CLOCK_DOC = '_testkit/clock';
export const CALLS = '_testkit_calls';

export function inEmulator(env = process.env) {
  return env.FUNCTIONS_EMULATOR === 'true' && projectOf(env) === DEMO_PROJECT && !!env.FIRESTORE_EMULATOR_HOST;
}

// The fast clock as an offset on the wall clock: the clock server stores { now, wall } (both ms) at each move
export function clockFrom(doc, wallNow = Date.now()) {
  if (!doc || !Number.isFinite(doc.now) || !Number.isFinite(doc.wall)) return wallNow;
  return doc.now + Math.max(0, wallNow - doc.wall);
}

// Wrap every function of a fake so each call is also recorded in Firestore (best effort: a failed write never fails the call)
function recorded(name, target, db, nowFn) {
  return new Proxy(target, {
    get(obj, prop, recv) {
      const v = Reflect.get(obj, prop, recv);
      if (typeof v !== 'function') return v;
      return async (...args) => {
        let note;
        try {
          note = JSON.parse(JSON.stringify(args[0] ?? null));
        } catch {
          note = String(args[0]);
        }
        db.collection(CALLS).add({ service: name, method: String(prop), args: note, at: new Date(nowFn()) }).catch(() => {});
        return v.apply(obj, args);
      };
    },
  });
}

export async function emulatorServices({ db, env = process.env } = {}) {
  if (env.FUNCTIONS_EMULATOR !== 'true') throw new TestkitEnvError('emulatorServices runs only inside the functions emulator (FUNCTIONS_EMULATOR=true)');
  assertSafeEnv({ mode: 'emulator', env });
  if (!db) throw new TypeError('emulatorServices needs { db }: the emulator Firestore');

  await import('./shared-hook.js');
  const fakes = await import('./fakes.js');
  let doc = null;
  let readAt = 0;
  const now = () => clockFrom(doc);
  // fresh: always read (a job the clock fires right after a move must see that move, not a 250 ms old copy)
  const sync = async (fresh = false) => {
    if (!fresh && Date.now() - readAt < 250) return now();
    const s = await db.doc(CLOCK_DOC).get();
    doc = s.exists ? s.data() : null;
    readAt = Date.now();
    return now();
  };
  await sync();

  const google = fakes.fakeGoogle({ insideDomain: 'aisafetyindia.org' });
  const slack = fakes.fakeSlack({});
  const push = fakes.fakePush({ clock: { now } });
  // mail: the same mail/{id} outbox the site uses; the sendMail trigger finds no mailbox settings in the emulator
  const mailOut = {
    async send(m) {
      const ref = await db.collection('mail').add({ ...JSON.parse(JSON.stringify(m ?? {})), testkit: true, createdAt: new Date(now()) });
      return { id: ref.id };
    },
  };
  mailOut.queueMail = mailOut.send;

  return {
    now,
    sync,
    google: { calendar: recorded('calendar', google.calendar, db, now), meet: recorded('meet', google.meet, db, now), raw: google },
    slack: recorded('slack', slack.client, db, now),
    slackRaw: slack,
    push: recorded('push', push, db, now),
    mail: recorded('mail', mailOut, db, now),
  };
}
