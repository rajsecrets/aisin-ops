// Certificate (#6): the approved certificate's markup, shared by the public page /certificate/{id} (server/certificate.js,
// in Node) and admin-certificates.html (in the browser), so the two can never drift apart. Styles: certificate.css.
// What every certificate prints besides the holder's own data (signatories, programmes) is src/data/certificate.json.
import { qrSvg } from './qr.js';
import { esc } from './esc.js';

export const LIVE_HOST = 'aisafetyindia.org';
// TAS-2026-4F7K9Q: programme prefix, year, 6 Crockford base32 characters (no I, L, O, U)
export const ID_RE = /^[A-Z]{3}-20\d{2}-[0-9A-HJKMNP-TV-Z]{6}$/;
const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
export function newId(prefix, year, rand = (n) => crypto.getRandomValues(new Uint8Array(n))) {
  return `${prefix}-${year}-${[...rand(6)].map((b) => CROCKFORD[b & 31]).join('')}`;
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
// '2026-10-12' -> '12 October 2026' (the date as written, no time zone involved)
export function dateLong(iso) {
  const m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return m ? `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]} ${m[1]}` : '';
}
export { esc };   // the one escape, src/static/esc.js
export const pageUrl = (id) => `https://${LIVE_HOST}/certificate/${id}`;
export const programmeOf = (cfg, name) => (cfg.programmes && cfg.programmes[name]) || { prefix: 'TAS', page: 'technical-ai-safety', line: 'a six-week course by AI Safety India' };

// A first guess at the name's size from its length, so a long name arrives at nearly its final size and fitNames()
// below only fine-tunes it in the browser. CHAR_EM: Libre Baskerville's average width a letter in a name, measured by
// tools/checks/certificate.mjs (npm run check:certificate), which fails if it drifts.
// (Baskervville, the old display cut, was 0.43em; Libre Baskerville is wider, so long names shrink or wrap sooner.)
export const CHAR_EM = 0.58;
// The name's opening tag: the guessed size, and the wrap class when even 56px is too wide (as fitNames() ends).
export function nameTag(name, share) {
  const max = share ? 104 : 88, room = share ? 1008 : 867, n = [...String(name || '')].length;
  for (let s = max; s >= 56; s -= 4) if (n * CHAR_EM * s <= room) return s === max ? '<p class="cv-name">' : `<p class="cv-name" style="font-size:${s}px">`;
  return '<p class="cv-name wrap" style="font-size:56px">';
}

// c: { id, holderName, programme, cohort, completedOn }. id may be '' for a preview before issuing.
// opts: base (prefix for the logo path: '/' on the server, '' in the admin), share (the 1200 x 630 version),
//       hidden (aria-hidden, for previews next to their own text)
export function certMarkup(c, cfg, { base = '/', share = false, hidden = false } = {}) {
  const p = programmeOf(cfg, c.programme), when = [c.cohort, dateLong(c.completedOn)].filter(Boolean).map(esc).join(' &nbsp;&middot;&nbsp; ');
  const label = `Certificate of completion for ${c.holderName}, ${c.programme}${c.cohort ? ', ' + c.cohort : ''}${c.completedOn ? ', ' + dateLong(c.completedOn) : ''}${c.id ? ', ID ' + c.id : ''}`;
  const sigs = (cfg.signatories || []).slice(0, 2), one = sigs.length < 2;
  const sig = (s) => `<div class="cv-sig"><div class="ln"></div><b>${esc(s && s.name)}</b><span>${esc(s && s.role)}</span></div>`;
  const qr = c.id ? qrSvg(pageUrl(c.id), { label: "QR code that opens this certificate's page" }) : '';
  const foot = share
    ? `<div class="cv-foot"><p class="cv-url">Check it at ${LIVE_HOST}/certificate/<b>${esc(c.id)}</b></p></div>`
    : `<div class="cv-foot${one ? ' one' : ''}">${sig(sigs[0])}<div class="cv-ver"><div class="qr">${qr}</div><p class="cv-url">${LIVE_HOST}/certificate/</p><p class="cv-id">${esc(c.id || 'Assigned on issue')}</p></div>${one ? '' : sig(sigs[1])}</div>`;
  return `<div class="cv2${share ? ' share' : ''}" ${hidden ? 'aria-hidden="true"' : `role="img" aria-label="${esc(label)}"`}>
  <div class="cv-frame" aria-hidden="true"></div>
  <div class="cv-body">
    <img class="cv-logo" src="${base}logo/horizontal.svg" alt="" width="201" height="40">
    <p class="cv-lbl">Certificate of completion</p>
    ${nameTag(c.holderName, share)}${esc(c.holderName)}</p>
    <p class="cv-what">has completed <b>${esc(c.programme)}</b>, ${esc(p.line || 'a six-week course by AI Safety India')}.</p>
    <p class="cv-when">${when}</p>
    ${foot}
  </div>
</div>`;
}

// True while any signatory is missing a real name (empty, or the "Signatory name" stand-in). The admin keeps Issue
// disabled and test/certificate.test.mjs fails the build's tests, so a placeholder can never reach a certificate.
export function placeholderSigs(cfg) {
  const s = (cfg && cfg.signatories) || [];
  return !s.length || s.some((x) => !x || !String(x.name || '').trim() || /^signatory\b|^name$|^tbc$|^tbd$/i.test(String(x.name).trim()));
}

// Browser only. A long name shrinks in 4px steps until it fits on one line, never below 56px (64px steps on the share
// card's 104px); if it still does not fit at 56px it wraps onto two lines.
export function fitNames(root = document) {
  root.querySelectorAll('.cv2 .cv-name').forEach((el) => {
    const share = el.closest('.share'), max = share ? 104 : 88, min = 56;
    el.classList.remove('wrap'); el.style.fontSize = '';
    const room = el.parentElement.clientWidth - parseFloat(getComputedStyle(el.parentElement).paddingLeft) * 2;
    // the line height stays as designed, so nothing below the name moves
    for (let s = max; s >= min; s -= 4) { el.style.fontSize = s + 'px'; if (el.scrollWidth <= room) return; }
    el.classList.add('wrap');
  });
}
// Browser only. Scaled previews (.cprev): the certificate is drawn at its real size and scaled to the box width.
export function fitPreviews(root = document) {
  root.querySelectorAll('.cprev').forEach((b) => b.style.setProperty('--k', String(b.clientWidth / (b.querySelector('.share') ? 1200 : 1123))));
}
