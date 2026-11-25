// The named test cast for the real-life run (mockups/cohort-admin/TEST-BRIEF.md section 1). Pure data: every person
// is made up, every email is @example.test, and no date is written here. Days are counted from the cohort's first
// week: day 1 is the Monday of week 1 (cohort.firstWeekStart), day 0 is the seeded state (decisions sent, groups
// published, nothing held yet). build.mjs turns this into Firestore documents; stories.md is rendered from it.
//
// Group days (week k): tech-a Mon 1+7(k-1), tech-b Tue 2+7(k-1), gov-e Wed 3+7(k-1), tech-c Thu 4+7(k-1),
// tech-d Sat 6+7(k-1), gov-f Sun 7+7(k-1). The real dates come from shared/time.js and the start date only.

export const ZONES = Object.freeze({
  IST: 'Asia/Kolkata',
  DXB: 'Asia/Dubai',
  LON: 'Europe/London',
  SIN: 'Asia/Singapore',
  NYC: 'America/New_York',
  NBO: 'Africa/Nairobi',
});
const { IST, DXB, LON, SIN, NYC, NBO } = ZONES;

export const TRACKS = Object.freeze([
  { id: 'technical', name: 'Technical AI Safety', description: 'How AI systems fail and how to make them safe.' },
  { id: 'governance', name: 'AI Governance', description: 'Policy, standards and institutions for safe AI.' },
]);

// The six groups: track, facilitator, series rule (weekday 0 = mon, local start, zone of the time)
export const GROUPS = Object.freeze([
  { ref: 'tech-a', track: 'technical', name: 'Technical A', fac: 'f-ananya', weekday: 0, startLocal: '19:00', tz: IST },
  { ref: 'tech-b', track: 'technical', name: 'Technical B', fac: 'f-priya', weekday: 1, startLocal: '19:00', tz: IST },
  { ref: 'tech-c', track: 'technical', name: 'Technical C', fac: 'f-priya', weekday: 3, startLocal: '19:00', tz: IST },
  { ref: 'tech-d', track: 'technical', name: 'Technical D', fac: 'f-arjun', weekday: 5, startLocal: '15:00', tz: LON },
  { ref: 'gov-e', track: 'governance', name: 'Governance E', fac: 'f-rohan', weekday: 2, startLocal: '19:30', tz: IST },
  { ref: 'gov-f', track: 'governance', name: 'Governance F', fac: 'f-sana', weekday: 6, startLocal: '17:00', tz: DXB },
]);

// The team. powers: 'all' = every operator power, in the cast cohort only.
export const TEAM = Object.freeze([
  {
    ref: 'admin',
    name: 'Aditya Raj',
    zone: IST,
    city: 'New Delhi, India',
    role: 'admin',
    story: 'admin',
    plan: [
      [-10, 'Creates the cohort, both tracks and the settings; runs every automation as Automatic, then Ask me first, then Off; test mode and dry run'],
      [-6, 'Previews the Cohort 2 import and runs it; sends decisions in batches by track and uses Undo once'],
      [0, 'Publishes the groups (Ask me first); Haziq is left Not placed'],
      [21, 'Gets the removal approval for Prateek Jain (Ask me first) and approves it'],
    ],
    final: 'admin',
  },
  {
    ref: 'op-meera',
    name: 'Meera Iyer',
    zone: IST,
    city: 'Bengaluru, India',
    role: 'operator',
    powers: 'all',
    story: 'operatorFull',
    plan: [
      [-6, 'Reviews applications and sends the Governance batch of decisions'],
      [11, 'Approves the track change for Fatima Siddiqui (Technical to Governance)'],
      [12, 'Opens the next cohort: sees nothing there, her powers are for this cohort only'],
    ],
    final: 'operator',
  },
  {
    ref: 'op-kabir',
    name: 'Kabir Menon',
    zone: IST,
    city: 'Kochi, India',
    role: 'operator',
    powers: ['sessions', 'attendance'],
    story: 'operatorLimited',
    plan: [
      [1, 'Tries to grant himself the people power: refused by the server, never more than the granter has'],
      [1, 'Opens People, Settings and the audit log: each refused by the rules, not only hidden'],
      [10, 'Checks in Governance E week 2 for Rohan with a note (sessions power)'],
    ],
    final: 'operator',
  },
]);

export const FACILITATORS = Object.freeze([
  {
    ref: 'f-ananya',
    name: 'Ananya Rao',
    zone: IST,
    city: 'Hyderabad, India',
    track: 'technical',
    story: 'facOneGroup',
    plan: [
      [1, 'Leads Technical A; checks in Held every week'],
      [15, 'Hosts Kavya Hegde as a one-week visitor'],
      [29, 'Hosts Wei Ling Tan as a visitor'],
    ],
    final: 'Certified',
  },
  {
    ref: 'f-priya',
    name: 'Priya Das',
    zone: IST,
    city: 'Kolkata, India',
    track: 'technical',
    story: 'facTwoGroups',
    plan: [
      [2, 'Leads Technical B (Tuesday) and Technical C (Thursday)'],
      [16, 'Tries to move Technical C week 3 to Tuesday 19:00 IST: refused, it clashes with her own Technical B'],
      [16, 'Moves Technical C week 3 to Friday 19:00 IST instead (every member free, no clash)'],
    ],
    final: 'Certified',
  },
  {
    ref: 'f-rohan',
    name: 'Rohan Kulkarni',
    zone: IST,
    city: 'Pune, India',
    track: 'governance',
    story: 'facMoved',
    plan: [
      [3, 'Leads Governance E'],
      [10, 'Week 2 ran an hour late: check-in Moved with the real time (Kabir writes it with a note when Rohan is offline)'],
      [21, 'Asks for a substitute for week 4; Vikram Nair covers'],
    ],
    final: 'Certified',
  },
  {
    ref: 'f-sana',
    name: 'Sana Sheikh',
    zone: DXB,
    city: 'Dubai, United Arab Emirates',
    track: 'governance',
    story: 'facNotHeld',
    plan: [
      [7, 'Leads Governance F, times shown in Dubai time'],
      [15, 'Corrects the week 2 mark for Ira Kapoor'],
      [21, 'Week 3 check-in Not held; a new date in the same week is offered and held'],
    ],
    final: 'Certified',
  },
  {
    ref: 'f-arjun',
    name: 'Arjun Bose',
    zone: LON,
    city: 'London, United Kingdom',
    track: 'technical',
    story: 'facZoneEdge',
    plan: [
      [6, 'Leads Technical D, set in London time (20:30 IST, 10:00 New York, 18:00 Nairobi); if the cohort crosses a clock change the IST time moves by an hour'],
      [27, 'Confirms the "I was on the call" claim of Siobhán Ní Bhriain'],
    ],
    final: 'Certified',
  },
  {
    ref: 'f-vikram',
    name: 'Vikram Nair',
    zone: IST,
    city: 'Chennai, India',
    track: 'governance',
    story: 'substitute',
    plan: [
      [0, 'In the facilitator pool, no group of his own'],
      [22, 'Accepts the substitute request for Governance E week 4'],
      [24, 'Leads Governance E week 4 and checks in Held as the substitute'],
    ],
    final: 'Ended',
  },
]);

// 48 participants. group: the group at day 0 (null: not placed yet). story: what the run checks for them.
// waitlist: rank on the Technical list. A participant with no plan earns the certificate (build.mjs writes it).
const p = (ref, name, zone, city, track, group, story = 'certificate', extra = {}) => ({ ref, name, zone, city, track, group, story, ...extra });

export const PARTICIPANTS = Object.freeze([
  // Technical A, Monday 19:00 IST
  p('p01', 'Aarav Sharma', IST, 'Jaipur, India', 'technical', 'tech-a'),
  p('p02', 'Ishita Banerjee', IST, 'Kolkata, India', 'technical', 'tech-a'),
  p('p03', 'Rahul Verma', IST, 'Lucknow, India', 'technical', 'tech-a', 'decline', {
    plan: [[1, 'Taps Decline my place and confirms on the second screen, before session 1; his seat goes to the waitlist']],
    final: 'Withdrew',
  }),
  p('p04', 'Sneha Pillai', IST, 'Thiruvananthapuram, India', 'technical', 'tech-a'),
  p('p05', 'Karthik Subramanian', IST, 'Chennai, India', 'technical', 'tech-a'),
  p('p06', 'Neha Agarwal', IST, 'Indore, India', 'technical', 'tech-a'),
  p('p07', 'Venkata Satya Narayana Lakshmi Prasad Chowdary', IST, 'Vijayawada, India', 'technical', 'tech-a', 'longName'),
  p('p08', 'Siddharth Chatterjee', IST, 'Kolkata, India', 'technical', 'tech-a'),
  // Technical B, Tuesday 19:00 IST
  p('p09', 'Pooja Reddy', IST, 'Hyderabad, India', 'technical', 'tech-b'),
  p('p10', 'Tanvi Joshi', IST, 'Pune, India', 'technical', 'tech-b'),
  p('p11', 'Mohammed Faizan Qureshi', IST, 'Bhopal, India', 'technical', 'tech-b'),
  p('p12', 'Divya Krishnamurthy', IST, 'Mysuru, India', 'technical', 'tech-b'),
  p('p13', 'Aniket Deshpande', IST, 'Nagpur, India', 'technical', 'tech-b'),
  p('p14', 'Lalremruati', IST, 'Aizawl, India', 'technical', 'tech-b', 'singleName'),
  p('p15', 'Daniel Okafor', NYC, 'New York, United States', 'technical', 'tech-b', 'switchGroup', {
    plan: [
      [8, 'Asks to switch for good from Technical B (08:30 his time) to Technical D (10:00 his time), which has a free seat'],
      [8, 'Switch is Effective at once (with space, Automatic); calendar and Slack follow'],
      [13, 'Attends Technical D week 2 as a member'],
    ],
    final: 'Certified',
  }),
  // Technical C, Thursday 19:00 IST
  p('p16', 'Riya Mukherjee', IST, 'Durgapur, India', 'technical', 'tech-c'),
  p('p17', 'Nikhil Bhattacharya', IST, 'Guwahati, India', 'technical', 'tech-c'),
  p('p18', 'Kavya Hegde', IST, 'Mangaluru, India', 'technical', 'tech-c', 'switchWeek', {
    plan: [
      [12, 'Books a one-week switch for week 3 into Technical A (Monday), a seat for visitors even though A is full'],
      [15, 'Attends Technical A week 3 as a visitor and sends its feedback form; her own Technical C week 3 is not counted'],
      [19, 'Request Done when her own Technical C week 3 has passed; back in Technical C from week 4'],
    ],
    final: 'Certified',
  }),
  p('p19', 'Arnav Saxena', IST, 'Noida, India', 'technical', 'tech-c', 'atRisk', {
    plan: [
      [11, 'Misses Technical C week 2: missed email'],
      [12, 'The miss is final after the window and check-in: AtRisk (maxMissed 1, one more miss is out of reach); at risk email'],
      [19, 'Attends every session from week 3; stays AtRisk'],
      [39, 'Eligible with 5 of 6; Course reflection opens'],
      [40, 'Sends the reflection; certificate issued'],
    ],
    final: 'Certified',
  }),
  p('p20', 'Prateek Jain', IST, 'Ahmedabad, India', 'technical', 'tech-c', 'removed', {
    plan: [
      [11, 'Misses Technical C week 2: AtRisk once final'],
      [19, 'Misses Technical C week 3 (moved to Friday): OutOfReach once final'],
      [20, 'Removal waits for the team (Ask me first): RemovalPending in Needs you'],
      [21, 'Aditya approves; Removed with the 10 second Undo; removal email; calendar and Slack removed'],
    ],
    final: 'Removed',
  }),
  p('p21', 'Fatima Siddiqui', IST, 'Hyderabad, India', 'technical', 'tech-c', 'switchTrack', {
    plan: [
      [10, 'Asks to change track from Technical to Governance (Governance E has the seat Gaurav left)'],
      [11, 'Meera approves; Effective; leaves Technical C and joins Governance E'],
      [17, 'Attends Governance E week 3; weeks 1 and 2 in Technical C still count'],
    ],
    final: 'Certified',
  }),
  p('p22', 'Wei Ling Tan', SIN, 'Singapore', 'technical', 'tech-c', 'visitor', {
    plan: [
      [26, 'The team books her as a visitor in Technical A week 5 (21:30 her time) for that week only'],
      [29, 'Sends Technical A feedback as a visitor: marked attended elsewhere'],
      [32, 'Tries to send her own Technical C week 5 form: refused, she was away that week'],
    ],
    final: 'Certified',
  }),
  // Technical D, Saturday 15:00 London
  p('p23', 'Chloé Dubois-Martin', LON, 'London, United Kingdom', 'technical', 'tech-d', 'accents'),
  p('p24', 'Oliver Bennett', LON, 'Manchester, United Kingdom', 'technical', 'tech-d', 'decline', {
    plan: [[2, 'Taps Decline my place and confirms; his seat goes to the waitlist']],
    final: 'Withdrew',
  }),
  p('p25', 'Siobhán Ní Bhriain', LON, 'London, United Kingdom', 'technical', 'tech-d', 'onTheCall', {
    plan: [
      [27, 'Attends Technical D week 4 but sends no form; marked Missed'],
      [27, 'Taps "I was on the call" inside the claim window'],
      [28, 'Arjun confirms; the mark becomes Attended; she stays OnTrack'],
    ],
    final: 'Certified',
  }),
  p('p26', 'Priyanka Patel-Hughes', LON, 'Leicester, United Kingdom', 'technical', 'tech-d'),
  p('p27', 'José Luis Martínez', NYC, 'New York, United States', 'technical', 'tech-d', 'accents'),
  p('p28', 'Zoë Kowalczyk', NYC, 'Brooklyn, United States', 'technical', 'tech-d', 'accents'),
  p('p29', 'Otieno Odhiambo', NBO, 'Nairobi, Kenya', 'technical', 'tech-d'),
  // Governance E, Wednesday 19:30 IST
  p('p30', 'Harpreet Kaur Sandhu', IST, 'Amritsar, India', 'governance', 'gov-e'),
  p('p31', 'Shreya Ghosh', IST, 'Kolkata, India', 'governance', 'gov-e'),
  p('p32', 'Gaurav Malhotra', IST, 'Gurugram, India', 'governance', 'gov-e', 'leave', {
    plan: [
      [3, 'Attends Governance E week 1'],
      [9, 'Taps Leave the course in week 2 and confirms; 10 second Undo; no waitlist offer after week 1'],
    ],
    final: 'Withdrew',
  }),
  p('p33', 'Abhishek Yadav', IST, 'Patna, India', 'governance', 'gov-e'),
  p('p34', 'Meghna Rajagopalan', IST, 'Coimbatore, India', 'governance', 'gov-e'),
  p('p35', 'Devansh Choudhary', IST, 'Chandigarh, India', 'governance', 'gov-e'),
  p('p36', 'Lakshmi Narasimhan Iyengar', IST, 'Srirangam, India', 'governance', 'gov-e'),
  // Governance F, Sunday 17:00 Dubai
  p('p37', 'Omar Al-Farsi', DXB, 'Dubai, United Arab Emirates', 'governance', 'gov-f'),
  p('p38', 'Aisha Rahman Khan', DXB, 'Sharjah, United Arab Emirates', 'governance', 'gov-f'),
  p('p39', 'Nandini Varghese', DXB, 'Abu Dhabi, United Arab Emirates', 'governance', 'gov-f'),
  p('p40', 'Zoya Ansari', IST, 'Aligarh, India', 'governance', 'gov-f'),
  p('p41', 'Ira Kapoor', IST, 'Mumbai, India', 'governance', 'gov-f', 'correction', {
    plan: [
      [14, 'Sends the Governance F week 2 form offline; it reaches the server late and the mark is Missed'],
      [15, 'Sana corrects the mark to Attended with a reason; correction email; back to OnTrack'],
    ],
    final: 'Certified',
  }),
  p('p42', 'Amani Njeri Mwangi', NBO, 'Nairobi, Kenya', 'governance', 'gov-f'),
  p('p43', 'Lakshana Raman', SIN, 'Singapore', 'governance', 'gov-f'),
  // Not in a group on day 0
  p('p44', 'Muhammad Haziq bin Rahman', SIN, 'Singapore', 'technical', null, 'notPlaced', {
    plan: [
      [0, 'Free hours are only 1 hour blocks (too short for a session): Not placed email with Technical B, C and D to choose from'],
      [2, 'Picks Technical C on the choice page; Placed'],
      [4, 'Attends Technical C week 1'],
    ],
    final: 'Certified',
  }),
  p('p45', 'Wanjiru Kamau', NBO, 'Nairobi, Kenya', 'technical', null, 'lateJoiner', {
    plan: [
      [3, 'Her decision was held for a reference check; the team accepts her in week 1'],
      [3, 'Confirms with free hours; placed in Technical B (16:30 her time) as a late joiner'],
      [9, 'First session is Technical B week 2; week 1 counts as not held for her'],
    ],
    final: 'Certified',
  }),
  p('p46', 'Tenzin Dolma', IST, 'Dharamshala, India', 'technical', null, 'waitlistAccept', {
    waitlist: 1,
    plan: [
      [1, 'First on the Technical waitlist: offered the seat Rahul Verma declined'],
      [2, 'Accepts by confirming free hours; placed in Technical A'],
      [8, 'First session is Technical A week 2; week 1 counts as not held for her'],
    ],
    final: 'Certified',
  }),
  p('p47', 'Brian Kiprotich', NBO, 'Eldoret, Kenya', 'technical', null, 'waitlistExpire', {
    waitlist: 2,
    plan: [
      [2, 'Second on the waitlist: offered the seat Oliver Bennett declined; deadline shown in Nairobi time'],
      [3, 'Gets the two offer reminders'],
      [4, 'Does not reply: the offer expires and passes to the next person'],
    ],
    final: 'none',
  }),
  p('p48', 'Emily Zhang', NYC, 'New York, United States', 'technical', null, 'waitlistDecline', {
    waitlist: 3,
    plan: [
      [4, 'Third on the waitlist: offered the seat Brian Kiprotich let expire; deadline in New York time'],
      [5, 'Declines the offer; the waitlist has nobody left and the seat stays empty'],
    ],
    final: 'none',
  }),
]);

// The test password for the Auth emulator only (project demo-aisin). Never a real account.
export const CAST_PASSWORD = 'cast-emulator-only-1';
