// Finds how many answers fit in the rules' expression budget. Emulator only (demo- project).
import { readFileSync } from 'node:fs';
import { initializeTestEnvironment } from '@firebase/rules-unit-testing';
import { doc, setDoc, serverTimestamp, Timestamp } from 'firebase/firestore';
const env = await initializeTestEnvironment({ projectId: 'demo-aisin', firestore: { host: '127.0.0.1', port: 8080, rules: readFileSync(process.argv[2] || '../firestore.rules', 'utf8') } });
await env.withSecurityRulesDisabled(async (c) => setDoc(doc(c.firestore(), 'cohorts', 'cohort-2'), { status: 'open', opensAt: Timestamp.fromMillis(Date.now() - 1e7), closesAt: Timestamp.fromMillis(Date.now() + 1e9) }));
const db = env.authenticatedContext('alice', { email: 'a@x.com', email_verified: true }).firestore();
async function tryN(n, kind) {
  await env.withSecurityRulesDisabled(async (c) => { const { deleteDoc } = await import('firebase/firestore'); await deleteDoc(doc(c.firestore(), 'applications', 'cohort-2_alice_participant')); });
  const answers = Object.fromEntries(Array.from({ length: n }, (_, i) => [`q${i + 1}`, kind === 'list' ? ['a', 'b', 'c'] : 'text']));
  try {
    await setDoc(doc(db, 'applications', 'cohort-2_alice_participant'), { userId: 'alice', cohortId: 'cohort-2', email: 'a@x.com', status: 'received', ageConfirmed: true, consentGiven: true, submittedAt: serverTimestamp(), answers });
    return true;
  } catch { return false; }
}
for (const kind of ['string', 'list']) {
  let lo = 0, hi = 60;
  while (lo < hi) { const m = Math.ceil((lo + hi) / 2); if (await tryN(m, kind)) lo = m; else hi = m - 1; }
  console.log(`PROBE ${kind}: max answers allowed = ${lo}`);
}
await env.cleanup();
