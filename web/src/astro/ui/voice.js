// The voice that signs every outward message (owner, 24 Nov 2026: "Maithili will get back to you. It's a female
// persona. For every communication write her name by default"; the approved setup assistant made it a choice).
// Pure, no imports, safe for guest pages: Forms automations, Email signatures, saved replies, thank-you lines.
//
//   persona   a named voice: Maithili (default), with a gender and a face
//   own       the admin's own name
//   org       only the organisation's name ("We will get back to you")
//
// The booking link (night task 12, 25 Nov 2026) sits under the same name: the link a saved reply offers when it says
// "Book a 30-minute call". Its value stays the old personal link (BOOKING_DEFAULT) until the owner changes it.
//
// Kept in this browser for now (key VOICE_KEY). Backend field needed later: settings/sending.voice
// { mode, name, gender, face, ownName, org, booking }, written by admins, read by functions that send email.
// Until then the instant advising email keeps BOOKING_DEFAULT in its uploaded template (form-received-advising).

export const VOICE_KEY = 'aisin.v3.voice';
export const VOICE_MODES = Object.freeze(['persona', 'own', 'org']);
export const GENDERS = Object.freeze(['female', 'male', 'non-binary', 'unsaid']);
export const BOOKING_DEFAULT = 'https://aditya-raj.com/meet';
export const VOICE_DEFAULT = Object.freeze({ mode: 'persona', name: 'Maithili', gender: 'female', face: 'maithili', ownName: '', org: 'AI Safety India', booking: BOOKING_DEFAULT });

const text = (v, max) => String(v ?? '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, max);

/** A booking link: https only, a real host, no spaces, quotes or angle brackets, no user name; at most 500 characters. Else ''. */
export function cleanBooking(raw) {
  const s = String(raw ?? '').trim();
  if (!s || s.length > 500 || /[\s"'<>`\\]/.test(s)) return '';
  try {
    const u = new URL(s);
    return u.protocol === 'https:' && u.hostname.includes('.') && !u.username && !u.password ? u.href : '';
  } catch {
    return '';
  }
}

export function cleanVoice(raw) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const mode = VOICE_MODES.includes(r.mode) ? r.mode : VOICE_DEFAULT.mode;
  return {
    mode,
    name: text(r.name, 40) || VOICE_DEFAULT.name,
    gender: GENDERS.includes(r.gender) ? r.gender : VOICE_DEFAULT.gender,
    face: /^[\w-]{1,40}$/.test(String(r.face || '')) ? String(r.face) : VOICE_DEFAULT.face,
    ownName: text(r.ownName, 60),
    org: text(r.org, 80) || VOICE_DEFAULT.org,
    booking: cleanBooking(r.booking) || VOICE_DEFAULT.booking,
  };
}

/** The booking link a saved reply offers under the voice's name. */
export const voiceBooking = (v) => cleanVoice(v).booking;

/** The name people read: the persona, the admin's own name, or nothing (organisation only). */
export function voiceName(v) {
  const c = cleanVoice(v);
  if (c.mode === 'persona') return c.name;
  if (c.mode === 'own') return c.ownName;
  return '';
}
/** The sender line: "Maithili at AI Safety India", or "AI Safety India". */
export function voiceFrom(v) {
  const c = cleanVoice(v);
  const n = voiceName(c);
  return n ? `${n} at ${c.org}` : c.org;
}
/** The signature: "Maithili, AI Safety India", or "AI Safety India". */
export function voiceSign(v) {
  const c = cleanVoice(v);
  const n = voiceName(c);
  return n ? `${n}, ${c.org}` : c.org;
}
/** "Maithili will get back to you by Fri 28 Nov", or "We will get back to you". */
export function voiceReply(v, by = '') {
  const n = voiceName(v);
  return `${n || 'We'} will get back to you${by ? ` by ${text(by, 40)}` : ''}`;
}

export function loadVoice(store = globalThis.localStorage) {
  try {
    const s = store?.getItem(VOICE_KEY);
    return cleanVoice(s ? JSON.parse(s) : undefined);
  } catch {
    return cleanVoice(undefined);
  }
}
export function saveVoice(v, store = globalThis.localStorage) {
  // a caller that does not know the booking link (the setup assistant) keeps the one already chosen
  const c = cleanVoice(v && typeof v === 'object' && !('booking' in v) ? { ...v, booking: loadVoice(store).booking } : v);
  store?.setItem(VOICE_KEY, JSON.stringify(c));
  return c;
}

/** The problem with a voice draft, in plain words, or ''. */
export function voiceProblem(d) {
  if (d?.mode === 'persona' && !text(d.name, 41)) return 'Give the persona a name.';
  if (d?.mode === 'own' && !text(d.ownName, 61)) return 'Write your name.';
  if (!text(d?.org, 81)) return 'Give the organisation name.';
  if (d && 'booking' in d && String(d.booking ?? '').trim() && !cleanBooking(d.booking)) return 'The booking link must be a full https:// address.';
  return '';
}
