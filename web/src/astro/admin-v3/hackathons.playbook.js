/* The Hackathon Operating System as data, from the owner's write-up "Hackathon Operating System" (18 Nov 2026).
   One template, many events: every hackathon is the same 6 stages and 3 gates; what changes is the date, the city,
   the owner and which modules are on. Shared by the mockups in this folder (index.src.html, practice.src.html).
   Mockup only. Sample states (done, overdue) are marked as sample; facts come from the write-up. */
// As an ES module (no window global): the data and the engine are exported by name. The data is unchanged.
export const STAGES = [
  { key: 'intake', name: 'Intake', starts: -35 },
  { key: 'setup', name: 'Setup', starts: -28 },
  { key: 'launch', name: 'Launch and fill', starts: -21 },
  { key: 'run', name: 'Run', starts: 0 },
  { key: 'submit', name: 'Submit', starts: 1 },
  { key: 'close', name: 'Close', starts: 1 },
];

// gates between stages: due on the day shown (D offset); what must be true
export const GATES = [
  { key: 'go', name: 'Go', after: 'intake', due: -35, needs: 'Owner named, an on-site lead available, at least 4 weeks to the event day, no clash' },
  { key: 'booked', name: 'Booked', after: 'setup', due: -21, needs: 'Venue and price confirmed in writing, date fixed. Promotion starts only now' },
  { key: 'ready', name: 'Ready', after: 'launch', due: -2, needs: 'Venue confirmed, roles confirmed, final blast written, assets tested, compute credits ready' },
];

export const ROLES = ['Program lead', 'Event owner', 'On-site lead', 'Comms', 'Ops', 'Online host'];

export const MODULES = [
  { key: 'apart', name: 'Apart hub', adds: 'Apart registration, Apart sign-up checks, report to Janeth' },
  { key: 'speaker', name: 'Speaker', adds: 'Booking, a poster, intro, tech check, the 10 AM slot' },
  { key: 'food', name: 'Food', adds: 'Order, headcount, diet question on Luma, receipts' },
  { key: 'partner', name: 'Partner', adds: 'Co-host logo, venue or space deal, joint posts' },
  { key: 'online', name: 'Online', adds: 'Meet link, host brief, recording' },
];

// d = days from the event day; at = time of day on D or D+1 (text); venue = a venue task (dropped for online sprints)
const T = (stage, d, title, role, module = 'core', extra = {}) => ({ stage, d, title, role, module, ...extra });
export const TASKS = [
  T('intake', -35, 'Pick the sprint, city and date. Check the deadline in IST', 'Program lead'),
  T('intake', -35, 'Name the event owner and on-site lead', 'Program lead'),
  T('intake', -35, 'Choose the event type and modules', 'Event owner'),
  T('intake', -35, 'Check for clashes: same city, same weekend, same team', 'Program lead'),

  T('setup', -28, 'Register the hub on the Apart page', 'Event owner', 'apart'),
  T('setup', -28, 'Placeholder Luma page', 'Comms'),
  T('setup', -28, 'Book the venue at a flat day rate, in writing', 'Ops', 'core', { venue: true }),
  T('setup', -28, 'Confirm Wi-Fi, AV, power, hours, floor', 'Ops', 'core', { venue: true }),
  T('setup', -28, 'Ask Apart or the partner what they cover', 'Program lead', 'apart'),
  T('setup', -28, 'Book the speaker', 'Event owner', 'speaker'),
  T('setup', -28, 'Confirm co-host and their logo', 'Event owner', 'partner'),

  T('launch', -21, 'Full Luma page: schedule, approval on, registration questions', 'Comms'),
  T('launch', -21, 'Posters: Luma, LinkedIn, WhatsApp, with a QR', 'Comms'),
  T('launch', -21, 'LinkedIn, WhatsApp and Instagram posts', 'Comms'),
  T('launch', -14, 'Speaker poster and post', 'Comms', 'speaker'),
  T('launch', -10, 'Second push: reminder posts, partner reshares', 'Comms'),
  T('launch', -7, 'Approve guests, nudge them to sign up on Apart', 'Event owner'),
  T('launch', -5, 'Food order and headcount', 'Ops', 'food'),
  T('launch', -5, 'Confirm the roles for the day', 'Event owner'),
  T('launch', -3, 'TV screens PDF, presentation form, live checklist', 'Comms'),
  T('launch', -3, 'Online host brief', 'Event owner', 'online'),

  T('run', 0, 'Morning blast: venue, floor, map pin, start time', 'Comms', 'core', { at: '8:00 am' }),
  T('run', 0, 'Setup and tech check', 'Ops', 'core', { at: '9:00 am', venue: true }),
  T('run', 0, 'Check-in and Apart sign-up check', 'On-site lead', 'core', { at: '9:45 am', venue: true }),
  T('run', 0, 'Speaker talk', 'On-site lead', 'speaker', { at: '10:10 am' }),
  T('run', 0, 'Briefing, team formation, build', 'On-site lead', 'core', { at: '11:00 am' }),
  T('run', 0, 'Lunch', 'Ops', 'food', { at: '1:00 pm' }),
  T('run', 0, 'Submission push: every team uploads a first PDF', 'On-site lead', 'core', { at: '3:00 pm' }),
  T('run', 0, 'Team shares, photos, survey', 'On-site lead', 'core', { at: '3:30 pm' }),
  T('run', 0, 'Online session', 'Online host', 'online', { at: 'Evening' }),

  T('submit', 1, '"Submit today" blast and survey', 'Comms', 'core', { at: '10:00 am' }),
  T('submit', 1, 'DM every team lead', 'On-site lead'),
  T('submit', 1, '2-hour reminder', 'Comms', 'core', { at: '3:30 pm' }),

  T('close', 2, 'Check the venue bill against check-ins, pay', 'Ops', 'core', { venue: true }),
  T('close', 3, 'Report to Apart: photos and 3 lines', 'Event owner', 'apart'),
  T('close', 3, 'Photo album, thank-yous, LinkedIn recap', 'Comms'),
  T('close', 3, 'Log the numbers and 3 lessons into the library', 'Event owner'),
];

export const TYPES = [
  { key: 'hub', name: 'Apart hub, full day', example: 'AI x Epistemics, Bengaluru', from: -35, modules: ['apart', 'food', 'speaker'] },
  { key: 'own', name: 'Own hackathon', example: 'An AI Safety India theme, our own prizes', from: -35, modules: ['food', 'speaker', 'partner'], extra: 'Full, plus judging and prizes' },
  { key: 'online', name: 'Online sprint', example: 'Remote teams, Discord only', from: -21, modules: ['online'], noVenue: true },
  { key: 'fast', name: 'Fast hub (exception)', example: 'A sprint announced late', from: -14, modules: ['apart'], compressed: true },
];

export const SIZES = [
  { key: 'small', name: 'Small', rsvps: 'Under 25', team: '1 lead' },
  { key: 'standard', name: 'Standard', rsvps: '25 to 50', team: '2 leads' },
  { key: 'large', name: 'Large', rsvps: '50+', team: '2 leads + 1 volunteer per 20 people' },
];

// the events in the write-up. "today" for the mockup is Wed 18 Nov 2026
export const TODAY = '2026-11-18';
export const EVENTS = [
  { id: 'blr-epistemics', name: 'AI x Epistemics', city: 'Bengaluru', d: '2026-11-15', type: 'hub', modules: ['apart', 'food', 'speaker'], size: 'standard',
    owner: 'Aditya', onsite: 'Prem and Dhruva', comms: 'Aditya', ops: 'Prem and Dhruva', venue: 'Lossfunk' },
  { id: 'del-attribution', name: 'Agent Attribution', city: 'Delhi', d: '2026-11-29', type: 'hub', modules: ['apart', 'food'], size: 'standard',
    owner: '', onsite: '', comms: 'Aditya', ops: '', venue: '' },
  { id: 'blr-threat', name: 'Threat Intel', city: 'Bengaluru', d: '2026-12-05', type: 'hub', modules: ['apart', 'food'], size: 'standard',
    owner: 'Aditya', onsite: 'Prem and Dhruva', comms: 'Aditya', ops: 'Prem and Dhruva', venue: 'Lossfunk' },
];

export const RULES = [
  'No two events in the same city on the same weekend',
  'One owner never runs two events in the same week',
  'Each city keeps a standing venue partner at a flat rate. For Bengaluru, Lossfunk is first choice',
];

export const OPEN = [
  'Who is program lead when Aditya runs the event?',
  'Where does the library live: Airtable, Drive or a Claude Doc?',
  'What submission rate counts as a good hub? Set a target after the next 2 events',
];

// ---------- the engine: an event's tasks with real dates ----------
const DAY = 86400000;
const parse = (iso) => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10));
const iso = (ms) => new Date(ms).toISOString().slice(0, 10);
export const addDays = (isoDate, n) => iso(parse(isoDate) + n * DAY);
export const daysBetween = (a, b) => Math.round((parse(b) - parse(a)) / DAY);
const WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MO = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const fmt = (isoDate) => { const d = new Date(parse(isoDate)); return `${WD[d.getUTCDay()]} ${d.getUTCDate()} ${MO[d.getUTCMonth()]}`; };
export const dLabel = (n) => (n === 0 ? 'D' : n > 0 ? `D+${n}` : `D${n}`);

// which tasks an event gets: core always, a module's tasks only when it is on; online drops venue tasks;
// a fast hub squeezes everything before D-14 onto D-14
export function tasksFor(ev) {
  const type = TYPES.find((t) => t.key === ev.type) || TYPES[0];
  const on = new Set(ev.modules || []);
  return TASKS.filter((t) => t.module === 'core' || on.has(t.module))
    .filter((t) => !(type.noVenue && t.venue))
    // a shorter timeline (online sprint from D-21, fast hub from D-14) keeps every task: anything earlier moves to its start
    .map((t) => {
      let d = t.d;
      if (type.compressed && d < type.from) d = type.from;
      if (type.key === 'online' && d < type.from) d = type.from;
      return { ...t, d, date: addDays(ev.d, d), dLabel: dLabel(d) };
    })
    .sort((a, b) => a.d - b.d || STAGES.findIndex((s) => s.key === a.stage) - STAGES.findIndex((s) => s.key === b.stage));
}

export function gatesFor(ev) {
  const type = TYPES.find((t) => t.key === ev.type) || TYPES[0];
  return GATES.map((g) => {
    let due = g.due;
    if ((type.compressed || type.key === 'online') && due < type.from) due = type.from;
    return { ...g, due, date: addDays(ev.d, due), dLabel: dLabel(due) };
  });
}

// the stage an event is in on a given day
export function stageOn(ev, todayIso) {
  const n = daysBetween(ev.d, todayIso); // days after D (negative before)
  if (n < -28) return 'intake';
  if (n < -21) return 'setup';
  if (n < 0) return 'launch';
  if (n === 0) return 'run';
  if (n === 1) return 'submit';
  if (n <= 3) return 'close';
  return 'done';
}

// the calendar rules, checked for a new or changed event against the others
export function clashes(ev, others) {
  const out = [];
  const weekend = (d) => { const day = new Date(parse(d)).getUTCDay(); const sat = day === 6 ? d : day === 0 ? addDays(d, -1) : null; return sat; };
  const weekOf = (d) => { const day = new Date(parse(d)).getUTCDay(); return addDays(d, -((day + 6) % 7)); };
  for (const o of others) {
    if (o.id === ev.id) continue;
    if (o.city === ev.city && weekend(o.d) && weekend(o.d) === weekend(ev.d)) out.push(`Same city, same weekend as ${o.name}, ${o.city}`);
    if (ev.owner && o.owner === ev.owner && weekOf(o.d) === weekOf(ev.d)) out.push(`${ev.owner} already owns ${o.name} that week`);
  }
  return out;
}

