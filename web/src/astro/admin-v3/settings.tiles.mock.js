// The ?mock=1 sample for Settings' previews and its "What changed" history. Made-up people and numbers; nothing here
// is real, and none of it is read on the live site (settings.tiles.client.js imports it only in sample mode).
// The team is the Team page's sample (team.mock.js), so the faces match across pages.
const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

export const SAMPLE = Object.freeze({
  people: Object.freeze([
    Object.freeze({ full: 'Ananya Rao', track: 'Technical' }),
    Object.freeze({ full: 'Kabir Nair', track: 'Governance' }),
    Object.freeze({ full: 'Sneha Pillai', track: 'Technical' }),
  ]),
  guests: Object.freeze([
    Object.freeze({ zone: 'Europe/London', full: 'Kabir Nair' }),
    Object.freeze({ zone: 'Asia/Singapore', full: 'Zoya Khan' }),
    Object.freeze({ zone: 'America/New_York', full: 'Rahul Menon' }),
    Object.freeze({ zone: 'America/Los_Angeles', full: 'Arjun Das' }),
  ]),
  closeDate: 'Sun 24 Jan',
  counts: Object.freeze({ luma: 14, lumaAgo: '4 min ago', forms: 212, formsAgo: '1 min ago', sent: '1,204' }),
});

/**
 * The sample history, newest first. key and set say what Undo puts back (settings.tiles.client.js UNDO_KEYS);
 * at is an offset from now.
 */
export function sampleHistory(now = Date.now()) {
  const rohit = { uid: 'mock-rohit', name: 'Rohit Verma' };
  const kavya = { uid: 'mock-admin', name: 'Kavya Rao' };
  return [
    { id: 'h1', at: now - 42 * MIN, who: rohit, tile: 'emails', key: 'sending.replyTo', label: 'Replies go to', was: 'team@example.org', now: 'hello@example.org', set: 'team@example.org', undo: true },
    { id: 'h2', at: now - 20 * HOUR, who: rohit, tile: 'colours', key: 'program.Governance', label: 'Governance colour', was: { text: 'Governance', tone: '#2B58A2' }, now: { text: 'Governance', tone: '#123B3D' }, set: '#2B58A2', undo: true },
    { id: 'h3', at: now - 2 * DAY, who: kavya, tile: 'emails', key: 'sending.dailyLimit', label: 'Form emails a day, at most', was: '150', now: '200', set: 150, undo: true },
    { id: 'h4', at: now - 5 * DAY, who: rohit, tile: 'emails', key: 'n:confirmations', label: 'Confirmation email', was: 'Off', now: 'On', set: false, undo: true },
    { id: 'h5', at: now - 6 * DAY, who: kavya, tile: 'colours', key: 'docsTheme', label: 'Docs page', was: 'White', now: 'Cream', set: 'white', undo: true },
    { id: 'h6', at: now - 8 * DAY, who: rohit, tile: 'time', key: 'zone', label: 'Home time zone', was: 'Asia/Dubai', now: 'Asia/Kolkata', set: 'Asia/Dubai', undo: true },
  ];
}
