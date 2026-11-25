# INTEGRATION-FX6: weekly session email, reminder, at risk email

Files: `firebase/functions/src/cohort/weekly.js`, `firebase/functions/test/cohort-weekly.test.js` (15 tests, memory kit only).

Wiring (wire.js, FX5 owns it). deps = `{ db, runner, mail, now, getSetting, org }` (runner is the T04 runner, mail is wire's `mail`).

1. Import: `import * as weekly from './weekly.js';`
2. After the runner exists: `weekly.register(runner, { db, runner, mail, now, org });` (job names weeklyEmail, sessionReminder, atRiskEmail; the three automations auto.weeklyEmail, auto.sessionReminder, auto.missedEmail already exist in settings).
3. Session trigger (sessions/{id} onWritten): `await weekly.onSessionWrite(deps, { before, after, sessionId: id })`. Call `weekly.scheduleSession(deps, id)` when groups are published.
4. In `sweeps()`, hourly: `await weekly.sweepSessions(deps); await weekly.sweepAtRisk(deps);`
5. Test file to register in package.json test lists: `test/cohort-weekly.test.js`.

Notes
- Template names used with mail.send: weekly, facilitatorWeekly, sessionReminder, missed (alias-free T22 names).
- Reads `visits` by `ownSessionId` and `hostSessionId` (Firestore single field indexes are automatic). Marks are read by `value` and `memberId`; sessions by `status`, `cohortId`, `groupId` (all single field).
- E46 already mails the missed email from attendance.js at judge time. `atRiskEmail` is only the catch up: Missed mark, `missedEmailAt` empty after 15 minutes, no open removal, no `approvals/missedEmail_{markId}`. It sets `missedEmailAt` after sending.
- Weekly email is once per person and session (a moved session is not mailed again; the time changed mail is another module). Reminder dedupes per session version.
- Certificates and Course reflection not built (later release).
