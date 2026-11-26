// The Now strip's sheet, the drawing (docs/build/PHONE-PLAN.md section 14): pure strings, every value escaped. The taps
// are now.sheet.js. Tests: now.sheet.test.mjs.
import { esc } from '../../static/esc.js';
import { nowRing } from '../ui/phone.js';
import * as S from './sessions.sheet.view.js';
import { hm, useEscape } from './sessions.view.js';

useEscape(esc);

/** The class the strip points at, from its own link (`/admin-v3/sessions?cohort=<id>#session-<id>`); null otherwise. */
export function classOf(href) {
  const m = /^\/admin-v3\/sessions\?(?:[^#]*&)?cohort=([A-Za-z0-9_-]{1,200})(?:&[^#]*)?#session-([A-Za-z0-9_-]{1,200})$/.exec(String(href || ''));
  return m ? { cohortId: m[1], sessionId: m[2] } : null;
}

/** "78 minutes left", "1 hour 5 minutes left", "1 minute left"; '' when the end is unknown or past. */
export function leftWords(end, at) {
  const min = Math.ceil((Number(end) - Number(at)) / 60000);
  if (!Number.isFinite(min) || min <= 0) return '';
  const h = Math.floor(min / 60);
  const m = min % 60;
  const mm = `${m} ${m === 1 ? 'minute' : 'minutes'}`;
  if (!h) return `${mm} left`;
  return `${h} ${h === 1 ? 'hour' : 'hours'}${m ? ` ${mm}` : ''} left`;
}

/** The group's Slack channel link, only an https link on slack.com; '' when the class has none. */
export const slackOf = (d) => {
  const h = String(d?.call?.slackLink || '');
  return /^https:\/\/([a-z0-9-]+\.)*slack\.com\/[^\s"'<>]*$/i.test(h) ? h : '';
};
/** Who Message the group writes to: the class's members (not visitors), when the viewer may see their names. */
export const groupOf = (d) => (d?.senders || []).filter((p) => !p.visitor).map((p) => ({ uid: p.uid, name: p.name }));

/**
 * The sheet's body. now: the strip's record (ui/phone.js readNow); d: sessionDetail or null while loading; ui: as
 * classNowHtml's (marks, line, lineKind, queued, busy), plus problem (a failed load) and at (now, ms).
 * Crimson once: Check in. Message the group and Open the class are quiet.
 */
export function nowSheetBody(now, d, zone, ui = {}) {
  const e = esc;
  const left = leftWords(now?.end, ui.at ?? Date.now());
  const until = now?.until ? `Until ${now.until}` : 'Live now';
  const head = `<div class="nw-h">${nowRing(now?.frac)}<p>${e(until)}${left ? `, ${e(left)}` : ''}</p></div>`;
  let main = '';
  if (ui.problem) main = `<p class="nw-say" role="alert">${e(ui.problem)}</p>`;
  else if (!d) main = '<p class="nw-say" role="status">Loading</p>';
  else {
    main = S.classNowHtml(d, zone || d.session?.groupZone, { ...ui, hold: false });
    if (!main) {
      const ci = d.checkIn;
      const line = ci ? `Checked in by ${ci.by}${Number.isFinite(ci.at) ? ` at ${hm(ci.at, zone || d.session?.groupZone)}` : ''}.` : !d.senders ? 'Names need the Attendance power.' : 'The class has not started yet.';
      main = `<p class="nw-say">${e(line)}</p>`;
    }
    main += S.clashHtml(ui.clash, zone || d.session?.groupZone);
  }
  const slack = d ? slackOf(d) : '';
  const msg = slack
    ? `<a class="nw-b" href="${e(slack)}" target="_blank" rel="noopener noreferrer" data-nw="slack">Message the group</a>`
    : d && groupOf(d).length
      ? '<button type="button" class="nw-b" data-nw="mail">Message the group</button>'
      : '';
  const open = now?.href ? `<a class="nw-b" href="${e(now.href)}" data-nw="open">Open the class</a>` : '';
  const row = msg || open ? `<div class="nw-q${msg && open ? '' : ' one'}">${msg}${open}</div>` : '';
  return `${head}${main}${ui.note ? `<p class="nw-say" role="status">${e(ui.note)}</p>` : ''}${row}`;
}
