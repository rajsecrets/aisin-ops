// The mail outbox of the real-life run (task G13): every email any module sends is caught here, rendered, and kept
// for review. Nothing leaves the machine.
//
// Two ways in, as the modules use them:
//   outbox.send(msg)            onboarding, checkin, waitlist: { template, cohortId, uid, zone, data, testMode,
//                               dedupeKey, urgent }. A second send with the same dedupeKey is kept as a duplicate,
//                               not a new email.
//   outbox.queueMail(tx, mail)  attendance, notplaced (their queueMail hook): writes outbox/{dedupeKey} in the
//                               transaction exactly like their default (so a rolled back transaction sends nothing);
//                               outbox.sync() then picks the committed rows up. The kit calls sync() after every
//                               task and scenario step.
//
// Rendering: render(msg) -> { subject, text, html }. The default is a plain review card (template, person, zone,
// every data field), escaped. Pass the real T22 renderer as `render` once the coordinator wires the bundle.
//
//   outbox.all()                every email, in send order: { n, template, uid, to, zone, testMode, dedupeKey, at,
//                               data, subject, text, html, via }
//   outbox.to(uid), outbox.byTemplate(name), outbox.duplicates, outbox.clear()
//   outbox.review()             one text block of every email, for a test report
//   outbox.saveTo(dir)          each email as NNN-template-uid.html plus index.txt (for a person to read)

import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ESC[c]);

const flat = (v, prefix = '', out = []) => {
  if (v && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Date)) {
    for (const [k, x] of Object.entries(v)) flat(x, prefix ? `${prefix}.${k}` : k, out);
  } else out.push([prefix, v instanceof Date ? v.toISOString() : Array.isArray(v) ? JSON.stringify(v) : String(v)]);
  return out;
};

export function reviewRender(msg) {
  const subject = `${msg.testMode ? '[TEST] ' : ''}${msg.template} for ${msg.uid ?? msg.to ?? 'unknown'}`;
  const rows = flat(msg.data ?? {});
  const text = [subject, `zone: ${msg.zone ?? 'none'}`, ...rows.map(([k, v]) => `${k}: ${v}`)].join('\n');
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${esc(subject)}</title></head><body><h1>${esc(subject)}</h1><p>zone: ${esc(msg.zone ?? 'none')}</p><dl>${rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl></body></html>`;
  return { subject, text, html };
}

export function createOutbox({ clock, db = null, render = reviewRender, emailOf = null } = {}) {
  const mails = [];
  const duplicates = [];
  const seenKeys = new Set();
  const syncedRows = new Set();

  async function keep(msg, via) {
    const key = msg.dedupeKey;
    if (key && seenKeys.has(key)) {
      duplicates.push({ ...msg, via });
      return { duplicate: true };
    }
    if (key) seenKeys.add(key);
    const to = msg.to ?? (emailOf && msg.uid ? await emailOf(msg.uid) : null);
    const base = { n: mails.length + 1, via, template: msg.template, uid: msg.uid ?? null, to, cohortId: msg.cohortId ?? null, zone: msg.zone ?? null, testMode: msg.testMode === true, dedupeKey: key ?? null, urgent: msg.urgent === true, at: clock ? clock.now() : Date.now(), data: structuredClone(msg.data ?? {}) };
    const out = { ...base, ...(await render(base)) };
    mails.push(out);
    return { queued: true, n: out.n };
  }

  return {
    send: (msg) => keep(msg ?? {}, 'send'),
    // the attendance / notplaced queueMail hook shape
    queueMail(tx, { db: dbIn, dedupeKey, template, cohortId, toUid, zone, testMode, at, data }) {
      const d = dbIn || db;
      if (!d) throw new TypeError('outbox.queueMail needs a db');
      tx.create(d.collection('outbox').doc(dedupeKey), { templateKey: template, cohortId, toPersonId: toUid, zoneUsed: zone, dedupeKey, scheduledAt: at, status: 'Queued', testMode: testMode === true, data });
    },
    // pick up committed outbox rows written through queueMail
    async sync() {
      if (!db) return 0;
      const snap = await db.collection('outbox').get();
      let n = 0;
      for (const doc of snap.docs) {
        if (syncedRows.has(doc.id)) continue;
        syncedRows.add(doc.id);
        const r = doc.data();
        await keep({ template: r.templateKey, uid: r.toPersonId, cohortId: r.cohortId, zone: r.zoneUsed, testMode: r.testMode, dedupeKey: r.dedupeKey || doc.id, data: r.data }, 'outbox');
        n += 1;
      }
      return n;
    },
    all: () => [...mails],
    to: (uid) => mails.filter((m) => m.uid === uid),
    byTemplate: (t) => mails.filter((m) => m.template === t),
    get duplicates() {
      return [...duplicates];
    },
    clear() {
      mails.length = 0;
      duplicates.length = 0;
    },
    review: () => mails.map((m) => `#${m.n} ${new Date(m.at).toISOString()} via ${m.via}\n${m.text}`).join('\n\n'),
    async saveTo(dir) {
      await mkdir(dir, { recursive: true });
      const safe = (s) => String(s ?? 'x').replace(/[^A-Za-z0-9_-]+/g, '-').slice(0, 60);
      for (const m of mails) await writeFile(join(dir, `${String(m.n).padStart(3, '0')}-${safe(m.template)}-${safe(m.uid)}.html`), m.html);
      await writeFile(join(dir, 'index.txt'), `${mails.map((m) => `${m.n}\t${new Date(m.at).toISOString()}\t${m.template}\t${m.uid}\t${m.subject}`).join('\n')}\n`);
      return mails.length;
    },
  };
}
