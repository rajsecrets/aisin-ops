// Admin Feedback (G17): where the screen's records come from, and the taps that change something. Everything goes
// through callables: the browser never reads answers/, feedbackPrivate/ or digests/ (default deny, INTEGRATION-T23.md
// and INTEGRATION-G12.md), so names and words are stripped on the server for whoever may not see them.
//
//   loadFeedback(api, { cohortId, zone, viewer })   -> the input of buildFeedback (feedback.model.js)
//   callableApi(call)                               -> the api over httpsCallable (call(name) -> fn(data))
//
// The api (a fake in feedback.test.mjs, feedback.mock.js in review states):
//   overview({ cohortId, zone })      feedbackOverview (NEW, contract in INTEGRATION-G17.md): cohort, groups,
//                                     sessions with counts and scores, answers with words, people, viewer
//   digests({ cohortId })             digestList (G12)       -> { items }
//   preview({ digestId } | { cohortId, groupId, zone })   digestPreview (G12)
//   approve({ digestId })             digestApprove (G12)
//   skip({ digestId, reason })        digestSkip (G12)
//   hide({ answerId, hidden, reason, version })           feedbackHide (NEW, contract in INTEGRATION-G17.md)
//   saveSettings({ id, patch, version })                  cohortSetup { op: 'save' } (G1 admin-api.js)

export const CALLABLES = Object.freeze({
  overview: 'feedbackOverview',
  digests: 'digestList',
  preview: 'digestPreview',
  approve: 'digestApprove',
  skip: 'digestSkip',
  hide: 'feedbackHide',
  saveSettings: 'cohortSetup',
});

export async function loadFeedback(api, { cohortId, zone, viewer } = {}) {
  if (!cohortId) throw new Error('no-cohort');
  const ov = await api.overview({ cohortId, zone });
  const problems = [];
  let digests = [];
  // digestList needs the feedback power (digest.js teamOf); without it the screen shows counts and words only
  const v = ov.viewer || viewer || {};
  const mayDigests = v.role === 'admin' || (v.powers || []).includes('feedback');
  if (mayDigests) {
    try {
      digests = (await api.digests({ cohortId }))?.items || [];
    } catch (e) {
      problems.push({ what: 'digests', code: e?.code || e?.message || String(e) });
    }
  }
  return { ...ov, viewer: v, digests, problems, ...(zone ? { zone } : {}) };
}

const unwrap = async (p) => (await p)?.data;

export function callableApi(call) {
  const C = CALLABLES;
  return {
    overview: (d) => unwrap(call(C.overview)(d)),
    digests: (d) => unwrap(call(C.digests)(d)),
    preview: (d) => unwrap(call(C.preview)(d)),
    approve: (d) => unwrap(call(C.approve)(d)),
    skip: (d) => unwrap(call(C.skip)(d)),
    async hide(d) {
      const r = await unwrap(call(C.hide)(d));
      if (r?.stale) throw new Error('stale');
      return r;
    },
    saveSettings: ({ id, patch, version }) => unwrap(call(C.saveSettings)({ op: 'save', id, patch, version, reason: 'Feedback screen' })),
  };
}
