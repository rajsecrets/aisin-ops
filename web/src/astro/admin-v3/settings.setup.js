// The new Admin (v3), Settings: what the first-run Setup assistant asks (owner approved mockups/m17-setup round 2,
// 24 Nov 2026). Pure: the defaults, the checks and the store, in the same shape as settings.prefs.js and
// settings.voice.js. Who signs messages is not kept here: the assistant writes it with settings.voice.js (saveVoice),
// so Settings, Email, Forms and the thank-you pages read the one voice.
//
//   brand      the main button and accent colour, #RRGGBB (AI Safety India crimson by default)
//   short      the short name for small places, like the sidebar foot (optional)
//   site       the website, https only (optional)
//   programs   the tracks people apply to, each with a colour drawn with the Tonal rule (ui/colour.js tonalOf);
//              by default Technical in the website's wine and Governance in its deep teal (AGENT-GUIDE rule 12)
//   zone       the home time zone as the assistant last saved it (the org record's homeZone stays the truth: the
//              assistant saves it there through the same server call as Settings, Time zone)
//   done       when the assistant was finished or put off, so it opens by itself only once
//
// Kept in this browser for now (key SETUP_KEY), as the voice is. Backend field needed later: settings/brand
// { brand, short, site, programs } written by admins and read by every page that draws a track pill.

import { normaliseLink } from '../ui/link.js';
import { parseHex } from '../ui/colour.js';

export const SETUP_KEY = 'aisin.v3.setup';
export const BRAND_DEFAULT = '#9B1C2E';
export const PROGRAMS_DEFAULT = Object.freeze([Object.freeze({ name: 'Technical', colour: '#5A1A2A' }), Object.freeze({ name: 'Governance', colour: '#123B3D' })]);
export const PROGRAMS_MAX = 12;
export const PROGRAM_NAME_MAX = 40;
// a colour for a program added later, in turn: the Tonal hues that are not the two courses
export const NEXT_COLOURS = Object.freeze(['#1E2042', '#2C6B1B', '#00657C', '#874900', '#685B00', '#883872', '#2B58A2', '#5B5B5B']);

const text = (v, max) => String(v ?? '').replace(/[\u0000-\u001f<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, max);
const ZONE = /^(UTC|[A-Z][A-Za-z_]+(?:\/[A-Za-z0-9_+-]+){1,2})$/;

/** A checked program list: names unique (ignoring case), at most PROGRAMS_MAX, each with a #RRGGBB colour. */
export function cleanPrograms(raw) {
  if (!Array.isArray(raw)) return PROGRAMS_DEFAULT.map((p) => ({ ...p }));
  const seen = new Set();
  const out = [];
  for (const p of raw) {
    const name = text(p?.name, PROGRAM_NAME_MAX);
    if (!name || seen.has(name.toLowerCase()) || out.length >= PROGRAMS_MAX) continue;
    seen.add(name.toLowerCase());
    out.push({ name, colour: parseHex(p?.colour) || NEXT_COLOURS[out.length % NEXT_COLOURS.length] });
  }
  return out;
}

export function cleanSetup(raw) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const site = normaliseLink(String(r.site ?? '').trim());
  return {
    brand: parseHex(r.brand) || BRAND_DEFAULT,
    short: text(r.short, 24),
    site: site.ok && /^https:\/\//.test(site.url) ? site.url : '',
    programs: cleanPrograms(r.programs),
    zone: ZONE.test(String(r.zone || '')) ? String(r.zone) : '',
    done: Number.isFinite(Number(r.done)) && Number(r.done) > 0 ? Number(r.done) : 0,
  };
}

export function loadSetup(store = globalThis.localStorage) {
  try {
    const s = store?.getItem(SETUP_KEY);
    return cleanSetup(s ? JSON.parse(s) : undefined);
  } catch {
    return cleanSetup(undefined);
  }
}
export function saveSetup(v, store = globalThis.localStorage) {
  const c = cleanSetup(v);
  try {
    store?.setItem(SETUP_KEY, JSON.stringify(c));
  } catch {
    /* storage off: the answers stay for this visit only */
  }
  return c;
}

/** The problem with a program name about to be added, in plain words, or ''. */
export function programProblem(name, list = []) {
  const n = text(name, PROGRAM_NAME_MAX + 1);
  if (!n) return 'Write the program name.';
  if (n.length > PROGRAM_NAME_MAX) return `Keep the name under ${PROGRAM_NAME_MAX} letters.`;
  if (list.some((p) => p.name.toLowerCase() === n.toLowerCase())) return `${n} is already on the list.`;
  if (list.length >= PROGRAMS_MAX) return `${PROGRAMS_MAX} programs is the most. Remove one first.`;
  return '';
}
/** The colour a new program gets: the first suggested hue no program uses yet. */
export function nextColour(list = []) {
  const used = new Set(list.map((p) => p.colour));
  return NEXT_COLOURS.find((c) => !used.has(c)) || NEXT_COLOURS[list.length % NEXT_COLOURS.length];
}

/** The problem with the organisation step, or ''. */
export function orgProblem(d) {
  if (!text(d?.name, 81)) return 'Enter your organisation name';
  if (text(d?.name, 81).length > 80) return 'Keep the name under 80 letters';
  const s = String(d?.site ?? '').trim();
  if (s && !normaliseLink(s).ok) return 'Enter the website like aisafetyindia.org';
  return '';
}

/**
 * Whether the assistant opens by itself when this person lands on Today: an admin (the owner role) on an organisation
 * that has no home time zone yet, who has not finished or put off the assistant in this browser. In the sample
 * (?mock=1) only when the review asks for it with &firstrun=1, so the sample's other pages never jump.
 */
export function isFirstRun({ me, org, done, mock = false, ask = false } = {}) {
  if (me?.role !== 'admin') return false;
  if (mock) return ask === true;
  return !done && !org?.homeZone;
}
