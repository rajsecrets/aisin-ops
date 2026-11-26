// Sample faces that fit the names (owner rule: a sample face must fit the name). ui/face.js takes a person's seed only in
// the sample on a review host, so a live face always comes from the person's id. The cast's seeds
// (mockups/avatars-cast/CAST.json) first, then a woman's face for a woman's name and a man's for a man's.
const CAST = { Ananya: 'Ananya', Meera: 'Harsh', Isha: 'Isha', Priya: 'Kabir', Tara: 'Nikhil', Sneha: 'Sneha', Nisha: 'Aditya', Lina: 'Priya', Zoya: 'Zoya', Dev: 'Dev', Karan: 'Karan', Kabir: 'Lina', Om: 'Om', Mohit: 'Mohit', Nikhil: 'Nisha', Harsh: 'Meera', Rahul: 'Rahul', Yash: 'Yash', Arjun: 'Arjun', Waqar: 'Waqar', Aditya: 'Tara' };
const SEEDS_W = ['Ananya', 'Harsh', 'Isha', 'Kabir', 'Nikhil', 'Sneha', 'Aditya', 'Priya', 'Zoya'];
const SEEDS_M = ['Dev', 'Karan', 'Lina', 'Om', 'Mohit', 'Nisha', 'Meera', 'Rahul', 'Yash', 'Arjun', 'Waqar', 'Tara'];
const WOMEN = new Set(['Fatima', 'Divya', 'Aditi', 'Pooja', 'Bhavna', 'Diya', 'Esha', 'Jaya', 'Lakshmi', 'Nandini', 'Ritika', 'Shreya', 'Zara', 'Tanvi', 'Leela', 'Maithili', 'Rishika', 'Riya', 'Kavya', 'Anjali', 'Neha', 'Sana', 'Aisha', 'Hana', 'Hina', 'Ishita', 'Rhea', 'Ritu', 'Sara']);
const MEN = new Set(['Rohan', 'Siddharth', 'Ishaan', 'Aarav', 'Chetan', 'Gaurav', 'Madhav', 'Pranav', 'Sahil', 'Uday', 'Omar', 'Vikram', 'Rajat', 'Kunal', 'Vivek', 'Aman', 'Farhan', 'Jai', 'Neel', 'Sameer', 'Tom', 'Usman', 'Varun']);
const hash = (s) => [...String(s)].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
/** The sample seed for a name: the cast's own, else a face of the same kind picked from the name; '' when not known. */
export function sampleSeed(name) {
  const first = String(name || '').trim().split(/\s+/)[0];
  if (CAST[first]) return CAST[first];
  const pool = WOMEN.has(first) ? SEEDS_W : MEN.has(first) ? SEEDS_M : null;
  return pool ? pool[hash(name) % pool.length] : '';
}
