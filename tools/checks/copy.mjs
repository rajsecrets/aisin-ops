// Check (e), copy: what people read in src/astro/admin-v2, src/astro/member, src/emails/cohort and src/static/app.
// "What people read" is every string literal and template chunk in scripts, every text node and visible attribute
// (aria-label, title, placeholder, alt, ...) in HTML and .astro markup, and every line of a .txt email. Comments are
// never read. Errors:
//   an em or en dash (U+2014, U+2013), anywhere in such a string (a string that is only a dash is a warning)
//   "can not" (write cannot or can't)
//   an internal state name (NotPlaced, PresumedHeld, Unconfirmed, and every other multi-word state in
//   shared/logic/*.js) or an event key (every writeEvent type in firebase/functions/src/cohort, like
//   session.skipNotice) inside prose (a string with two words or more)
// Warnings (the one-name rules): "Week N" (say Session N) and "digest" (say feedback summary) in prose.
import { files, lineAt, read, runIfMain, scanHtml, scanJs } from './lib.mjs';

export const name = 'copy';
const DIRS = ['web/src/astro/admin-v2', 'web/src/astro/member', 'web/src/emails/cohort', 'web/src/static/app'];
const DASH = /[\u2014\u2013]/;
const CAN_NOT = /\bcan not\b/i;
const PROSE = /[A-Za-z]{2,}[\s ]+[A-Za-z]{2,}/;

function stateNames() {
  const out = new Set(['Unconfirmed']);
  for (const f of files(['shared/logic'], ['.js'])) {
    for (const m of read(f).matchAll(/states:\s*\[([^\]]*)\]/g)) {
      for (const s of m[1].matchAll(/'([A-Za-z ]+)'/g)) if (/^[A-Z][a-z]+(?:[A-Z][a-z]+)+$/.test(s[1])) out.add(s[1]);
    }
  }
  return out;
}
function eventKeys() {
  const out = new Set();
  for (const f of files(['firebase/functions/src/cohort'], ['.js'])) {
    for (const m of scanJs(read(f)).code.matchAll(/\btype:\s*'([a-z][A-Za-z]*\.[a-z][A-Za-z.]*)'/g)) out.add(m[1]);
  }
  return out;
}

// every readable piece of a file: { at (index in the file), text, beforeExpr }
function pieces(file, src) {
  if (file.endsWith('.txt')) return [{ at: 0, text: src }];
  if (/\.(html|astro)$/.test(file)) {
    const h = scanHtml(src, { astro: file.endsWith('.astro') });
    const out = h.texts.map((t) => ({ at: t.start, text: t.text }));
    for (const s of h.scripts) for (const x of s.scan.strings) out.push({ at: s.offset + x.start, text: x.text, beforeExpr: x.beforeExpr });
    return out;
  }
  return scanJs(src).strings.map((x) => ({ at: x.start, text: x.text, beforeExpr: x.beforeExpr }));
}

export function run() {
  const errors = [];
  const warnings = [];
  const states = stateNames();
  const events = eventKeys();
  const stateRe = new RegExp(`\\b(${[...states].join('|')})\\b`);
  const eventRe = events.size ? new RegExp(`(?<![\\w.])(${[...events].map((e) => e.replace(/\./g, '\\.')).join('|')})(?![\\w.])`) : null;
  const list = files(DIRS, ['.js', '.mjs', '.html', '.astro', '.txt', '.ts'], { skip: /\.test\.m?js$|\.d\.ts$/ });
  for (const file of list) {
    const src = read(file);
    for (const p of pieces(file, src)) {
      const text = p.text.replace(/<[^>]*>/g, ' ');
      const at = (re) => {
        const m = re.exec(p.text);
        return lineAt(src, p.at + (m ? m.index : 0));
      };
      const show = (re) => {
        const m = re.exec(text);
        return m ? text.slice(Math.max(0, m.index - 25), m.index + m[0].length + 25).replace(/\s+/g, ' ').trim() : '';
      };
      if (DASH.test(p.text) && /^\s*[\u2014\u2013]\s*$/.test(p.text)) warnings.push({ file, line: at(DASH), msg: 'a lone em or en dash string: fine in a code check, an error if it is shown (an empty cell)' });
      else if (DASH.test(p.text)) errors.push({ file, line: at(DASH), msg: `em or en dash in copy: "${show(DASH)}"` });
      if (CAN_NOT.test(text)) errors.push({ file, line: at(CAN_NOT), msg: `"can not" in copy (cannot or can't): "${show(CAN_NOT)}"` });
      if (!PROSE.test(text)) continue;
      if (stateRe.test(text)) errors.push({ file, line: at(stateRe), msg: `internal state name ${stateRe.exec(text)[1]} in copy: "${show(stateRe)}"` });
      if (eventRe?.test(text)) errors.push({ file, line: at(eventRe), msg: `event key ${eventRe.exec(text)[1]} in copy: "${show(eventRe)}"` });
      const week = /\bWeeks? \d+\b/;
      if (week.test(text) || (p.beforeExpr && /\bWeek\s*$/.test(text))) warnings.push({ file, line: at(/\bWeek/), msg: `"Week N": the one name is Session N: "${show(/\bWeek/)}"` });
      const digest = /(?<![\w.?&=/-])digests?(?![\w.=/-])/i;
      if (digest.test(text)) warnings.push({ file, line: at(digest), msg: `"digest": the one name is feedback summary: "${show(digest)}"` });
    }
  }
  return { name, errors, warnings, notes: [`${list.length} files; ${states.size} state names, ${events.size} event keys`] };
}

runIfMain(import.meta, run);
