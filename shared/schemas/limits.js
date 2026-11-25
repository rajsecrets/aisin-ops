// The single source of every number the forms and the rules share: character limits, list sizes, required answers,
// enums and patterns. Pure data, no Zod, no imports, so any reader can load it: the Zod schemas beside it, the Cloud
// Functions (a copy in firebase/functions/shared/, tools/bundle-shared.mjs) and the drift tests.
//
// firebase/firestore.rules cannot import this file. test/rules-limits.test.mjs reads the rules and checks every limit
// against this file both ways (a limit on one side and not the other fails), and firebase/test/schemas.rules.test.mjs
// proves on the emulator that Zod and the rules give the same answer at the edges. Change a number here, in the rules
// and in the page that shows the form, then run npm test and npm run test:rules.
//
// Patterns are regular expression sources, written as the rules write them ([.] for a dot), so new RegExp(p) in
// JavaScript and string.matches(p) in the rules mean the same thing.
//
// A field spec: { max, required, kind, words?, ui?, min?, uiMax? }
//   max       the rules' character limit (reqStr, optStr, reqUrl, optUrl)
//   required  true when the rules require it (reqStr, reqUrl); the pages require exactly the same answers (D1, D10)
//   kind      text | url (https, PATTERNS.HTTPS_URL) | tel (PATTERNS.TEL) | bool (optBool) | true (must be true) | hub
//   words     the page's word limit (UI only: the rules count characters)
//   ui        the control the page draws: text, email, url, tel, area, select, tiles, list, multi, check, hidden
//   uiMax     a character cap the page checks that the rules express another way (hub is an enum in the rules)

export const SCHEMA_VERSION = 1;

export const PATTERNS = {
  // submissions (forms.py, hiring.py, firebase-forms.js, firestore.rules emailRe() and urlRe())
  EMAIL: '^[^\\s@,;<>]+@[^\\s@,;<>]+[.][^\\s@,;<>]+$',
  // v2.10 (red team B1): the stored address also has only plain ASCII address characters (rules emailCharsRe()): no
  // comments '(...)', quotes, backslashes, brackets, '%', '!', ':' and nothing invisible or outside ASCII. \x27 is '
  EMAIL_CHARS: '^[A-Za-z0-9._+=?^{|}~#$&*/\\x27@-]+$',
  HTTPS_URL: '^https://\\S+[.]\\S+$',
  TEL: '^[+0-9 ()-]{7,20}$',
  SUBMISSION_ID: '^[A-Za-z0-9]{20}$', // v2.10 (red team B3): a Firestore auto id, never one chosen to sort first
  REF_TAIL: '-[A-Z0-9]{4}$', // after the type's prefix: ADV-4K7Q
  HIRING_OPEN_PAGE: '^/hiring/open([.]html)?$',
  // applications (firebase-apply.js, firestore.rules)
  APPLICATION_ID: '^[A-Za-z0-9_-]{1,200}$',
  ANSWER_ID: '^q([1-9]|[1-5][0-9]|60)$',
  // users (firestore.rules termsOk)
  TERMS_VERSION: '^20[0-9]{2}-[0-9]{2}(-[0-9]{2})?$',
  // page-only patterns (not in the rules). Sign in and sign up use EMAIL (auth.py okEmail); the apply page's nominee
  // email (apply.py okEmail) and the account edit dialog (account.py okE) still use the looser LOOSE_EMAIL (Q30).
  APPLY_LINK: '^(https?://)?([a-z0-9-]+[.])+[a-z]{2,}(/\\S*)?$', // case-insensitive, as apply.py okUrl
  LOOSE_EMAIL: '^[^\\s@]+@[^\\s@]+[.][^\\s@]{2,}$',
  CUSTOM_QUESTION_ID: '^[A-Za-z][A-Za-z0-9_]{0,59}$', // apply.py SAFE_ID: ids that become element ids
  // the reference alphabet (forms.py newRef, instant.js refFor): 30 letters and digits, no I, L, O, U, 0 or 1
  REF_ALPHABET: 'ABCDEFGHJKMNPQRSTVWXYZ23456789',
};

// ---------- submissions/{id}: the public forms ----------

export const SUBMISSION_TYPES = ['advising', 'volunteer', 'project', 'org', 'contact', 'hub-join', 'group-docs', 'uni-group'];
export const PREFIX = {
  advising: 'ADV',
  volunteer: 'VOL',
  project: 'PRJ',
  org: 'ORG',
  contact: 'CON',
  'hub-join': 'HUB',
  'group-docs': 'DOC',
  'uni-group': 'UNI',
};
export const SUBMISSION = {
  keys: ['type', 'status', 'name', 'email', 'answers', 'consents', 'page', 'ref', 'uid', 'createdAt'],
  required: ['type', 'status', 'name', 'email', 'answers', 'consents', 'createdAt'],
  status: 'new',
  consentKeys: ['privacy', 'updates', 'at'],
  name: { min: 1, max: 100 },
  email: { max: 254 },
  page: { max: 200 },
  staffStatuses: ['new', 'in_progress', 'done', 'spam'],
};
// The hubs with a join form (forms.py HUBS, rules joinHubs()). users.hub uses USER.hubs: 'nita' and 'agartala' are one hub.
export const JOIN_HUBS = ['nita', 'delhi'];

// answers per type. Every key the rules allow (hasOnly) is here, and nothing else.
export const ANSWERS = {
  advising: {
    basedIn: { max: 150, required: true, kind: 'text', ui: 'text' },
    linkedin: { max: 300, required: false, kind: 'url', ui: 'url' },
    stage: { max: 100, required: true, kind: 'text', ui: 'tiles' },
    side: { max: 50, required: true, kind: 'text', ui: 'tiles' },
    done: { max: 4000, required: true, kind: 'text', ui: 'area', words: 120 },
    stuck: { max: 4000, required: true, kind: 'text', ui: 'area', words: 150 },
    planLink: { max: 300, required: false, kind: 'url', ui: 'url' },
    heardFrom: { max: 300, required: false, kind: 'text', ui: 'select' },
  },
  project: {
    kind: { max: 100, required: true, kind: 'text', ui: 'tiles' },
    title: { max: 200, required: true, kind: 'text', ui: 'text' },
    question: { max: 4000, required: true, kind: 'text', ui: 'area', words: 120 },
    doneLooksLike: { max: 4000, required: true, kind: 'text', ui: 'area', words: 60 },
    help: { max: 4000, required: false, kind: 'text', ui: 'multi' },
    link: { max: 300, required: false, kind: 'url', ui: 'url' },
    affiliation: { max: 200, required: false, kind: 'text', ui: 'text' },
    role: { max: 100, required: true, kind: 'text', ui: 'tiles' },
    credit: { required: false, kind: 'bool', ui: 'check' },
  },
  org: {
    orgName: { max: 200, required: true, kind: 'text', ui: 'text' },
    kind: { max: 100, required: true, kind: 'text', ui: 'list' },
    city: { max: 150, required: true, kind: 'text', ui: 'text' },
    website: { max: 300, required: true, kind: 'url', ui: 'url' },
    oneLine: { max: 300, required: true, kind: 'text', ui: 'area', words: 25 },
    role: { max: 100, required: true, kind: 'text', ui: 'text' },
    listOk: { required: true, kind: 'true', ui: 'check' },
  },
  contact: {
    role: { max: 100, required: true, kind: 'text', ui: 'text' },
    link: { max: 300, required: false, kind: 'url', ui: 'url' },
    topic: { max: 100, required: true, kind: 'text', ui: 'list' },
    message: { max: 4000, required: true, kind: 'text', ui: 'area', words: 200 },
  },
  'hub-join': {
    hub: { required: true, kind: 'hub', ui: 'hidden', uiMax: 20 },
    affiliation: { max: 200, required: true, kind: 'text', ui: 'text' },
    link: { max: 300, required: false, kind: 'url', ui: 'url' },
    stage: { max: 100, required: true, kind: 'text', ui: 'tiles' },
    looking: { max: 100, required: true, kind: 'text', ui: 'tiles' },
    why: { max: 4000, required: true, kind: 'text', ui: 'area', words: 150 },
    ideas: { max: 4000, required: false, kind: 'text', ui: 'area', words: 150 },
  },
  'group-docs': {
    group: { max: 200, required: true, kind: 'text', ui: 'text' },
    city: { max: 150, required: true, kind: 'text', ui: 'text' },
    docs: { max: 200, required: true, kind: 'text', ui: 'multi' },
  },
  'uni-group': {
    whatsapp: { max: 20, required: true, kind: 'tel', ui: 'tel' },
    university: { max: 200, required: true, kind: 'text', ui: 'text' },
    city: { max: 150, required: true, kind: 'text', ui: 'text' },
    plan: { max: 4000, required: true, kind: 'text', ui: 'area', words: 300 },
    whyYou: { max: 4000, required: true, kind: 'text', ui: 'area', words: 200 },
    heardFrom: { max: 300, required: false, kind: 'text', ui: 'select' },
  },
  // volunteer: required here is what every volunteer form requires; VOLUNTEER below adds the role's own answers
  volunteer: {
    role: { max: 100, required: true, kind: 'text', ui: 'hidden' }, // a radio of VOLUNTEER.roles + openRole on /hiring/open
    hours: { max: 50, required: true, kind: 'text', ui: 'tiles' },
    city: { max: 150, required: true, kind: 'text', ui: 'text' },
    link: { max: 300, required: false, kind: 'url', ui: 'url' }, // required on most pages: VOLUNTEER.linkOptional
    background: { max: 4000, required: true, kind: 'text', ui: 'area', words: 80 },
    courses: { max: 4000, required: false, kind: 'text', ui: 'multi' },
    aiSafety: { max: 4000, required: false, kind: 'text', ui: 'area', words: 120 },
    led: { max: 4000, required: false, kind: 'text', ui: 'area', words: 120 },
    areas: { max: 300, required: false, kind: 'text', ui: 'multi' },
    workLink: { max: 300, required: false, kind: 'url', ui: 'url' },
    tools: { max: 300, required: false, kind: 'text', ui: 'multi' },
    brandWork: { max: 4000, required: false, kind: 'text', ui: 'area', words: 80 },
    formats: { max: 200, required: false, kind: 'text', ui: 'multi' },
  },
};

// Which forms carry the "email me news" box (consents.updates). org and project do not.
export const HAS_UPDATES = ['advising', 'volunteer', 'contact', 'hub-join', 'group-docs', 'uni-group'];

// volunteer (hiring.py ROLES, rules volRoles(), volRoleOk(), volunteerOk())
export const VOLUNTEER = {
  roles: [
    'facilitator-technical-ai-safety',
    'research-mentor-technical-ai-safety',
    'facilitator-ai-governance',
    'research-mentor-ai-governance',
    'graphic-designer',
    'video-editor',
  ],
  openRole: 'not-sure-yet', // only on /hiring/open
  roleRequired: {
    'facilitator-technical-ai-safety': ['courses', 'led'],
    'facilitator-ai-governance': ['courses', 'led'],
    'research-mentor-technical-ai-safety': ['areas', 'workLink'],
    'research-mentor-ai-governance': ['areas', 'workLink'],
    'graphic-designer': ['workLink', 'tools'],
    'video-editor': ['workLink', 'tools', 'formats'],
  },
  linkOptional: ['graphic-designer', 'video-editor'], // the profile link is optional only on these role pages
  hours: ['3 to 5', '5 to 8', 'More than 8'], // page options (the rules check only the length)
};

// ---------- applications/{appId} (firebase-apply.js, rules appShapeOk, answersOk, formOk) ----------

export const APPLICATION = {
  keys: [
    'userId',
    'cohortId',
    'name',
    'email',
    'role_affiliation',
    'careerStage',
    'linkedinUrl',
    'location',
    'applyingAs',
    'trackInterest',
    'trackId',
    'backgroundMatch',
    'whyNow',
    'priorWork',
    'proudOf',
    'referralSource',
    'nomineeName',
    'nomineeEmail',
    'nomineeNameEmail',
    'partnerShareConsent',
    'updatesConsent',
    'ageConfirmed',
    'consentGiven',
    'consentTimestamp',
    'status',
    'submittedAt',
    'reviewedBy',
    'reviewNotes',
    'reviewedAt',
    'answers',
    'formVersion',
  ],
  // optStr limits (none of these is required by the rules; the page requires most of them, see uiMin and the form)
  strings: {
    name: 100,
    email: 254,
    role_affiliation: 200,
    careerStage: 100,
    linkedinUrl: 300,
    location: 150,
    applyingAs: 50,
    trackInterest: 100,
    backgroundMatch: 2000,
    whyNow: 4000,
    priorWork: 4000,
    proudOf: 4000,
    referralSource: 300,
    nomineeName: 100,
    nomineeEmail: 254,
    nomineeNameEmail: 400,
    reviewNotes: 4000,
  },
  bools: ['partnerShareConsent', 'updatesConsent'],
  // what the create rule requires on top of appShapeOk (userId and email must be the caller's own)
  requiredOnCreate: ['userId', 'cohortId', 'email', 'ageConfirmed', 'consentGiven', 'status', 'submittedAt'],
  cohortId: { min: 1, max: 100 },
  formVersion: { min: 1 },
  status: 'received',
  uiMin: { name: 2, role_affiliation: 3, location: 3, priorWork: 25, proudOf: 25, whyNow: 35 }, // apply.py CORE, MIN
  defaultSlug: 'participant', // the id's role part when applyingAs is empty (applyingSlug)
  // v2.10 (red team B4): the only values of applyingAs (rules applyingRoles(); '' or absent is the participant default)
  applyingAs: ['', 'Participant', 'Facilitator'],
};

// applications.answers: the rules check only the keys (1,000 expression budget); the values are checked by
// validateAnswers (functions/src/answers.js), which trims anything over these limits.
export const ANSWERS_MAP = {
  maxKeys: 60,
  MAX_TEXT: 8000,
  MAX_ITEMS: 20,
  MAX_ITEM: 200,
  // v2.10 (red team B10): all custom answers of one application together, in characters (a long answer of the form is
  // 4,000 at most, so ten of them). validateAnswers trims past it; the rules cap the count at the form's questions.
  MAX_TOTAL: 40000,
};

// cohorts/{id}.form, the published application form (admin Settings > Form, rules formOk)
export const PUBLISHED_FORM = {
  keys: ['version', 'sections', 'questions', 'publishedAt', 'publishedBy'],
  version: { min: 1 },
  maxSections: 30,
  maxQuestions: 60,
  questionTypes: ['short', 'long', 'single', 'multi', 'select', 'link', 'email', 'checkbox'],
  // the apply page's caps for a question with no maxChars (apply.py inputQ, longQ); maxWords is a soft limit there
  defaultMax: { short: 200, email: 254, link: 300, long: 4000 },
  defaultWords: 150,
};

// ---------- users/{uid} (firebase-auth.js signUp and saveProfile, rules userShapeOk, termsOk) ----------

export const USER = {
  keys: [
    'name',
    'email',
    'interests',
    'city',
    'hub',
    'journeyStep',
    'createdAt',
    'updatedAt',
    'applicationIds',
    'role',
    'termsAcceptedAt',
    'termsVersion',
    'emailOptOut',
    'emailOptOutAt',
    'lastReminderAt',
    'remindersSent',
    'applyStarted',
  ],
  name: { max: 100 },
  email: { max: 254 },
  interests: { max: 4, values: ['technical', 'governance', 'career', 'reading'] },
  city: { min: 2, max: 80 },
  hubs: ['delhi', 'bengaluru', 'agartala'], // or '' (no hub)
  journeyStep: { min: 1, max: 10, onCreate: 1 },
  applicationIds: { max: 50 },
  serverOnly: ['lastReminderAt', 'remindersSent'], // only the reminder function writes these
  frozen: ['role', 'createdAt', 'termsAcceptedAt', 'termsVersion'], // never changed by an update
  // v2.9 the apply page's started marker (firebase-apply.js markStarted, rules applyStartedShapeOk): never any answers
  applyStarted: {
    keys: ['cohort', 'at', 'step', 'updatedAt'],
    cohort: '^[A-Za-z0-9_-]{1,100}$',
    step: { min: 2, max: 7 },
  },
};

// sign up and sign in (auth.py): page-only checks, Firebase Auth enforces its own password policy
export const PASSWORD = {
  min: 12,
  max: 128,
  nameParts: 4, // name or email parts of 4 or more letters may not appear in the password
  // auth.py COMMON: common passwords and keyboard runs
  common: [
    'password',
    'passw0rd',
    'password1',
    'password123',
    '123456789012',
    'qwertyuiop',
    'qwerty123',
    'iloveyou',
    'admin123',
    'welcome123',
    'letmein',
    'monkey',
    'dragon',
    'football',
    'sunshine',
    'princess',
    'abc123',
    'india123',
    'bharat',
    'aisafety',
    'aisafetyindia',
    'safety123',
    'changeme',
    'trustno1',
    '1q2w3e4r',
    'asdfghjkl',
    'zxcvbnm',
    'superman',
    'batman',
    'starwars',
    'whatever',
    'qazwsx',
    '11111111',
    '00000000',
    '12345678',
    '123456789',
    '1234567890',
  ],
};
