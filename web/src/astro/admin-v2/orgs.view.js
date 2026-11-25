// Organisations (2.11, the old admin-orgs page, the /orgs directory, in the calm shell). Pure: the model and the
// markup. Borrowed from src/astro/admin/admin-orgs.body.html: the rules' limits (check), fromOrg, fromReq, the entry
// a request becomes (orgFromReq), the tabs, and the sheets (edit, new, approve, import, delete).
//
// WIREFRAME (law 1: "Keep the directory right")
//   title Organisations / "28 in the directory · 25 published · 2 requests"     [More: Import the starter list]
//   [Add organisation]
//   segmented: All | Published | Hidden | Requests
//   rows: name / "Research lab · Bengaluru" · one status word (Published, Hidden; New, In progress, Done, Approved)
//   an entry opens its sheet (the form; Save; Publish or Hide; Delete); a request opens its sheet (what was sent, the
//   entry it becomes; Approve and publish)

import { dShort, esc, group, head, moreMenu, plural, row, section, seg, sheet, word } from './inbox.kit.js';
import { selectHtml } from '../ui/select.js';

export const TYPES = [['research-lab', 'Research lab'], ['think-tank', 'Think tank'], ['community', 'Community or network'], ['university', 'University group'], ['government', 'Government body'], ['international', 'International organisation']];
export const TYPE = Object.fromEntries(TYPES);
export const SLUG_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;
export const slugOf = (n) => String(n || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80).replace(/-+$/, '');
export const webOf = (w) => {
  let x = String(w || '').trim();
  if (!x) return '';
  if (!/^[a-z]+:\/\//i.test(x)) x = `https://${x}`;
  return x.replace(/^http:\/\//i, 'https://');
};
const focusOf = (s) => String(s || '').split(/[,;\n]/).map((x) => x.trim()).filter(Boolean);
/** the rules' limits (firestore.rules ORGANISATIONS), checked first so a save never bounces: { ok, o, bad } */
export function check(v, { isNew, taken }) {
  const bad = {};
  const o = { name: String(v.name || '').trim(), slug: String(v.slug || '').trim(), type: v.type, city: String(v.city || '').trim(), website: webOf(v.website), description: String(v.description || '').trim(), focus: focusOf(v.focus), logoUrl: String(v.logoUrl || '').trim(), status: v.status };
  if (!o.name) bad.name = 'Give the name.';
  else if (o.name.length > 120) bad.name = 'At most 120 characters.';
  if (!SLUG_RE.test(o.slug) || o.slug.length > 80) bad.slug = 'Lower case letters, digits and single hyphens, at most 80.';
  else if (isNew && taken?.(o.slug)) bad.slug = 'This address is taken by another entry.';
  if (!TYPE[o.type]) bad.type = 'Choose a type.';
  if (!o.city) bad.city = 'Give a city or state, or Remote.';
  else if (o.city.length > 80) bad.city = 'At most 80 characters.';
  if (o.website && (!/^https:\/\/[^ ]+$/.test(o.website) || o.website.length > 300)) bad.website = 'An https:// address without spaces, at most 300.';
  if (o.description.length > 300) bad.description = `At most 300 characters (${o.description.length} now).`;
  if (o.focus.length > 6) bad.focus = 'At most 6 areas.';
  else if (o.focus.some((f) => f.length > 40)) bad.focus = 'Each area at most 40 characters.';
  if (o.logoUrl && (!/^(https:\/\/[^ ]+|\/[A-Za-z0-9_.~%-][A-Za-z0-9/_.~%?=&+-]*)$/.test(o.logoUrl) || o.logoUrl.length > 300)) bad.logoUrl = 'An https:// address or a site path such as /assets/partners/x.png.';
  if (!o.logoUrl) delete o.logoUrl;
  return { ok: !Object.keys(bad).length, o, bad };
}
const toD = (v) => (v && typeof v.toDate === 'function' ? v.toDate() : v ? new Date(v) : null);
export function fromOrg(id, d) {
  return { slug: id, name: String(d.name || ''), type: TYPE[d.type] ? d.type : 'community', city: String(d.city || ''), website: String(d.website || ''), description: String(d.description || ''), focus: Array.isArray(d.focus) ? d.focus.map(String) : [], logoUrl: typeof d.logoUrl === 'string' ? d.logoUrl : '', status: d.status === 'published' ? 'published' : 'hidden', submissionId: typeof d.submissionId === 'string' ? d.submissionId : '', createdAt: d.createdAt ?? null, updatedAt: toD(d.updatedAt) };
}
const KIND = { 'ai safety research organisation': ['research-lab', ['Technical safety']], 'ai governance think tank': ['think-tank', ['AI governance']], 'responsible ai initiative': ['community', []], 'ai policy body': ['government', ['AI governance']] };
export function fromReq(id, d) {
  const a = d.answers && typeof d.answers === 'object' ? d.answers : {};
  return { id, status: ['new', 'in_progress', 'done', 'spam'].includes(d.status) ? d.status : 'new', name: String(d.name || ''), email: String(d.email || ''), ref: String(d.ref || ''), at: toD(d.createdAt), orgName: String(a.orgName || ''), kind: String(a.kind || ''), city: String(a.city || ''), website: String(a.website || ''), oneLine: String(a.oneLine || ''), role: String(a.role || ''), listOk: a.listOk === true };
}
export function orgFromReq(r) {
  const [type, focus] = KIND[r.kind.toLowerCase()] || ['community', []];
  const name = (r.orgName || r.name).slice(0, 120);
  return { name, slug: slugOf(name), type, city: r.city.slice(0, 80), website: webOf(r.website), description: r.oneLine.slice(0, 300), focus, logoUrl: '', status: 'published' };
}
export const approvedAs = (orgs, r) => [...orgs.values()].find((o) => o.submissionId === r.id) || null;
export const openReqs = (orgs, reqs) => [...reqs.values()].filter((r) => (r.status === 'new' || r.status === 'in_progress') && !approvedAs(orgs, r));
export const missing = (orgs, starter) => starter.filter((o) => !orgs.has(o.slug));

export const TABS = [['all', 'All'], ['published', 'Published'], ['hidden', 'Hidden'], ['requests', 'Requests']];
const RW = { new: ['New', 'info'], in_progress: ['In progress', 'plain'], done: ['Done', 'ok'], spam: ['Spam', 'plain'] };

export function renderList(vm) {
  const { orgs, reqs, tab, q, starter } = vm;
  const qq = String(q || '').trim().toLowerCase();
  const all = [...orgs.values()];
  const pub = all.filter((o) => o.status === 'published').length;
  const nReq = openReqs(orgs, reqs).length;
  let rows;
  if (tab === 'requests') {
    rows = [...reqs.values()].sort((x, y) => (y.at || 0) - (x.at || 0)).filter((r) => !qq || [r.orgName, r.name, r.email, r.city, r.kind, r.ref].join(' ').toLowerCase().includes(qq)).map((r) => {
      const ap = approvedAs(orgs, r);
      const w = ap ? ['Approved', 'ok'] : RW[r.status];
      return row({ act: 'req', id: r.id, title: r.orgName || r.name, line: [r.kind, r.city, r.at ? dShort(r.at) : ''].filter(Boolean).join(' · '), tag: word(w[0], w[1]) });
    });
  } else {
    rows = all.filter((o) => tab === 'all' || o.status === tab).sort((x, y) => x.name.localeCompare(y.name, 'en', { sensitivity: 'base' })).filter((o) => !qq || [o.name, o.slug, TYPE[o.type], o.city, ...o.focus, o.description].join(' ').toLowerCase().includes(qq)).map((o) => row({ act: 'org', id: o.slug, title: o.name, line: `${TYPE[o.type]} · ${o.city}`, tag: word(o.status === 'published' ? 'Published' : 'Hidden', o.status === 'published' ? 'ok' : 'plain') }));
  }
  const miss = missing(orgs, starter).length;
  const items = vm.ready && orgs.size < starter.length && miss ? [{ act: 'import', label: 'Import the starter list' }] : [];
  items.push({ act: 'site', label: 'Open the directory' });
  return `<div class="cm-pg wide og-pg">${head('og-h', 'Organisations', `${plural(all.length, 'entry', 'entries')} · ${pub} published${nReq ? ` · ${plural(nReq, 'request')}` : ''}`, moreMenu(items))}
<div class="cm-acts"><button type="button" class="cm-btn fill" data-act="new">Add organisation</button></div>
<div class="kit-bar">${seg('tab', TABS.map(([k, l]) => [k, k === 'requests' && nReq ? `${l} ${nReq}` : l]), tab, 'Show')}</div>
<label class="cm-search kit-q"><span class="cm-vh">Search organisations</span><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg><input type="search" id="og-q" value="${esc(q || '')}" placeholder="Name, city or focus" autocomplete="off"></label>
<section class="cm-sec tight">${rows.length ? group(rows) : `<p class="cm-empty">${qq ? 'Nothing matches.' : tab === 'requests' ? 'No requests. They arrive from the add-organisation form.' : 'The directory is empty. Add an organisation, or import the starter list from More.'}</p>`}</section></div>`;
}

const inp = (id, label, v, bad, attrs = '') => `<label class="cm-field" for="og-${id}"><span>${esc(label)}</span><input id="og-${id}" data-f="${id}" value="${esc(v ?? '')}"${attrs}${bad ? ` aria-invalid="true" aria-describedby="og-${id}-e"` : ''}>${bad ? `<span class="kit-err" id="og-${id}-e">${esc(bad)}</span>` : ''}</label>`;
export function formHtml(o, bad, isNew) {
  return `${inp('name', 'Name', o.name, bad.name, ' maxlength="120"')}
${isNew ? inp('slug', 'Address on the site, /orgs#...', o.slug, bad.slug, ' maxlength="80"') : group([row({ title: 'Address on the site', line: `/orgs#${o.slug}` })])}
<label class="cm-field" for="og-type"><span>Type</span>${selectHtml({ id: 'og-type', value: o.type || '', options: TYPES.map(([k, l]) => [k, l]), data: { f: 'type' } })}</label>
${inp('city', 'City or state', o.city, bad.city, ' maxlength="80"')}
${inp('website', 'Website', o.website, bad.website, ' maxlength="300" inputmode="url"')}
<label class="cm-field" for="og-description"><span>One line about them</span><textarea id="og-description" data-f="description" maxlength="300">${esc(o.description)}</textarea>${bad.description ? `<span class="kit-err">${esc(bad.description)}</span>` : ''}</label>
${inp('focus', 'Focus areas, with commas', (o.focus || []).join(', '), bad.focus)}
${inp('logoUrl', 'Logo, optional', o.logoUrl, bad.logoUrl, ' maxlength="300"')}`;
}
export function renderOrg(o, bad = {}) {
  const pub = o.status === 'published';
  return sheet({ title: o.name, lead: `${pub ? 'Published' : 'Hidden'}${o.updatedAt ? ` · changed ${dShort(o.updatedAt)}` : ''}`, body: `${formHtml(o, bad, false)}${section('', group([row({ act: 'delete-sheet', title: 'Delete', line: 'Asks first', chev: false })]))}`, primary: { act: 'save', label: 'Save' }, secondary: { act: pub ? 'hide' : 'publish', label: pub ? 'Hide' : 'Publish' } });
}
export function renderNew(o, bad = {}) {
  return sheet({ title: 'New organisation', lead: 'Added hidden. Publish it when it reads right.', body: formHtml(o, bad, true), primary: { act: 'create', label: 'Add organisation' } });
}
export function renderReq(r, o, bad, orgs) {
  const ap = approvedAs(orgs, r);
  const sent = group([row({ title: 'From', line: `${r.name}, ${r.email}` }), row({ title: 'Kind', line: r.kind || 'Not given' }), row({ title: 'Their role', line: r.role || 'Not given' }), row({ title: 'Permission to list', line: r.listOk ? 'Yes' : 'No' }), ...(r.ref ? [row({ title: 'Reference', line: r.ref })] : [])]);
  if (ap) return sheet({ title: r.orgName || r.name, lead: `Approved as ${ap.name}.`, body: section('What they sent', sent), primary: { act: 'open-org', label: 'Open the entry' } });
  return sheet({ title: r.orgName || r.name, lead: r.listOk ? 'Check the entry it becomes, then approve.' : 'They did not give permission to list. Ask before approving.', body: `${section('What they sent', sent)}${section('The entry', `<div class="kit-gap">${formHtml(o, bad, true)}</div>`)}`, primary: { act: 'approve', label: 'Approve and publish' }, secondary: { act: 'inbox', label: 'Open in Inbox' } });
}
export function renderImport(n) {
  return sheet({ title: `Import ${plural(n, 'organisation')}?`, lead: 'From the starter list (src/data/orgs.json), published. Entries already in the directory are skipped.', primary: { act: 'do-import', label: `Import ${n}` }, secondary: { act: 'cancel', label: 'Cancel' } });
}
export function renderDelete(o) {
  return sheet({ title: `Delete ${o.name}?`, lead: 'It leaves /orgs at once. This cannot be undone; you can add it again later.', primary: { act: 'delete', label: 'Delete for good' }, secondary: { act: 'cancel', label: 'Cancel' } });
}
export const readForm = (el, base) => {
  const v = { ...base, focus: (base.focus || []).join(', ') };
  for (const f of el.querySelectorAll('[data-f]')) v[f.dataset.f] = f.value;
  return v;
};
