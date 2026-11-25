// The new Admin (v3), Inbox: the mail adapter. Talks to the adminMail callable (asia-south1) exactly as its contract
// says (aisafetyindia-app-mail, docs/build/ADMIN-MAIL-PLAN.md, section 3), through the callable helper the other v3
// pages use (applications.ui.js liveCall: the app's own Firebase start, App Check, the emulator). No backend code here.
//
//   status()                                  -> { connected, reason, address, can, folders }
//                                                (a project where adminMail is not deployed yet answers not-found: that
//                                                comes back as reason 'NOT_LIVE', so the screen shows how it gets switched on)
//   list({ folder, mode, before })            -> { folder, v, fresh, total, unread, syncedAt, nextBefore, sentV, threads }
//                                                (each thread's sentUids: the team's own replies, read from 'sent' with sentV)
//   read({ folder, v, uids, markRead })       -> { folder, messages }        (images is never asked for: no remote pictures)
//   flags({ folder, v, uids, set })           -> { changed }
//   move({ folder, v, uids, to })             -> { moved }
//   attachment({ folder, v, uid, part })      -> { name, type, size, base64 }
//   send({ mode, requestId, folder, v, uid, text, to, cc, includeAttachments }) -> { messageId, savedToSent }
//     mode: 'reply' | 'replyAll' | 'forward'. replyAll always carries cc (the list the sheet showed, empty too)
//   send({ mode: 'new', requestId, to, cc, subject, text })                  -> the same (a new email: no folder, v or uid)
//     requestId: one per press of Send (newRequestId()), the same one when that press is tried again (3.8)
//
// Every failure comes back as one shape, mailError(e): { code, reason, message, retryAfter, field }. The calls go one
// at a time (the function runs one call at a time on this project, so the screen never fires many at once).

export const FOLDERS = Object.freeze(['inbox', 'sent', 'archive', 'trash']);
export const REASONS = Object.freeze(['SIGN_IN', 'NOT_ALLOWED', 'BAD_REQUEST', 'NOT_SET_UP', 'NOT_HOSTINGER', 'NEEDS_PASSWORD', 'STALE', 'NO_HARD_DELETE', 'GONE', 'SLOW_DOWN', 'DAILY_LIMIT', 'TOO_LARGE', 'MAIL_DOWN', 'ALREADY_SENT', 'MAYBE_SENT', 'NO_MOVE', 'ERROR']);
// NOT_LIVE is the screen's own word (never sent by the server): the status call found no adminMail function at all
export const NOT_LIVE = 'NOT_LIVE';
// the standard code each fixed word comes with (3.9), for an error that lost its details on the way
const BY_CODE = { unauthenticated: 'SIGN_IN', 'permission-denied': 'NOT_ALLOWED', 'invalid-argument': 'BAD_REQUEST', 'not-found': 'GONE', unavailable: 'MAIL_DOWN', 'out-of-range': 'TOO_LARGE', 'deadline-exceeded': 'MAIL_DOWN', 'already-exists': 'ALREADY_SENT' };

/** One error shape from a callable failure (Firebase's "functions/permission-denied" or a plain object). */
export function mailError(e) {
  const code = String(e?.code || 'internal').replace(/^functions\//, '');
  const d = e?.details && typeof e.details === 'object' ? e.details : {};
  const reason = REASONS.includes(d.reason) ? d.reason : BY_CODE[code] || 'ERROR';
  const message = typeof e?.message === 'string' ? e.message.slice(0, 300) : '';
  return { code, reason, message, retryAfter: Number.isFinite(d.retryAfter) ? d.retryAfter : null, field: typeof d.field === 'string' ? d.field : null };
}

/** A new id for one press of Send: 20 letters and digits from the browser's random source (8 to 64 allowed, 3.8). */
export function newRequestId(rand = (n) => crypto.getRandomValues(new Uint8Array(n))) {
  const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  return Array.from(rand(20), (b) => A[b % A.length]).join('');
}
const REQ = /^[A-Za-z0-9_-]{8,64}$/;

const isFolder = (f) => FOLDERS.includes(f);
const uidOk = (u) => Number.isInteger(u) && u > 0 && u < 4294967296;
const uidList = (uids, max) => {
  const l = (Array.isArray(uids) ? uids : []).filter(uidOk);
  if (!l.length || l.length > max) throw mailError({ code: 'invalid-argument', details: { reason: 'BAD_REQUEST', field: 'uids' } });
  return l;
};
const bad = (field) => mailError({ code: 'invalid-argument', details: { reason: 'BAD_REQUEST', field } });

/**
 * The adapter over one call(data) -> Promise<answer>. live: call = (data) => liveCall('adminMail', data).
 * Requests are checked against the contract's limits before they leave, and one call runs at a time.
 */
export function makeMail(call) {
  let chain = Promise.resolve();
  const run = (data) => {
    const p = chain.then(() => call(data));
    chain = p.catch(() => {});
    return p.then(
      (r) => {
        if (!r || r.ok !== true) throw mailError({ code: 'internal', details: { reason: 'ERROR' } });
        return r;
      },
      (e) => {
        throw e && e.reason && e.code && !String(e.code).startsWith('functions/') ? e : mailError(e);
      },
    );
  };
  const folderOf = (f) => {
    if (!isFolder(f)) throw bad('folder');
    return f;
  };
  const vOf = (v) => {
    if (!Number.isInteger(v) || v <= 0) throw bad('v');
    return v;
  };
  return {
    status: () =>
      run({ action: 'status' }).catch((e) => {
        throw e.code === 'not-found' ? { ...e, reason: NOT_LIVE } : e;
      }),
    list({ folder, mode = 'cache', before = null }) {
      const data = { action: 'list', folder: folderOf(folder), mode: mode === 'sync' ? 'sync' : 'cache' };
      if (Number.isInteger(before) && before > 0) data.before = before;
      return run(data);
    },
    read: ({ folder, v, uids, markRead = true }) => run({ action: 'read', folder: folderOf(folder), v: vOf(v), uids: uidList(uids, 10), images: false, markRead: markRead !== false }),
    flags({ folder, v, uids, set }) {
      const s = {};
      if (typeof set?.seen === 'boolean') s.seen = set.seen;
      if (typeof set?.flagged === 'boolean') s.flagged = set.flagged;
      if (!Object.keys(s).length) throw bad('set');
      return run({ action: 'flags', folder: folderOf(folder), v: vOf(v), uids: uidList(uids, 50), set: s });
    },
    move({ folder, v, uids, to }) {
      if (!['archive', 'trash', 'inbox'].includes(to)) throw bad('to');
      return run({ action: 'move', folder: folderOf(folder), v: vOf(v), uids: uidList(uids, 50), to });
    },
    attachment({ folder, v, uid, part }) {
      if (!uidOk(uid)) throw bad('uid');
      if (!/^[0-9.]{1,20}$/.test(String(part || ''))) throw bad('part');
      return run({ action: 'attachment', folder: folderOf(folder), v: vOf(v), uid, part: String(part) });
    },
    send({ mode, requestId, folder, v, uid, text, to, cc, subject, includeAttachments }) {
      if (!['reply', 'replyAll', 'forward', 'new'].includes(mode)) throw bad('mode');
      if (typeof requestId !== 'string' || !REQ.test(requestId)) throw bad('requestId');
      const t = String(text ?? '');
      // the server needs some text in every mode, a forward's note too
      if (!t.trim() || t.length > 20000) throw bad('text');
      const toL = Array.isArray(to) ? to : [];
      const ccL = Array.isArray(cc) ? cc : [];
      if (toL.length + ccL.length > 10) throw bad('to');
      if ((mode === 'forward' || mode === 'new') && !toL.length) throw bad('to');
      let data;
      if (mode === 'new') {
        const s = String(subject ?? '').replace(/[\r\n]+/g, ' ').trim();
        if (!s || s.length > 200) throw bad('subject');
        data = { action: 'send', mode, requestId, subject: s, text: t };
      } else {
        if (!uidOk(uid)) throw bad('uid');
        data = { action: 'send', mode, requestId, folder: folderOf(folder), v: vOf(v), uid, text: t };
      }
      if (toL.length) data.to = [...toL];
      // reply all: Cc always goes with it, an empty list too, so the server sends to exactly the people the sheet showed
      // (a list from the screen replaces the server's own, 3.8)
      if (ccL.length || (mode === 'replyAll' && Array.isArray(cc))) data.cc = [...ccL];
      if (mode === 'forward') data.includeAttachments = includeAttachments !== false;
      return run(data);
    },
  };
}

/** The live adapter: adminMail in asia-south1, through liveCall. */
export async function liveMail() {
  const { liveCall } = await import('./applications.ui.js');
  return makeMail((data) => liveCall('adminMail', data));
}

/** Save an attachment as a file: a Blob with the server's type and the download attribute. Never opened in a tab or frame. */
export function saveAttachment(doc, { name, type, base64 }) {
  const bin = atob(String(base64 || ''));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const url = URL.createObjectURL(new Blob([bytes], { type: /^[a-z]+\/[\w.+-]+$/i.test(type || '') ? type : 'application/octet-stream' }));
  const a = doc.createElement('a');
  a.href = url;
  a.download = String(name || 'attachment').replace(/[\\/\u0000-\u001f]/g, '_').slice(0, 120) || 'attachment';
  a.rel = 'noopener';
  doc.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
