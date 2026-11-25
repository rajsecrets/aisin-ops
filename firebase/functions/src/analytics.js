// Cookie-free analytics: the ingestHits function (index.js) receives batches of counted page views from the
// website's Node server and adds them to one rollup document per India day. Feature #9, pages/ADMIN.md.
//
// The server counts in memory and posts about once a minute (it never sends an IP address, a user agent, a
// cookie, an id or a full referring URL; this code would not store one if it did):
//
//   POST https://asia-south1-<project>.cloudfunctions.net/ingestHits
//   Content-Type: application/json                 (no key: the web host holds no secrets, by choice)
//   { "ts": 1760950000000, "test": false,
//     "hits": [ { "path": "/apply", "ref": "linkedin.com", "utmSource": "linkedin", "utmMedium": "social",
//                 "utmCampaign": "cohort2-launch", "device": "phone", "count": 3 },
//               { "path": "/events", "luma": "Cohort 2 info session", "count": 1 } ] }
//
//   ts       the batch time (ms or ISO); it picks the India day. v2.10 (red team B9): more than MAX_AHEAD_MS (10 minutes)
//            in the future, or more than MAX_BEHIND_MS (one day) in the past: refused. Nobody can fill tomorrow; a late
//            batch can still land on the day it was counted.
//   test     true on test hosts: counted in analyticsTest/{day}, never in analyticsDaily/{day}.
//   path     the page, without query or hash. ref: the referring site's host name only, '' for none.
//   luma     optional: the hit is a click on an event's Luma button (the label of the event), not a view.
//   count    how many identical hits, a whole number from 1 to MAX_COUNT.
//
// The day document analyticsDaily/{YYYY-MM-DD}:
//   { date, views, arrivals, byPath {path: views}, byRef {host: arrivals}, bySource, byMedium, byCampaign,
//     byDevice {phone, tablet, desktop, other: arrivals}, lumaClicks, byLuma {label: clicks}, batches, updatedAt }
// An arrival is a view whose referrer is not this site (OWN_HOSTS): what the admin page calls a visitor.
// Each map keeps at most MAX_KEYS keys; past that, new keys are added to '(other)'.
//
// Open endpoint, so it guards itself instead of trusting a caller (worst case: our own counts are inflated):
//   POST, application/json, a body under MAX_BODY, the batch shape below, the per-batch caps;
//   at most MAX_BATCHES_PER_HOUR batches an hour, MAX_BATCHES_PER_DAY batches a day and MAX_HITS_PER_IP_DAY counted hits a day
//   from one caller IP (counted in memory per instance, keyed by a hash, never stored; v2.10, red team B9 and A10: one caller
//   can no longer fill the whole day alone); at most MAX_DAY hits accepted a day (the day document's `accepted` counter);
//   referrers must look like a host name (a dot and a letter TLD, at most 80 characters) and utm values like a tag (no
//   spaces, at most 40 characters), so text aimed at the team (a sentence in a campaign tag) is dropped (red team A10);
//
// The caller IP (v2.10 Y8, red team B9). Is X-Forwarded-For trusted on Cloud Run? Only its LAST entry. Google's front end
// appends the address that connected to it; anything a caller sends in its own X-Forwarded-For stays to the LEFT and is
// client-controllable. firebase-functions runs Express with `trust proxy` on, so req.ip is the LEFTMOST entry: the caller
// chooses it, and it is never used here. callerIp() keys on the last hop (the connection address Google saw), falling back
// to the socket address only when there is no header (the emulator, tests). Not checkable in the emulator: if Google ever
// puts its own hop after the client, every caller shares one key and the per-IP limits act as a global ceiling (still safe
// for counting: our own server sends one batch a minute). Check once after a deploy: docs/security/SECURITY_REPORT.md B9.
//   only paths that look like site pages (PAGE_RE) are kept by name, everything else counts as '(other)'.
// Cost: one transaction (one read, one write) per batch, so a batch a minute is 1,440 of each a day.

import { createHash } from 'node:crypto';
import { OWN_HOSTS, istDay } from './config.js';

export const MAX_BODY = 64 * 1024;    // bytes
export const MAX_DAY = 200000;        // hits accepted in one day, all callers together
export const MAX_BATCHES_PER_HOUR = 120; // from one caller IP
export const MAX_BATCHES_PER_DAY = 1600; // from one caller IP: our server sends one a minute, 1,440 a day
export const MAX_HITS_PER_IP_DAY = 50000; // counted hits from one caller IP a day: a quarter of MAX_DAY, far above our real traffic
// The site's page shapes: '/', '/about', '/about.html', '/events/<slug>'.
export const PAGE_RE = /^\/$|^\/[a-z0-9-]+(\.html)?$|^\/events\/[a-z0-9-]+$/;
export const MAX_HITS = 1000;         // entries in one batch
export const MAX_COUNT = 5000;        // one entry
export const MAX_TOTAL = 20000;       // all entries in one batch: about 300 views a second for a minute
export const MAX_KEYS = 300;          // keys in each map of a day document
export const MAX_AHEAD_MS = 10 * 60 * 1000;   // v2.10 (red team B9): was 48 hours, which let a caller fill tomorrow
export const MAX_BEHIND_MS = 24 * 60 * 60 * 1000;
export const MAX_REF = 80;            // characters in a referrer host
export const MAX_TAG = 40;            // characters in a utm value
export const OTHER = '(other)';
export const DIRECT = '(direct)';
export const DEVICES = ['phone', 'tablet', 'desktop'];
const MAPS = ['byPath', 'byRef', 'bySource', 'byMedium', 'byCampaign', 'byDevice', 'byLuma'];

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

// '/about/?x=1#y' -> '/about'. A path that is not a site page shape (PAGE_RE) counts as '(other)'.
// Not a string at all: the hit is dropped.
export function cleanPath(p) {
  if (typeof p !== 'string') return null;
  let s = p.split(/[?#]/)[0].trim();
  if (s.length > 1) s = s.replace(/\/+$/, '');
  return s.length <= 120 && PAGE_RE.test(s) ? s : OTHER;
}
// 'https://www.LinkedIn.com/feed' or 'www.linkedin.com' -> 'linkedin.com'. '' or missing -> '(direct)'.
// v2.10 (red team A10): only something shaped like a host name is kept: labels joined by dots, a letter TLD, at most MAX_REF
// characters, no spaces. A sentence, a bare word or a number address: the hit is dropped.
export function cleanRef(r) {
  if (r == null || r === '') return DIRECT;
  if (typeof r !== 'string' || r.length > 2048 || /\s/.test(r.trim())) return null;
  const h = r.trim().toLowerCase().replace(/^[a-z][a-z0-9+.-]*:\/\//, '').split(/[/?#:]/)[0].replace(/^www\./, '');
  if (!h) return DIRECT;
  return h.length <= MAX_REF && /^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}$/.test(h) ? h : null;
}
// utm values: lower case, short, plain: a tag, not a sentence. v2.10 (red team A10): no spaces, at most MAX_TAG characters.
// Bad or missing: not counted (the hit still is).
export function cleanTag(t) {
  if (typeof t !== 'string') return null;
  const s = t.trim().toLowerCase();
  return s.length <= MAX_TAG && /^[a-z0-9][a-z0-9._+-]*$/.test(s) ? s : null;
}
export function cleanLabel(t) {
  if (typeof t !== 'string') return null;
  const s = t.replace(/\s+/g, ' ').trim().slice(0, 80);
  return s && !/^__.*__$/.test(s) && !/[<>]/.test(s) ? s : null;
}
const own = (host) => OWN_HOSTS.some((o) => host === o || host.endsWith('.' + o));

// Checks a request body. Returns { ok: false, status, error } or { ok: true, day, test, totals, dropped }.
// totals has the shape of the day document's counters, ready to add.
export function parseBatch(body, now = new Date()) {
  if (!isObj(body)) return { ok: false, status: 400, error: 'body must be a JSON object' };
  if (!Array.isArray(body.hits)) return { ok: false, status: 400, error: 'hits must be a list' };
  if (body.hits.length > MAX_HITS) return { ok: false, status: 413, error: `at most ${MAX_HITS} hits a batch` };
  if (body.test !== undefined && typeof body.test !== 'boolean') return { ok: false, status: 400, error: 'test must be true or false' };
  let at = now;
  if (body.ts !== undefined) {
    at = new Date(typeof body.ts === 'number' || typeof body.ts === 'string' ? body.ts : NaN);
    if (Number.isNaN(at.getTime())) return { ok: false, status: 400, error: 'ts is not a time' };
    if (at.getTime() - now.getTime() > MAX_AHEAD_MS) return { ok: false, status: 400, error: 'ts is more than 10 minutes ahead' };
    if (now.getTime() - at.getTime() > MAX_BEHIND_MS) return { ok: false, status: 400, error: 'ts is more than a day old' };
  }
  const t = { views: 0, arrivals: 0, lumaClicks: 0 };
  for (const m of MAPS) t[m] = {};
  const add = (m, k, n) => { t[m][k] = (t[m][k] || 0) + n; };
  let total = 0, dropped = 0;
  for (const h of body.hits) {
    const n = isObj(h) ? h.count : undefined;
    const path = isObj(h) ? cleanPath(h.path) : null;
    if (!path || !Number.isInteger(n) || n < 1 || n > MAX_COUNT) { dropped++; continue; }
    total += n;
    if (total > MAX_TOTAL) return { ok: false, status: 413, error: `at most ${MAX_TOTAL} counted hits a batch` };
    if (h.luma !== undefined) {
      const label = cleanLabel(h.luma);
      if (!label) { dropped++; continue; }
      t.lumaClicks += n; add('byLuma', label, n);
      continue;
    }
    const ref = cleanRef(h.ref);
    if (!ref) { dropped++; continue; }
    t.views += n; add('byPath', path, n);
    if (ref !== DIRECT && own(ref)) continue;      // a move inside the site: a view, not an arrival
    t.arrivals += n; add('byRef', ref, n);
    add('byDevice', DEVICES.includes(h.device) ? h.device : 'other', n);
    for (const [f, m] of [['utmSource', 'bySource'], ['utmMedium', 'byMedium'], ['utmCampaign', 'byCampaign']]) {
      const v = cleanTag(h[f]); if (v) add(m, v, n);
    }
  }
  return { ok: true, day: istDay(at), test: body.test === true, totals: t, total, dropped };
}

// Adds parsed totals to the day document in one transaction. Keys past MAX_KEYS in a map go to '(other)'.
// Returns { full: true } and writes nothing when the day has already accepted MAX_DAY hits.
export async function applyBatch(db, parsed, FieldValue, maxDay = MAX_DAY) {
  const ref = db.collection(parsed.test ? 'analyticsTest' : 'analyticsDaily').doc(parsed.day);
  return db.runTransaction(async (tx) => {
    const cur = (await tx.get(ref)).data() || {};
    if ((cur.accepted || 0) + parsed.total > maxDay) return { full: true };
    const t = parsed.totals;
    const inc = (n) => FieldValue.increment(n);
    const out = { date: parsed.day, batches: inc(1), accepted: inc(parsed.total), updatedAt: FieldValue.serverTimestamp() };
    for (const k of ['views', 'arrivals', 'lumaClicks']) if (t[k]) out[k] = inc(t[k]);
    let folded = 0;
    for (const m of MAPS) {
      const have = isObj(cur[m]) ? cur[m] : {};
      let size = Object.keys(have).length;
      const add = {};
      for (const [k, n] of Object.entries(t[m])) {
        let key = k;
        if (!(k in have) && !(k in add)) {
          if (size >= MAX_KEYS - 1 && k !== OTHER) { key = OTHER; folded++; } else size++;
        }
        add[key] = (add[key] || 0) + n;
      }
      if (Object.keys(add).length) out[m] = Object.fromEntries(Object.entries(add).map(([k, n]) => [k, inc(n)]));
    }
    tx.set(ref, out, { merge: true });
    return { doc: ref.path, folded };
  });
}

// Batches per caller and hour, and per caller and day, in this instance's memory only: { hash of ip and hour: count },
// { hash of ip and day: count }. Never written anywhere.
const RATE = new Map();
const DAYRATE = new Map();
const ipHash = (ip) => createHash('sha256').update(String(ip || 'unknown')).digest('hex').slice(0, 16);
export function rateOk(ip, now = new Date(), max = MAX_BATCHES_PER_HOUR, maxDay = MAX_BATCHES_PER_DAY) {
  const hour = Math.floor(now.getTime() / 3600000), day = Math.floor(now.getTime() / 86400000);
  if (RATE.size > 5000) for (const k of RATE.keys()) if (!k.endsWith(`:${hour}`)) RATE.delete(k);
  if (DAYRATE.size > 5000) for (const k of DAYRATE.keys()) if (!k.endsWith(`:${day}`)) DAYRATE.delete(k);
  const h = ipHash(ip), k = `${h}:${hour}`, kd = `${h}:${day}`;
  const n = (RATE.get(k) || 0) + 1, nd = (DAYRATE.get(kd) || 0) + 1;
  RATE.set(k, n); DAYRATE.set(kd, nd);
  return n <= max && nd <= maxDay;
}
// Counted hits per caller and day (same memory, same hashing). hitsOk() asks before a batch is applied; addHits() books it
// after it was. Kept apart from rateOk so a refused or empty batch costs no hit budget.
const HITRATE = new Map();
const dayNo = (now) => Math.floor(now.getTime() / 86400000);
export function hitsOk(ip, n, now = new Date(), max = MAX_HITS_PER_IP_DAY) {
  return (HITRATE.get(`${ipHash(ip)}:${dayNo(now)}`) || 0) + n <= max;
}
export function addHits(ip, n, now = new Date()) {
  const day = dayNo(now);
  if (HITRATE.size > 5000) for (const k of HITRATE.keys()) if (!k.endsWith(`:${day}`)) HITRATE.delete(k);
  const k = `${ipHash(ip)}:${day}`;
  HITRATE.set(k, (HITRATE.get(k) || 0) + n);
}
export const resetRate = () => { RATE.clear(); DAYRATE.clear(); HITRATE.clear(); };   // tests only

// The address that connected to Google's front end: the last X-Forwarded-For entry (see the top of this file). Falls back
// to the socket address only when there is no header (the emulator, a direct call in tests).
export function callerIp(req) {
  const xff = String((typeof req.get === 'function' ? req.get('x-forwarded-for') : '') || '');
  const last = xff.split(',').map((x) => x.trim()).filter(Boolean).pop();
  return last || req.socket?.remoteAddress || req.ip || 'unknown';
}

// The HTTP handler. No key: see the guards at the top of this file.
export async function handleIngest(req, res, { db, FieldValue, now = new Date(), maxDay = MAX_DAY, maxIpDay = MAX_HITS_PER_IP_DAY }) {
  res.set('Cache-Control', 'no-store');
  if (req.method !== 'POST') { res.set('Allow', 'POST'); return res.status(405).json({ ok: false, error: 'POST only' }); }
  if (!String(req.get('content-type') || '').toLowerCase().startsWith('application/json')) return res.status(415).json({ ok: false, error: 'send JSON' });
  const size = req.rawBody ? req.rawBody.length : Number(req.get('content-length') || 0);
  if (size > MAX_BODY) return res.status(413).json({ ok: false, error: 'body too large' });
  // the caller as Google's front end saw it (callerIp, never req.ip). Used here, then forgotten.
  const ip = callerIp(req);
  if (!rateOk(ip, now)) return res.status(429).json({ ok: false, error: 'too many batches' });
  const p = parseBatch(req.body, now);
  if (!p.ok) return res.status(p.status).json({ ok: false, error: p.error });
  if (!p.total) return res.status(200).json({ ok: true, day: p.day, test: p.test, counted: 0, dropped: p.dropped });
  if (!hitsOk(ip, p.total, now, maxIpDay)) return res.status(429).json({ ok: false, error: 'daily limit for this caller reached' });
  const r = await applyBatch(db, p, FieldValue, maxDay);
  if (r.full) return res.status(429).json({ ok: false, error: 'daily limit reached' });
  addHits(ip, p.total, now);
  return res.status(200).json({ ok: true, day: p.day, test: p.test, counted: p.total, dropped: p.dropped, folded: r.folded });
}
