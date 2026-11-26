// The faces of the sample people (?mock=1, review mode only): a woman's name gets a woman's face from the cast, a man's
// name a man's (faces-match-names). The cast is mockups/avatars-cast/CAST.json: each key is the name the face was picked
// for, each value the seed that draws that face. Before this file a sample face came from the person's id, so Nandini
// and Fatima were drawn as men and Farhan as a woman on Class now (audit 25 Nov, U68), and Meera Shah as a man on the
// Meet booking page (U78).
//
//   castSeed(name)              the cast seed for a sample name: the cast's own face, else one of the same kind
//   registerSampleSeeds(pairs)  [[uid, name], ...]: ui/face.js draws these sample ids with the cast seed (sample only)
// Nothing here is read on the live site: ui/face.js uses a seed only in review mode, and only sample code registers.

export const CAST = Object.freeze({ Ananya: 'Ananya', Meera: 'Harsh', Isha: 'Isha', Priya: 'Kabir', Tara: 'Nikhil', Sneha: 'Sneha', Nisha: 'Aditya', Lina: 'Priya', Zoya: 'Zoya', Dev: 'Dev', Karan: 'Karan', Kabir: 'Lina', Om: 'Om', Mohit: 'Mohit', Nikhil: 'Nisha', Harsh: 'Meera', Rahul: 'Rahul', Yash: 'Yash', Arjun: 'Arjun', Waqar: 'Waqar', Aditya: 'Tara', Maithili: 'Maithili' });
/** the cast's faces by kind: the seeds of the women's names and of the men's names in CAST */
export const SEEDS_W = Object.freeze(['Ananya', 'Harsh', 'Isha', 'Kabir', 'Nikhil', 'Sneha', 'Aditya', 'Priya', 'Zoya', 'Maithili']);
export const SEEDS_M = Object.freeze(['Dev', 'Karan', 'Lina', 'Om', 'Mohit', 'Nisha', 'Meera', 'Rahul', 'Yash', 'Arjun', 'Waqar', 'Tara']);
/** every first name a sample uses that the cast has no face of its own for */
export const WOMEN = Object.freeze(new Set(['Aditi', 'Aisha', 'Anika', 'Anjali', 'Anya', 'Avni', 'Bhavna', 'Diya', 'Divya', 'Esha', 'Farah', 'Fatima', 'Gauri', 'Hira', 'Ira', 'Ishita', 'Jaya', 'Kavya', 'Kiara', 'Lakshmi', 'Leela', 'Meghna', 'Mira', 'Nandini', 'Neha', 'Pooja', 'Rishika', 'Ritika', 'Riya', 'Ruhi', 'Saanvi', 'Sana', 'Sara', 'Shreya', 'Tanvi', 'Uma', 'Zara', 'Meher', 'Amara', 'Sofia', 'Anaya', 'Nadia', 'Chloe', 'Ines', 'Keiko', 'Aarohi', 'Suhani', 'Selin', 'Yamini', 'Vani', 'Yara', 'Rachna', 'Alisha', 'Maya', 'Manya', 'Noor'])); // the applicants of the review sample too (Applications on a phone, 26 Nov 2026)
export const MEN = Object.freeze(new Set(['Aarav', 'Chetan', 'Dhruv', 'Farhan', 'Gaurav', 'Hamza', 'Imran', 'Ishaan', 'Kiran', 'Kunal', 'Madhav', 'Manav', 'Neel', 'Omar', 'Pranav', 'Qadir', 'Rajat', 'Reyansh', 'Rohan', 'Rohit', 'Sahil', 'Siddharth', 'Sid', 'Tariq', 'Uday', 'Vihaan', 'Vikram', 'Vivek', 'Wasim', 'Xavier', 'Tomas', 'Kenji', 'Varun', 'Felix', 'Mateo', 'Hiro', 'Daniel', 'Theo', 'Abel', 'Lukas', 'Akash', 'Jonah', 'Samar', 'Rafael', 'Arnav', 'Mihir', 'Anil']));

const first = (name) => String(name || '').trim().split(/\s+/)[0];
const hash = (s) => [...String(s)].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);

/** 'w', 'm' or '' (a name the cast does not know: add it to WOMEN or MEN) */
export function kindOf(name) {
  const f = first(name);
  if (CAST[f]) return SEEDS_W.includes(CAST[f]) ? 'w' : 'm';
  return WOMEN.has(f) ? 'w' : MEN.has(f) ? 'm' : '';
}

/** The cast seed for a sample name: the cast's own face, else a face of the same kind picked from the full name; '' when unknown. */
export function castSeed(name) {
  const f = first(name);
  if (CAST[f]) return CAST[f];
  const pool = WOMEN.has(f) ? SEEDS_W : MEN.has(f) ? SEEDS_M : null;
  return pool ? pool[hash(name) % pool.length] : '';
}

/** Sample ids drawn with their name's cast seed (ui/face.js reads this map in review mode only). */
export function registerSampleSeeds(pairs) {
  const g = globalThis;
  const map = g.__aisinSampleSeeds instanceof Map ? g.__aisinSampleSeeds : (g.__aisinSampleSeeds = new Map());
  for (const [uid, name] of pairs || []) {
    const seed = castSeed(name);
    if (uid && seed) map.set(String(uid), seed);
  }
  return map;
}
