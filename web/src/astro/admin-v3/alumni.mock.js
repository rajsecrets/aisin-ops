// Sample alumni for the new Admin's Follow alumni at ?mock=1 (fictional people, nothing written anywhere). The
// mockup's own sample (mockups/alumni/alumni.src.html): Cohort 1 ended 12 Oct 2025, "today" is 14 May 2026, so the
// 6 month check went out and the 12 month check has not. Every key is the shape alumni.view.js reads (the plan:
// docs/build/ADMIN-V3-ALUMNI-PLAN.md): { cohort, today, months, known, people: [{ id, name, answers: { <month>: { text, on } } }] }.
export const SAMPLE = {
  cohort: { id: 'mock-cohort-1', name: 'Cohort 1', ended: '2025-10-12' },
  today: '2026-05-14',
  months: [6, 12],
  known: true,
  people: [
    { id: 'mock-01', name: 'Aarav Mehta', answers: { 6: { text: 'Research engineer at a safety lab', on: '2026-04-14' } } },
    { id: 'mock-02', name: 'Ananya Iyer', answers: { 6: { text: 'MSc, started in September', on: '2026-04-13' } } },
    { id: 'mock-03', name: 'Arjun Nair', answers: { 6: { text: 'Policy analyst at a think tank', on: '2026-04-16' } } },
    { id: 'mock-04', name: 'Diya Kapoor', answers: { 6: { text: 'PhD in machine learning', on: '2026-04-13' } } },
    { id: 'mock-05', name: 'Farhan Ali', answers: { 6: { text: 'Software engineer, now working on evals', on: '2026-04-18' } } },
    { id: 'mock-06', name: 'Gauri Deshpande', answers: { 6: { text: 'AI governance adviser at a ministry', on: '2026-04-20' } } },
    { id: 'mock-07', name: 'Harsh Vora', answers: {} },
    { id: 'mock-08', name: 'Ishita Sen', answers: { 6: { text: 'Started an AI safety group at her college', on: '2026-04-15' } } },
    { id: 'mock-09', name: 'Jai Malhotra', answers: { 6: { text: 'Data scientist at a bank', on: '2026-04-22' } } },
    { id: 'mock-10', name: 'Kavita Rao', answers: { 6: { text: 'Research fellow in interpretability', on: '2026-04-17' } } },
    { id: 'mock-11', name: 'Lakshmi Pillai', answers: { 6: { text: 'Teaching assistant in machine learning', on: '2026-04-25' } } },
    { id: 'mock-12', name: 'Manav Shah', answers: { 6: { text: 'Founder, building an audit tool', on: '2026-04-14' } } },
    { id: 'mock-13', name: 'Neha Bhatt', answers: {} },
    { id: 'mock-14', name: 'Omkar Kulkarni', answers: { 6: { text: 'Cloud engineer, moving to safety work', on: '2026-04-19' } } },
    { id: 'mock-15', name: 'Priya Menon', answers: { 6: { text: 'Masters in public policy', on: '2026-04-13' } } },
    { id: 'mock-16', name: 'Rishi Banerjee', answers: { 6: { text: 'Writing a safety grant proposal', on: '2026-04-23' } } },
    { id: 'mock-17', name: 'Rohan Das', answers: { 6: { text: 'Running reading groups in Kolkata', on: '2026-04-21' } } },
    { id: 'mock-18', name: 'Sana Qureshi', answers: { 6: { text: 'Technical writer on AI risk', on: '2026-04-16' } } },
    { id: 'mock-19', name: 'Tanvi Joshi', answers: { 6: { text: 'Looking for safety roles', on: '2026-04-28' } } },
    { id: 'mock-20', name: 'Uday Reddy', answers: {} },
    { id: 'mock-21', name: 'Vikram Singh', answers: { 6: { text: 'Researcher at a government lab', on: '2026-05-02' } } },
    { id: 'mock-22', name: 'Waseem Khan', answers: { 6: { text: 'PhD, starts in January', on: '2026-04-24' } } },
    { id: 'mock-23', name: 'Yash Agarwal', answers: { 6: { text: 'Product manager on trust and safety', on: '2026-04-30' } } },
    { id: 'mock-24', name: 'Zoya Hussain', answers: { 6: { text: 'Intern at a safety lab', on: '2026-04-17' } } },
  ],
};

// the source the page asks, in review mode: the sample above, with a short wait so the loading line is real
// (state: 'loading' never answers, 'empty' has no cohort, 'error' fails). Reminders are kept in memory only: nothing is sent.
export function mockSource({ state = null, wait = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  const reminded = new Map(); // month -> Set of ids
  return {
    mock: true,
    canRemind: true,
    async load() {
      if (state === 'loading') return new Promise(() => {});
      await wait(150);
      if (state === 'error') throw Object.assign(new Error('unavailable'), { code: 'unavailable' });
      if (state === 'empty') return { cohort: null, today: SAMPLE.today, months: [...SAMPLE.months], known: true, people: [] };
      return structuredClone(SAMPLE);
    },
    async remind(month, ids) {
      const set = reminded.get(month) || new Set();
      for (const id of ids) set.add(id);
      reminded.set(month, set);
    },
    async unremind(month, ids) {
      const set = reminded.get(month);
      if (!set) return;
      for (const id of ids) set.delete(id);
    },
    reminded: (month) => [...(reminded.get(month) || [])],
  };
}
