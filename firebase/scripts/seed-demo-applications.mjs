#!/usr/bin/env node
// Ten FICTIONAL Cohort 2 applications for trying the admin dashboard. Same fields and values as the
// on-site form (pages/apply.py), which mirrors the Airtable Cohort 2 form. Every document has isDemo: true.
//
//   node seed-demo-applications.mjs            add the ten (skips any that already exist)
//   node seed-demo-applications.mjs --remove   delete only the isDemo applications and their demo audit entries
//
// Nobody here is a real person; emails are @example.com. userIds start with "demo-" (no sign-in account exists).

import { Timestamp } from 'firebase-admin/firestore';
import { init, parseArgs } from './_admin.mjs';

const { opt: flags } = parseArgs(process.argv.slice(2));
const { db, projectId } = init();
const COHORT = 'cohort-2';
const DAY = 86400000, now = Date.now();
const at = days => Timestamp.fromMillis(now - days * DAY);

// status, days ago submitted, and the answers (Airtable values for careerStage / backgroundMatch / trackInterest)
const PEOPLE = [
  ['Ananya Krishnan', 'received', 0.3, 'Participant', 'Technical AI Safety', 'Student (Undergrad or Masters)', 'Technical / ML / Engineering', 'Final-year B.Tech, IIT Madras', 'Chennai, Tamil Nadu, India',
   'Finished the BlueDot alignment reading list and replicated an induction-head result on a small transformer.', 'A course-planning app used by 1,500 students at my college.',
   'I start a research internship next term and want a peer group for interpretability.', 'LinkedIn post by AI Safety India'],
  ['Rohan Mehta', 'received', 0.8, 'Participant', 'AI Governance', 'Early Career (0-3 Years)', 'Policy / Law / Governance', 'Policy analyst, think tank in Delhi', 'New Delhi, Delhi, India',
   'Wrote a briefing on the IndiaAI Mission compute plans and read the EU AI Act summaries.', 'A public explainer on DPDP Act consent rules that our team still uses.',
   'Policy work on AI in India is growing fast and I want a grounding in safety, not only innovation.', 'A friend from the Delhi Collective'],
  ['Meera Iyer', 'received', 1.5, 'Participant', 'Not sure yet', 'Career Switcher / Independent Researcher', 'Other', 'Product designer, independent', 'Bengaluru, Karnataka, India',
   'Attended two AI Safety India meetups in Bengaluru and read the 80,000 Hours AI risk profile.', 'Redesigned a public health app used in three districts.',
   'I want to know whether my design skills can help with evaluations or governance work.', 'AI Safety India Bengaluru meetup'],
  ['Karthik Rao', 'received', 2.2, 'Participant', 'Technical AI Safety', 'Mid Career (3-8 Years)', 'Technical / ML / Engineering', 'ML engineer, fintech', 'Hyderabad, Telangana, India',
   'Built red-teaming prompts for an internal chatbot and wrote up the failure cases for my team.', 'A fraud model that cut false positives by a third.',
   'I ship models every month and want to understand how they fail before customers find out.', 'Substack newsletter'],
  ['Sana Qureshi', 'received', 3.1, 'Facilitator', 'AI Governance', 'Mid Career (3-8 Years)', 'Policy / Law / Governance', 'Lawyer, technology policy practice', 'Mumbai, Maharashtra, India',
   'Completed the BlueDot AI Governance course and facilitated a reading circle at work.', 'A guide for start-ups on data protection that two incubators now share.',
   'I want to help others through the governance readings I wish I had found earlier.', 'BlueDot Impact community'],
  ['Arjun Nair', 'received', 4.0, 'Participant', 'Technical AI Safety', 'Student (Undergrad or Masters)', 'Technical / ML / Engineering', 'M.Tech student, NIT Agartala', 'Agartala, Tripura, India',
   'Member of the AI Safety NITA reading club; presented a paper on deceptive alignment.', 'A small sparse-autoencoder experiment on a toy model, written up for the club.',
   'The reading club got me hooked; I want structure and a real project.', 'AI Safety NITA'],
  ['Priyanka Das', 'review', 5.2, 'Participant', 'AI Governance', 'Early Career (0-3 Years)', 'Other', 'Journalist, science desk', 'Kolkata, West Bengal, India',
   'Reported on AI in hiring and interviewed two safety researchers.', 'A long read on facial recognition in Indian railways.',
   'I want to report on AI risk accurately, which means understanding the technical basics.', 'Twitter / X'],
  ['Vikram Sethi', 'shortlisted', 6.4, 'Participant', 'Technical AI Safety', 'Mid Career (3-8 Years)', 'Technical / ML / Engineering', 'Backend engineer, e-commerce', 'Pune, Maharashtra, India',
   'Did the ARENA chapter 1 exercises on my own and read Anthropic interpretability posts.', 'An open-source library for rate limiting with 400 stars.',
   'I have the engineering skills and want to move them toward safety work this year.', 'AI Safety India website'],
  ['Neha Joshi', 'interview', 7.8, 'Facilitator', 'Technical AI Safety', 'Career Switcher / Independent Researcher', 'Technical / ML / Engineering', 'Independent researcher, formerly data scientist', 'Gurugram, Haryana, India',
   'SPAR participant last spring, working on evaluation of refusal behaviour.', 'A preprint on refusal consistency across Hindi and English prompts.',
   'Facilitating would help me give back and sharpen how I explain this work.', 'SPAR alumni group'],
  ['Farhan Ali', 'waitlist', 9.1, 'Participant', 'Not sure yet', 'Student (Undergrad or Masters)', 'Other', 'BA Philosophy, Delhi University', 'New Delhi, Delhi, India',
   'Wrote a seminar paper on moral uncertainty and machine ethics.', 'Started a philosophy and technology reading group at college.',
   'I want to see whether philosophy has a place in practical safety work.', 'AI Safety DU'],
];

const slug = n => n.toLowerCase().replace(/[^a-z]+/g, '.');
const prevOf = { review: ['received'], shortlisted: ['received', 'review'], interview: ['received', 'review', 'shortlisted'], waitlist: ['received', 'review', 'shortlisted'] };

if (flags.remove) {
  const snap = await db.collection('applications').where('isDemo', '==', true).get();
  const audit = await db.collection('auditLog').where('isDemo', '==', true).get();
  const b = db.batch(); snap.forEach(d => b.delete(d.ref)); audit.forEach(d => b.delete(d.ref)); await b.commit();
  console.log(`Removed ${snap.size} demo applications and ${audit.size} demo audit entries from ${projectId}.`);
  process.exit(0);
}

let added = 0, skipped = 0;
for (const [i, p] of PEOPLE.entries()) {
  const [name, status, ago, applyingAs, trackInterest, careerStage, backgroundMatch, role_affiliation, location, priorWork, proudOf, whyNow, referralSource] = p;
  const uid = `demo-${String(i + 1).padStart(2, '0')}`, id = `${COHORT}_${uid}_${applyingAs.toLowerCase()}`;
  const ref = db.collection('applications').doc(id);
  if ((await ref.get()).exists) { skipped++; continue; }
  const submittedAt = at(ago);
  const b = db.batch();
  b.set(ref, {
    name, email: `${slug(name)}@example.com`, role_affiliation, careerStage, linkedinUrl: `https://www.linkedin.com/in/${slug(name).replace(/\./g, '-')}-demo`,
    location, applyingAs, trackInterest, backgroundMatch, priorWork, proudOf, whyNow, referralSource,
    partnerShareConsent: i % 3 !== 0, updatesConsent: i % 2 === 0, ageConfirmed: true, consentGiven: true, consentTimestamp: submittedAt,
    userId: uid, cohortId: COHORT, status, submittedAt, isDemo: true,
    ...(status !== 'received' ? { statusChangedAt: at(Math.max(0, ago - 1)), statusChangedBy: 'demo-seed' } : {}),
  });
  // the admin's Activity timeline reads auditLog: give non-new applications a believable history
  let from = 'received';
  for (const step of [...(prevOf[status] || []).slice(1), status].filter(s => s !== 'received')) {
    b.set(db.collection('auditLog').doc(), { appId: id, actor: 'demo-seed', action: 'status', from, to: step, at: at(Math.max(0, ago - 1)), isDemo: true });
    from = step;
  }
  await b.commit(); added++;
}
console.log(`Added ${added} demo applications to ${projectId} (${skipped} already there). Remove them with: node seed-demo-applications.mjs --remove`);
