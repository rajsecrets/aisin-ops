// Idempotency keys for the cohort system v2 (2.11, task T02). Pure: no Firestore, no clock.
//
// LOGIC.md 0.2 rule 5 and I42: every scheduled job is named {objectId}:{job}:{version}. Moving or cancelling the object
// bumps its version, so a job that fires with an old version does nothing (isCurrent). LOGIC 3.3 rule 4 and I31: every
// message carries a dedupeKey (template, object, version and the recipient), so nobody gets the same message about the
// same object version twice. E21: a calendar write is keyed by instance id + version.
//
//   jobKey(objectId, job, version)          'sess_42:feedbackOpen:3'
//   parseJobKey(key)                        { objectId, job, version }, or null for anything else
//   isCurrent(key, version)                 true only when the key was made for this exact version
//   nextVersion(version)                    version + 1 (an absent version counts as 0)
//   dedupeKey(template, objectId, version, toPersonId?)   'groupAnnounced:grp_A:2:uid123'
//   calendarRequestId(instanceId, version)  'inst_7-v4': the Google Calendar requestId for that write
//   taskName(key)                           a Cloud Tasks task id for a key (hash first, then the readable key)
//   eventIdFor(key)                         the events/{id} an idempotent change writes (see events.js once())
//
// Every part is checked: a wrong part throws a TypeError at once, so a bad key never reaches a queue or the database.

import { createHash } from 'node:crypto';

// an object id we make (cohort-2, grp_A, a Firestore auto id, cohort-2_uid): the V2 ID pattern, a little longer for
// member ids ({cohortId}_{uid} is up to 230 characters)
const OBJECT_ID = /^[A-Za-z0-9_-]{1,230}$/;
// a job or template name: lower camel case (feedbackOpen, reminder24h, groupAnnounced)
const NAME = /^[a-z][A-Za-z0-9]{0,59}$/;
const SEP = ':';

const hash = (s) => createHash('sha256').update(s, 'utf8').digest('hex');

function need(ok, what, value) {
  if (!ok) throw new TypeError(`cohort keys: bad ${what}: ${JSON.stringify(value)?.slice(0, 80)}`);
}
const checkId = (id, what = 'object id') => need(typeof id === 'string' && OBJECT_ID.test(id), what, id);
const checkName = (n, what) => need(typeof n === 'string' && NAME.test(n), what, n);
const checkVersion = (v) => need(Number.isSafeInteger(v) && v >= 0, 'version', v);

export function jobKey(objectId, job, version) {
  checkId(objectId);
  checkName(job, 'job name');
  checkVersion(version);
  return [objectId, job, version].join(SEP);
}

export function parseJobKey(key) {
  if (typeof key !== 'string') return null;
  const parts = key.split(SEP);
  if (parts.length !== 3) return null;
  const [objectId, job, v] = parts;
  if (!OBJECT_ID.test(objectId) || !NAME.test(job) || !/^(0|[1-9][0-9]{0,15})$/.test(v)) return null;
  const version = Number(v);
  return Number.isSafeInteger(version) ? { objectId, job, version } : null;
}

// A job that fires checks this against the object it read: false means the object moved on, do nothing.
// An object with no version field counts as version 0.
export function isCurrent(key, currentVersion) {
  const p = typeof key === 'string' ? parseJobKey(key) : key;
  if (!p || !Number.isSafeInteger(p.version)) return false;
  return p.version === (currentVersion ?? 0);
}

export function nextVersion(version) {
  const v = version ?? 0;
  checkVersion(v);
  return v + 1;
}

// LOGIC 3.3 rule 4 names template + object id + object version. I31 is per person ("no person gets the same message
// about the same object version twice"), so a message sent to many people (a group announcement) adds the recipient.
export function dedupeKey(template, objectId, version, toPersonId) {
  checkName(template, 'template');
  checkId(objectId);
  checkVersion(version);
  const parts = [template, objectId, version];
  if (toPersonId !== undefined) {
    checkId(toPersonId, 'recipient id');
    parts.push(toPersonId);
  }
  return parts.join(SEP);
}

// Google Calendar's conferenceData createRequest.requestId and our own write id (E21): the same instance and version
// always give the same id, so a retried write asks for the same Meet link instead of a second one.
export function calendarRequestId(instanceId, version) {
  checkId(instanceId, 'instance id');
  checkVersion(version);
  return `${instanceId}-v${version}`;
}

// Cloud Tasks task ids allow only letters, digits, '_' and '-', at most 500 characters, and Google advises against
// ids that share a long prefix (they crowd one shard). So: 16 hex characters of the key's hash, then the key with
// ':' made '_' for people reading the queue. The hash makes it unique even when two keys read the same after the swap.
// A task id can not be reused for about an hour after the task ran or was deleted, which is the dedupe we want.
export const TASK_NAME_MAX = 500;
export function taskName(key) {
  need(typeof key === 'string' && key.length > 0, 'key', key);
  const readable = key.replace(/[^A-Za-z0-9_-]/g, '_');
  return `${hash(key).slice(0, 16)}_${readable}`.slice(0, TASK_NAME_MAX);
}

// The events/{id} of the change a key stands for: 'k' and 40 hex characters of the key's hash (matches V2 ID).
// The same key always gives the same id, so a retried job finds its own entry and stops (events.js once()).
export function eventIdFor(key) {
  need(typeof key === 'string' && key.length > 0 && key.length <= 1500, 'key', key);
  return `k${hash(key).slice(0, 40)}`;
}
