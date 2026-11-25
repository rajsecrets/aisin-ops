// The suite frame (docs/build/ADMIN-V3-SUITE-PLAN.md section A, step 1): the pure decisions that let one page serve the
// team (with the Admin sidebar) and people who are not on the team (the Admin look, no sidebar, one column).
//
// Every part here is a plain function declaration with no import and no outer name, because layouts/AdminApple.astro
// writes this file into the page as text (so a guest's page loads no Admin file at all) and the tests import the very
// same file. Keep it that way: no import, no top level value, no function that needs another file.
//
//   reviewAllowed(host, testHosts)   may this host show review mode (?mock=1, as, state)? Only this computer and the test hosts
//   keptPrefixes()                   the start of every key a signed-in person leaves in this browser's storage
//   wipeKept(storage)                removes every such key from one storage (sign out); never throws
//   frameSearch(search)              the address the frame may read: mock, cohort and grid, nothing else
//   frameReview(search, host)        the shell's review object, built from that filtered address only
//   sampleAs(search, kind, review)   review mode: who the sample person is (team or not), by the page's own as word
//   isTeamMe(me)                     the shell's isTeam (admin-v2/shell.js), written again here so a guest loads no shell
//   needsData(who)                   does this kind of page ask who the person is?
//   chooseFrame({ who, data, ... })  { team, guest, asked, review }
//   heldSource(source, data)         the source the shell gets: the first load() returns the answer already read, later
//                                    loads (the shell's own refresh) go to the real source
//   withTimeout(promise, ms)         the promise, or a rejection after ms (a hung load becomes a guest page)

/** May this host show review mode (?mock=1, as, state, the samples)? Only this computer (localhost, 127.0.0.1, [::1], any
 *  *.localhost) and the exact test hosts the caller passes (shared/sites.js, the hosts of every row that is not live).
 *  Every other host is live: the default is "live", never "test", so aisafetyindia-nov2026.web.app, apps.aisafetyindia.org
 *  and evil.aisafetyindia.org all refuse. */
export function reviewAllowed(host, testHosts) {
  let h = String(host == null ? '' : host).trim().toLowerCase();
  if (h.charAt(0) === '[') h = h.slice(0, h.indexOf(']') + 1);
  else h = h.replace(/:\d+$/, '');
  h = h.replace(/\.$/, '');
  if (!h) return false;
  if (h === 'localhost' || h === '127.0.0.1' || h === '[::1]') return true;
  if (/^[a-z0-9-]+(\.[a-z0-9-]+)*\.localhost$/.test(h)) return true;
  return Array.isArray(testHosts) && testHosts.indexOf(h) >= 0;
}

/** The start of every key a signed-in person leaves in the browser: kept menus, Docs sending queue, Forms answers and
 *  drafts, the Docs link token. A function, not a list, because this file is written into the page as text. */
export function keptPrefixes() {
  return ['aisi:v3:menu', 'aisin.docs.pending:', 'aisin.forms.answer.v1.', 'aisin.forms.draft.v1.', 'aisin.joinToken'];
}

/** Sign out: remove every key that starts with one of keptPrefixes() from this storage. Says nothing; a blocked or missing
 *  storage is skipped. Returns how many keys it removed. */
export function wipeKept(storage) {
  var n = 0;
  try {
    var p = keptPrefixes(), gone = [];
    for (var i = 0; i < storage.length; i++) {
      var k = storage.key(i);
      if (k && p.some(function (x) { return k.indexOf(x) === 0; })) gone.push(k);
    }
    gone.forEach(function (k) { storage.removeItem(k); n++; });
  } catch (e) { /* blocked: nothing was kept that we can reach */ }
  return n;
}

/** The words of the address the frame reads. as and state belong to the page (Docs and Forms use them with other
 *  meanings), so they never reach the shell's review reader. */
export function frameSearch(search) {
  const q = new URLSearchParams(typeof search === 'string' ? search : '');
  const out = new URLSearchParams();
  if (q.get('mock') === '1') out.set('mock', '1');
  if (/^[A-Za-z0-9_-]{1,100}$/.test(q.get('cohort') || '')) out.set('cohort', q.get('cohort'));
  if (q.get('grid') === '1') out.set('grid', '1');
  const s = out.toString();
  return s ? `?${s}` : '';
}

/** The review object mountShell expects (admin-v2/shell.js readReview), from the filtered address. On the live host
 *  every review word is off except the cohort, which is a real choice (the same rule as readReview). */
export function frameReview(search, host, testHosts) {
  const q = new URLSearchParams(frameSearch(search));
  const live = !reviewAllowed(host, testHosts);
  return {
    live,
    mock: !live && q.get('mock') === '1',
    as: null,
    cohort: q.get('cohort'),
    w: null,
    rail: false,
    open: null,
    state: null,
    zone: null,
  };
}

/** Review mode only: who the sample person is. Docs: as=admin is the team (the sample owner), as=facilitator, as=member
 *  and no as are not. Forms: as=shared is not on the team, every other address is. Anything else: the team.
 *  The Admin's words win on both: as=owner|operator|reviewer|outsider give that same sample person. */
export function sampleAs(search, kind, review) {
  if (!review || !review.mock) return null;
  const as = new URLSearchParams(typeof search === 'string' ? search : '').get('as');
  // the Admin's own words (admin-v2/shell.js readReview) mean the same person here: owner, operator and reviewer are the
  // team, outsider is not. The pages' own words (admin, facilitator, member, shared) keep their old meaning.
  if (as === 'owner' || as === 'operator' || as === 'reviewer' || as === 'outsider') return as;
  if (kind === 'docs') return as === 'admin' ? 'owner' : 'outsider';
  if (kind === 'forms') return as === 'shared' ? 'outsider' : 'owner';
  return 'owner';
}

export function isTeamMe(me) {
  return !!me && (me.role === 'admin' || me.role === 'operator');
}

export function needsData(who) {
  return who === 'either';
}

/** Team or guest. A guest page never asks; a failed or empty read (offline, error, nobody) is a guest, never a gate. */
export function chooseFrame({ who, data, review, search, host } = {}) {
  const asked = needsData(who);
  const team = asked && !!data && typeof data === 'object' && isTeamMe(data.me);
  return { team, guest: !team, asked, review: review || frameReview(search, host) };
}

/** The source handed to mountShell on a suite page. The first load() answers from what the frame already read (one read);
 *  every later load() is the real one, so the shell's refresh (admin:cohort-created) still reaches the server. */
export function heldSource(source, data) {
  const held = Object.create(source);
  let first = true;
  held.load = () => {
    if (first) { first = false; return Promise.resolve(data); }
    return source.load();
  };
  return held;
}

/** The promise, or a rejection after ms. The timer is always cleared. */
export function withTimeout(promise, ms) {
  let timer;
  const late = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('timeout')), ms); });
  return Promise.race([promise, late]).finally(() => clearTimeout(timer));
}
