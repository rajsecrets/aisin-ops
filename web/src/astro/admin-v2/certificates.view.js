// Certificates (2.11, the old admin-certificates page in the calm shell). Pure: the model and the markup. Borrowed
// from src/astro/admin/admin-certificates.body.html: fromApp, fromCert, the rows (ready to issue, issued), the
// completion date, and the three sheets (issue, mark who completed, delete). The certificate itself is drawn by
// src/static/certificate.js (certMarkup), the same file as the public page /certificate/{id}.
//
// WIREFRAME (law 1: "Issue the certificates")
//   title Certificates / "Cohort 2 · 4 ready to issue · 30 issued"          [More: Mark who completed]
//   [Issue certificates] (only while some are ready)
//   segmented: All | Ready to issue | Issued
//   rows: name / "TAS-2026-4F7K9Q · issued 12 Oct" or "Marked complete 12 Oct" · one status word
//   a row opens its sheet: the certificate, its details and history; Open the page (issued) or Issue certificate (ready)

import { dShort, esc, group, head, moreMenu, plural, row, section, seg, sheet, word } from './inbox.kit.js';
import { dateHtml } from '../ui/datepick.js';

const norm = (s) => ({ applied: 'received', 'under review': 'review', under_review: 'review', waitlisted: 'waitlist', declined: 'rejected' })[s] || s || 'received';
const toD = (v) => (v && typeof v.toDate === 'function' ? v.toDate() : v ? new Date(v) : null);
export const okIso = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s || '') && !Number.isNaN(+new Date(`${s}T00:00:00Z`));

export function fromApp(id, d) {
  return { id, name: String(d.name || '').trim(), email: String(d.email || ''), cohortId: String(d.cohortId || ''), track: d.trackInterest || '', accepted: norm(d.status) === 'accepted', completed: d.completed === true, completedAt: toD(d.completedAt), certificateId: typeof d.certificateId === 'string' ? d.certificateId : '' };
}
export function fromCert(id, d) {
  return { id, holderName: String(d.holderName || ''), programme: String(d.programme || ''), cohort: String(d.cohort || ''), completedOn: String(d.completedOn || ''), issuedAt: toD(d.issuedAt) };
}
/** ready to issue (accepted, completed, no certificate yet), then issued, as the old page ordered them */
export function rowsOf(apps, certs) {
  const linked = new Map();
  for (const a of apps.values()) if (a.certificateId) linked.set(a.certificateId, a);
  const ready = [];
  const issued = [];
  for (const a of apps.values()) if (a.accepted && a.completed && !(a.certificateId && certs.has(a.certificateId))) ready.push({ key: `a:${a.id}`, kind: 'ready', name: a.name || 'No name given', app: a });
  for (const c of certs.values()) issued.push({ key: `c:${c.id}`, kind: 'issued', name: c.holderName, cert: c, app: linked.get(c.id) || null });
  ready.sort((x, y) => (x.app.completedAt || 0) - (y.app.completedAt || 0) || x.name.localeCompare(y.name));
  issued.sort((x, y) => (y.cert.issuedAt || 0) - (x.cert.issuedAt || 0) || x.name.localeCompare(y.name));
  return [...ready, ...issued];
}
export const progOf = (cfg, a) => (cfg.programmes[a.track] ? a.track : cfg.defaultProgramme);
export const cohortName = (cohorts, id) => cohorts.get(id)?.name || String(id || '').replace(/^cohort-(\d+)$/i, 'Cohort $1');
/** the date printed: the cohort's last session, else five weeks after its start, else today */
export function completionFor(cohorts, id, todayIso) {
  const c = cohorts.get(id) || {};
  if (okIso(c.endDate)) return c.endDate;
  if (okIso(c.startDate)) {
    const d = new Date(`${c.startDate}T12:00:00Z`);
    d.setUTCDate(d.getUTCDate() + 35);
    return d.toISOString().slice(0, 10);
  }
  return todayIso;
}
export function certOf(r, vm) {
  if (r.cert) return r.cert;
  return { id: '', holderName: r.app.name, programme: progOf(vm.cfg, r.app), cohort: cohortName(vm.cohorts, r.app.cohortId), completedOn: vm.date || completionFor(vm.cohorts, r.app.cohortId, vm.today) };
}
export const TABS = [['all', 'All'], ['ready', 'Ready to issue'], ['issued', 'Issued']];

export function renderList(vm) {
  const { rows, tab, q, sigsOk } = vm;
  const ready = rows.filter((r) => r.kind === 'ready' && r.app.name);
  const issued = rows.filter((r) => r.kind === 'issued');
  const qq = String(q || '').trim().toLowerCase();
  const shown = rows.filter((r) => (tab === 'all' || r.kind === tab) && (!qq || r.name.toLowerCase().includes(qq) || r.cert?.id.toLowerCase().includes(qq)));
  const list = shown.map((r) =>
    r.kind === 'ready'
      ? row({ act: 'open', id: r.key, title: r.name, line: `${r.app.completedAt ? `Marked complete ${dShort(r.app.completedAt)}` : 'Marked complete'} · ${r.app.track || 'No track'}`, tag: word('Ready', 'info') })
      : row({ act: 'open', id: r.key, title: r.name, line: `${r.cert.id}${r.cert.issuedAt ? ` · issued ${dShort(r.cert.issuedAt)}` : ''}`, tag: word('Issued', 'ok') }),
  );
  const lead = `${plural(ready.length, 'ready to issue', 'ready to issue')} · ${issued.length} issued`;
  return `<div class="cm-pg ce-pg">${head('ce-h', 'Certificates', lead, moreMenu([{ act: 'mark', label: 'Mark who completed' }]))}
${ready.length ? `<div class="cm-acts"><button type="button" class="cm-btn fill" data-act="issue-sheet"${sigsOk ? '' : ' disabled'}>Issue certificates</button></div>` : ''}
${sigsOk ? '' : '<p class="cm-foot">Add the signatory name before issuing. Ask the site owner.</p>'}
<div class="kit-bar">${seg('tab', TABS, tab, 'Show')}</div>
<label class="cm-search kit-q"><span class="cm-vh">Search certificates</span><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg><input type="search" id="ce-q" value="${esc(q || '')}" placeholder="Name or certificate ID" autocomplete="off"></label>
<section class="cm-sec tight">${list.length ? group(list) : `<p class="cm-empty">${qq ? 'Nothing matches that name.' : tab === 'ready' ? 'Nobody is waiting. People appear here once they are accepted and marked complete.' : 'No certificates yet.'}</p>`}</section></div>`;
}

export function renderRow(r, vm) {
  const c = certOf(r, vm);
  const preview = vm.markup ? `<div class="ce-prev" aria-hidden="true">${vm.markup(c)}</div>` : '';
  const hist = (vm.history || []).map((h) => row({ title: h.text, line: h.when }));
  const facts = [row({ title: 'Certificate ID', line: c.id || 'Given when issued' }), row({ title: 'Programme', line: c.programme }), row({ title: 'Cohort', line: c.cohort }), row({ title: 'Completed on', line: c.completedOn }), ...(r.cert?.issuedAt ? [row({ title: 'Issued', line: dShort(r.cert.issuedAt) })] : []), ...(r.app?.email ? [row({ title: 'Email', line: r.app.email })] : [])];
  const body = `${preview}${section('Certificate', group(facts), 'The name comes from the accepted application. It cannot be typed here.')}${hist.length ? section('History', group(hist)) : ''}${r.cert ? section('', group([row({ act: 'delete-sheet', title: 'Delete certificate', line: 'Asks first', chev: false })])) : ''}`;
  return sheet({ title: r.name, lead: r.kind === 'ready' ? 'Ready to issue' : `Issued${r.cert.issuedAt ? ` ${dShort(r.cert.issuedAt)}` : ''}`, body, primary: r.kind === 'ready' ? { act: 'issue-one', label: 'Issue certificate', disabled: !vm.sigsOk } : { act: 'open-page', label: 'Open the page' }, secondary: r.cert ? { act: 'pdf', label: 'Download PDF' } : null });
}

export function renderIssue(vm) {
  const ready = vm.rows.filter((r) => r.kind === 'ready' && r.app.name);
  const first = ready[0];
  const c = certOf(first, vm);
  const date = vm.date || completionFor(vm.cohorts, first.app.cohortId, vm.today);
  const n = ready.length;
  const body = `${vm.markup ? `<div class="ce-prev" aria-hidden="true">${vm.markup(c)}</div><p class="cm-small">Preview: ${esc(first.name)}, 1 of ${n}</p>` : ''}
${group(ready.map((r) => row({ title: r.app.name, line: [r.app.email, r.app.completedAt ? `marked complete ${dShort(r.app.completedAt)}` : 'marked complete'].filter(Boolean).join(' · ') })))}
<label class="cm-field" for="cdate"><span>Completion date, the last session</span>${dateHtml({ id: 'cdate', value: date, label: 'Completion date' })}</label>
<label class="kit-check"><input type="checkbox" id="cmail"${vm.mock ? ' checked' : ' disabled'}> Email each person their certificate link${vm.mock ? '' : ' (sending is off for now)'}</label>`;
  return sheet({ title: 'Issue certificates', lead: `${[c.programme, c.cohort].filter(Boolean).join(' · ')} · accepted applicants the facilitator marked complete`, body, primary: { act: 'issue-all', label: n === 1 ? 'Issue certificate' : n === 2 ? 'Issue both' : `Issue all ${n}`, disabled: !vm.sigsOk } });
}
export function renderMark(vm) {
  const list = [...vm.apps.values()].filter((a) => a.accepted && !(a.certificateId && vm.certs.has(a.certificateId))).sort((x, y) => x.name.localeCompare(y.name));
  if (!list.length) return sheet({ title: 'Mark who completed', lead: 'No accepted applicants are waiting. People appear here once their application is accepted.' });
  const rows = list.map((a) => `<li><label class="cm-row"><span class="cm-rb"><span class="cm-tx"><span class="cm-tt">${esc(a.name || 'No name given')}</span><span class="cm-ts">${esc([a.email, progOf(vm.cfg, a), cohortName(vm.cohorts, a.cohortId)].filter(Boolean).join(' · '))}</span></span><input type="checkbox" data-mk="${esc(a.id)}"${vm.sel.get(a.id) ? ' checked' : ''}></span></label></li>`);
  const changed = list.filter((a) => vm.sel.get(a.id) !== a.completed).length;
  return sheet({ title: 'Mark who completed', lead: 'Accepted applicants who finished the sessions, as the facilitator says. People with a certificate are not listed.', body: group(rows), primary: { act: 'save-mark', label: changed ? `Save ${plural(changed, 'change')}` : 'Save', disabled: !changed } });
}
export function renderDelete(r) {
  return sheet({ title: `Delete certificate ${r.cert.id}?`, lead: `${[r.name, r.cert.programme, r.cert.cohort].filter(Boolean).join(' · ')}. Its link will show Page not found within a minute. This cannot be undone; you can issue a new certificate afterwards.`, primary: { act: 'delete', label: 'Delete certificate' }, secondary: { act: 'cancel', label: 'Cancel' } });
}
