// The new Admin (v3), the Suite home: the five reads (docs/build/ADMIN-V3-DESIGN-FIX-PLAN.md, "U3 Suite home").
// Each is the app's own read function, called once, with nothing new on the server: no new collection, no listener, no
// read per file. The sample (?mock=1) uses each app's own sample, loaded only then.
//
//   docs      Docs recentDocs(TAKE)      (firestore-log.js: ordered by updatedAt and limited, never the whole list, R4-7;
//                                         the sample's listDocs in docs.mock.js): only the docs the person may open
//   forms     Forms listForms()          (forms/api.js): only the forms shared with the person
//   slides    Slides listDecks()         (slides/api.js): live, empty until its database is switched on
//   email     the mailbox's inbox list   (inbox.mail.js, cache mode): only when the mailbox is connected
//   calendar  Find a time polls          (calendar.mock.js in the sample; the live Calendar keeps none yet)
//
// Every read is cut to a small number here (newest first) and stops waiting after a few seconds, so one slow app never
// holds the page. A read that fails is named on the page with Try again.

export const WAIT_MS = 8000;
export const TAKE = 6; // newest first, per app: more than the page draws, for the live row and Remove from recent
export const PREVIEWS = 3; // docs whose first lines are read for their pictures: the page draws at most two docs and one live

const newest = (key) => (a, b) => (Number(b?.[key]) || 0) - (Number(a?.[key]) || 0);
const cut = (list, key) => (Array.isArray(list) ? [...list].sort(newest(key)).slice(0, TAKE) : []);

/** The sample's address for an app's own api: mock=1 and the Admin's role word (owner when none is given). */
const sampleQuery = (as) => new URLSearchParams(`mock=1&as=${encodeURIComponent(/^[a-z]{1,16}$/.test(as || '') ? as : 'owner')}`);

export const SOURCES = Object.freeze({
  async docs({ mock, as, docsApi = null }) {
    const api = docsApi || (mock ? (await import('../docs/docs.mock.js')).mockApi(sampleQuery(as)) : await (await import('../docs/firestore-log.js')).liveApi());
    if (!api || api.signedOut) return [];
    // the live api reads only the newest few (bounded queries); the sample's small list is cut here
    const docs = cut(typeof api.recentDocs === 'function' ? await api.recentDocs(TAKE) : await api.listDocs(), 'updatedAt');
    // the first lines for the pictures (U48): the plain text the server keeps beside each doc's shared part, one read
    // each for the newest PREVIEWS only (the Docs home does the same); a doc that refuses it is drawn with its title alone
    await Promise.all(docs.slice(0, PREVIEWS).map(async (d) => {
      if (typeof api.preview !== 'function') return;
      const p = await api.preview(d, { rows: false }).catch(() => null);
      if (p && typeof p.main === 'string') d.preview = { main: p.main.slice(0, 400) };
    }));
    return docs;
  },
  async forms({ loc }) {
    const { makeApi } = await import('../forms/api.js');
    return cut(await makeApi(loc).listForms(), 'updatedAt');
  },
  async slides({ loc }) {
    const { makeApi } = await import('../slides/api.js');
    const api = makeApi(loc);
    const decks = await api.listDecks();
    // the deck list keeps no time yet: its own order, the live one first
    return { decks: (Array.isArray(decks) ? decks : []).slice(0, TAKE * 2), api };
  },
  async email({ mock, now }) {
    const M = await import('./inbox.mail.js');
    const mail = mock ? M.makeMail((await import('./inbox.mock.js')).mockMailCall(new Date(now))) : await M.liveMail();
    const st = await mail.status();
    if (!st?.connected) return [];
    const r = await mail.list({ folder: 'inbox', mode: 'cache' });
    return (Array.isArray(r?.threads) ? r.threads : []).slice(0, TAKE);
  },
  async calendar({ mock, me, now, today }) {
    if (!mock) return [];
    const s = (await import('./calendar.mock.js')).mockSource({ today, nowMs: now, me });
    return (s.polls || []).slice(0, TAKE);
  },
});

const timeout = (p, ms) => new Promise((res, rej) => {
  const t = setTimeout(() => rej(new Error('slow')), ms);
  p.then((v) => { clearTimeout(t); res(v); }, (e) => { clearTimeout(t); rej(e); });
});

/**
 * Reads the apps this person may see (may: appsFor()), all at once. Returns { data: { app: result }, failed: [app] }.
 * An app the person may not see is never read.
 */
export async function readAll(may, ctx, { sources = SOURCES, wait = WAIT_MS } = {}) {
  const keys = Object.keys(sources).filter((k) => may?.[k]);
  const got = await Promise.allSettled(keys.map((k) => timeout(Promise.resolve().then(() => sources[k](ctx)), wait)));
  const data = {};
  const failed = [];
  got.forEach((r, i) => {
    if (r.status === 'fulfilled') data[keys[i]] = r.value;
    else failed.push(keys[i]);
  });
  return { data, failed };
}
