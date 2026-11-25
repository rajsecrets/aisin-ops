// AISIN Docs: pure state and rules for the pages (no DOM, no Firebase), tested by docs.model.test.mjs.
// Roles mirror the AISIN DOCS block of firebase/firestore.rules (docs/build/DOCS-DATA.md "Who can do what"); the server
// decides, and these only choose what the page offers so it never tries a write the rules would refuse.

const DAY = 86400000;

// ---------- who may do what ----------

/** The viewer's powers on one doc: { see, read, comment, editMain, rows(uid), private, share, admin }. */
export function powers(doc, me, now = Date.now()) {
  const uid = me?.uid || '';
  const admin = !!me?.admin;
  const live = !doc.trashed;
  const person = doc.people?.[uid];
  const leads = person?.role === 'facilitator' || !!me?.leads?.includes?.(doc.groupId);
  const member = !leads && person?.role === 'member' && doc.accessOpen !== false;
  const memberOpen = member && (!doc.membersFrom || now >= doc.membersFrom);
  const share = doc.access?.[uid];
  const shareRole = share && (!share.until || now < share.until) ? share.role : '';
  const team = !!me?.docsPower?.includes?.(doc.cohortId);
  const memberRole = doc.memberRole || 'comment';
  const editMain = admin || (live && (leads || (doc.kind === 'template' && team) || shareRole === 'edit' || (memberOpen && memberRole === 'edit')));
  const comment = editMain || (live && ((memberOpen && memberRole === 'comment') || shareRole === 'comment'));
  const read = comment || (live && (memberOpen || shareRole === 'view' || team));
  const see = admin || read || (live && member);
  const windowOpen = !!doc.membersEditUntil && now < doc.membersEditUntil;
  const rows = (rowUid) => admin || (live && (leads || (rowUid === uid && memberOpen && windowOpen)));
  // the private block: never asked for unless this person may see it (members never send the request)
  const priv = doc.kind === 'session' ? admin || (live && leads) : admin || (live && team);
  return { see, read, comment, editMain, rows, private: priv, share: editMain, admin, leads, member, memberOpen, windowOpen, notYet: member && !memberOpen };
}

// ---------- rows ----------

/** Facilitators first, then members by name; the viewer's own row keeps its place. */
export function orderRows(people = {}) {
  return Object.entries(people)
    .map(([uid, p]) => ({ uid, name: p.name || 'Someone', initials: p.initials || initialsOf(p.name), role: p.role }))
    .sort((a, b) => (a.role === b.role ? a.name.localeCompare(b.name) : a.role === 'facilitator' ? -1 : 1));
}

export function initialsOf(name = '') {
  const w = String(name).trim().split(/\s+/).filter(Boolean);
  return ((w[0]?.[0] || '') + (w.length > 1 ? w.at(-1)[0] : '')).toUpperCase() || '?';
}

// ---------- the list ----------

/**
 * Split visible docs into the list's places: featured (this week, my group), the template, this week in other groups,
 * earlier. "This week" is a session within 7 days either side of now; the featured one is mine and nearest to now.
 */
export function arrangeList(docs, me, now = Date.now()) {
  const sessions = docs.filter((d) => d.kind === 'session' && !d.trashed);
  const templates = docs.filter((d) => d.kind === 'template' && !d.trashed);
  const near = (d) => d.sessionStartsAt && Math.abs(d.sessionStartsAt - now) <= 7 * DAY;
  const mine = (d) => !!d.people?.[me?.uid] || me?.leads?.includes?.(d.groupId);
  const byNear = (a, b) => Math.abs(a.sessionStartsAt - now) - Math.abs(b.sessionStartsAt - now);
  const featured = sessions.filter((d) => near(d) && mine(d)).sort(byNear)[0] || sessions.filter(near).sort(byNear)[0] || null;
  // this week, other groups: the same week of the same cohort as the featured doc (or any session within 4 days)
  const sameWeek = featured ? (d) => d.cohortId === featured.cohortId && d.week === featured.week : (d) => Math.abs(d.sessionStartsAt - now) <= 4 * DAY;
  const thisWeek = sessions.filter((d) => d !== featured && d.sessionStartsAt && sameWeek(d)).sort((a, b) => (a.groupName || '').localeCompare(b.groupName || '', undefined, { numeric: true }));
  const earlier = docs
    .filter((d) => !d.trashed && d !== featured && !thisWeek.includes(d) && d.kind !== 'template')
    .sort((a, b) => (b.sessionStartsAt || b.updatedAt || 0) - (a.sessionStartsAt || a.updatedAt || 0));
  return { featured, template: templates.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))[0] || null, templates, thisWeek, earlier };
}

// ---------- the track docs (M16, approved 24 Nov 2026) ----------
// One doc per track: the six weekly session docs of one group are shown as one doc with session tabs. Built from the
// fields every session doc already has (cohortId, trackId, groupId, week, sessionStartsAt), so it works on live data
// with no new field. trackName and weekCount are read when a doc has them (backend plan, Docs rows), else derived.

export const TRACK_WEEKS = 6;
const TRACK_WORDS = { technical: 'Technical', governance: 'Governance' };

/** The track's name for people: doc.trackName when stored, else a known id, else the id with a capital. */
export function trackNameOf(doc) {
  if (doc && typeof doc.trackName === 'string' && doc.trackName.trim()) return doc.trackName.trim();
  const id = String(doc?.trackId || '').trim();
  if (!id) return '';
  return TRACK_WORDS[id] || id.charAt(0).toUpperCase() + id.slice(1);
}

/** Where a session sits: 'done' (ended over a day ago), 'now' (within a day either side) or 'next'. */
export function sessionState(doc, now = Date.now()) {
  const t = doc?.sessionStartsAt;
  if (!t) return 'next';
  if (now - t > DAY) return 'done';
  if (Math.abs(now - t) <= DAY) return 'now';
  return t < now ? 'done' : 'next';
}

/** The sessions of one group in one track, as tabs: one entry per week 1..weeks, { week, doc|null, state }. */
export function sessionTabs(docs, { cohortId, trackId, groupId }, now = Date.now()) {
  const mine = (docs || []).filter((d) => d && d.kind === 'session' && !d.trashed && d.cohortId === cohortId && (d.trackId || '') === (trackId || '') && d.groupId === groupId);
  const weeks = Math.max(TRACK_WEEKS, ...mine.map((d) => Number(d.weekCount) || Number(d.week) || 0));
  return Array.from({ length: weeks }, (_, i) => {
    const doc = mine.find((d) => Number(d.week) === i + 1) || null;
    return { week: i + 1, doc, state: doc ? sessionState(doc, now) : 'next' };
  });
}

/** The tab to open: the session happening now, else the next one, else the last one written. */
export function currentTab(tabs) {
  return tabs.find((t) => t.doc && t.state === 'now') || tabs.find((t) => t.doc && t.state === 'next') || [...tabs].reverse().find((t) => t.doc) || null;
}

/**
 * The home's Cohorts section: one track doc per (cohort, track) the viewer can see. The group shown is the viewer's own
 * (a person in the doc, or a group they lead), else the group of the nearest session. Ordered Technical, Governance, then
 * by name.
 */
export function trackDocs(docs, me, now = Date.now()) {
  const sessions = (docs || []).filter((d) => d && d.kind === 'session' && !d.trashed && d.trackId);
  const keys = [...new Set(sessions.map((d) => `${d.cohortId}|${d.trackId}`))];
  const mine = (d) => !!d.people?.[me?.uid] || !!me?.leads?.includes?.(d.groupId);
  const near = (a, b) => Math.abs((a.sessionStartsAt || 0) - now) - Math.abs((b.sessionStartsAt || 0) - now);
  const out = keys.map((k) => {
    const [cohortId, trackId] = k.split('|');
    const list = sessions.filter((d) => d.cohortId === cohortId && d.trackId === trackId);
    const pick = list.filter(mine).sort(near)[0] || [...list].sort(near)[0];
    const tabs = sessionTabs(docs, { cohortId, trackId, groupId: pick.groupId }, now);
    const cur = currentTab(tabs);
    return { cohortId, trackId, name: trackNameOf(pick), groupId: pick.groupId, groupName: pick.groupName || '', tabs, current: cur ? cur.doc : pick, week: cur ? cur.week : Number(pick.week) || 1, mine: list.some(mine) };
  });
  const rank = (t) => (t.trackId === 'technical' ? 0 : t.trackId === 'governance' ? 1 : 2);
  return out.sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
}

/** The home's General section: every doc that is not a weekly session or a template, newest first. */
export function generalDocs(docs) {
  return (docs || []).filter((d) => d && !d.trashed && d.kind !== 'session' && d.kind !== 'template').sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
}

/** Case-insensitive filter on the title, the group and the preview text. */
export function filterDocs(docs, q) {
  const s = String(q || '').trim().toLowerCase();
  if (!s) return docs;
  return docs.filter((d) => [d.title, d.groupName, d.preview?.main].some((x) => String(x || '').toLowerCase().includes(s)));
}

// ---------- presence ----------

/** Live presence entries (not expired, not me), with names only from doc.people (security review Y5). */
export function livePresence(entries, doc, me, now = Date.now()) {
  return (entries || [])
    .filter((e) => e.uid !== me?.uid && e.expiresAt > now && doc.people?.[e.uid])
    .map((e) => ({ uid: e.uid, part: e.part, rowUid: e.part === 'row' ? e.rowUid : null, typing: !!e.typing, name: doc.people[e.uid].name, initials: doc.people[e.uid].initials || initialsOf(doc.people[e.uid].name) }));
}

export function namesLine(names) {
  if (!names.length) return '';
  if (names.length === 1) return `${names[0]} here`;
  return `${names.slice(0, -1).join(', ')} and ${names.at(-1)} here`;
}

// ---------- the saving state ----------

const RANK = { rebuilt: 8, dayCap: 7, tooLarge: 6, readOnly: 5, error: 4, offline: 3, saving: 2, loading: 1, saved: 0 };
/** One word for the whole page from every part this person writes in. */
export function pageStatus(list) {
  const top = (list || []).reduce((a, s) => ((RANK[s] ?? 0) > (RANK[a] ?? 0) ? s : a), 'saved');
  return top;
}
export const STATUS_WORDS = Object.freeze({
  saved: 'Saved',
  saving: 'Saving',
  loading: 'Opening',
  offline: 'Offline, kept on this device',
  error: 'Not saved yet, trying again',
  readOnly: 'Not saved: you can not write here now',
  tooLarge: 'Too large to save. Undo the last paste',
  dayCap: 'Kept on this device for now',
  rebuilt: 'Reload to keep editing',
});

// ---------- comments ----------

/** Threads: first comments with their replies, open first, newest first. */
export function threads(comments) {
  const top = comments.filter((c) => !c.parentId);
  return top
    .map((t) => ({ ...t, replies: comments.filter((c) => c.parentId === t.id).sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0)) }))
    .sort((a, b) => (a.resolved === b.resolved ? (b.createdAt || 0) - (a.createdAt || 0) : a.resolved ? 1 : -1));
}

/** Where a quote sits in a text: the occurrence nearest the saved offset, or -1 when the text is gone. */
export function findQuote(text, quote, at = 0) {
  if (!quote) return -1;
  let best = -1;
  for (let i = text.indexOf(quote); i !== -1; i = text.indexOf(quote, i + 1)) if (best === -1 || Math.abs(i - at) < Math.abs(best - at)) best = i;
  return best;
}

// ---------- time (always shown in crimson by the view) ----------

const zoneOpt = (zone) => (zone ? { timeZone: zone } : {});
const ampm = (d, zone) => new Intl.DateTimeFormat('en-GB', { hour: 'numeric', minute: '2-digit', hour12: true, ...zoneOpt(zone) }).format(d).replace(/\s?([ap])\.?m\.?/i, (_, x) => ` ${x.toLowerCase()}m`);

/** "Thursday 12 November, 7:00 pm" */
export function longTime(ms, zone) {
  const d = new Date(ms);
  const day = new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'long', ...zoneOpt(zone) }).format(d).replace(',', '');
  return `${day}, ${ampm(d, zone)}`;
}

/** "Mon 16, 9:00 am" */
export function shortTime(ms, zone) {
  const d = new Date(ms);
  const day = new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', ...zoneOpt(zone) }).format(d).replace(',', '');
  return `${day}, ${ampm(d, zone)}`;
}

/** "Fri 6 Nov" */
export function dayLabel(ms, zone) {
  return new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', ...zoneOpt(zone) }).format(new Date(ms)).replace(',', '');
}

/** "now", "40 min ago", "2 hours ago", "Yesterday", then the day. */
export function ago(ms, now = Date.now(), zone) {
  const s = Math.max(0, now - ms) / 1000;
  if (s < 60) return 'now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} hour${s < 7200 ? '' : 's'} ago`;
  if (s < 2 * 86400) return 'Yesterday';
  return dayLabel(ms, zone);
}
