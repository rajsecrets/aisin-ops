// Import the organisations directory into Firestore orgs/{slug} (firestore.rules ORGANISATIONS). Run on a staff
// computer with the service account key (see _admin.mjs). Dry run by default: it prints what it would write.
//
//   node import-orgs.mjs                       src/data/orgs.json (the Airtable view, copied 2026-10-20, plus the hidden partners)
//   node import-orgs.mjs --csv export.csv      a CSV exported from Airtable (Grid view > Download CSV), columns:
//                                              Name, Type, City / Hub, Focus Area, Website (Description and Logo optional)
//   add --write to write; --hidden to import every row as hidden. Existing documents keep their createdAt and status.

import { readFileSync } from 'node:fs';
import { FieldValue } from 'firebase-admin/firestore';
import { init, fail, parseArgs } from './_admin.mjs';

const TYPE = { 'university club': 'university', 'community / network': 'community', 'research lab': 'research-lab', 'think tank': 'think-tank',
  'government body': 'government', 'international org': 'international' };
const FOCUS = { 'technical safety': 'Technical safety', 'ai governance': 'AI governance', 'digital inclusion': 'Digital inclusion' };
const slugOf = (n) => n.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80);
const webOf = (w) => { w = String(w || '').trim().replace(/^via\s+/i, ''); if (!w || /discord only/i.test(w)) return ''; if (!/^https?:\/\//.test(w)) w = 'https://' + w; return w.replace(/^http:/, 'https:'); };

export function parseCsv(text) {
  const rows = []; let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') q = false; else cell += c; continue; }
    if (c === '"') q = true; else if (c === ',') { row.push(cell); cell = ''; } else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; } else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  const [head, ...body] = rows.filter((r) => r.some((x) => x.trim()));
  const k = head.map((h) => h.trim().toLowerCase());
  const at = (r, ...names) => { for (const n of names) { const i = k.indexOf(n); if (i >= 0) return (r[i] || '').trim(); } return ''; };
  return body.map((r) => ({
    name: at(r, 'name'), type: TYPE[at(r, 'type').toLowerCase()] || 'community', city: at(r, 'city / hub', 'city', 'city or state').replace(/^Bangalore$/, 'Bengaluru'),
    website: webOf(at(r, 'website')), description: at(r, 'description').slice(0, 300),
    focus: at(r, 'focus area', 'focus areas', 'focus').split(/[,;\n]/).map((x) => x.trim()).filter(Boolean).map((x) => FOCUS[x.toLowerCase()] || x).slice(0, 6),
    logoUrl: at(r, 'logo', 'logo url'), status: 'published',
  })).filter((o) => o.name && o.city).map((o) => ({ ...o, slug: slugOf(o.name) }));
}

if (import.meta.url === `file://${process.argv[1].replace(/\\/g, '/').replace(/^([A-Za-z]):/, '/$1:')}` || process.argv[1].endsWith('import-orgs.mjs')) {
  const { opt } = parseArgs(process.argv.slice(2));
  const list = opt.csv ? parseCsv(readFileSync(opt.csv, 'utf8'))
    : JSON.parse(readFileSync(new URL('../../web/src/data/orgs.json', import.meta.url), 'utf8')).orgs;
  if (!list.length) fail('No organisations found.');
  console.log(`${list.length} organisations from ${opt.csv || 'src/data/orgs.json'}${opt.write ? '' : ' (dry run: add --write to write)'}`);
  for (const o of list) console.log(`  ${o.slug.padEnd(42)} ${o.type.padEnd(14)} ${o.city.padEnd(12)} ${opt.hidden ? 'hidden' : o.status}`);
  if (opt.write) {
    const { db } = init();
    for (const o of list) {
      const ref = db.collection('orgs').doc(o.slug), old = await ref.get();
      const d = { name: o.name.slice(0, 120), slug: o.slug, type: o.type, city: o.city.slice(0, 80), website: o.website, description: o.description || '',
        focus: o.focus || [], status: old.exists ? old.data().status : (opt.hidden ? 'hidden' : o.status), updatedAt: FieldValue.serverTimestamp(),
        createdAt: old.exists ? old.data().createdAt : FieldValue.serverTimestamp() };
      if (o.logoUrl) d.logoUrl = o.logoUrl;
      await ref.set(d);
    }
    console.log('Written. The /orgs page shows the published ones within 10 minutes.');
  }
}
