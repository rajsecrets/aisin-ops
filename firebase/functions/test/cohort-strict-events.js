// A writeEvent fake that holds the cohort modules to the real contract of src/cohort/events.js (task G19): it must be
// called as writeEvent(tx, input, { db }) and the input must pass events.js buildEvent (shared/schemas/cohort.js
// eventDoc: cohortId, a known actor role, a top level object ref). Import it after the test's own shared/ resolve
// hook, so events.js finds shared/.
//
//   const strict = await strictEvents();
//   const writeEvent = strict.writeEvent;      // pass as deps.writeEvent
//   strict.seen                                // every input that passed, in order
import assert from 'node:assert/strict';

export async function strictEvents({ onWrite } = {}) {
  const ev = await import('../src/cohort/events.js');
  const seen = [];
  const writeEvent = (tx, input, opts) => {
    assert.ok(opts && (opts.db || opts.collection), 'writeEvent is called with { db } (events.js throws without it)');
    ev.buildEvent(input, new Date(0)); // throws an EventError on any shape events.js refuses
    seen.push(input);
    if (onWrite) onWrite(tx, input, opts);
    return { id: `e${seen.length}` };
  };
  return { writeEvent, seen, buildEvent: ev.buildEvent };
}
