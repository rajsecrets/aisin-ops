// Times and groups (T18): the live API, through Firebase callables in asia-south1. The browser reads nothing from
// Firestore itself: one callable returns the board already checked for the caller's powers, with names and the
// anchors resolved to instants, and every change goes through a callable that checks the powers again, the version
// each group was read at (LOGIC 4.4), the guards of LOGIC 2.6, and writes an event for each state change (T02).
// The callables are listed in INTEGRATION-T18.md; groups.mock.js is the same interface in memory.
//
//   load({ cohortId })                                    -> board data (shape below)
//   saveGroups({ cohortId, changes: [{ groupId, memberUids, facilitatorUids, version }] }) -> { versions }
//   suggestAgain({ cohortId, trackId })                   -> board data (E19 run again for the track)
//   publish({ cohortId, trackId, typedTrackName, sizesConfirmed, clashesConfirmed }) -> { undoToken, seconds }
//   undo({ cohortId, undoToken })                         -> { ok }
//   notPlaced({ cohortId, uid, action: 'closest'|'moreHours'|'nextCohort', groupId? }) -> { ok }
//
// Board data: { cohort, homeZone, anchors: { firstWeekStart, confirmDeadlineAt, publishAt } (instants, ms),
//   now (ms, server clock), me: { uid, name, zone, admin, powers }, testMode, counts: { accepted },
//   people: [{ uid, name, role, trackId, status, tz, availability, maxGroups?, unavailableDates? }],
//   groups: [{ id, trackId, name, status, facilitatorUids, memberUids, capacity, schedule, version }] }

const REGION = 'asia-south1';
const NAMES = {
  load: 'cohortGroupsBoard',
  saveGroups: 'cohortGroupsSave',
  suggestAgain: 'cohortGroupsSuggest',
  publish: 'cohortGroupsPublish',
  undo: 'cohortGroupsUndo',
  notPlaced: 'cohortNotPlacedAction',
};

export async function liveApi() {
  const fb = await import(/* @vite-ignore */ '/firebase/firebase-auth.js');
  const F = await import(/* @vite-ignore */ `${fb.SDK}/firebase-functions.js`);
  const fns = F.getFunctions(fb.app, REGION);
  if (fb.EMULATOR) F.connectFunctionsEmulator(fns, location.hostname, 5001);
  const call = (name) => async (args) => {
    try {
      return (await F.httpsCallable(fns, name)(args)).data;
    } catch (e) {
      // functions/aborted: a version moved (someone else changed it); keep the code, drop the prefix
      throw Object.assign(new Error(e?.message || 'failed'), { code: String(e?.code || '').replace(/^functions\//, '') });
    }
  };
  const api = Object.fromEntries(Object.entries(NAMES).map(([k, n]) => [k, call(n)]));
  return { api, auth: fb.auth };
}
