'use strict';
// Reads Claude Code's local transcripts (~/.claude/projects/<project>/<session>.jsonl)
// and groups every API call under the prompt that started it.
const fs = require('fs');
const path = require('path');
const os = require('os');
const { costOf, baseModel } = require('./price');

function claudeDir() {
  return process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
}

function listSessionFiles(root, sinceMs) {
  const projects = path.join(root, 'projects');
  const out = [];
  if (!fs.existsSync(projects)) return out;
  for (const d of fs.readdirSync(projects, { withFileTypes: true })) {
    if (!d.isDirectory()) continue;
    const dir = path.join(projects, d.name);
    let names;
    try { names = fs.readdirSync(dir); } catch { continue; }
    for (const name of names) {
      if (!name.endsWith('.jsonl')) continue;
      const file = path.join(dir, name);
      const id = name.slice(0, -6);
      const subDir = path.join(dir, id, 'subagents');
      let mtime = 0;
      try { mtime = fs.statSync(file).mtimeMs; } catch { continue; }
      if (fs.existsSync(subDir)) {
        for (const s of safeList(subDir)) {
          try { mtime = Math.max(mtime, fs.statSync(path.join(subDir, s)).mtimeMs); } catch {}
        }
      }
      if (mtime < sinceMs) continue;
      out.push({ project: d.name, file, id, subDir, mtime });
    }
  }
  return out;
}

function safeList(dir) {
  try { return fs.readdirSync(dir).filter((n) => n.endsWith('.jsonl')); } catch { return []; }
}

const WANTED = ['"type":"user"', '"type":"assistant"', '"type":"cost-state"', '"type":"custom-title"'];

function readRecords(file) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch { return []; }
  const out = [];
  for (const line of text.split('\n')) {
    if (!line || !WANTED.some((w) => line.includes(w))) continue;
    try { out.push(JSON.parse(line)); } catch {}
  }
  return out;
}

// A user record that starts a new task, or null for tool results and injected context.
function promptOf(rec) {
  if (rec.type !== 'user' || rec.isSidechain || rec.isMeta) return null;
  const c = rec.message && rec.message.content;
  let text = null;
  if (typeof c === 'string') text = c;
  else if (Array.isArray(c)) {
    if (c.some((b) => b && b.type === 'tool_result')) return null;
    const t = c.find((b) => b && b.type === 'text');
    if (t) text = t.text;
  }
  if (text == null) return null;
  if (rec.isCompactSummary) return { text: '(continued after context compaction)', kind: 'auto', uuid: rec.uuid };
  const origin = rec.turnOrigin || (rec.origin && rec.origin.kind);
  let kind;
  if (origin) kind = origin === 'human' ? 'human' : 'auto';
  else kind = /^\s*</.test(text) ? 'auto' : 'human';
  return { text: text.trim(), kind, uuid: rec.uuid };
}

// Streaming writes one response as several records with the same message id.
function addCall(calls, rec) {
  const m = rec.message;
  if (!m || !m.usage || !m.model || m.model === '<synthetic>') return;
  const key = m.id || rec.requestId || rec.uuid;
  const prev = calls.get(key);
  if (!prev) {
    calls.set(key, { ts: Date.parse(rec.timestamp) || 0, model: m.model, usage: { ...m.usage }, sidechain: !!rec.isSidechain });
    return;
  }
  for (const k of ['input_tokens', 'output_tokens', 'cache_read_input_tokens', 'cache_creation_input_tokens']) {
    prev.usage[k] = Math.max(prev.usage[k] || 0, m.usage[k] || 0);
  }
  if (m.usage.cache_creation) prev.usage.cache_creation = m.usage.cache_creation;
}

function newTask(session, rec, p) {
  return {
    sessionId: session.id,
    project: session.project,
    cwd: rec.cwd || null,
    start: Date.parse(rec.timestamp) || 0,
    end: Date.parse(rec.timestamp) || 0,
    prompt: p.text,
    kind: p.kind,
    uuid: p.uuid,
    calls: new Map(),
    subagentFiles: 0,
  };
}

// seen: call ids already counted in another transcript. Claude Code copies history
// into a new file when a session is resumed, forked or rewound.
function summarize(task, seen) {
  const t = {
    sessionId: task.sessionId, project: task.project, cwd: task.cwd,
    start: task.start, end: task.end, prompt: task.prompt, kind: task.kind,
    calls: 0, subagentCalls: 0, subagents: task.subagentFiles,
    tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    peakContext: 0, cost: 0, unpriced: 0, byModel: {},
  };
  for (const [key, c] of task.calls) {
    if (seen) { if (seen.has(key)) continue; seen.add(key); }
    const u = c.usage;
    t.calls++;
    if (c.sidechain) t.subagentCalls++;
    t.end = Math.max(t.end, c.ts);
    t.tokens.input += u.input_tokens || 0;
    t.tokens.output += u.output_tokens || 0;
    t.tokens.cacheRead += u.cache_read_input_tokens || 0;
    t.tokens.cacheWrite += u.cache_creation_input_tokens || 0;
    if (!c.sidechain) {
      t.peakContext = Math.max(t.peakContext, (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0));
    }
    const usd = costOf(c.model, u, u.speed);
    const m = baseModel(c.model);
    if (usd == null) { t.unpriced++; continue; }
    t.cost += usd;
    t.byModel[m] = (t.byModel[m] || 0) + usd;
  }
  return t;
}

function parseSession(session, seen = new Set()) {
  const recs = readRecords(session.file);
  const tasks = [];
  let cur = null;
  let official = null;
  let title = null;
  const orphan = { calls: new Map() };
  for (const rec of recs) {
    if (rec.type === 'cost-state') { official = rec; continue; }
    if (rec.type === 'custom-title') { title = rec.customTitle || rec.title || title; continue; }
    const p = promptOf(rec);
    if (p) { cur = newTask(session, rec, p); tasks.push(cur); continue; }
    if (rec.type === 'assistant') addCall(cur ? cur.calls : orphan.calls, rec);
  }
  // Subagent transcripts belong to the task that was running when they started.
  for (const name of safeList(session.subDir)) {
    const sub = readRecords(path.join(session.subDir, name)).filter((r) => r.type === 'assistant');
    if (!sub.length) continue;
    const first = Math.min(...sub.map((r) => Date.parse(r.timestamp) || Infinity));
    let owner = null;
    for (const t of tasks) if (t.start <= first) owner = t;
    if (!owner) continue;
    owner.subagentFiles++;
    for (const r of sub) addCall(owner.calls, { ...r, isSidechain: true });
  }
  return {
    id: session.id,
    project: session.project,
    title,
    tasks: tasks.map((t) => ({ ...summarize(t, seen), uuid: t.uuid })),
    official: official ? { cost: official.totalCostUSD, byModel: official.modelUsage || {} } : null,
  };
}

function loadTasks({ sinceMs = 0, root = claudeDir() } = {}) {
  const seen = new Set();
  const files = listSessionFiles(root, sinceMs).sort((a, b) => a.mtime - b.mtime);
  const sessions = files.map((f) => parseSession(f, seen));
  const tasks = [];
  const prompts = new Set();
  for (const s of sessions) {
    for (const t of s.tasks) {
      if (t.start < sinceMs) continue;
      if (t.uuid && prompts.has(t.uuid)) continue;
      if (t.uuid) prompts.add(t.uuid);
      if (!t.calls) continue;
      tasks.push({ ...t, title: s.title });
    }
  }
  return { sessions, tasks };
}

module.exports = { claudeDir, loadTasks, parseSession, listSessionFiles, promptOf };
