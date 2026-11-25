// Slides load test, emulator only (demo-aisin-slides, never a real project).
// 500 simulated phones answer a multiple choice slide and a word slide through the Realtime Database emulator's REST
// API, with 50 second-vote attempts and 20 bad writes. A projector listens to the tally by server-sent events and we
// measure the delay from each phone's write to the projector seeing it.
//   node tools/loadtest/slides-500.mjs [runs]      (the database emulator must be running on 127.0.0.1:9000)
const HOST = 'http://127.0.0.1:9000';
const NS = 'demo-aisin-slides-default-rtdb';
const PHONES = 500, DUPES = 50, BAD = 20, SPREAD_MS = Number(process.env.SPREAD_MS || 20000); // SPREAD_MS=2000 for a burst
const stats = { writes: 0, reads: 0, upBytes: 0, downBytes: 0 };

const url = (path, uid, extra = '') => {
  const auth = uid === 'owner' ? '' : `&auth_variable_override=${encodeURIComponent(JSON.stringify(uid === 'presenter' ? { uid: 'presenter', token: { presenter: true } } : { uid, token: {} }))}`;
  return `${HOST}/${path}.json?ns=${NS}${auth}${extra}`;
};
// the emulator applies auth_variable_override only on admin-authenticated requests; the override then sets auth for the rules
const ownerHeaders = { Authorization: 'Bearer owner' };

async function req(method, path, uid, body) {
  const b = body === undefined ? undefined : JSON.stringify(body);
  stats.writes += method === 'GET' ? 0 : 1;
  stats.reads += method === 'GET' ? 1 : 0;
  stats.upBytes += b ? Buffer.byteLength(b) : 0;
  const r = await fetch(url(path, uid), { method, body: b, headers: ownerHeaders });
  const t = await r.text();
  stats.downBytes += Buffer.byteLength(t);
  return { ok: r.ok, status: r.status, text: t };
}

// one answer: the answer, the option tally and the answered count, in one multi-path update (server increments)
const answer = (s, slide, uid, o, w) => {
  const inc = { '.sv': { increment: 1 } };
  const body = { [`a/${slide}/${uid}`]: o === undefined ? { w, at: { '.sv': 'timestamp' } } : { o, at: { '.sv': 'timestamp' } }, [`count/${slide}`]: inc };
  if (o !== undefined) body[`t/${slide}/${o}`] = inc;
  return req('PATCH', `live/${s}`, uid, body);
};

// the projector: a streaming listener on the slide's count, recording each change time
function projector(s, slide) {
  const seen = []; // [timeMs, count]
  const ctl = new AbortController();
  const done = (async () => {
    const r = await fetch(url(`live/${s}/count/${slide}`, 'projector-1'), { headers: { Accept: 'text/event-stream', ...ownerHeaders }, signal: ctl.signal });
    const rd = r.body.getReader(); const dec = new TextDecoder(); let buf = '';
    try {
      for (;;) {
        const { value, done: end } = await rd.read(); if (end) break;
        stats.downBytes += value.length; buf += dec.decode(value, { stream: true });
        let i;
        while ((i = buf.indexOf('\n\n')) >= 0) {
          const ev = buf.slice(0, i); buf = buf.slice(i + 2);
          const data = (ev.match(/^data: (.*)$/m) || [])[1];
          if (!data || data === 'null') continue;
          try { const d = JSON.parse(data); if (typeof d.data === 'number') seen.push([performance.now(), d.data]); } catch {}
        }
      }
    } catch {}
  })();
  return { seen, stop: () => ctl.abort(), done };
}

const pct = (a, p) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))] : NaN; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function runSlide(s, slide, type) {
  await req('PUT', `live/${s}/now`, 'presenter', { slideId: slide, type, open: true, prompt: type === 'choice' ? 'Which risk worries you most?' : 'One word for AI safety' });
  const proj = projector(s, slide);
  await sleep(500);
  const words = ['alignment', 'trust', 'oversight', 'safety', 'interpretability', 'governance', 'robustness', 'evals'];
  const acks = []; // { sent, acked } for accepted answers
  let accepted = 0, dupRejected = 0, badRejected = 0, dupAccepted = 0, badAccepted = 0;
  const t0 = performance.now();
  const jobs = [];
  for (let i = 0; i < PHONES; i++) {
    const uid = `${s}-p${i}`;
    const delay = Math.random() * SPREAD_MS;
    jobs.push((async () => {
      await sleep(delay);
      const o = type === 'choice' ? Math.floor(Math.random() * 4) : undefined;
      const w = type === 'words' ? words[Math.floor(Math.random() * words.length)] : undefined;
      const sent = performance.now();
      const r = await answer(s, slide, uid, o, w);
      if (r.ok) { accepted++; acks.push({ sent, acked: performance.now() }); }
      else console.error('answer refused', uid, r.status, r.text.slice(0, 120));
      if (i < DUPES) { // the same phone tries again a moment later, with another option
        await sleep(200 + Math.random() * 500);
        const r2 = await answer(s, slide, uid, type === 'choice' ? (o + 1) % 4 : undefined, type === 'words' ? 'again' : undefined);
        if (r2.ok) dupAccepted++; else dupRejected++;
      }
    })());
  }
  // 20 bad writes spread over the window
  const bads = [
    (u) => answer(s, slide, u, type === 'choice' ? 7 : undefined, type === 'words' ? 'x'.repeat(2000) : undefined), // out of range or too long
    (u) => req('PATCH', `live/${s}`, u, { [`a/${slide}/${u}`]: { o: 1, at: { '.sv': 'timestamp' }, name: 'extra field' }, [`count/${slide}`]: { '.sv': { increment: 1 } } }),
    (u) => req('PATCH', `live/${s}`, u, { [`t/${slide}/0`]: { '.sv': { increment: 5 } } }), // tally without an answer
    (u) => req('PUT', `live/${s}/a/${slide}/${s}-p1`, u, { o: 0, at: { '.sv': 'timestamp' } }), // writing someone else's answer
    (u) => req('PUT', `live/${s}/now`, u, { slideId: slide, type, open: false }), // a phone closing the slide
  ];
  for (let k = 0; k < BAD; k++) {
    jobs.push((async () => {
      await sleep(Math.random() * SPREAD_MS);
      const r = await bads[k % bads.length](`${s}-bad${k}`);
      if (r.ok) { badAccepted++; console.error('bad write accepted', k % bads.length, r.text.slice(0, 120)); } else badRejected++;
    })());
  }
  await Promise.all(jobs);
  const tEnd = performance.now();
  await sleep(2500);
  proj.stop();
  // read back what is stored (as the owner)
  const stored = JSON.parse((await req('GET', `live/${s}/a/${slide}`, 'owner')).text || '{}');
  const storedN = Object.keys(stored || {}).length;
  const tally = JSON.parse((await req('GET', `live/${s}/t/${slide}`, 'owner')).text || 'null');
  const count = JSON.parse((await req('GET', `live/${s}/count/${slide}`, 'owner')).text || '0');
  const tallySum = tally ? Object.values(tally).reduce((a, b) => a + b, 0) : 0;
  const byOpt = {}; Object.values(stored || {}).forEach((a) => { if (a.o !== undefined) byOpt[a.o] = (byOpt[a.o] || 0) + 1; });
  const tallyMatches = type === 'choice' ? Object.keys(byOpt).every((k) => byOpt[k] === tally[k]) && tallySum === storedN : true;
  // delay: the k-th acknowledged answer is seen when the projector first shows a count of at least k
  acks.sort((a, b) => a.acked - b.acked);
  const delays = acks.map((a, k) => { const hit = proj.seen.find(([, c]) => c >= k + 1); return hit ? hit[0] - a.sent : NaN; }).filter((x) => !Number.isNaN(x));
  const lastSeen = proj.seen.length ? proj.seen[proj.seen.length - 1] : [NaN, 0];
  return { slide, type, accepted, storedN, count, tallySum, tallyMatches, dupRejected, dupAccepted, badRejected, badAccepted,
    projUpdates: proj.seen.length, projFinal: lastSeen[1], finalLagMs: Math.round(lastSeen[0] - Math.max(...acks.map((a) => a.acked))),
    p50: Math.round(pct(delays, 50)), p95: Math.round(pct(delays, 95)), max: Math.round(Math.max(...delays)), windowMs: Math.round(tEnd - t0) };
}

const runs = Number(process.argv[2] || 3);
const all = [];
for (let r = 1; r <= runs; r++) {
  await fetch(`${HOST}/.json?ns=${NS}`, { method: 'DELETE', headers: ownerHeaders });
  Object.assign(stats, { writes: 0, reads: 0, upBytes: 0, downBytes: 0 });
  const s = `run${r}`;
  const mc = await runSlide(s, 'q1', 'choice');
  const wd = await runSlide(s, 'q2', 'words');
  const res = { run: r, mc, wd, stats: { ...stats } };
  all.push(res);
  console.log(JSON.stringify(res));
}
console.log('ALL ' + JSON.stringify(all));
