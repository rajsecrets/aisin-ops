// AISIN Slides, the room's answers as one summary per slide (owner rule 11: screens read one summary, never 500 answers).
// Pure, no DOM. The sample simulator and a phone in sample mode feed answer(); the live path keeps the same shape from
// the Realtime Database tallies (live.js fromTallies). Ported from the approved round 3 (mockups/m15-slides/r3.js).
//
//   blank(slide, hubs)          an empty summary
//   answer(sum, slide, p, v)    one answer from one person; false for a second answer (one per person per question)
//   cleanWord(raw)              { word } or { skip: 'empty' | 'link' | 'filter' }
//   tokens(q), jaccard(a, b)    the words of a question, and how alike two questions are (Q and A joins repeats)
//   curve(bins, w, h, max)      a smoothed density path for the spectrum and before and after
//   clusters(pins)              500 pins become one circle per place
//   wallGroups(lines, hidden)   the same takeaway line written by many shows once, with how many wrote it
//   quizPoints / leaderboard / teamBoard     the quiz board; a team scores its average, so a big hub has no edge
//   reactLimiter(ms)            one reaction per person every 3 seconds
//   toCsv(slide, sum)           the results as CSV, every cell safe for a spreadsheet

export const BINS = 50;
export const SCALE_N = 10;
export const GRID = Object.freeze({ x: 24, y: 16 });

const STOP = new Set('a an the of to in on for and or is are be it its this that we our us you your i my me do does can could should would will who what when where why how if than then at by with from as about into not no'.split(' '));
const GROUP = { aligned: 'alignment', align: 'alignment', aligning: 'alignment', misusing: 'misuse', 'mis-use': 'misuse', regulations: 'regulation', regulate: 'regulation', regulating: 'regulation', governments: 'government', govt: 'government', evals: 'evaluation', evaluations: 'evaluation', eval: 'evaluation', job: 'jobs', biases: 'bias', biased: 'bias', deepfakes: 'deepfake', 'deep fake': 'deepfake', powerful: 'power', powers: 'power' };
// a short list for the sample; the live path cleans on the server with the full list (plan section 5)
const BLOCK = ['damn', 'crap', 'stupid', 'idiot'];
const stem = (w) => GROUP[w] || (w.length > 4 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w);

export function cleanWord(raw) {
  const s = String(raw ?? '');
  const t = s.toLowerCase().trim().replace(/[^\p{L}\p{N}\s-]/gu, '').replace(/\s+/g, ' ').slice(0, 40);
  if (!t) return { skip: 'empty' };
  if (/https?:|www\.|\.(com|in|org|net|io)\b/i.test(s)) return { skip: 'link' };
  if (BLOCK.some((b) => t.split(/[\s-]/).includes(b))) return { skip: 'filter' };
  return { word: GROUP[t] || stem(t) };
}
export const tokens = (q) => String(q ?? '').toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter((w) => w && !STOP.has(w)).map(stem);
export function jaccard(a, b) {
  const A = new Set(a), B = new Set(b);
  let x = 0;
  A.forEach((w) => { if (B.has(w)) x++; });
  return x / (A.size + B.size - x || 1);
}
export const MERGE_AT = 0.5;
export const ASK_MAX = 3;

export function blank(slide, hubs = []) {
  const n = slide.options ? slide.options.length : 0;
  return {
    n: 0, seen: new Set(), dup: 0, filtered: 0, closed: false, show: true, hidden: new Set(), phase: 'before', page: 0,
    votes: Array(n).fill(0), byHub: Object.fromEntries(hubs.map((h) => [h, Array(n).fill(0)])),
    scale: Array(SCALE_N).fill(0), words: new Map(), mod: [], qs: [], pins: [], cells: new Map(),
    bins: Array(BINS).fill(0), before: Array(BINS).fill(0), after: Array(BINS).fill(0), nBefore: 0,
    claims: [], thoughts: [], lines: [], quiz: [],
  };
}

const int = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;
const text = (v, max) => typeof v === 'string' && v.trim().length > 0 && v.length <= max;

/**
 * One answer from one person (p: { id, name, hub }). v by type: poll/quiz { i, ms }, scale 1..10, spectrum/shift 0..99,
 * map [x, y] in 0..1, cloud a word, qa { text } or { up: questionId }, claims { claim, group } or { on: claimId, sup },
 * quiet and takeaway a line. Returns true when it counted.
 */
export function answer(sum, slide, p, v) {
  if (!sum || sum.closed || !p || !p.id) return false;
  if (!valid(slide, v)) return false;
  const key = slide.type === 'shift' ? `${p.id}:${sum.phase}` : p.id;
  const first = !sum.seen.has(key);
  // Questions and the argument map: a person may ask once and lift or back others; counted once in the answered number
  if (!first && slide.type !== 'qa' && slide.type !== 'claims') { sum.dup++; return false; }
  const ok = record(sum, slide, p, v);
  if (ok && first) { sum.seen.add(key); sum.n++; }
  return ok;
}
function record(sum, slide, p, v) {
  const t = slide.type;
  if (t === 'poll' || t === 'quiz') {
    sum.votes[v.i]++;
    if (sum.byHub[p.hub]) sum.byHub[p.hub][v.i]++;
    if (t === 'quiz') sum.quiz.push({ p, ok: v.i === slide.correct, ms: Math.max(0, Math.round(v.ms || 0)) });
  } else if (t === 'scale') sum.scale[v - 1]++;
  else if (t === 'spectrum') sum.bins[Math.min(BINS - 1, Math.floor(v / 2))]++;
  else if (t === 'shift') { sum[sum.phase][Math.min(BINS - 1, Math.floor(v / 2))]++; if (sum.phase === 'before') sum.nBefore++; }
  else if (t === 'map') {
    sum.pins.push(v);
    const k = cellOf(v);
    sum.cells.set(k, (sum.cells.get(k) || 0) + 1);
  } else if (t === 'cloud') {
    const c = cleanWord(v);
    if (c.skip) { sum.filtered++; sum.mod.push({ id: `m${sum.mod.length}`, raw: v, why: c.skip }); }
    else sum.words.set(c.word, (sum.words.get(c.word) || 0) + 1);
  } else if (t === 'qa') return ask(sum, p, v);
  else if (t === 'claims') {
    if (v.claim != null) {
      if (sum.claims.some((c) => c.by === p.id)) { sum.dup++; return false; }
      sum.claims.push({ id: `c${sum.claims.length}`, group: v.group, text: v.claim.trim(), by: p.id, sup: 0, obj: 0, voters: new Set() });
    } else {
      const c = sum.claims.find((x) => x.id === v.on);
      if (!c || c.voters.has(p.id)) { sum.dup++; return false; }
      c.voters.add(p.id);
      if (v.sup) c.sup++; else c.obj++;
    }
  } else if (t === 'quiet') sum.thoughts.push({ id: `t${sum.thoughts.length}`, text: v.trim(), up: false });
  else if (t === 'takeaway') sum.lines.push({ text: v.trim(), hub: p.hub || '' });
  return true;
}
function valid(slide, v) {
  switch (slide.type) {
    case 'poll': case 'quiz': return !!v && int(v.i, 0, slide.options.length - 1);
    case 'scale': return int(v, 1, SCALE_N);
    case 'spectrum': case 'shift': return int(v, 0, 99);
    case 'map': return Array.isArray(v) && v.length === 2 && v.every((x) => typeof x === 'number' && x >= 0 && x <= 1);
    case 'cloud': return typeof v === 'string' && v.length <= 60;
    case 'qa': return !!v && (text(v.text, 200) || typeof v.up === 'string');
    case 'claims': return !!v && ((text(v.claim, 140) && ['Risk', 'Safeguard', 'Open'].includes(v.group)) || typeof v.on === 'string');
    case 'quiet': case 'takeaway': return text(v, 140);
    default: return false;
  }
}

// a question joins an earlier one when their words overlap enough; an upvote lifts one, once per person
function ask(sum, p, v) {
  if (v.up != null) {
    const q = sum.qs.find((x) => x.id === v.up);
    if (!q || q.voters.has(p.id)) { sum.dup++; return false; }
    q.voters.add(p.id); q.votes++;
    return true;
  }
  // at most three questions from one person, and never the same one twice
  if (sum.qs.filter((q) => q.by === p.id).length >= ASK_MAX || sum.qs.some((q) => q.by === p.id && q.text === v.text.trim())) { sum.dup++; return false; }
  const t = tokens(v.text);
  let best = null, bs = 0;
  for (const q of sum.qs) { const j = jaccard(t, q.t); if (j > bs) { bs = j; best = q; } }
  if (best && bs >= MERGE_AT) {
    if (!best.voters.has(p.id)) { best.voters.add(p.id); best.votes++; }
    best.merged.push(v.text.trim());
    return true;
  }
  sum.qs.push({ id: `q${sum.qs.length}`, text: v.text.trim(), t, votes: 1, voters: new Set([p.id]), merged: [], by: p.id, name: p.name || '', hub: p.hub || '', done: false, pin: false });
  return true;
}

/** the shift slide: the end of class answers start; the same people may answer again */
export function startAfter(sum) {
  if (sum.phase === 'after') return sum;
  sum.phase = 'after';
  return sum;
}

// ---------- reading the summary ----------
export const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0);
export const total = (arr) => arr.reduce((a, b) => a + b, 0);
export const cellOf = ([x, y]) => `${Math.min(GRID.x, Math.round(x * GRID.x))},${Math.min(GRID.y, Math.round(y * GRID.y))}`;
export function clusters(cells) {
  const list = [...cells.entries()].map(([k, c]) => { const [gx, gy] = k.split(',').map(Number); return { x: gx / GRID.x, y: gy / GRID.y, c }; });
  const mx = Math.max(1, ...list.map((l) => l.c));
  return list.map((l) => ({ ...l, r: Math.round(8 + 34 * Math.sqrt(l.c / mx)) }));
}
export function topWords(sum, n = 28) {
  return [...sum.words.entries()].filter(([w]) => !sum.hidden.has(`w:${w}`)).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, n);
}
export function scaleMean(scale) {
  const t = total(scale);
  return t ? scale.reduce((a, v, i) => a + v * (i + 1), 0) / t : 0;
}
export function curve(bins, w = 1000, h = 220, max = 0) {
  const sm = bins.map((_, i) => { let a = 0, c = 0; for (let j = -2; j <= 2; j++) { const v = bins[i + j]; if (v != null) { a += v * (3 - Math.abs(j)); c += 3 - Math.abs(j); } } return a / c; });
  const m = max || Math.max(1, ...sm);
  const pts = sm.map((v, i) => [(i / (bins.length - 1)) * w, h - (v / m) * (h - 8)]);
  let d = `M0 ${h} L${pts[0][0].toFixed(1)} ${pts[0][1].toFixed(1)}`;
  for (let i = 1; i < pts.length; i++) {
    const [x0, y0] = pts[i - 1], [x1, y1] = pts[i];
    const cx = (x0 + x1) / 2;
    d += ` C${cx.toFixed(1)} ${y0.toFixed(1)} ${cx.toFixed(1)} ${y1.toFixed(1)} ${x1.toFixed(1)} ${y1.toFixed(1)}`;
  }
  const n = total(bins);
  return { d: `${d} L${w} ${h} Z`, max: m, mean: n ? bins.reduce((a, v, i) => a + v * (i * 2 + 1), 0) / n : 50, n };
}
export function wallGroups(sum) {
  const g = new Map();
  sum.lines.forEach((x, i) => {
    if (sum.hidden.has(`l:${i}`)) return;
    const k = tokens(x.text).join(' ') || x.text.toLowerCase();
    const e = g.get(k) || { key: k, text: x.text, n: 0, hubs: new Set(), first: i };
    e.n++; if (x.hub) e.hubs.add(x.hub);
    g.set(k, e);
  });
  return [...g.values()].sort((a, b) => b.n - a.n || a.first - b.first);
}
export const visibleQs = (sum) => sum.qs.filter((q) => !sum.hidden.has(`q:${q.id}`)).sort((a, b) => Number(b.pin) - Number(a.pin) || b.votes - a.votes || a.id.localeCompare(b.id, undefined, { numeric: true }));
export const visibleClaims = (sum) => sum.claims.filter((c) => !sum.hidden.has(`c:${c.id}`)).sort((a, b) => b.sup + b.obj - (a.sup + a.obj));

export const quizPoints = (a, secs) => (a.ok ? Math.max(0, Math.round(1000 * (1 - a.ms / (secs * 2000)))) : 0);
export function leaderboard(sum, slide, n = 10) {
  return sum.quiz.slice().sort((a, b) => quizPoints(b, slide.secs) - quizPoints(a, slide.secs) || a.ms - b.ms).slice(0, n);
}
/** a person's own place, e.g. 37 of 500 */
export function placeOf(sum, slide, id) {
  const all = sum.quiz.slice().sort((a, b) => quizPoints(b, slide.secs) - quizPoints(a, slide.secs) || a.ms - b.ms);
  const i = all.findIndex((a) => a.p.id === id);
  return i < 0 ? null : { place: i + 1, of: all.length };
}
export function teamBoard(sum, slide, hubs) {
  return hubs.map((h) => {
    const a = sum.quiz.filter((x) => x.p.hub === h);
    return { hub: h, n: a.length, avg: a.length ? Math.round(a.reduce((x, y) => x + quizPoints(y, slide.secs), 0) / a.length) : 0 };
  }).sort((a, b) => b.avg - a.avg);
}

/** one reaction per person every gap ms; returns allow(personId, nowMs) */
export function reactLimiter(gap = 3000) {
  const last = new Map();
  return (id, now) => {
    const t = last.get(id);
    if (t != null && now - t < gap) return false;
    last.set(id, now);
    return true;
  };
}

// ---------- export ----------
// a cell that starts with = + - @ or a tab would run as a formula in a spreadsheet: it gets a leading apostrophe
export const csvCell = (v) => {
  let s = String(v ?? '');
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
export function toCsv(slide, sum) {
  const rows = [];
  const t = slide.type;
  if (t === 'poll' || t === 'quiz') { rows.push(['Option', 'Answers']); slide.options.forEach((o, i) => rows.push([o, sum.votes[i]])); }
  else if (t === 'scale') { rows.push(['Score', 'Answers']); sum.scale.forEach((v, i) => rows.push([i + 1, v])); }
  else if (t === 'spectrum') { rows.push(['From', 'To', 'Answers']); sum.bins.forEach((v, i) => rows.push([i * 2, i * 2 + 1, v])); }
  else if (t === 'shift') { rows.push(['From', 'To', 'Start of class', 'End of class']); sum.before.forEach((v, i) => rows.push([i * 2, i * 2 + 1, v, sum.after[i]])); }
  else if (t === 'map') { rows.push(['Across', 'Down', 'Pins']); clusters(sum.cells).forEach((c) => rows.push([c.x.toFixed(3), c.y.toFixed(3), c.c])); }
  else if (t === 'cloud') { rows.push(['Word', 'Count']); topWords(sum, 1000).forEach(([w, c]) => rows.push([w, c])); }
  else if (t === 'qa') { rows.push(['Question', 'Votes', 'Joined repeats', 'Answered']); visibleQs(sum).forEach((q) => rows.push([q.text, q.votes, q.merged.length, q.done ? 'Yes' : 'No'])); }
  else if (t === 'claims') { rows.push(['Group', 'Claim', 'Support', 'Object']); visibleClaims(sum).forEach((c) => rows.push([c.group, c.text, c.sup, c.obj])); }
  else if (t === 'quiet') { rows.push(['Thought']); sum.thoughts.filter((x) => !sum.hidden.has(`t:${x.id}`)).forEach((x) => rows.push([x.text])); }
  else if (t === 'takeaway') { rows.push(['Line', 'People', 'Hubs']); wallGroups(sum).forEach((g) => rows.push([g.text, g.n, [...g.hubs].join(' ')])); }
  return rows.map((r) => r.map(csvCell).join(',')).join('\r\n');
}
