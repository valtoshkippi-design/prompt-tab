#!/usr/bin/env node
'use strict';
const fs = require('fs');
const path = require('path');
const { loadTasks, parseSession, listSessionFiles, claudeDir } = require('../src/parse');
const { renderTable, renderEstimate, usd, kTokens } = require('../src/render');
const { estimate } = require('../src/estimate');

const HELP = `prompt-tab: what each Claude Code prompt cost you

Usage:
  prompt-tab                 today's prompts, most expensive first
  prompt-tab --days 7        the last 7 days
  prompt-tab --session       only the most recent session
  prompt-tab --watch         live view of the most recent session
  prompt-tab estimate "..."  rough cost of a new prompt, from similar past jobs
  prompt-tab statusline      one-line summary for Claude Code's status line

Options:
  --top N          rows to show (default 15)
  --sort time      oldest first instead of most expensive
  --hide-prompts   show "prompt #1" instead of the prompt text (for screenshots)
  --labels FILE    JSON {"<prompt uuid>": "text to show"}, e.g. translated prompts
                   (uuids come from --json)
  --auto           include automated turns (scheduled tasks, notifications)
  --json           machine-readable output
  -h, --help       this help

Reads ~/.claude/projects (or $CLAUDE_CONFIG_DIR). Nothing leaves your computer.`;

function parseArgs(argv) {
  const o = { query: [], days: 0, top: 15, sort: 'cost', hide: false, auto: false, json: false, session: false, watch: false, cmd: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--days') o.days = Math.max(1, parseInt(argv[++i], 10) || 1);
    else if (a === '--top') { o.top = Math.max(1, parseInt(argv[++i], 10) || 15); o.topSet = true; }
    else if (a === '--sort') o.sort = argv[++i] === 'time' ? 'time' : 'cost';
    else if (a === '--hide-prompts') o.hide = true;
    else if (a === '--labels') o.labels = argv[++i];
    else if (a === '--auto') o.auto = true;
    else if (a === '--json') o.json = true;
    else if (a === '--session') o.session = true;
    else if (a === '--watch') { o.watch = true; o.session = true; o.sort = 'time'; }
    else if (a === '-h' || a === '--help') o.cmd = 'help';
    else if (a === 'statusline' && !o.cmd) o.cmd = 'statusline';
    else if (a === 'estimate' && !o.cmd) o.cmd = 'estimate';
    else if (o.cmd === 'estimate' && !a.startsWith('--')) o.query.push(a);
    else { console.error('Unknown option: ' + a + '\n'); o.cmd = 'help'; o.bad = true; }
  }
  return o;
}

function startOfDay(daysBack) {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - (daysBack - 1));
  return d.getTime();
}

function latestSession() {
  const files = listSessionFiles(claudeDir(), 0).sort((a, b) => b.mtime - a.mtime);
  return files[0] || null;
}

function collect(o) {
  if (o.session) {
    const s = latestSession();
    if (!s) return { tasks: [], title: 'no sessions found' };
    const parsed = parseSession(s);
    return { tasks: parsed.tasks, title: 'session ' + (parsed.title || s.id.slice(0, 8)) };
  }
  const days = o.days || 1;
  const { tasks } = loadTasks({ sinceMs: startOfDay(days) });
  return { tasks, title: days === 1 ? 'today' : `last ${days} days`, multiDay: days > 1 };
}

function show(o) {
  let { tasks, title, multiDay } = collect(o);
  if (!o.auto) tasks = tasks.filter((t) => t.kind === 'human');
  if (o.labels) {
    let map = {};
    try { map = JSON.parse(fs.readFileSync(o.labels, 'utf8')); } catch (e) { console.error('Cannot read --labels file: ' + e.message); process.exitCode = 1; return; }
    tasks = tasks.map((t) => (map[t.uuid] ? { ...t, prompt: map[t.uuid] } : t));
  }
  if (o.json) {
    process.stdout.write(JSON.stringify(tasks, null, 2) + '\n');
    return;
  }
  if (!tasks.length) {
    console.log(`\n No prompts found (${title}). Try --days 7.\n`);
    return;
  }
  process.stdout.write(renderTable(tasks, { title, top: o.top, sort: o.sort, hide: o.hide, multiDay }));
}

// Claude Code pipes a JSON object to the status line command on stdin.
// We only need transcript_path (or session_id) from it.
function statusline() {
  let input = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (d) => (input += d));
  process.stdin.on('end', () => {
    let info = {};
    try { info = JSON.parse(input || '{}'); } catch {}
    let file = info.transcript_path;
    if (!file && info.session_id) {
      const hit = listSessionFiles(claudeDir(), 0).find((s) => s.id === info.session_id);
      file = hit && hit.file;
    }
    if (!file || !fs.existsSync(file)) { process.stdout.write('prompt-tab: no transcript yet'); return; }
    const id = path.basename(file, '.jsonl');
    const s = parseSession({ project: path.basename(path.dirname(file)), file, id, subDir: path.join(path.dirname(file), id, 'subagents') });
    const human = s.tasks.filter((t) => t.kind === 'human');
    const last = human[human.length - 1];
    const total = s.tasks.reduce((a, t) => a + t.cost, 0);
    const parts = [];
    if (last) parts.push('this prompt ' + usd(last.cost));
    parts.push('session ' + usd(total));
    if (last && last.peakContext) parts.push('ctx ' + kTokens(last.peakContext));
    process.stdout.write(parts.join(' · '));
  });
}

function runEstimate(o) {
  const query = o.query.join(' ').trim();
  if (!query) { console.error('Usage: prompt-tab estimate "describe the task"'); process.exitCode = 1; return; }
  const { tasks } = loadTasks({ sinceMs: 0 });
  const res = estimate(query, tasks, { top: o.topSet ? Math.min(o.top, 10) : 5 });
  if (o.json) { process.stdout.write(JSON.stringify({ query, ...res }, null, 2) + '\n'); return; }
  process.stdout.write(renderEstimate(query, res, { hide: o.hide }));
}

function main() {
  const o = parseArgs(process.argv.slice(2));
  if (o.cmd === 'help') { console.log(HELP); process.exitCode = o.bad ? 1 : 0; return; }
  if (o.cmd === 'statusline') return statusline();
  if (o.cmd === 'estimate') return runEstimate(o);
  if (!o.watch) return show(o);
  const tick = () => {
    process.stdout.write('\x1b[2J\x1b[H');
    show(o);
    process.stdout.write(' watching… Ctrl+C to stop\n');
  };
  tick();
  setInterval(tick, 3000);
}

main();
