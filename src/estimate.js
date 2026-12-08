'use strict';
// Estimate what a new prompt will cost by finding similar jobs in your own history.
// A "job" is a descriptive prompt plus the short follow-ups after it in the same
// session ("yes, go", "B", "try again"), because those follow-ups only make sense
// as part of the job they continue.

const SHORT = 40; // characters: shorter prompts count as follow-ups

const STOP = new Set([
  // English
  'the', 'and', 'for', 'that', 'this', 'with', 'you', 'your', 'are', 'can', 'have', 'from', 'what',
  'how', 'please', 'make', 'need', 'want', 'just', 'also', 'into', 'then', 'there', 'about', 'will',
  // Ukrainian / Russian
  'мені', 'мене', 'тобі', 'тебе', 'потріб', 'потрібно', 'треба', 'можна', 'можеш', 'будь', 'ласка', 'також',
  'який', 'яка', 'яке', 'які', 'щоб', 'якщо', 'коли', 'тому', 'цього', 'цей', 'цю', 'ця', 'це',
  'все', 'всі', 'вже', 'ще', 'так', 'але', 'або', 'для', 'про', 'там', 'тут', 'його', 'нього',
  'давай', 'зроби', 'робимо', 'зараз', 'дуже', 'просто', 'тепер', 'тоді', 'щось', 'буде', 'було',
]);

function wordTokens(text) {
  const words = String(text).toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];
  const out = [];
  for (const w of words) {
    if (w.length < 3 || STOP.has(w)) continue;
    // Crude stemming that works for English and for inflected Slavic words.
    const stem = w.length > 6 ? w.slice(0, 6) : w;
    if (!STOP.has(stem)) out.push(stem);
  }
  return out;
}

// Letter 4-grams inside words: "картинкою" and "картинку" share "карт", "арти", "ртин"...
function gramTokens(text) {
  const words = String(text).toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];
  const out = [];
  for (const w of words) {
    if (w.length < 3 || STOP.has(w)) continue;
    const p = '_' + w + '_';
    for (let i = 0; i + 4 <= p.length; i++) out.push(p.slice(i, i + 4));
  }
  return out;
}

function buildJobs(tasks) {
  const human = tasks.filter((t) => t.kind === 'human').sort((a, b) => a.start - b.start);
  const bySession = new Map();
  for (const t of human) {
    if (!bySession.has(t.sessionId)) bySession.set(t.sessionId, []);
    bySession.get(t.sessionId).push(t);
  }
  const jobs = [];
  for (const list of bySession.values()) {
    let job = null;
    for (const t of list) {
      if (t.prompt.length >= SHORT || !job) {
        job = { prompt: t.prompt, start: t.start, end: t.end, cost: 0, calls: 0, prompts: 0, firstCost: t.cost };
        jobs.push(job);
      }
      job.cost += t.cost;
      job.calls += t.calls;
      job.prompts += 1;
      job.end = Math.max(job.end, t.end);
    }
  }
  return jobs.filter((j) => j.prompt.length >= SHORT && j.calls > 0);
}

function vectorize(docs, tokens) {
  const df = new Map();
  const tfs = docs.map((d) => {
    const tf = new Map();
    for (const w of tokens(d)) tf.set(w, (tf.get(w) || 0) + 1);
    for (const w of tf.keys()) df.set(w, (df.get(w) || 0) + 1);
    return tf;
  });
  const n = docs.length;
  const idf = (w) => Math.log((n + 1) / ((df.get(w) || 0) + 1)) + 1;
  const vec = (tf) => {
    const v = new Map();
    let norm = 0;
    for (const [w, f] of tf) { const x = (1 + Math.log(f)) * idf(w); v.set(w, x); norm += x * x; }
    return { v, norm: Math.sqrt(norm) || 1 };
  };
  return { vectors: tfs.map(vec), embed: (text) => {
    const tf = new Map();
    for (const w of tokens(text)) tf.set(w, (tf.get(w) || 0) + 1);
    return vec(tf);
  } };
}

function cosine(a, b) {
  let dot = 0;
  const [small, big] = a.v.size < b.v.size ? [a, b] : [b, a];
  for (const [w, x] of small.v) { const y = big.v.get(w); if (y) dot += x * y; }
  return dot / (a.norm * b.norm);
}

function quantile(sorted, q) {
  if (!sorted.length) return 0;
  const i = (sorted.length - 1) * q;
  const lo = Math.floor(i), hi = Math.ceil(i);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (i - lo);
}

function estimate(query, tasks, opts = {}) {
  return estimateJobs(query, buildJobs(tasks), opts);
}

function estimateJobs(query, jobs, { top = 5, minScore = 0.12, tokenizer = wordTokens } = {}) {
  const all = jobs.map((j) => j.cost).sort((a, b) => a - b);
  const baseline = { jobs: jobs.length, median: quantile(all, 0.5), p80: quantile(all, 0.8) };
  if (!jobs.length || !tokenizer(query).length) return { matches: [], baseline, range: null };

  const { vectors, embed } = vectorize(jobs.map((j) => j.prompt), tokenizer);
  const q = embed(query);
  const matches = jobs
    .map((j, i) => ({ ...j, score: cosine(q, vectors[i]) }))
    .filter((m) => m.score >= minScore)
    .sort((a, b) => b.score - a.score)
    .slice(0, top);
  if (!matches.length) return { matches, baseline, range: null };

  const costs = matches.map((m) => m.cost).sort((a, b) => a - b);
  // Tested by leaving each past job out and estimating it from the rest (141 jobs):
  // the median of the matches missed by about 2x in a typical case, and costs of
  // similar jobs spread too widely for a tight range to be honest. So we report the
  // median as the estimate and the matches' min-max as what similar jobs cost.
  const range = {
    low: costs[0],
    mid: quantile(costs, 0.5),
    high: costs[costs.length - 1],
    confidence: matches.length >= 3 && matches[0].score >= 0.3 ? 'ok' : 'low',
  };
  return { matches, baseline, range };
}

module.exports = { estimate, estimateJobs, buildJobs, wordTokens, gramTokens };
