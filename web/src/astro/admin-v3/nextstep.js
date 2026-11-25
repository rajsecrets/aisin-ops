// The new Admin (v3): the links between the steps of a cohort. ONE rule, used by every page, so there is one way.
// Plan: docs/build/ADMIN-V3-NEXTSTEP-PLAN.md. Approved mockup: mockups/next-step/next-step.src.html.
//
// The steps in order: Applications, Groups, Classes, Feedback, Certificates (Decisions sits inside Applications).
// The line is drawn on Applications. Decisions has none: its own numbers leave out letters already sent (the server counts
// only what is still to send), so after the send it cannot say how many applications there are.
//
//   nextNote(page, facts)   the small grey line at the top of a page: { say, next, label, href } or null.
//                           Only when this step is finished and the next has not started. Never guesses: a fact the
//                           page could not read means no line.
//   nextHtml(note)          the line as markup (every value through esc())
//   putNext(wrap, note)     draws or removes that line inside a page's wrapper element
//   publishWords, publishWhy, issueWords   the words of the two confirms and their Undo notes
//   reviewStatus            a review only way to look at another stage of the sample cohort (?mock=1&cohortstatus=)
//
// facts: { status: the cohort's status, applications: { total, undecided } | null, groups: { suggested, published } | null }
// Pure string building; no clock. Styles: nextstep.css.

import { LIVE_HOST, allowed } from '../admin-v2/inbox.kit.js';

let esc = null;
export function useEscape(fn) {
  if (typeof fn !== 'function' || fn(`<"&'>`) !== '&lt;&quot;&amp;&#39;&gt;') throw new TypeError('useEscape needs esc() from src/static/esc.js');
  esc = fn;
}
const need = () => {
  if (!esc) throw new Error('admin-v3/nextstep.js: call useEscape(esc) first');
};

// links only ever go to a page of this app: a path starting with one "/" (never "//", a scheme or javascript:)
const safeHref = (href) => (/^\/(?![/\\])/.test(String(href || '')) ? String(href) : '#');

/** The cohort's steps, in order. page is the key of the page in the sidebar (Classes is sessions). */
export const STEPS = Object.freeze([
  Object.freeze({ id: 'applications', name: 'Applications', href: '/admin-v3/applications' }),
  Object.freeze({ id: 'groups', name: 'Groups', href: '/admin-v3/groups' }),
  Object.freeze({ id: 'sessions', name: 'Classes', href: '/admin-v3/sessions' }),
  Object.freeze({ id: 'feedback', name: 'Feedback', href: '/admin-v3/feedback' }),
  Object.freeze({ id: 'certificates', name: 'Certificates', href: '/admin-v3/certificates' }),
]);
const step = (id) => STEPS.find((s) => s.id === id);

/** The statuses a cohort passes through, in order (shared/logic/cohort.js). */
export const STATUSES = Object.freeze(['Planning', 'Applications open', 'Reviewing', 'Onboarding', 'Running', 'Closing', 'Closed', 'Archived']);

/** A cohort that has finished its classes (Closing or later): the time for certificates. */
export const isFinished = (status) => status === 'Closing' || status === 'Closed' || status === 'Archived';

const isCount = (n) => Number.isInteger(n) && n >= 0;
// the power a page needs (as its own gate): the line is a link only for someone who can open the next page
const NEXT_POWERS = { groups: ['groups'], certificates: ['certificates'] };
/** May this person open the next page? With no frame given there is nothing to check (pure callers and tests). */
export const mayOpen = (shell, id) => shell === undefined || !NEXT_POWERS[id] || allowed(shell, NEXT_POWERS[id]);
const make = (to, say, shell) => {
  const s = step(to);
  return Object.freeze({ say, next: s.id, label: `Next: ${s.name}`, href: mayOpen(shell, to) ? s.href : null });
};

/**
 * The line for a page, or null. page: applications, groups, sessions, feedback or certificates.
 *
 *   applications:            every application has a decision and the letters went out (status Onboarding), so Groups is next
 *   groups:                  nothing is left Suggested and some are published, before the first class (Onboarding): Classes
 *   sessions:                never. Feedback opens with the first class, so there is never a gap to point across
 *   feedback:                every group has finished (Closing): Certificates
 *   certificates:            the last step: no next
 */
export function nextNote(page, facts = {}) {
  const status = facts.status;
  if (page === 'applications') {
    const a = facts.applications;
    if (!a || !isCount(a.total) || !isCount(a.undecided)) return null;
    if (a.total < 1 || a.undecided > 0 || status !== 'Onboarding') return null;
    return make('groups', a.total === 1 ? 'The application has a decision.' : `All ${a.total} applications have a decision.`, facts.shell);
  }
  if (page === 'groups') {
    const g = facts.groups;
    if (!g || !isCount(g.suggested) || !isCount(g.published)) return null;
    if (g.suggested > 0 || g.published < 1 || status !== 'Onboarding') return null;
    return make('sessions', 'Groups are published.', facts.shell);
  }
  if (page === 'feedback') {
    if (status !== 'Closing') return null;
    return make('certificates', 'All classes are finished.', facts.shell);
  }
  return null;
}

const ARROW = '<svg class="nx-i" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M9 6l6 6-6 6"/></svg>';

/** The line: the reason in grey, then the grey "Next: X" pill that opens that page. */
export function nextHtml(note) {
  need();
  if (!note) return '';
  if (!note.href) return `<p class="nx-line" data-next><span>${esc(note.say)}</span></p>`; // no power for the next page: the grey sentence only
  return `<p class="nx-line" data-next><span>${esc(note.say)}</span><a class="nx-pill" href="${esc(safeHref(note.href))}" aria-label="${esc(`${note.say} ${note.label}`)}">${esc(note.label)}${ARROW}</a></p>`;
}

/**
 * Draw (or remove) the line inside a page's wrapper, after its hidden title. Safe to call after every draw.
 * wrap: the page's own wrapper element (the page redraws it, so the line is put back each time).
 */
export function putNext(wrap, note) {
  if (!wrap || typeof wrap.querySelector !== 'function') return;
  wrap.querySelectorAll(':scope > [data-next]').forEach((el) => el.remove());
  if (!note) return;
  const h = wrap.querySelector(':scope > h1');
  if (h) h.insertAdjacentHTML('afterend', nextHtml(note));
  else wrap.insertAdjacentHTML('afterbegin', nextHtml(note));
}

/**
 * Review mode only (?mock=1, never on the live host): the status to pretend the sample cohort is in, so each stage of
 * the story can be looked at. The real status comes from the frame's cohort.
 */
export function reviewStatus(search, hostname) {
  if (LIVE_HOST.test(String(hostname || ''))) return null;
  const q = new URLSearchParams(search || '');
  if (q.get('mock') !== '1') return null;
  const want = q.get('cohortstatus') || '';
  return STATUSES.includes(want) ? want : null;
}

/** The status that counts: the review stand-in when there is one, else the frame's cohort status. */
export const statusNow = (shellCohort, review = null) => review || shellCohort?.status || '';

/** Decisions the way both Applications and Decisions count them: an interview is not a decision, a withdrawal is not an application. */
export function decisionCounts(statuses) {
  let total = 0;
  let undecided = 0;
  for (const s of statuses || []) {
    if (s === 'withdrawn') continue;
    total += 1;
    if (!['accepted', 'waitlist', 'rejected'].includes(s)) undecided += 1;
  }
  return { total, undecided };
}

// ---------- words ----------

const people = (n) => `${n} ${n === 1 ? 'person' : 'people'}`;
const plural = (n, one) => `${n} ${n === 1 ? one : `${one}s`}`;

/** 10 seconds, the same hold as the letters (decisions) and a moved person (groups) */
export const UNDO_SECONDS = 10;

/** The confirm and the note for Publish groups. groups: how many groups, told: how many people are told. */
export function publishWords({ groups, told }) {
  return {
    title: `Publish ${plural(groups, 'group')}?`,
    body: `${people(told)} will be told their group and class time.`,
    ok: `Tell ${people(told)}`,
    quiet: `Nothing is sent until you press Tell. You can undo for ${UNDO_SECONDS} seconds after.`,
    toast: `Telling ${people(told)}.`,
    done: `${people(told)} ${told === 1 ? 'was' : 'were'} told.`,
    undone: 'Publish undone. Nothing was sent.',
  };
}

const WHY = {
  'not-permitted': 'You need the Groups power with approval to publish. Ask an admin.',
  'before-deadline': 'Groups can be published after the confirm deadline.',
  facilitators: 'A group has no facilitator, or a facilitator has two classes at once. Fix that first.',
  size: 'A group has too few or too many people. Move people first.',
  clashes: 'Some people are not free for every class of their group. Move them first.',
  preview: 'Look at the groups once more, then try again.',
  'track-name': 'The track name did not match. Try again.',
};
/** Why a publish is blocked, in plain words (a reason of admin v2's publishPlan). */
export const publishWhy = (reason) => WHY[reason] || 'These groups cannot be published yet.';

/** What a failed publish says: the reason when the server gave one we know, else a plain line. Nothing was sent. */
export const publishFailed = (message) => (Object.hasOwn(WHY, message) ? WHY[message] : 'Could not publish. Nothing was sent. Try again, or ask an admin if it happens again.');

/** The confirm and the note for Issue certificates. gets: who gets one, not: who does not. */
export function issueWords({ gets, not }) {
  return {
    title: `Issue ${plural(gets, 'certificate')}?`,
    body: `${people(gets)} ${gets === 1 ? 'gets' : 'get'} a certificate.${not > 0 ? ` ${people(not)} ${not === 1 ? 'does' : 'do'} not get one.` : ''}`,
    ok: `Issue ${plural(gets, 'certificate')}`,
    quiet: `Nothing is issued until you press Issue. You can undo for ${UNDO_SECONDS} seconds after.`,
    toast: `${plural(gets, 'certificate')} issued.`,
    done: `${plural(gets, 'certificate')} issued.`,
    undone: 'Undone. No certificate was issued.',
  };
}
