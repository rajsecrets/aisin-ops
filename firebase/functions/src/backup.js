// Nightly Firestore backup: starts a managed export of the whole (default) database to Cloud Storage.
//
// The export runs inside Google (the function only asks for it and returns), so the function itself takes
// a second or two. Each night lands in its own folder:  gs://aisafetyindia-nov2026-backups/firestore/2026-10-21T21-00Z/
// A 30 day lifecycle rule on the bucket deletes old folders (see BLAZE.md, section 4). Restore: docs/RESTORE.md.
//
// The check of last night's export (Phase 7, item 3), OFF while BACKUP_CHECK_ENABLED (src/config.js) is false: the same
// nightly run first asks Google how the previous export ended (checkLastExport) and writes it to status/current, so a
// failed backup shows on the admin Status card without a 4th scheduled job.
//
// Cost: an export bills one document read per document, so a database of 5,000 documents uses 5,000 of the
// 50,000 free reads a day. Storage in asia-south1 is about USD 0.02 per GB a month; our backups are a few MB.

import { applicationDefault } from 'firebase-admin/app';
import { defineString } from 'firebase-functions/params';

// The bucket. Today the one in this project; set BACKUP_BUCKET (functions/.env, or this default in a reviewed commit, since
// .env is not in git) to gs://aisafetyindia-backups-firestore once the separate backups project exists (docs/RESTORE.md,
// docs/HARDENING_TODO.md). Unchanged by default, so a deploy writes where it always did.
export const BACKUP_BUCKET_DEFAULT = 'gs://aisafetyindia-nov2026-backups';
export const BACKUP_BUCKET = defineString('BACKUP_BUCKET', { default: BACKUP_BUCKET_DEFAULT });

// The project the function runs in. Firebase sets GCLOUD_PROJECT and FIREBASE_CONFIG on every deployed function.
export function currentProjectId(env = process.env) {
  if (env.GCLOUD_PROJECT) return env.GCLOUD_PROJECT;
  try { return JSON.parse(env.FIREBASE_CONFIG || '{}').projectId || ''; } catch { return ''; }
}

// 'gs://bucket/firestore/2026-10-21T21-00Z' (UTC, minutes, no colons: safe in a folder name and sorts by date).
export function exportPrefix(bucket, now = new Date()) {
  const b = String(bucket || '').replace(/\/+$/, '');
  if (!/^gs:\/\/[a-z0-9][a-z0-9._-]{1,220}[a-z0-9]$/.test(b)) throw new Error(`BACKUP_BUCKET must look like gs://bucket-name, got "${bucket}"`);
  const stamp = now.toISOString().slice(0, 16).replace(':', '-');
  return `${b}/firestore/${stamp}Z`;
}

// Starts the export. Returns { operation, outputUriPrefix }. Throws on any HTTP error, so the scheduler retry
// (retryCount 1 in index.js) gets one more go and the failure shows in the logs as an error.
// getToken and fetchImpl are only swapped in tests.
export async function startFirestoreExport({
  projectId = currentProjectId(),
  bucket = BACKUP_BUCKET.value(),
  now = new Date(),
  getToken = async () => (await applicationDefault().getAccessToken()).access_token,
  fetchImpl = fetch,
} = {}) {
  if (!projectId) throw new Error('No project id (GCLOUD_PROJECT is not set).');
  if (projectId.startsWith('demo-')) throw new Error(`Not backing up the demo project ${projectId}: emulators have no export API.`);
  const outputUriPrefix = exportPrefix(bucket, now);
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/(default):exportDocuments`;
  const res = await fetchImpl(url, {
    method: 'POST',
    headers: { Authorization: `Bearer ${await getToken()}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ outputUriPrefix }),   // no collectionIds: everything
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`Firestore export failed (${res.status}): ${text.slice(0, 500)}`);
  let op = {};
  try { op = JSON.parse(text); } catch { /* keep {} */ }
  return { operation: op.name || '', outputUriPrefix };
}

// How the previous export ended: GET https://firestore.googleapis.com/v1/<operation name>.
// Returns { state: 'done' | 'failed' | 'running' | 'missing' | 'unknown' | 'skipped', operation, error, documents, endTime }.
// 'missing': no operation was recorded (first night) or Google no longer has it. Never throws.
export async function checkLastExport({
  operation,
  projectId = currentProjectId(),
  getToken = async () => (await applicationDefault().getAccessToken()).access_token,
  fetchImpl = fetch,
} = {}) {
  const out = (state, extra = {}) => ({ state, operation: operation || null, error: null, documents: null, endTime: null, ...extra });
  if (String(projectId || '').startsWith('demo-')) return out('skipped', { error: 'demo project: the emulators have no operations API' });
  if (!operation) return out('missing', { error: 'No export was recorded last night.' });
  if (!/^projects\/[a-z0-9-]{4,40}\/databases\/[^/]{1,80}\/operations\/[A-Za-z0-9_-]{1,200}$/.test(operation)) return out('unknown', { error: 'The recorded operation name is not one Firestore gives.' });
  try {
    const res = await fetchImpl(`https://firestore.googleapis.com/v1/${operation}`, { headers: { Authorization: `Bearer ${await getToken()}` } });
    const text = await res.text();
    if (res.status === 404) return out('missing', { error: "Google no longer has last night's export operation." });
    if (!res.ok) return out('unknown', { error: `The operations API answered ${res.status}: ${text.slice(0, 200)}` });
    let op = {}; try { op = JSON.parse(text); } catch { /* keep {} */ }
    const m = op.metadata || {};
    const documents = Number(m.progressDocuments?.completedWork) || null;
    const endTime = m.endTime || null;
    if (op.error) return out('failed', { error: String(op.error.message || op.error.code || 'failed').slice(0, 300), documents, endTime });
    if (m.operationState === 'FAILED' || m.operationState === 'CANCELLED') return out('failed', { error: `The export ended ${m.operationState.toLowerCase()}.`, documents, endTime });
    if (op.done === true || m.operationState === 'SUCCESSFUL') return out('done', { documents, endTime });
    return out('running', { error: "Last night's export had not finished 24 hours later.", documents });
  } catch (e) {
    return out('unknown', { error: `The check could not run: ${String(e.message || e).slice(0, 200)}` });
  }
}

// The fields status/current gets from a check (merged in by firestoreBackup).
export function backupCheckFields(check, at) {
  return { lastBackupDone: check.state === 'done', lastBackupError: check.state === 'done' ? null : check.error || check.state,
    lastBackupCheck: { state: check.state, operation: check.operation, documents: check.documents, endTime: check.endTime, checkedAt: at } };
}
