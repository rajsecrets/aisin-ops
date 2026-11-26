// The new Admin (v3), Applications on a phone: reading as "Your ladder" (owner approved 25 Nov 2026, variation B of
// mockups/m28-phone-innovation/reading-v2.html; docs/build/PHONE-PLAN.md section 13). Pure: the rules and the HTML of
// the four screens, no DOM and no saves (applications.ladder.client.js does those). Every value goes through esc()
// (src/static/esc.js, passed in with useEscape).
//
//   1 read      the answer as plain text; tap a sentence to keep it as your reason (saved in the notes, as a quote)
//   2 place     "Where does Isha sit?": the four steps of the existing verdict, each with the faces you put there
//   3 compare   side by side with your last person on that step: Higher, About the same, Lower. Only the order inside
//               your own step changes, and only on this phone; the saved review is the verdict and the note
//   4 ladder    the ten on four steps, with the other reads once yours are sent (the existing blind rule)
//
// No automatic scoring or ranking: a person's step is the verdict the reviewer gave, and the order inside a step is
// the order the reviewer placed people in, changed only by their own Higher, About the same or Lower.

import { CRIT } from '../admin-v2/applications.view.js';
import { faceHtml } from './parts/face.js';
import { VERDICTS } from './applications.view.js';

let esc = null;
export function useEscape(fn) {
  if (typeof fn !== 'function' || fn(`<"&'>`) !== '&lt;&quot;&amp;&#39;&gt;') throw new TypeError('useEscape needs esc() from src/static/esc.js');
  esc = fn;
}
const need = () => {
  if (!esc) throw new Error('admin-v3/applications.ladder.js: call useEscape(esc) first');
};

export const BATCH = 10;
/** How long a placed verdict waits on the phone before it is sent: Undo (8 s on the toast) works before the verdict locks. */
export const HOLD_MS = 9000;

// ---------- the four steps: the existing verdict (firestore.rules reviewShapeOk), top first ----------
// v is the index in applications.view.js VERDICTS (Strong no 0 ... Strong yes 3), whose marks and recommendation the
// phone already saved, so the list's "Your score" and Decisions agree with the ladder.
export const STEPS = Object.freeze([
  { key: 'strong_yes', label: 'Strong yes', v: 3 },
  { key: 'yes', label: 'Yes', v: 2 },
  { key: 'no', label: 'No', v: 1 },
  { key: 'strong_no', label: 'Strong no', v: 0 },
]);
const MARK_STEP = { 5: 0, 4: 1, 2: 2, 1: 3 };

/** The step of one review (0 Strong yes ... 3 Strong no), or -1: its verdict, else four equal marks the phone saved. Never guessed from an average. */
export function stepOf(r) {
  if (!r || r.conflict === true) return -1;
  const i = STEPS.findIndex((s) => s.key === r.verdict);
  if (i >= 0) return i;
  const m = CRIT.map(([k]) => r.scores?.[k]);
  return Number.isInteger(m[0]) && m.every((x) => x === m[0]) && m[0] in MARK_STEP ? MARK_STEP[m[0]] : -1;
}

/** What placing on a step saves, through the existing save (saveReview): the verdict, and the marks and recommendation of that verdict. */
export function patchFor(step) {
  const s = STEPS[step];
  if (!s) throw new RangeError(`ladder: no step ${step}`);
  const v = VERDICTS[s.v];
  return { verdict: s.key, scores: Object.fromEntries(CRIT.map(([k]) => [k, v.mark])), recommendation: v.rec };
}

// ---------- the kept line: one sentence of the answer, saved in the notes as a quote ----------
const OPEN = '“';
const CLOSE = '”';
const KEPT_RE = new RegExp(`^${OPEN}([^\\n${CLOSE}]{1,600})${CLOSE}$`);
/** The line kept in these notes ('' when none): the first line, when it is a quote in curly quotes. */
export function keptOf(notes) {
  const first = String(notes || '').split('\n')[0].trim();
  return KEPT_RE.exec(first)?.[1] || '';
}
/** The notes with this line kept (line '' lets it go). Whatever else the reviewer wrote stays, under it. At most 4000 characters, as the save. */
export function withKept(notes, line) {
  const lines = String(notes || '').split('\n');
  const rest = (keptOf(notes) ? lines.slice(1) : lines).join('\n').replace(/^\n+/, '');
  const s = String(line || '').replace(/[\n“”]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 600);
  return (s ? `${OPEN}${s}${CLOSE}${rest ? `\n${rest}` : ''}` : rest).slice(0, 4000);
}

// ---------- the answers as sentences ----------
/** An applicant's Markdown as plain text: the words only (links keep their text, marks go), one paragraph a line. */
export function plainOf(md) {
  return String(md ?? '')
    .replace(/\r/g, '')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/(\*\*|__|`)/g, '')
    .replace(/(^|\s)[*_](\S[^*_]*?)[*_](?=\s|[.,;:!?]|$)/g, '$1$2')
    .split('\n')
    .map((l) => l.replace(/^\s*(?:[-*+]|\d+[.)]|#{1,6}|>)\s+/, '').trim())
    .filter(Boolean)
    .join('\n');
}
/** Paragraphs of sentences: [[sentence, ...], ...]. A sentence ends at . ! or ? and a space. */
export function sentencesOf(md) {
  return plainOf(md)
    .split('\n')
    .map((p) => p.split(/(?<=[.!?]["')”]?)\s+(?=\S)/).map((s) => s.trim()).filter(Boolean))
    .filter((p) => p.length);
}
/** The answers a reviewer reads, in the order the phone shows them: [[label, text], ...], the empty ones left out. */
export function answersOf(a) {
  const A = a?.answers || {};
  const own = Object.entries(a?.formAnswers || {}).map(([k, v]) => [k, Array.isArray(v) ? v.join(', ') : String(v ?? '')]);
  return [['Why now', A.wn], ['Done in AI safety', A.pw], ['Proud of', A.po], ...own].filter(([, t]) => plainOf(t));
}
export const wordsOf = (a) => answersOf(a).reduce((n, [, t]) => n + plainOf(t).split(/\s+/).filter(Boolean).length, 0);

// ---------- the order inside a step: the reviewer's own, on this phone only ----------
// groups: [[id, id], [id]], top first; the ids in one group were placed About the same.
/** groups with id put Higher than, About the same as, or Lower than anchor (removed from wherever it was first). */
export function placeWithin(groups, id, anchor, cmp) {
  const g = (groups || []).map((x) => x.filter((y) => y !== id)).filter((x) => x.length);
  let i = g.findIndex((x) => x.includes(anchor));
  if (i < 0) {
    g.push([anchor]);
    i = g.length - 1;
  }
  if (cmp === 'higher') g.splice(i, 0, [id]);
  else if (cmp === 'same') g[i] = [...g[i], id];
  else if (cmp === 'lower') g.splice(i + 1, 0, [id]);
  else throw new RangeError(`ladder: Higher, About the same or Lower, not ${cmp}`);
  return g;
}
/** The display order of the ids on one step: the reviewer's groups first (only ids still on the step), then the rest in the order they were placed. */
export function orderOn(ids, groups, placed = []) {
  const on = new Set(ids);
  const out = [];
  for (const g of groups || []) for (const id of g) if (on.has(id) && !out.includes(id)) out.push(id);
  const seq = (id) => {
    const k = placed.indexOf(id);
    return k < 0 ? -1 : k;
  };
  const rest = ids.filter((id) => !out.includes(id)).map((id, n) => [id, seq(id), n]);
  rest.sort((x, y) => x[1] - y[1] || x[2] - y[2]);
  return [...out, ...rest.map((x) => x[0])];
}
/** The person the side by side shows: your last one placed on that step (not this one), or null when the step was empty. */
export function anchorOf(ids, placed, id) {
  const others = ids.filter((x) => x !== id);
  if (!others.length) return null;
  const byTime = [...placed].reverse().find((x) => others.includes(x));
  return byTime || others[others.length - 1];
}

// ---------- the ladder of one cohort, and the blind rule ----------
/** The people on each step of your ladder: [[app, ...] x4], from your own reviews only. */
export function stepsOf(apps, me, cohort) {
  const out = [[], [], [], []];
  for (const a of apps || []) {
    if (cohort && cohort !== 'all' && a.cohort !== cohort) continue;
    const s = stepOf(a.R?.[me?.uid]);
    if (s >= 0) out[s].push(a);
  }
  return out;
}
/**
 * The other read of one application, or null. The blind rule: nothing before your own verdict is given and sent (the
 * server refuses the other reads until then: firestore.rules verdictGiven). { uid, name, step } (step -1: no verdict).
 */
export function otherOf(a, me, sent) {
  if (!sent || stepOf(a?.R?.[me?.uid]) < 0) return null;
  const u = Object.keys(a?.R || {}).find((k) => k !== me?.uid && (stepOf(a.R[k]) >= 0 || Object.keys(a.R[k]?.scores || {}).length));
  return u ? { uid: u, name: String(a.R[u].name || 'The other reviewer'), step: stepOf(a.R[u]) } : null;
}
/** "2 Strong yes, 2 Yes" for counts per step (none: ''). */
export function tallyWords(counts) {
  return STEPS.map((s, i) => (counts[i] ? `${counts[i]} ${s.label}` : '')).filter(Boolean).join(', ');
}
const NUM = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten'];
const numWord = (n) => NUM[n] || String(n);
const first = (name) => String(name || '').trim().split(/\s+/)[0] || 'This person';

// ---------- the batch of ten ----------
/** A new ten from your queue (ids in queue order), numbered among all your reads in this cohort. */
export function newBatch(todo, done, all) {
  const ids = todo.slice(0, BATCH);
  return { ids, no: Math.floor(done / BATCH) + 1, of: Math.max(1, Math.ceil(Math.max(all, done + ids.length) / BATCH)) };
}

// ---------- the HTML ----------
const X = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M6 6l12 12M18 6 6 18"/></svg>';
const CHEV = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M15 5l-7 7 7 7"/></svg>';
const face = (a, size) => faceHtml({ uid: a.uid || a.id, photo: a.photo }, { size });
const tone = (t) => (/govern/i.test(t || '') ? 'gov' : /technical/i.test(t || '') ? 'tech' : '');
const pill = (a) => (a.track ? `<span class="apr-tp${tone(a.track) ? ` ${tone(a.track)}` : ''}">${esc(a.track)}</span>` : '');
const whereOf = (a) => [a.city, a.role].filter(Boolean).join(', ');
const stateLine = (o) => (o.state ? `<p class="ldr-state" role="status">${esc(o.state)}</p>` : '<p class="ldr-state" role="status" hidden></p>');
const closeBtn = (label) => `<button type="button" class="apr-x" data-read-close aria-label="${esc(label)}">${X}</button>`;
const backBtn = (label, act) => `<button type="button" class="ldr-back" data-ldr-back="${esc(act)}">${CHEV}<span>${esc(label)}</span></button>`;
const bar = (left, mid, right) => `<div class="apr-bar ldr-bar">${left}<p class="apr-ct" aria-live="polite">${esc(mid)}</p>${right || '<span aria-hidden="true"></span>'}</div>`;

/**
 * Screen 1, read and keep a line. o: { n, of, kept, placed: [app] in this ten, counts: [4], closed, sent, step, state }
 *   sent: this read is sent already (the verdict is locked); step: where you placed this person (-1 none)
 */
export function readScreenHtml(a, o = {}) {
  need();
  const nm = first(a.name);
  const kept = o.kept || '';
  let k = 0;
  const answers = answersOf(a)
    .map(([label, text]) => {
      const paras = sentencesOf(text)
        .map((p) => `<p>${p.map((s) => `<span class="ldr-s${s === kept ? ' on' : ''}" role="button" tabindex="0" aria-pressed="${s === kept}" data-ldr-s="${k++}">${esc(s)}</span>`).join(' ')}</p>`)
        .join('');
      return `<h2 class="ldr-qh">${esc(label)}</h2><div class="ldr-ans">${paras}</div>`;
    })
    .join('');
  const tally = tallyWords(o.counts || [0, 0, 0, 0]);
  const mini = `<p class="ldr-mini"><span class="ldr-faces" aria-hidden="true">${(o.placed || []).slice(-6).map((p) => face(p, 24)).join('')}</span><span>${esc(tally ? `Placed so far: ${tally}` : 'No one placed yet in this ten')}</span></p>`;
  const meta = [pill(a), `<span>${esc(`${wordsOf(a)} words`)}</span>`].filter(Boolean).join('');
  let act;
  if (o.closed) act = '<p class="ldr-fixed">This cohort is closed. Reads cannot change now.</p>';
  else if (o.sent && o.step >= 0) act = `<p class="ldr-fixed">${esc(`${nm} is in ${STEPS[o.step].label} on your ladder. Sent, so it stays.`)}</p><button type="button" class="ldr-go" data-ldr-next>Next</button>`;
  else act = `<button type="button" class="ldr-go" data-ldr-place>${esc(o.step >= 0 ? `Move ${nm} on your ladder` : `Place ${nm} on your ladder`)}</button>`;
  return `${bar(closeBtn('Close, your place is kept'), `${o.n} of ${o.of}`, o.sent || o.closed ? '' : '<button type="button" class="apr-skip ldr-later" data-ldr-later>Later</button>')}
<div class="apr-body ldr-body"><div class="ldr-who">${face(a, 56)}<div><h1 id="apr-nm" class="ldr-nm" tabindex="-1">${esc(a.name)}</h1>${whereOf(a) ? `<p>${esc(whereOf(a))}</p>` : ''}</div></div>
<p class="ldr-meta">${meta}</p>${stateLine(o)}
${answers || '<p class="ldr-none">No answers were given.</p>'}
${answers ? `<p class="ldr-tip">${esc(kept ? 'Your reason is kept. Tap it again to let it go.' : 'Tap a line to keep it as your reason.')}</p>` : ''}</div>
<div class="apr-dock ldr-dock">${mini}${act}</div>`;
}

/**
 * Screen 2, where does this person sit? o: { cohortName, steps: [[app] x4] in display order, kept: { id: line },
 *   on: the step this person is on now (-1), line: this person's kept line, state }
 */
export function placeScreenHtml(a, o = {}) {
  need();
  const nm = first(a.name);
  const kept = o.kept || {};
  const bands = STEPS.map((s, i) => {
    const list = (o.steps?.[i] || []).filter((p) => p.id !== a.id);
    const shown = list.slice(-3);
    const latest = list[list.length - 1];
    const more = list.length - shown.length;
    const n = list.length ? `${list.length} ${list.length === 1 ? 'person' : 'people'}` : 'No one yet';
    return `<button type="button" class="ldr-band${o.on === i ? ' on' : ''}" data-ldr-step="${i}" aria-label="${esc(`Place ${nm} in ${s.label}. ${n}`)}"><span class="ldr-bh"><b>${esc(s.label)}</b><span>${esc(n)}</span></span><span class="ldr-bf">${shown.map((p) => `<span class="ldr-fc">${face(p, 36)}<em>${esc(first(p.name))}</em></span>`).join('')}${more > 0 ? `<span class="ldr-more">${esc(`and ${more} more`)}</span>` : ''}<span class="ldr-slot" aria-hidden="true">${face(a, 36)}<em>${esc(nm)}</em></span></span>${latest && kept[latest.id] ? `<span class="ldr-bq">${esc(`${first(latest.name)}: ${kept[latest.id]}`)}</span>` : list.length ? '' : `<span class="ldr-empty">${esc(`Tap to place ${nm} here`)}</span>`}</button>`;
  }).join('');
  const where = o.cohortName ? ` in ${o.cohortName}` : '';
  return `${bar(backBtn(nm, 'read'), '', '')}
<div class="apr-body ldr-body"><h1 id="apr-nm" class="ldr-h" tabindex="-1">${esc(`Where does ${nm} sit?`)}</h1><p class="ldr-sub">${esc(`Next to the people you placed${where}, with the line you kept for each.`)}</p>${stateLine(o)}
<div class="ldr-lad" role="group" aria-label="Your ladder">${bands}</div></div>
<div class="apr-dock ldr-dock ldr-card-dock"><div class="ldr-me" data-ldr-card>${face(a, 40)}<div><b>${esc(a.name)}</b><p>${esc(o.line || 'No line kept')}</p></div></div><p class="ldr-hint">Drag up to a step, or tap one</p></div>`;
}

/** Screen 3, side by side with your last person on that step. o: { step, kept: { id: line }, state } */
export function compareScreenHtml(a, b, o = {}) {
  need();
  const nm = first(a.name);
  const bn = first(b.name);
  const s = STEPS[o.step];
  const kept = o.kept || {};
  const side = (p, was) => `<div class="ldr-side${was ? ' was' : ''}">${face(p, 56)}<b>${esc(p.name)}</b>${whereOf(p) ? `<span>${esc(whereOf(p))}</span>` : ''}${pill(p)}<p>${esc(kept[p.id] || 'No line kept')}</p></div>`;
  const opts = [['higher', 'Higher', `Above ${bn}`], ['same', 'About the same', `Next to ${bn}`], ['lower', 'Lower', `Below ${bn}`]];
  return `${bar(backBtn('Ladder', 'place'), '', '')}
<div class="apr-body ldr-body"><p class="ldr-k">${esc(`${s.label}, so far`)}</p><h1 id="apr-nm" class="ldr-h" tabindex="-1">${esc(`${nm}, next to ${bn}`)}</h1><p class="ldr-sub">${esc(`${bn} is your last ${s.label}. Higher, about the same or lower?`)}</p>${stateLine(o)}
<div class="ldr-vs">${side(a, false)}${side(b, true)}</div><p class="ldr-note">${esc(`This order stays on this phone. ${nm} is ${s.label} either way.`)}</p></div>
<div class="apr-dock ldr-dock ldr-cmp" role="group" aria-label="${esc(`${nm} against ${bn}`)}">${opts.map(([k, l, sub]) => `<button type="button" data-ldr-cmp="${k}"><b>${esc(l)}</b><span>${esc(sub)}</span></button>`).join('')}</div>`;
}

/**
 * Screen 4, your ladder at the end of ten. o: { batch: { no, of }, steps: [[app] x4] of this ten in display order,
 *   sent: { id: true }, me, more: there is a next ten, state }
 */
export function ladderScreenHtml(o = {}) {
  need();
  const me = o.me;
  const people = (o.steps || []).flat();
  const read = people.map((p) => ({ p, sent: !!o.sent?.[p.id], other: otherOf(p, me, !!o.sent?.[p.id]), step: stepOf(p.R?.[me?.uid]) }));
  const others = [...new Set(read.filter((x) => x.other).map((x) => first(x.other.name)))];
  const who = others.length === 1 ? others[0] : '';
  let agree = 0;
  let differ = 0;
  let wait = 0;
  let none = 0;
  const cell = (x) => {
    const nm = first(x.p.name);
    let cls = '';
    let small = '';
    let say = '';
    if (!x.sent) {
      cls = ' wait';
      small = 'Not sent';
      say = `${nm}: on this phone, sends at the next signal`;
      wait++;
    } else if (!x.other || x.other.step < 0) {
      small = 'No other read yet';
      say = `${nm}: no other read yet`;
      none++;
    } else if (x.other.step === x.step) {
      small = 'Agree';
      say = `${nm}: ${first(x.other.name)} also ${STEPS[x.step].label}`;
      agree++;
    } else {
      cls = ' dif';
      small = `${first(x.other.name)} ${STEPS[x.other.step].label}`;
      say = `${nm}: you ${STEPS[x.step].label}, ${first(x.other.name)} ${STEPS[x.other.step].label}`;
      differ++;
    }
    return `<button type="button" class="ldr-fc${cls}" data-ldr-say="${esc(say)}" aria-label="${esc(say)}">${face(x.p, 40)}<em>${esc(nm)}</em><small>${esc(small)}</small></button>`;
  };
  const rows = STEPS.map((s, i) => {
    const list = read.filter((x) => x.step === i);
    return `<div class="ldr-fr"><b>${esc(s.label)}</b><div>${list.length ? list.map(cell).join('') : '<span class="ldr-empty">No one</span>'}</div></div>`;
  }).join('');
  const n = (k, one, many) => `${numWord(k).toLowerCase()} ${k === 1 ? one : many}`;
  const sum = [agree ? n(agree, 'agrees', 'agree') : '', differ ? n(differ, 'differs', 'differ') : '', wait ? n(wait, 'waits for signal', 'wait for signal') : '', none ? n(none, 'has no other read yet', 'have no other read yet') : '']
    .filter(Boolean)
    .join(', ');
  const sentN = read.filter((x) => x.sent).length;
  const sub = wait && !sentN ? 'The other reads open for each read once it is sent.' : `${who ? `${who}'s` : 'The other'} reads open for the ${numWord(sentN).toLowerCase()} that ${sentN === 1 ? 'is' : 'are'} sent.${differ ? ` A ring marks where you ${who ? 'two ' : ''}differ.` : ''}`;
  const dock = o.more
    ? '<div class="apr-dock ldr-dock ldr-two"><button type="button" class="ldr-quiet" data-read-close>Stop here</button><button type="button" class="ldr-go" data-ldr-nextten>Next ten</button></div>'
    : '<div class="apr-dock ldr-dock"><p class="ldr-fixed">Nothing left to read in this cohort.</p><button type="button" class="ldr-go" data-read-close>Back to Applications</button></div>';
  return `${bar(closeBtn('Close'), '', '')}
<div class="apr-body ldr-body"><p class="ldr-k">${esc(`Batch ${o.batch?.no || 1} of ${o.batch?.of || 1}, ${people.length === BATCH ? 'ten' : numWord(people.length).toLowerCase()} placed`)}</p><h1 id="apr-nm" class="ldr-h" tabindex="-1">${esc(who ? `Your ladder, with ${who}` : 'Your ladder')}</h1><p class="ldr-sub">${esc(sub)}</p>${stateLine(o)}
<div class="ldr-fin">${rows}</div>${sum ? `<p class="ldr-note">${esc(`${sum[0].toUpperCase()}${sum.slice(1)}.${differ ? ' A difference is the pair worth talking over.' : ''}`)}</p>` : ''}</div>
${dock}`;
}
