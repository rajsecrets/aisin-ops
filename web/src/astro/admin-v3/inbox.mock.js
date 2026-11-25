// The new Admin (v3), Inbox: the review state's mailbox (?mock=1). The same calls and answers as the adminMail callable
// (inbox.mail.js, ADMIN-MAIL-PLAN.md section 3), kept in memory: nothing is sent, nothing is written anywhere.
// With &state=hostile (the security review and the tests) it adds one hostile email (markup in the subject and the body,
// a javascript: link, an HTML part) to show that nothing in a mail becomes markup; the owner's demo never shows it.
//
//   mockMailCall(now, { mail, hostile })   -> call(data) for makeMail(); mail: 'off' (not set up), 'password' (needs password),
//                                    'hostinger' (another mail server saved), 'missing' (adminMail not deployed),
//                                    'denied' (not an owner or admin), 'down' (the mail server does not answer), or ''
// The team's reply to Ritu sits in Sent and shows inside her conversation (sentUids), as apple-inbox-thread draws it.

const V = 1700000000;
const US = { name: 'Maithili at AI Safety India', address: 'team@aisafetyindia.org' };

function sample(now, hostile = false) {
  const at = (h) => new Date(+now - h * 36e5).toISOString();
  const msg = (uid, o) => ({ uid, messageId: `<m${uid}@example.com>`, cc: [], replyTo: [], html: null, htmlTooLarge: false, blockedImages: 0, attachments: [], flags: { seen: false, flagged: false, answered: false }, to: [US], ...o });
  const ritu = { name: 'Ritu Malhotra', address: 'ritu@example.com' };
  const dev = { name: 'Dev Anand', address: 'dev.anand@example.com' };
  const shreya = { name: 'Shreya Pillai', address: 'shreya.p@example.com' };
  return {
    inbox: [
      msg(815, { subject: 'Career advising', from: ritu, date: at(3.5), text: 'Hello,\n\nI am moving from product management to policy work and would like advice on where to start with AI governance. I have six years in fintech and can give about five hours a week.\n\nIs the next governance cohort open to people without a policy background?\n\nThank you,\nRitu', flags: { seen: true, flagged: false, answered: true } }),
      msg(823, { subject: 'Re: Career advising', from: ritu, date: at(1.2), text: 'Thank you, that helps. I will apply for the governance cohort this week.\n\nI read https://aisafetyindia.org/cohorts, is the deadline still 30 November?\n\nRitu' }),
      msg(812, { subject: 'Problem report', from: dev, date: at(30), text: 'The feedback form would not send on my phone. I tried twice on Chrome.\n\nA screenshot is attached.', attachments: [{ part: '2', name: 'screenshot.png', type: 'image/png', size: 182044, inline: false }] }),
      msg(809, { subject: 'Volunteering in Bengaluru', from: shreya, date: at(54), text: 'I can help run the Bengaluru meetups this winter. I ran two reading groups at my college.\n\nMy CV is attached.\n\nShreya', flags: { seen: true, flagged: true, answered: false }, attachments: [{ part: '2', name: 'Shreya Pillai CV.pdf', type: 'application/pdf', size: 241200, inline: false }] }),
      ...(hostile ? [msg(801, { subject: 'Your account <script>alert(1)</script> needs attention', from: { name: '<img src=x onerror=alert(1)>', address: 'alerts@example.net' }, date: at(80), text: 'Click here: javascript:alert(1)\nOr here: http://user:pass@example.net/login\nOr here: https://example.net/safe?a=1&b=<b>2</b>.\n<iframe src="https://example.net"></iframe>', html: '<!doctype html><p>cleaned on the server, never shown here</p>', blockedImages: 3 })] : []),
    ],
    sent: [msg(410, { subject: 'Re: Career advising', from: US, to: [ritu], date: at(2.8), text: 'Hello Ritu,\n\nYes, the governance cohort is open to people without a policy background. Your fintech years will help.\n\nMaithili, AI Safety India', flags: { seen: true, flagged: false, answered: false } })],
    archive: [],
    trash: [msg(52, { subject: 'Last week’s meetup photos', from: { name: 'Aarav Shah', address: 'aarav@example.com' }, date: at(200), text: 'The photos from last week are in the shared folder.', flags: { seen: true, flagged: false, answered: false } })],
  };
}

const err = (code, reason, message, extra = {}) => Object.assign(new Error(message), { code: `functions/${code}`, details: { reason, ...extra } });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const topic = (subject) => String(subject).replace(/^((re|fwd?):\s*)+/i, '').toLowerCase();

/**
 * The conversations of a folder, grouped by subject (the server groups by headers; this is enough for the sample).
 * sent: the Sent folder's messages, for inbox and archive (the team's own replies counted in and named in sentUids).
 */
function threadsOf(list, folder, sent = []) {
  const by = new Map();
  for (const m of list) {
    const k = topic(m.subject);
    (by.get(k) || by.set(k, []).get(k)).push(m);
  }
  return [...by.entries()]
    .map(([k, ms]) => {
      ms.sort((a, b) => Date.parse(b.date) - Date.parse(a.date));
      const n = ms[0];
      const ours = sent.filter((s) => topic(s.subject) === k).sort((a, b) => Date.parse(b.date) - Date.parse(a.date));
      return {
        id: `t_${folder}_${k.replace(/[^a-z0-9]+/g, '').slice(0, 12) || 'x'}`,
        subject: ms[ms.length - 1].subject,
        from: n.from,
        people: [...new Set(ms.flatMap((m) => [m.from.name, ...m.to.map((t) => t.name)]))].slice(0, 4),
        date: n.date,
        snippet: n.text.replace(/\s+/g, ' ').trim().slice(0, 160),
        unread: ms.some((m) => !m.flags.seen),
        flagged: ms.some((m) => m.flags.flagged),
        answered: !!n.flags.answered,
        hasAttachment: ms.some((m) => m.attachments.length),
        count: ms.length + ours.length,
        uids: ms.map((m) => m.uid),
        sentUids: ours.map((m) => m.uid),
      };
    })
    .sort((a, b) => Date.parse(b.date) - Date.parse(a.date));
}

/** call(data) answering as adminMail would, from memory. */
export function mockMailCall(now, { mail = '', hostile = false } = {}) {
  const box = sample(now, hostile);
  const sentIds = new Set();
  const msgOf = (o) => ({ messageId: `<m${o.uid}@example.com>`, cc: [], replyTo: [], html: null, htmlTooLarge: false, blockedImages: 0, attachments: [], flags: { seen: true, flagged: false, answered: false }, ...o });
  let next = 900;
  const find = (folder, uids) => box[folder].filter((m) => uids.includes(m.uid));
  const check = (d) => {
    if (d.v !== V) throw err('failed-precondition', 'STALE', 'The mailbox changed. Reload the list.');
    const ms = find(d.folder, d.uids || [d.uid]);
    if (!ms.length) throw err('not-found', 'GONE', 'That message is not in this folder any more.');
    return ms;
  };
  return async (d) => {
    await wait(d.action === 'status' ? 60 : d.mode === 'sync' ? 400 : 150);
    if (mail === 'denied') throw err('permission-denied', 'NOT_ALLOWED', 'Only owners and admins can open the mailbox.');
    // the project where the adminMail function is not deployed yet: Firebase answers not-found with no reason
    if (mail === 'missing') throw Object.assign(new Error('NOT FOUND'), { code: 'functions/not-found' });
    if (d.action === 'status') {
      if (mail === 'off') return { ok: true, connected: false, reason: 'NOT_SET_UP', address: null, can: { read: false, send: false }, folders: [] };
      if (mail === 'hostinger') return { ok: true, connected: false, reason: 'NOT_HOSTINGER', address: US.address, can: { read: true, send: true, grant: false }, folders: [] };
      if (mail === 'password') return { ok: true, connected: false, reason: 'NEEDS_PASSWORD', address: US.address, can: { read: false, send: false }, folders: [] };
      return {
        ok: true, connected: true, reason: null, address: US.address, can: { read: true, send: true },
        folders: Object.keys(box).map((k) => ({ key: k, label: k[0].toUpperCase() + k.slice(1), total: box[k].length, unread: box[k].filter((m) => !m.flags.seen).length, syncedAt: new Date(+now).toISOString() })),
      };
    }
    if (mail === 'down' && d.mode !== 'cache') throw err('unavailable', 'MAIL_DOWN', 'The mail server did not answer. Try again.');
    if (d.action === 'list') {
      const withSent = d.folder === 'inbox' || d.folder === 'archive';
      const ts = threadsOf(box[d.folder], d.folder, withSent ? box.sent : []);
      return { ok: true, folder: d.folder, v: V, fresh: d.mode === 'sync', total: box[d.folder].length, unread: box[d.folder].filter((m) => !m.flags.seen).length, syncedAt: new Date(+now).toISOString(), nextBefore: null, sentV: box.sent.length ? V : 0, threads: d.before ? [] : ts };
    }
    if (d.action === 'read') {
      const ms = check(d);
      if (d.markRead !== false) for (const m of ms) m.flags.seen = true;
      return { ok: true, folder: d.folder, messages: ms.map((m) => JSON.parse(JSON.stringify(m))) };
    }
    if (d.action === 'flags') {
      const ms = check(d);
      for (const m of ms) Object.assign(m.flags, d.set);
      return { ok: true, changed: ms.length };
    }
    if (d.action === 'move') {
      const ms = check(d);
      if (d.folder === 'trash' && d.to === 'trash') throw err('failed-precondition', 'NO_HARD_DELETE', 'Mail in Trash stays there.');
      box[d.folder] = box[d.folder].filter((m) => !ms.includes(m));
      for (const m of ms) box[d.to].push({ ...m, uid: next++ });
      return { ok: true, moved: ms.length };
    }
    if (d.action === 'attachment') {
      const [m] = check(d);
      const a = m.attachments.find((x) => x.part === d.part);
      if (!a) throw err('not-found', 'GONE', 'That attachment is not there any more.');
      return { ok: true, name: a.name, type: 'text/plain', size: 40, base64: btoa('A sample file from the review state.\n') };
    }
    if (d.action === 'send') {
      if (typeof d.requestId !== 'string' || !/^[A-Za-z0-9_-]{8,64}$/.test(d.requestId)) throw err('invalid-argument', 'BAD_REQUEST', 'That request is not complete. Reload the page and try again.', { field: 'requestId' });
      if (sentIds.has(d.requestId)) throw err('already-exists', 'ALREADY_SENT', 'This email was already sent. Reload the list to see it.');
      const when = new Date(+now + 6e4 * (sentIds.size + 1)).toISOString();
      if (d.mode === 'new') {
        if (!d.to?.length || !d.subject) throw err('invalid-argument', 'BAD_REQUEST', 'That request is not complete. Reload the page and try again.', { field: d.to?.length ? 'subject' : 'to' });
        sentIds.add(d.requestId);
        box.sent.push(msgOf({ uid: next++, subject: d.subject, from: US, to: d.to.map((a) => ({ name: a, address: a })), cc: (d.cc || []).map((a) => ({ name: a, address: a })), date: when, text: d.text }));
        return { ok: true, messageId: `<sent${next}@aisafetyindia.org>`, savedToSent: true };
      }
      const [m] = check(d);
      sentIds.add(d.requestId);
      m.flags.answered = d.mode !== 'forward' || m.flags.answered;
      const to = d.to?.length ? d.to.map((a) => ({ name: a, address: a })) : [m.replyTo[0] || m.from];
      const subject = `${d.mode === 'forward' ? 'Fwd' : 'Re'}: ${m.subject.replace(/^((re|fwd?):\s*)+/i, '')}`;
      box.sent.push({ ...m, uid: next++, subject, from: US, to, cc: (d.cc || []).map((a) => ({ name: a, address: a })), date: when, text: d.text, attachments: [], flags: { seen: true, flagged: false, answered: false } });
      return { ok: true, messageId: `<sent${next}@aisafetyindia.org>`, savedToSent: true };
    }
    throw err('invalid-argument', 'BAD_REQUEST', 'Unknown action.', { field: 'action' });
  };
}
