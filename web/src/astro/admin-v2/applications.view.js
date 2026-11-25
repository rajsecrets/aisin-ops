// Applications (2.11, the old admin's review queue in the calm shell). Pure: the model and the markup, so node --test
// runs it (applications.test.mjs) and the browser imports it (applications.client.js). Borrowed from the old admin
// (src/astro/admin/admin.body.html): the status machine (MOVES, pathTo), the words (ST, VERB), the two-review rubric
// (CRIT, RECS, avg4), the mock hydration and the templates' merge, unchanged in what they decide.
//
// WIREFRAME (law 1: one job, "Review the applications")
//   title Applications / "Cohort 2 · 342 applications · 158 new"                    [More: Filter, Export, Email]
//   segmented: Needs review | My queue | All | Decided
//   search
//   rows: name / "Technical AI Safety · 1 of 2 reviews · 3 days ago" · one status word
//   a row opens the application sheet: About, the answers, Reviews (admins: both reviewers' marks), your review
//   (four criteria 1 to 5, a recommendation, notes; saved in place), Reviewers (two), then one filled button: Decide.
//   PHONE: the same column; the sheet comes up from the bottom.

import { CHEV, dShort, esc, group, head, moreMenu, plural, rel, row, section, seg, sheet, word } from './inbox.kit.js';
import { selectHtml } from '../ui/select.js';

// ---------- the status machine (a copy of firestore.rules adminMoves, reviewerMoves; the rules decide) ----------
export const ORDER = ['received', 'review', 'shortlisted', 'interview', 'accepted', 'waitlist', 'rejected', 'withdrawn'];
const OLD = { applied: 'received', 'under review': 'review', under_review: 'review', waitlisted: 'waitlist', declined: 'rejected' };
export const norm = (s) => (s == null ? 'received' : OLD[String(s)] || String(s));
export const MOVES = {
  admin: {
    received: ['review', 'rejected', 'withdrawn'],
    review: ['received', 'shortlisted', 'waitlist', 'rejected', 'withdrawn'],
    shortlisted: ['review', 'interview', 'accepted', 'waitlist', 'rejected', 'withdrawn'],
    interview: ['shortlisted', 'accepted', 'waitlist', 'rejected', 'withdrawn'],
    waitlist: ['interview', 'accepted', 'rejected', 'withdrawn'],
    accepted: ['waitlist', 'withdrawn'],
    rejected: ['review'],
    withdrawn: [],
  },
  shortlister: { received: ['review'], review: ['received', 'shortlisted'], shortlisted: ['review'] },
};
const VIA = ['review', 'shortlisted'];
/** the steps from a status to another for this person ([step, ...] or null), breadth first, at most 3 */
export function pathTo(from, to, me) {
  const f = norm(from);
  const mv = !me ? {} : me.role === 'admin' ? MOVES.admin : me.canShortlist ? MOVES.shortlister : {};
  if (f === to || !ORDER.includes(to)) return null;
  let q = [[f, []]];
  const seen = new Set([f]);
  for (let d = 0; d < 3 && q.length; d++) {
    const nq = [];
    for (const [s, p] of q)
      for (const n of mv[s] || []) {
        if (n === to) return [...p, n];
        if (VIA.includes(n) && !seen.has(n)) {
          seen.add(n);
          nq.push([n, [...p, n]]);
        }
      }
    q = nq;
  }
  return null;
}

export const ST = { received: 'New', review: 'In review', shortlisted: 'Selected', interview: 'Interview', accepted: 'Accepted', waitlist: 'Waitlist', rejected: 'Rejected', withdrawn: 'Withdrawn' };
export const VERB = { received: 'Move to New', review: 'Move to review', shortlisted: 'Select', interview: 'Invite to interview', accepted: 'Accept', waitlist: 'Waitlist', rejected: 'Reject', withdrawn: 'Mark withdrawn' };
const TONE = { received: 'info', review: 'plain', shortlisted: 'plain', interview: 'plain', accepted: 'ok', waitlist: 'warn', rejected: 'bad', withdrawn: 'plain' };
export const FINAL = ['accepted', 'rejected', 'waitlist', 'withdrawn'];
export const DECIDED = ['accepted', 'waitlist', 'rejected', 'withdrawn'];
export const statusWord = (s) => word(ST[s] || s, TONE[s] || 'plain');

// ---------- the review rubric (firestore.rules reviewShapeOk) ----------
export const CRIT = [['motivation', 'Motivation'], ['background', 'Background'], ['fit', 'Fit for the track'], ['clarity', 'Clarity of writing']];
export const RECS = [['yes', 'Yes'], ['maybe', 'Maybe'], ['no', 'No']];
const round1 = (v) => Math.round(v * 10) / 10;
export const mean = (l) => (l.length ? round1(l.reduce((x, y) => x + y, 0) / l.length) : null);
export const avg4 = (sc) => mean(CRIT.map(([k]) => sc?.[k]).filter((n) => Number.isInteger(n)));
export const fmt1 = (v) => (v == null ? '' : Number.isInteger(v) ? v.toFixed(1) : String(v));
export const cleanScores = (s) => {
  const o = {};
  if (s && typeof s === 'object') for (const [k] of CRIT) if (Number.isInteger(s[k]) && s[k] >= 1 && s[k] <= 5) o[k] = s[k];
  return o;
};
/** the reviews with marks, and the score shown (admins: the average of them; a reviewer: their own, blind review) */
export function scoreOf(a, me) {
  const done = Object.keys(a.R || {}).filter((u) => avg4(a.R[u].scores) != null);
  if (me?.role === 'admin') return { n: done.length, score: mean(done.map((u) => avg4(a.R[u].scores))) };
  const mine = a.R?.[me?.uid];
  return { n: done.length, score: mine ? avg4(mine.scores) : null };
}
export const reviewedBy = (a, uid) => !!a.R?.[uid] && avg4(a.R[uid].scores) != null;

// ---------- templates (the old admin's DEFAULT_TPL; merge fields {first_name} {track} {start_date} {programme} {sender_name}) ----------
export const DEFAULT_TPL = [
  { id: 'accepted', name: 'Accepted', status: 'accepted', subject: 'You have a place in {programme}',
    body: "Hi {first_name},\n\nGood news: you have a place in {programme}, on the {track} track. We start on {start_date}.\n\nPlease confirm your place by replying to this email within five days. We will send the reading list and your group's call time in the week before we begin.\n\nWe are glad you are joining.\n\n{sender_name}\nAI Safety India" },
  { id: 'rejected', name: 'Rejected', status: 'rejected', subject: 'Your application to {programme}',
    body: 'Hi {first_name},\n\nThank you for applying to {programme}. We had many more strong applications than places, and we cannot offer you one this time.\n\nThis is not a judgement on your potential. Our reading groups and events are open to everyone, and we would be glad to see you there. You are welcome to apply to the next cohort.\n\n{sender_name}\nAI Safety India' },
  { id: 'waitlist', name: 'Waitlist', status: 'waitlist', subject: 'You are on the waitlist for {programme}',
    body: 'Hi {first_name},\n\nThank you for applying to {programme}. Your application was strong, and we have placed you on the waitlist for the {track} track.\n\nIf a place opens before {start_date}, we will write to you straight away. You do not need to do anything for now.\n\n{sender_name}\nAI Safety India' },
  { id: 'interview', name: 'Interview', status: 'interview', subject: 'A short call about your application',
    body: 'Hi {first_name},\n\nThank you for applying to {programme}. We would like to talk with you for 20 minutes about your application and the {track} track.\n\nPlease reply with two times that suit you this week. Calls run until one week before {start_date}.\n\n{sender_name}\nAI Safety India' },
  { id: 'reminder', name: 'Reminder', status: null, subject: 'A reminder about {programme}',
    body: 'Hi {first_name},\n\nA quick reminder: {programme} starts on {start_date}. If you have not confirmed your place yet, please reply to this email.\n\n{sender_name}\nAI Safety India' },
];
export const MERGE_FIELDS = ['first_name', 'track', 'start_date', 'programme', 'sender_name'];
export const mergeVals = (a, cohorts, me) => ({
  first_name: a.f,
  track: a.track && a.track !== 'Not sure yet' ? a.track : 'foundations',
  start_date: cohorts?.[a.cohort]?.startDate || 'your first session',
  programme: cohorts?.[a.cohort]?.name || 'the course',
  sender_name: me?.name || 'The AI Safety India team',
});
export const merge = (s, vals) => String(s || '').replace(/\{\{\s*(\w+)\s*\}\}|\{(\w+)\}/g, (m, k1, k2) => vals[k1 || k2] ?? m);

// ---------- records ----------
/** the old admin's mock applications (admin.mock.json), as the screen uses them; me: the viewer */
export function hydrateMock(D) {
  const RV = Object.fromEntries(D.reviewers.map((r, i) => [i, r]));
  const team = D.reviewers.map((r, i) => ({ uid: r.id, name: r.name, role: i === 0 ? 'admin' : 'reviewer' }));
  const pool = team.map((t) => t.uid);
  return D.apps.map((x, i) => {
    const pools = D.pools;
    const a = {
      ...x,
      name: `${x.f} ${x.l}`,
      email: `${x.f}.${x.l}`.toLowerCase().replace(/[^a-z.]/g, '') + '@example.com',
      at: new Date(`${x.at}:00+05:30`),
      loc: D.cities[x.city] || x.city,
      link: `https://example.com/in/${`${x.f}-${x.l}`.toLowerCase()}`,
      answers: { wn: pools[x.gov ? 'wn_g' : 'wn_t'][x.wn], pw: pools[x.gov ? 'pw_g' : 'pw_t'][x.pw], po: pools.po[x.po] },
      emailedAt: null,
    };
    if (['accepted', 'waitlist', 'rejected', 'interview'].includes(a.status) && (i % 3 || a.cohort === 'cohort-1')) a.emailedAt = new Date(+a.at + 31 * 36e5);
    const done = x.rev.map((k) => RV[k].id).slice(0, 2);
    const as = [...done];
    if (a.status !== 'received' || i % 5 < 3) {
      let k = i;
      while (as.length < 2) {
        const u = pool[k % pool.length];
        if (!as.includes(u)) as.push(u);
        k++;
      }
    }
    a.assignedTo = as;
    a.R = {};
    const note = x.note === '' ? '' : pools.note[x.note];
    done.forEach((u, j) => {
      const b = x.score ?? 3;
      const sc = {};
      CRIT.forEach(([k], c) => {
        sc[k] = Math.max(1, Math.min(5, b + ((i + j * 3 + c * 7) % 3) - 1));
      });
      const av = avg4(sc);
      a.R[u] = { scores: sc, rec: av >= 4 ? 'yes' : av >= 3 ? 'maybe' : 'no', notes: j === 0 ? note : '', name: team.find((t) => t.uid === u)?.name || 'A reviewer', at: new Date(+a.at + (20 + j) * 36e5) };
    });
    delete a.rev;
    delete a.note;
    return a;
  });
}
export const MOCK_TEAM = (D) => D.reviewers.map((r, i) => ({ uid: r.id, name: r.name, role: i === 0 ? 'admin' : 'reviewer', canShortlist: i < 2 }));

/** an applications/{id} document as the screen uses it (the old admin's fromDoc) */
export function fromDoc(id, d) {
  const name = String(d.name || '').trim() || 'No name given';
  const parts = name.split(/\s+/);
  const loc = String(d.location || '');
  const toD = (v) => (v && typeof v.toDate === 'function' ? v.toDate() : v ? new Date(v) : null);
  return {
    id, f: parts[0], l: parts.slice(1).join(' '), name, email: d.email || '', city: loc.split(',')[0].trim() || 'Not given', loc,
    cohort: d.cohortId || '', track: d.trackInterest || null, role: d.role_affiliation || '', stage: d.careerStage || '', as: d.applyingAs || '',
    bg: d.backgroundMatch || '', ref: d.referralSource || '', nom: d.nomineeName || '', share: d.partnerShareConsent === true, upd: d.updatesConsent === true,
    status: norm(d.status), raw: d.status == null ? 'received' : d.status, at: toD(d.submittedAt) || new Date(0), link: d.linkedinUrl || '',
    formAnswers: d.answers && typeof d.answers === 'object' && !Array.isArray(d.answers) ? d.answers : null,
    emailedAt: toD(d.lastEmailAt), assignedTo: Array.isArray(d.assignedTo) ? d.assignedTo.slice(0, 2) : [],
    answers: { wn: d.whyNow || '', pw: d.priorWork || '', po: d.proudOf || '' }, R: {},
  };
}
/** a review document into a.R (anything off-shape dropped) */
export function addReview(a, r) {
  const u = r.reviewerUid || r.id;
  if (!u) return;
  a.R[u] = { scores: cleanScores(r.scores), rec: ['yes', 'maybe', 'no'].includes(r.recommendation) ? r.recommendation : '', notes: typeof r.notes === 'string' ? r.notes : '', name: String(r.reviewerName || 'A reviewer'),
    verdict: ['strong_no', 'no', 'yes', 'strong_yes'].includes(r.verdict) ? r.verdict : '', conflict: r.conflict === true };
}

// ---------- the list ----------
export const SEGS = [['needs', 'Needs review'], ['queue', 'My queue'], ['all', 'All'], ['decided', 'Decided']];
export const SORTS = [['new', 'Newest first'], ['old', 'Oldest first'], ['score', 'Score, high to low'], ['name', 'Name, A to Z']];
export const TRACKS = ['Technical AI Safety', 'AI Governance', 'Not sure yet'];
const needsReview = (a) => ['received', 'review'].includes(a.status) && Object.keys(a.R || {}).filter((u) => avg4(a.R[u].scores) != null).length < 2;
const inQueue = (a, me) => (a.assignedTo || []).includes(me?.uid) && !reviewedBy(a, me?.uid) && !DECIDED.includes(a.status);

/** the rows a view shows: S { seg, q, cohort, track, status, sort } */
export function listOf(apps, S, me) {
  const q = String(S.q || '').trim().toLowerCase();
  const list = apps.filter(
    (a) =>
      (!S.cohort || S.cohort === 'all' || a.cohort === S.cohort) &&
      (!S.track || a.track === S.track || (S.track === 'Not sure yet' && !TRACKS.slice(0, 2).includes(a.track))) &&
      (!S.status || a.status === S.status) &&
      (S.seg === 'needs' ? needsReview(a) : S.seg === 'queue' ? inQueue(a, me) : S.seg === 'decided' ? DECIDED.includes(a.status) : true) &&
      (!q || `${a.name} ${a.email} ${a.city} ${a.track || ''}`.toLowerCase().includes(q)),
  );
  const sc = (a) => scoreOf(a, me).score ?? -1;
  const by = { new: (x, y) => y.at - x.at, old: (x, y) => x.at - y.at, score: (x, y) => sc(y) - sc(x) || y.at - x.at, name: (x, y) => x.name.localeCompare(y.name) };
  return list.sort(by[S.sort] || by.new);
}
export const counts = (apps, S, me) => Object.fromEntries(SEGS.map(([k]) => [k, listOf(apps, { ...S, seg: k, q: '' }, me).length]));

const reviewsLine = (a, me) => {
  const { n, score } = scoreOf(a, me);
  if (me?.role !== 'admin') return reviewedBy(a, me?.uid) ? `Your score ${fmt1(score)}` : (a.assignedTo || []).includes(me?.uid) ? 'Assigned to you' : 'Not reviewed by you';
  return n ? `${n} of 2 reviews · ${fmt1(score)}` : '0 of 2 reviews';
};

export const PAGE = 50;
export function renderList(vm) {
  const { apps, S, me, cohorts, now, shown = PAGE, admin } = vm;
  const list = listOf(apps, S, me);
  const inCohort = apps.filter((a) => !S.cohort || S.cohort === 'all' || a.cohort === S.cohort);
  const nNew = inCohort.filter((a) => a.status === 'received').length;
  const cname = S.cohort && S.cohort !== 'all' ? cohorts[S.cohort]?.name || S.cohort : 'All cohorts';
  const c = counts(apps, S, me);
  const items = [{ act: 'filter', label: 'Filter and sort' }];
  if (admin) items.push({ act: 'export', label: 'Export CSV' });
  items.push({ act: 'emails', label: 'Email people' });
  const rows = list.slice(0, shown).map((a) =>
    row({ act: 'open', id: a.id, title: a.name, line: `${a.track || 'No track'} · ${reviewsLine(a, me)} · ${rel(a.at, now)}`, tag: statusWord(a.status) }),
  );
  if (list.length > shown) rows.push(row({ act: 'more-rows', title: `Show ${Math.min(PAGE, list.length - shown)} more`, line: `${list.length - shown} not shown`, link: true }));
  const filters = [S.track, S.status ? ST[S.status] : '', S.sort !== 'new' ? SORTS.find((s) => s[0] === S.sort)?.[1] : ''].filter(Boolean);
  return `<div class="cm-pg wide ap-pg">${head('ap-h', 'Applications', `${cname} · ${plural(inCohort.length, 'application')} · ${nNew} new`, moreMenu(items))}
<div class="kit-bar">${seg('seg', SEGS.map(([k, l]) => [k, c[k] ? `${l} ${c[k]}` : l]), S.seg, 'Show')}</div>
<label class="cm-search kit-q"><span class="cm-vh">Search applications</span><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg><input type="search" id="ap-q" value="${esc(S.q || '')}" placeholder="Name, email or city" autocomplete="off"></label>
${filters.length ? `<p class="cm-foot kit-filters">Showing ${esc(filters.join(', '))}. <button type="button" class="cm-btn plain" data-act="clear">Clear</button></p>` : ''}
<section class="cm-sec tight">${list.length ? group(rows) : `<p class="cm-empty">${S.q || filters.length ? 'No applications match. Try fewer filters.' : S.seg === 'queue' ? 'Nothing in your queue. Pick one from Needs review.' : S.seg === 'needs' ? 'Every application here has two reviews.' : 'No applications yet.'}</p>`}</section></div>`;
}

// ---------- the application sheet ----------
const kv = (k, v) => row({ title: k, line: v || 'Not given' });
const qa = (q, text) => `<div class="kit-qa"><p class="kit-ql">${esc(q)}</p>${richText(text)}</div>`;
/** a long answer as paragraphs and lists; every piece escaped first (the old admin's richText, without links) */
export function richText(t) {
  const out = [];
  const para = [];
  const items = [];
  const BUL = /^[ \t]*[-*•][ \t]+(.*)$/;
  const endP = () => {
    if (para.length) out.push(`<p>${esc(para.join('\n'))}</p>`);
    para.length = 0;
  };
  const endL = () => {
    if (items.length) out.push(`<ul>${items.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>`);
    items.length = 0;
  };
  for (const line of String(t ?? '').split(/\r?\n/)) {
    const m = BUL.exec(line);
    if (m) {
      endP();
      if (m[1].trim()) items.push(m[1]);
    } else {
      endL();
      para.push(line);
    }
  }
  endP();
  endL();
  return out.join('') || '<p class="cm-small">Not given</p>';
}

export function renderApp(a, vm) {
  const { me, team, closed, cohorts } = vm;
  const admin = me?.role === 'admin';
  const A = a.answers || {};
  const mineR = a.R?.[me?.uid] || { scores: {}, rec: '', notes: '' };
  const crit = CRIT.map(
    ([k, l]) =>
      `<div class="ap-crit"><span class="cm-small" id="cr-${k}">${esc(l)}</span><div class="cm-seg" role="radiogroup" aria-labelledby="cr-${k}">${[1, 2, 3, 4, 5]
        .map((n) => `<button type="button" role="radio" aria-checked="${mineR.scores[k] === n}" aria-pressed="${mineR.scores[k] === n}" data-act="score" data-k="${k}" data-v="${n}" aria-label="${esc(l)} ${n} of 5"${closed ? ' disabled' : ''}>${n}</button>`)
        .join('')}</div></div>`,
  ).join('');
  const recs = `<div class="ap-crit"><span class="cm-small" id="rec-l">Recommendation</span><div class="cm-seg" role="radiogroup" aria-labelledby="rec-l">${RECS.map(
    ([k, l]) => `<button type="button" role="radio" aria-checked="${mineR.rec === k}" aria-pressed="${mineR.rec === k}" data-act="rec" data-v="${k}"${closed ? ' disabled' : ''}>${l}</button>`,
  ).join('')}</div></div>`;
  const av = avg4(mineR.scores);
  const yours = `<div class="cm-group kit-pad">${crit}${recs}<p class="cm-small">Your score: ${av == null ? 'not yet' : esc(fmt1(av))}</p>
<label class="cm-field" for="ap-notes"><span>Notes</span><textarea id="ap-notes" maxlength="4000" placeholder="Visible to the reviewers who have given their verdict and to admins"${closed ? ' readonly' : ''}>${esc(mineR.notes || '')}</textarea></label><p class="cm-small" id="ap-saved" aria-live="polite"></p></div>`;
  let reviews = '';
  if (admin) {
    const ids = Object.keys(a.R || {}).filter((u) => avg4(a.R[u].scores) != null);
    const nm = (u) => team.find((t) => t.uid === u)?.name || a.R[u]?.name || 'Reviewer';
    const cell = (v) => (v == null ? '-' : esc(fmt1(v)));
    reviews = ids.length
      ? `<div class="cm-group kit-pad"><table class="kit-table"><thead><tr><th scope="col">Criterion</th>${ids.map((u) => `<th scope="col">${esc(nm(u).split(' ')[0])}</th>`).join('')}<th scope="col">Average</th></tr></thead><tbody>${CRIT.map(
          ([k, l]) => `<tr><td>${esc(l)}</td>${ids.map((u) => `<td>${cell(a.R[u].scores[k])}</td>`).join('')}<td>${cell(mean(ids.map((u) => a.R[u].scores[k]).filter(Number.isInteger)))}</td></tr>`,
        ).join('')}<tr><td>Score</td>${ids.map((u) => `<td>${cell(avg4(a.R[u].scores))}</td>`).join('')}<td>${cell(scoreOf(a, me).score)}</td></tr></tbody></table>${ids
          .map((u) => `<div class="kit-qa"><p class="kit-ql">${esc(nm(u))} · ${esc(RECS.find((r) => r[0] === a.R[u].rec)?.[1] || 'No recommendation')}</p>${a.R[u].notes ? richText(a.R[u].notes) : '<p class="cm-small">No notes</p>'}</div>`)
          .join('')}</div>`
      : '<p class="cm-empty">No one has scored this yet.</p>';
    const asg = (a.assignedTo || []).map((u) => row({ title: nm(u), line: reviewedBy(a, u) ? 'Reviewed' : 'To review' }));
    reviews = section(`Reviews, ${scoreOf(a, me).n} of 2`, reviews) + section('Reviewers', group([...asg, ...(closed ? [] : [row({ act: 'assign', title: asg.length ? 'Change reviewers' : 'Assign reviewers', line: 'Two different people review each application', link: true })])]));
  }
  const custom = Object.entries(a.formAnswers || {}).map(([k, v]) => qa(vm.qLabel?.(a, k) || k, Array.isArray(v) ? v.join(', ') : v));
  const body = `${section('About', group([kv('Email', a.email), kv('Role', a.role), kv('Career stage', a.stage), kv('Location', a.loc), kv('LinkedIn or portfolio', a.link), kv('Applying as', a.as), kv('Background', a.bg)]))}
${section('Answers', `<div class="cm-group kit-pad">${qa('Why now?', A.wn)}${qa('What have you done so far?', A.pw)}${qa('Something you are proud of', A.po)}${custom.join('')}</div>`)}
${reviews}
${closed ? '' : section('Your review', yours, 'Saved as you go.')}
${section('Logistics', group([kv('Heard from', a.ref), kv('Nominee', a.nom || 'None'), kv('Share with partners', a.share ? 'Yes' : 'No'), kv('Updates by email', a.upd ? 'Yes' : 'No'), row({ act: 'history', title: 'History', line: 'Every move, by whom and when', link: true })]))}`;
  const canDecide = !closed && (admin || me?.canShortlist);
  const lead = `${a.track || 'No track'} · ${a.city} · Applied ${dShort(a.at)} · ${ST[a.status]}${cohorts?.[a.cohort]?.name ? ` · ${cohorts[a.cohort].name}` : ''}`;
  return sheet({ title: a.name, lead, body, primary: canDecide ? { act: 'decide', label: admin ? 'Decide' : 'Select' } : null, secondary: vm.next ? { act: 'next', label: 'Next application' } : null });
}

/** the moves this person may make from here, in the old admin's order */
export const movesFor = (a, me) => ['shortlisted', 'interview', 'accepted', 'waitlist', 'rejected', 'review', 'received', 'withdrawn'].filter((s) => s !== a.status && pathTo(a.status, s, me));

export function renderDecide(a, me) {
  const mv = movesFor(a, me);
  const rows = mv.map((s) => row({ act: 'move', id: s, title: VERB[s], line: FINAL.includes(s) ? 'Asks first' : 'Saved at once, with Undo' }));
  return sheet({ title: `Move ${a.f}`, lead: `Now ${ST[a.status]}. Emails are sent from Inbox, Emails, never with a move.`, body: rows.length ? `<div class="cm-group-wrap">${group(rows)}</div>` : '<p class="cm-empty">No move is open from here.</p>' });
}
export function renderConfirm(a, to) {
  return sheet({ title: `${VERB[to]} ${a.f}?`, lead: `${a.name} moves to ${ST[to]}. ${to === 'withdrawn' ? 'This cannot be undone.' : 'Undo is there for a few seconds; after that, move them back by hand.'}`, primary: { act: 'confirm', label: VERB[to] }, secondary: { act: 'cancel', label: 'Cancel' } });
}
export function renderAssign(a, team, picked) {
  const rows = team.map(
    (t) => `<li><label class="cm-row"><span class="cm-rb"><span class="cm-tx"><span class="cm-tt">${esc(t.name)}</span><span class="cm-ts">${esc(t.role === 'admin' ? 'Admin' : 'Reviewer')}${reviewedBy(a, t.uid) ? ' · reviewed this' : ''}</span></span><input type="checkbox" data-uid="${esc(t.uid)}"${picked.includes(t.uid) ? ' checked' : ''}${!picked.includes(t.uid) && picked.length >= 2 ? ' disabled' : ''}></span></label></li>`,
  );
  return sheet({ title: 'Reviewers', lead: `Up to two people for ${a.name}.`, body: group(rows), primary: { act: 'save-assign', label: 'Save reviewers' } });
}
export function renderFilter(S, cohorts) {
  const pick = (id, label, value, options) => `<label class="cm-field" for="${id}"><span>${esc(label)}</span>${selectHtml({ id, value: value ?? '', options })}</label>`;
  const body = `${pick('f-co', 'Cohort', S.cohort, [['all', 'All cohorts'], ...Object.entries(cohorts).map(([id, c]) => [id, c.name || id])])}
${pick('f-tr', 'Track', S.track, [['', 'Every track'], ...TRACKS.map((t) => [t, t])])}
${pick('f-st', 'Status', S.status, [['', 'Every status'], ...ORDER.map((s) => [s, ST[s]])])}
${pick('f-so', 'Sort', S.sort, SORTS.map(([k, l]) => [k, l]))}`;
  return sheet({ title: 'Filter and sort', body, primary: { act: 'apply-filter', label: 'Show' }, secondary: { act: 'reset-filter', label: 'Reset' } });
}
export function renderHistory(a, log) {
  return sheet({ title: 'History', lead: a.name, body: log.length ? group(log.map((l) => row({ title: l.txt, line: l.when }))) : '<p class="cm-empty">Nothing recorded yet.</p>' });
}
/** the made-up history of a mock application (the old admin's log) */
export function mockLog(a, team) {
  const t = +a.at;
  const step = (h) => new Date(t + h * 36e5);
  const first = (u) => (team.find((x) => x.uid === u)?.name || 'Kavya Rao').split(' ')[0];
  const L = [{ at: a.at, txt: `Applied${a.track ? ` to ${a.track}` : ''}` }];
  for (const [u, r] of Object.entries(a.R || {})) L.push({ at: r.at || step(20), txt: `${first(u)} reviewed, score ${fmt1(avg4(r.scores))}` });
  if (a.status !== 'received') L.push({ at: step(30), txt: `Moved to ${ST[a.status]} by ${first(a.assignedTo?.[1] || a.assignedTo?.[0])}` });
  if (a.emailedAt) L.push({ at: a.emailedAt, txt: 'Emailed' });
  return L.reverse();
}
export const csvRows = (list, me) => [
  ['Name', 'Email', 'Track', 'City', 'Status', 'Score', 'Reviews', 'Submitted'],
  ...list.map((a) => [a.name, a.email, a.track || '', a.city, ST[a.status], fmt1(scoreOf(a, me).score), scoreOf(a, me).n, a.at.toISOString()]),
];
export { CHEV };
