// The new Admin (v3), People: who chose to be found in the member gallery (Community, mockups/m18-people). One sheet from
// the People page's More menu: each member's choice (Everyone, Only their group, Nobody, or not asked yet), when, and at
// which moment (cohort start, cohort end, or in their settings). Read only: a member's choice is theirs to change.
// Live: galleryConsent, which firestore.rules lets only admins list. Sample (?mock=1): people-gallery.mock.js.
import { esc } from '../../static/esc.js';
import { faceHtml } from '../ui/face.js';
import { pillHtml } from '../ui/pill.js';

export const CHOICES = Object.freeze([['', 'All'], ['everyone', 'Everyone'], ['group', 'Only their group'], ['nobody', 'Nobody'], ['none', 'Not asked yet']]);
const WORD = { everyone: 'Everyone', group: 'Only their group', nobody: 'Nobody' };
const HUE = { everyone: 'olive', group: 'yellow', nobody: 'grey' };
const MOMENT = { start: 'At cohort start', end: 'At cohort end', settings: 'In their settings' };

/** Rows in name order, narrowed by the choice filter; counts per choice for the segments. */
export function consentModel(list, filter = '') {
  const rows = (list || []).map((r) => ({ uid: String(r.uid || ''), name: String(r.name || 'A member'), cohort: String(r.cohort || ''), choice: WORD[r.choice] ? r.choice : '', moment: MOMENT[r.moment] ? r.moment : '', at: r.at ? new Date(r.at) : null, paused: r.paused === true }))
    .sort((a, b) => a.name.localeCompare(b.name));
  const key = (r) => r.choice || 'none';
  const counts = Object.fromEntries(CHOICES.map(([k]) => [k, k ? rows.filter((r) => key(r) === k).length : rows.length]));
  return { rows: filter ? rows.filter((r) => key(r) === filter) : rows, counts, filter };
}

const when = (d, zone) => {
  if (!d || Number.isNaN(d.getTime())) return '';
  try {
    return new Intl.DateTimeFormat('en-IN', { timeZone: zone, day: 'numeric', month: 'short', year: 'numeric' }).format(d);
  } catch {
    return d.toISOString().slice(0, 10);
  }
};

export function consentSheetHtml(m, { zone = 'Asia/Kolkata', note = '' } = {}) {
  const seg = CHOICES.map(([k, l]) => `<button type="button" class="pc-seg" data-consent-f="${esc(k)}" aria-pressed="${m.filter === k}">${esc(l)} <span>${esc(m.counts[k] ?? 0)}</span></button>`).join('');
  const body = m.rows.length
    ? m.rows.map((r) => `<li class="pc-row"><span class="pc-who">${faceHtml({ uid: r.uid }, { size: 24 })}<span>${esc(r.name)}</span></span><span>${r.choice ? pillHtml(WORD[r.choice], { color: HUE[r.choice] }) : '<span class="pc-none">Not asked yet</span>'}${r.paused ? ' <span class="pc-none">paused</span>' : ''}</span><span class="pc-when">${esc([MOMENT[r.moment], when(r.at, zone)].filter(Boolean).join(', '))}</span></li>`).join('')
    : '<li class="pc-none">Nobody here.</li>';
  return `<div class="pc"><h2 id="pv-sheet-h">Who chose to be found</h2>
    <p class="pc-sub">Each member decides at cohort start, at cohort end, and any time in My profile and privacy. Only Everyone and Only their group show in Community. This list is read only.</p>
    ${note ? `<p class="pc-note" role="status">${esc(note)}</p>` : ''}
    <div class="pc-segs" role="group" aria-label="Show">${seg}</div>
    <ul class="pc-list" aria-label="Members and their choice">${body}</ul>
    <div class="pv-sheet-b"><button type="button" class="p-button" data-close>Done</button></div></div>`;
}

async function liveList() {
  const A = await import(/* @vite-ignore */ '/firebase/firebase-auth.js');
  const fs = await import(/* @vite-ignore */ `${A.SDK}/firebase-firestore.js`);
  const s = await fs.getDocs(fs.query(fs.collection(A.db, 'galleryConsent'), fs.limit(1000)));
  return s.docs.map((d) => {
    const x = d.data();
    return { uid: d.id, name: x.name, cohort: x.cohortId, choice: x.choice, moment: x.moment, at: x.at?.toDate?.() || null };
  });
}

/** Opens the sheet inside the People page's own dialog (openSheet from people.client.js). */
export async function openConsent(openSheet, { mock = false } = {}) {
  let list = [];
  let note = '';
  try {
    list = mock ? (await import('../member/people-gallery.mock.js')).SAMPLE_CONSENT : await liveList();
  } catch (e) {
    note = e?.code === 'permission-denied' ? 'Only admins can see members\' choices.' : 'The choices could not load. Try again in a minute.';
  }
  let filter = '';
  const sheet = openSheet(consentSheetHtml(consentModel(list, filter), { note }), {
    onClick: (e, self) => {
      const b = e.target.closest('[data-consent-f]');
      if (!b) return;
      filter = b.dataset.consentF;
      self.set(consentSheetHtml(consentModel(list, filter), { note }), `[data-consent-f="${CSS.escape(filter)}"]`);
      import('../ui/face.js').then((F) => F.upgradeFaces(self.el));
    },
  });
  sheet.el.classList.add('pc-sheet');
  (await import('../ui/face.js')).upgradeFaces(sheet.el);
  return sheet;
}
