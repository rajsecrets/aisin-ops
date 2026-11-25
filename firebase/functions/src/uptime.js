// Uptime alerts (feature #11): every 5 minutes the uptimeCheck function (index.js) fetches /healthz on each
// site in UPTIME_TARGETS, from Google Cloud, outside the web host.
//
//   Site   a failure is a network error, a timeout over 10 seconds or a status of 500 or above.
//          Down after 2 failures in a row: one "Site down" email, a reminder every 6 hours while it lasts,
//          one "Back up" email when a check passes again, with how long it lasted.
//   Luma   healthz luma.at older than 2 hours (or missing) is stale: one "Events feed stale" email, the same
//          6 hour reminders, and a "Back up" email when the feed is fresh again. Only judged while the site answers.
//
// State: status/current (one document, read by the admin Status card):
//   { checkedAt, everyMinutes, targets: { <id>: { label, url, up, fails, firstFailAt, lastOkAt, lastCheckAt,
//       lastStatus, lastError, ms, incidentId, lastAlertAt, alerts,
//       luma: { at, stale, error, incidentId, since, lastAlertAt, alerts } } },
//     lastBackupAt, lastBackupPrefix (written by firestoreBackup), emailsToday: { date, sent, failed } }
// incidents/{kind-target-yyyymmddhhmm}: { kind 'site'|'luma', target, label, startedAt, endedAt, checks,
//   lastError, alerts, expireAt }. Emails: mail/uptime-<incident>-down, -remind-<n>, -up (fixed ids, so never twice).
// All written with the Admin SDK; firestore.rules lets staff read status and incidents and nobody write them.
// Cost: 288 runs a day, each 2 fetches, 1 to 3 reads, 1 write, 2 count queries. Well inside the free tier.

import {
  OWNER_EMAIL, adminPage, UPTIME_TARGETS, UPTIME_TIMEOUT_MS, UPTIME_FAILS_TO_ALERT, LUMA_STALE_MS, REMIND_EVERY_MS,
  INCIDENT_DAYS, MAIL_DAYS, istDay, istTime, istDate, duration,
} from './config.js';
import { teamRecipients } from './owners.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const STATUS_URL = adminPage('analytics');   // 2.11: site status is on Analytics in the new admin
const toDate = (v) => (v && typeof v.toDate === 'function' ? v.toDate() : v instanceof Date ? v : v ? new Date(v) : null);
const short = (s, n = 120) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n);

// One check. Returns { ok, status, ms, error, luma: { at: Date|null, error } | null }. Never throws.
export async function checkTarget(t, { fetchImpl = fetch, timeoutMs = UPTIME_TIMEOUT_MS, now = () => Date.now() } = {}) {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), timeoutMs);
  const t0 = now();
  try {
    const res = await fetchImpl(t.url, { signal: ac.signal, redirect: 'follow', headers: { 'User-Agent': 'AISIN-uptime/1', Accept: 'application/json' } });
    const text = await res.text();
    const ms = now() - t0;
    if (res.status >= 500) return { ok: false, status: res.status, ms, error: `${res.status} ${short(res.statusText, 40)}`.trim() + ' from /healthz', luma: null };
    let body = null;
    try { body = JSON.parse(text); } catch { /* not JSON: the site answers, but we cannot read Luma */ }
    const l = body && typeof body === 'object' ? body.luma : null;
    const at = l && l.at ? new Date(l.at) : null;
    return { ok: true, status: res.status, ms, error: null,
      luma: body ? { at: at && !Number.isNaN(at.getTime()) ? at : null, error: l && l.error ? short(l.error) : null } : null };
  } catch (e) {
    const ms = now() - t0;
    return { ok: false, status: 0, ms, error: e.name === 'AbortError' ? `No answer in ${Math.round(timeoutMs / 1000)} seconds` : short(e.cause?.code || e.message || 'Network error'), luma: null };
  } finally { clearTimeout(timer); }
}

export const incidentId = (kind, target, at) => `${kind}-${target}-${at.toISOString().slice(0, 16).replace(/[-:T]/g, '')}`;

// The pure part: the previous state of one target and this check's result -> the next state and what happened.
// events: [{ type: 'down'|'remind'|'up'|'lumaStale'|'lumaRemind'|'lumaFresh', incident: {...} }]
export function step(prev = {}, r, now, target) {
  const p = { fails: 0, alerts: 0, ...prev, luma: { alerts: 0, ...(prev.luma || {}) } };
  const n = { ...p, label: target.label, url: target.url, lastCheckAt: now, lastStatus: r.status, ms: r.ms, luma: { ...p.luma } };
  const events = [];
  if (r.ok) {
    if (p.incidentId) {
      events.push({ type: 'up', incident: { id: p.incidentId, kind: 'site', startedAt: toDate(p.firstFailAt) || now, endedAt: now, checks: p.fails, lastError: p.lastError } });
    }
    Object.assign(n, { up: true, fails: 0, firstFailAt: null, lastOkAt: now, lastError: null, incidentId: null, lastAlertAt: null, alerts: 0 });
    if (r.luma) {
      const at = r.luma.at;
      const stale = !at || now.getTime() - at.getTime() > LUMA_STALE_MS;
      const L = n.luma;
      Object.assign(L, { at: at || null, stale, error: r.luma.error || null });
      if (stale && !L.incidentId) {
        const since = at || now;
        L.incidentId = incidentId('luma', target.id, now); L.since = since; L.lastAlertAt = now; L.alerts = 1;
        events.push({ type: 'lumaStale', incident: { id: L.incidentId, kind: 'luma', startedAt: now, lastRefresh: at, lastError: L.error } });
      } else if (stale && now.getTime() - (toDate(L.lastAlertAt)?.getTime() || 0) >= REMIND_EVERY_MS) {
        L.lastAlertAt = now; L.alerts = (L.alerts || 0) + 1;
        events.push({ type: 'lumaRemind', incident: { id: L.incidentId, kind: 'luma', startedAt: toDate(L.since) || now, lastRefresh: at, lastError: L.error, n: L.alerts } });
      } else if (!stale && L.incidentId) {
        events.push({ type: 'lumaFresh', incident: { id: L.incidentId, kind: 'luma', startedAt: toDate(L.since) || now, endedAt: now, lastRefresh: at } });
        Object.assign(L, { incidentId: null, since: null, lastAlertAt: null, alerts: 0 });
      }
    }
    return { next: n, events };
  }
  n.fails = p.fails + 1;
  n.firstFailAt = p.fails ? (toDate(p.firstFailAt) || now) : now;
  n.lastError = r.error;
  if (n.fails >= UPTIME_FAILS_TO_ALERT && !p.incidentId) {
    n.up = false; n.incidentId = incidentId('site', target.id, n.firstFailAt); n.lastAlertAt = now; n.alerts = 1;
    events.push({ type: 'down', incident: { id: n.incidentId, kind: 'site', startedAt: n.firstFailAt, checks: n.fails, lastError: r.error } });
  } else if (p.incidentId) {
    n.up = false;
    if (now.getTime() - (toDate(p.lastAlertAt)?.getTime() || 0) >= REMIND_EVERY_MS) {
      n.lastAlertAt = now; n.alerts = (p.alerts || 0) + 1;
      events.push({ type: 'remind', incident: { id: p.incidentId, kind: 'site', startedAt: n.firstFailAt, checks: n.fails, lastError: r.error, n: n.alerts } });
    }
  } else {
    n.up = p.up !== false;   // one failure is not an outage yet
  }
  return { next: n, events };
}

// The email for one event: { id, to, template: { name, data }, ... } (a mail document for the sendMail function).
// team: the to address (src/owners.js teamRecipients; OWNER_EMAIL while OWNER_FROM_STAFF is false).
export function alertMail(ev, target, state, now, team = OWNER_EMAIL) {
  const i = ev.incident, site = target.label;
  const facts = [];
  let name, data;
  const lumaLine = (L) => !L || !L.at ? 'No refresh reported' : L.stale ? `Stale, last refreshed ${istTime(toDate(L.at))}` : `Refreshed at ${istTime(toDate(L.at))}`;
  if (ev.type === 'down' || ev.type === 'remind') {
    const since = toDate(i.startedAt);
    facts.push(['Since', `${istDate(since)}, ${istTime(since)} IST`],
      ['Checks', `${i.checks} failed in a row, 5 minutes apart`], ['Error', i.lastError || 'Unknown'], ['Events feed', 'Also unreachable']);
    name = 'uptime-site-down';
    data = { site, since: istTime(since),
      lead: ev.type === 'remind'
        ? `${site} is still not answering, ${duration(now - since)} after it stopped at ${istTime(since)} IST.`
        : `${site} has not answered since ${istTime(since)} IST. Visitors see an error page.`,
      preview: ev.type === 'remind' ? `Still down after ${duration(now - since)}.` : `Down since ${istTime(since)}. Two checks failed in a row.` };
  } else if (ev.type === 'lumaStale' || ev.type === 'lumaRemind') {
    const last = toDate(i.lastRefresh);
    const hours = last ? Math.max(2, Math.floor((now - last) / 3600000)) : null;
    facts.push(['Last refresh', last ? `${istDate(last)}, ${istTime(last)} IST` : 'Not reported'], ['Expected', 'Every 30 minutes'],
      ['Error', i.lastError || 'None reported'], ['Site', 'Up']);
    name = 'uptime-luma-stale';
    data = { site,
      lead: last ? `The site has not refreshed events from Luma for ${hours} hours. It still shows the last events it fetched, so nothing looks broken yet.`
        : 'The site does not report a Luma refresh. It still shows the events built into the pages.',
      preview: last ? `No Luma refresh for ${hours} hours. Cached events still showing.` : 'No Luma refresh reported.' };
  } else {
    const from = toDate(i.startedAt), to = toDate(i.endedAt) || now;
    name = 'uptime-back-up';
    if (ev.type === 'up') {
      facts.push(['Down for', duration(to - from)], ['From', `${istTime(from)} to ${istTime(to)} IST, ${istDate(from)}`],
        ['Failed checks', String(i.checks)], ['Events feed', lumaLine(state.luma)]);
      data = { site, title: 'The site is back up.', subject_what: site,
        lead: `${site} is answering again. Nothing more to do unless you want to find the cause.`,
        preview: `Back after ${duration(to - from)}.` };
    } else {
      const last = toDate(i.lastRefresh);
      facts.push(['Stale for', duration(to - from)], ['From', `${istTime(from)} to ${istTime(to)} IST, ${istDate(from)}`],
        ['Last refresh', last ? `${istTime(last)} IST` : 'Not reported']);
      data = { site, title: 'The events feed is fresh again.', subject_what: `Luma events on ${site}`,
        lead: 'The site is refreshing events from Luma again. Nothing more to do.',
        preview: `Fresh again after ${duration(to - from)}.` };
    }
  }
  data.facts = facts.map(([label, value], k) => ({ label, value: short(value, 160), first: k === 0 }));
  data.status_url = STATUS_URL;
  const suffix = ev.type === 'down' || ev.type === 'lumaStale' ? 'down' : ev.type === 'remind' || ev.type === 'lumaRemind' ? `remind-${i.n}` : 'up';
  return {
    id: `uptime-${i.id}-${suffix}`,
    doc: { to: team, template: { name, data }, kind: `uptime-${ev.type}`.slice(0, 40), createdBy: 'function:uptimeCheck' },
  };
}

// Today's mail, from count queries (one read per 1,000 documents): { date, sent, failed }.
export async function countMailToday(db, now, { Timestamp, collection = 'mail' }) {
  const day = istDay(now);
  const start = Timestamp.fromDate(new Date(`${day}T00:00:00+05:30`));
  const base = db.collection(collection).where('createdAt', '>=', start);
  const [ok, bad] = await Promise.all([
    base.where('delivery.state', '==', 'SUCCESS').count().get(),
    base.where('delivery.state', '==', 'ERROR').count().get(),
  ]);
  return { date: day, sent: ok.data().count, failed: bad.data().count };
}

// One run. targets and fetchImpl are only swapped in tests.
export async function runUptime({ db, FieldValue, Timestamp, now = new Date(), targets = UPTIME_TARGETS, fetchImpl = fetch, logger = console } = {}) {
  const ref = db.doc('status/current');
  const cur = (await ref.get()).data() || {};
  const prevTargets = cur.targets || {};
  const results = await Promise.all(targets.map((t) => checkTarget(t, { fetchImpl })));
  const nextTargets = {};
  const queued = [];
  let team;                                     // read only when an alert is sent (and only with OWNER_FROM_STAFF)
  for (const [k, t] of targets.entries()) {
    const { next, events } = step(prevTargets[t.id], results[k], now, t);
    nextTargets[t.id] = next;
    for (const ev of events) {
      const i = ev.incident;
      const iref = db.collection('incidents').doc(i.id);
      const base = { kind: i.kind, target: t.id, label: t.label, startedAt: i.startedAt, lastError: i.lastError ?? null,
        expireAt: Timestamp.fromMillis(now.getTime() + INCIDENT_DAYS * DAY_MS) };
      if (ev.type === 'down' || ev.type === 'lumaStale') await iref.set({ ...base, endedAt: null, checks: i.checks || 0, alerts: 1 }, { merge: true });
      else if (ev.type === 'remind' || ev.type === 'lumaRemind') await iref.set({ checks: i.checks || 0, lastError: i.lastError ?? null, alerts: i.n }, { merge: true });
      else await iref.set({ ...base, endedAt: i.endedAt, checks: i.checks || 0 }, { merge: true });
      team ??= await teamRecipients(db, { logger });
      const m = alertMail(ev, t, next, now, team);
      try {
        await db.collection('mail').doc(m.id).create({ ...m.doc, createdAt: FieldValue.serverTimestamp(),
          expireAt: Timestamp.fromMillis(now.getTime() + MAIL_DAYS * DAY_MS) });
        queued.push(m.id);
      } catch (e) {
        if (e.code !== 6 /* ALREADY_EXISTS */) throw e;
      }
    }
  }
  let emailsToday = cur.emailsToday || null;
  try { emailsToday = await countMailToday(db, now, { Timestamp }); }
  catch (e) { logger.warn('uptime: could not count today\'s mail', e.message); }
  await ref.set({ checkedAt: now, everyMinutes: 5, targets: nextTargets, ...(emailsToday ? { emailsToday } : {}) }, { merge: true });
  return { checked: targets.map((t, k) => ({ id: t.id, ok: results[k].ok, status: results[k].status })), queued, emailsToday };
}
