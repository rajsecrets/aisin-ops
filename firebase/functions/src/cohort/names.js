// Names in emails (owner answer 4, 3 Nov 2026): every cohort email names the people involved ("Asha joined your group",
// never "A new member"). A name comes from the person's record; when the record has no name, the first part of their
// email address stands in ("asha.verma@example.org" -> "Asha Verma"). Never a generic word: when there is neither,
// the result is '' and the mail builder (src/emails/cohort/data.mjs) refuses to send rather than write "someone".

const clean = (s, max = 60) => (typeof s === 'string' ? s.replace(/\s+/g, ' ').trim().slice(0, max) : '');

export function nameFromEmail(email) {
  const local = clean(email, 120).split('@')[0] || '';
  const words = local.split(/[._+-]+/).filter((w) => /^[A-Za-z]{2,}$/.test(w));
  return words.slice(0, 2).map((w) => w[0].toUpperCase() + w.slice(1).toLowerCase()).join(' ');
}

// the full name of a person: records may carry name, firstName or email, in any mix
export function fullNameOf(...records) {
  for (const r of records) if (clean(r?.name)) return clean(r.name);
  for (const r of records) if (clean(r?.firstName)) return clean(r.firstName);
  for (const r of records) {
    const n = nameFromEmail(r?.email);
    if (n) return n;
  }
  return '';
}

export const firstNameOfRecord = (...records) => fullNameOf(...records).split(' ')[0] || '';
