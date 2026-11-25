#!/usr/bin/env node
// Export applications to a CSV that opens cleanly in Excel and Google Sheets.
//
//   node export-csv.mjs                                   all applications
//   node export-csv.mjs --cohort sept-2026                one cohort
//   node export-csv.mjs --cohort sept-2026 --status shortlisted
//   node export-csv.mjs --track "Technical AI Safety" --scores --out shortlist.csv
//
// Options
//   --cohort <id>     filter by cohortId
//   --status <s>      filter by status (received, review, shortlisted, interview, accepted, waitlist, rejected, withdrawn)
//   --track <t>       filter by trackInterest (exact text as stored)
//   --scores          add review count, average score and recommendations (reads the reviews subcollection)
//   --no-answers      leave out the long free-text answers, built-in and custom (smaller file for sharing with partners)
//   --out <file>      output path (default: applications-<date>.csv in the current folder)
//
// Custom answers (v4): applications made with a form built in admin Settings carry answers {q1..q60}. Each answer id
// that appears gets one column after all the columns above, headed by the question's label from cohorts/{cohortId}.form
// (the id when there is no label). List answers (multiple choice) are joined with '; '. With no form and no answers,
// the file is exactly as before.
//
// The file holds personal data. Keep it in one agreed place, share it only with people who need it,
// and delete it when the cycle is over (see pages/ADMIN.md, DPDP notes). Each export is logged in auditLog.

import { writeFileSync } from 'node:fs';
import { FieldValue } from 'firebase-admin/firestore';
import { init, fail, parseArgs } from './_admin.mjs';

const { opt } = parseArgs(process.argv.slice(2));
const { db } = init();

// Older documents use older status words; export everything with the current words.
const LEGACY = { applied: 'received', 'under review': 'review', under_review: 'review', waitlisted: 'waitlist', declined: 'rejected' };
const norm = (s) => LEGACY[(s || '').toLowerCase()] || (s || 'received');

const BASE = ['id', 'submittedAt', 'cohortId', 'status', 'statusChangedAt', 'name', 'email', 'trackInterest',
  'applyingAs', 'careerStage', 'role_affiliation', 'location', 'linkedinUrl', 'referralSource',
  'nomineeName', 'nomineeEmail', 'partnerShareConsent', 'updatesConsent', 'withdrawnAt'];
const ANSWERS = ['backgroundMatch', 'whyNow', 'priorWork', 'proudOf'];
const SCORES = ['reviewCount', 'avgScore', 'recommendations', 'conflicts'];


// Equality filters only, sorted here, so no extra composite index is needed for the script.
let q = db.collection('applications');
if (opt.cohort) q = q.where('cohortId', '==', String(opt.cohort));
if (opt.track) q = q.where('trackInterest', '==', String(opt.track));
const snap = await q.get();

let rows = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
if (opt.status) rows = rows.filter((r) => norm(r.status) === String(opt.status));
rows.sort((x, y) => ts(y.submittedAt) - ts(x.submittedAt));

// ---------- custom answers ----------
// Answer values come from the applicant and the rules do not check their type or length (see answersOk in
// firestore.rules), so every value is turned into text here and never trusted as a string or list.
const ANSWER_ID = /^q([1-9]|[1-5][0-9]|60)$/;
const custom = [];             // [{ id, header }] in form order, then any other ids seen in the answers
if (!opt['no-answers']) {
  const seen = new Set();
  for (const r of rows) {
    if (r.answers && typeof r.answers === 'object' && !Array.isArray(r.answers)) {
      for (const k of Object.keys(r.answers)) if (ANSWER_ID.test(k)) seen.add(k);
    }
  }
  if (seen.size) {
    // Labels from each cohort's published form. One read per cohort in the export.
    const labels = new Map();  // id -> [distinct labels]
    const order = [];
    const cohortIds = [...new Set(rows.map((r) => r.cohortId).filter((c) => typeof c === 'string' && c))].sort();
    for (const cid of cohortIds) {
      let form = null;
      try { form = (await db.collection('cohorts').doc(cid).get()).data()?.form || null; }
      catch (e) { console.warn(`Could not read cohorts/${cid}: ${e.message}. Using question ids as headers.`); }
      const qs = form && Array.isArray(form.questions) ? form.questions : [];
      for (const q of qs) {
        const id = q && typeof q.id === 'string' ? q.id : null;
        if (!id || !seen.has(id)) continue;
        if (!labels.has(id)) { labels.set(id, []); order.push(id); }
        const label = typeof q.label === 'string' ? q.label.trim() : '';
        if (label && !labels.get(id).includes(label)) labels.get(id).push(label);
      }
    }
    const qnum = (id) => Number(id.slice(1));
    const rest = [...seen].filter((id) => !labels.has(id)).sort((a, b) => qnum(a) - qnum(b));
    const used = new Map();
    for (const id of [...order, ...rest]) {
      // Different cohorts may label the same id differently: show them all. Repeated headers get the id added.
      let header = (labels.get(id) || []).join(' / ') || id;
      if (used.has(header) || BASE.includes(header) || ANSWERS.includes(header) || SCORES.includes(header)) header = `${header} (${id})`;
      used.set(header, id);
      custom.push({ id, header });
    }
  }
}

const columns = [...BASE, ...(opt['no-answers'] ? [] : ANSWERS), ...(opt.scores ? SCORES : [])];

if (opt.scores) {
  // One read per review. 2,000 applications with 2 reviews each is about 4,000 reads.
  for (const r of rows) {
    const rs = await db.collection('applications').doc(r.id).collection('reviews').get();
    const reviews = rs.docs.map((d) => d.data());
    const scored = reviews.filter((v) => Number.isInteger(v.score) && !v.conflict);
    r.reviewCount = reviews.length;
    r.avgScore = scored.length ? (scored.reduce((s, v) => s + v.score, 0) / scored.length).toFixed(2) : '';
    r.recommendations = reviews.map((v) => v.recommendation).filter(Boolean).join(' ');
    r.conflicts = reviews.filter((v) => v.conflict).length;
  }
}

const lines = [[...columns, ...custom.map((c) => cell(c.header))].join(',')];
for (const r of rows) {
  const fixed = columns.map((c) => cell(c === 'status' ? norm(r.status) : r[c]));
  const answers = r.answers && typeof r.answers === 'object' && !Array.isArray(r.answers) ? r.answers : {};
  lines.push([...fixed, ...custom.map((c) => cell(answerText(answers[c.id])))].join(','));
}

const out = opt.out && opt.out !== true ? String(opt.out) : `applications-${new Date().toISOString().slice(0, 10)}.csv`;
// Byte order mark so Excel reads UTF-8 (Hindi, Bengali and other scripts in names) correctly.
writeFileSync(out, '﻿' + lines.join('\r\n') + '\r\n', 'utf8');

await db.collection('auditLog').add({
  actor: 'script:export-csv',
  action: 'export',
  count: rows.length,
  note: JSON.stringify({ cohort: opt.cohort || null, status: opt.status || null, track: opt.track || null }),
  at: FieldValue.serverTimestamp(),
});

if (!rows.length) fail('No applications matched. Nothing exported (an empty file was written).');
console.log(`Wrote ${rows.length} application(s) to ${out}`);

// ---------- helpers ----------
function ts(v) {
  if (!v) return 0;
  if (typeof v.toMillis === 'function') return v.toMillis();
  const t = Date.parse(v);
  return Number.isNaN(t) ? 0 : t;
}

// One custom answer as text: a list becomes its items joined with '; ', anything else becomes a string.
function answerText(v) {
  if (v === undefined || v === null) return '';
  if (Array.isArray(v)) return v.map((x) => (x !== null && typeof x === 'object' ? JSON.stringify(x) : String(x ?? ''))).join('; ');
  if (typeof v === 'object') return typeof v.toDate === 'function' ? v.toDate().toISOString() : JSON.stringify(v);
  return String(v);
}

function cell(v) {
  if (v === undefined || v === null) return '';
  if (typeof v?.toDate === 'function') v = v.toDate().toISOString();
  else if (Array.isArray(v)) v = v.join('; ');
  else if (typeof v === 'object') v = JSON.stringify(v);
  let s = String(v);
  // Stop spreadsheet formula injection: a cell that starts with = + - @ (or tab/CR) is shown as text.
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}
