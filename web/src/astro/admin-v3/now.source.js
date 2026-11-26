// The class going on now, for the phone's Now strip on any page (phone review round 2, item 2, 25 Nov 2026). Today
// writes the live class into this tab as it draws (today.view.js afterDraw); a page opened from a link or in a new tab
// had nothing until Today was opened. The shell (shell.phone.js) now asks here once a tab, from the same data Today
// reads, through the same model, so the strip and Today's hero say the same class:
//   sample (?mock=1, never on the live host)  Today's aligned sample (today.sample.js), cut to the frame's person
//   live                                      Today's own loader (admin-v2/today.client.js liveDeps), which keeps its
//                                             answer in the tab cache (/cohort/cache.js) for Today's next paint
// Only for a team member Today is drawn for (admin or operator). Returns the record for ui/phone.js writeNow, or null.
import { isLiveHost } from '../../../../shared/sites.js';
import { buildToday } from '../admin-v2/today.model.js';
import { liveNow } from './today.view.js';

/** The record of the class in progress for `shell` (window.aisinShell), or null. */
export async function liveClass(shell, { at = Date.now(), loc = location } = {}) {
  const me = shell?.me;
  if (me?.role !== 'admin' && me?.role !== 'operator') return null;
  const onLive = isLiveHost(loc.hostname);
  const q = onLive ? new URLSearchParams() : new URLSearchParams(loc.search);
  let input;
  if (q.get('mock') === '1') {
    const state = q.get('state') || 'full';
    if (state === 'loading' || state === 'error' || state === 'empty' || state === 'new-org' || state === 'next') return null;
    const [{ mockInput }, S] = await Promise.all([import('../admin-v2/today.mock.js'), import('./today.sample.js')]);
    const wants = (id) => me.role === 'admin' || !!(me.powers?.[id]?.length || me.powers?.['*']?.length);
    const opts = { as: q.get('as') || 'admin', zone: q.get('tz') || 'home', state };
    input = S.viewerFromShell(await S.sampleInput(mockInput, opts, async () => null, wants), me);
  } else {
    const { liveDeps } = await import('../admin-v2/today.client.js');
    const deps = await liveDeps({ dataset: {} });
    input = await deps.load({ showIn: 'home' });
  }
  if (!input) return null;
  const vm = buildToday({ ...input, showIn: 'home', ...(shell.zone ? { zone: shell.zone } : {}), ...(shell.cohort?.id ? { selectedCohortId: shell.cohort.id } : {}) });
  return liveNow(vm, at);
}
