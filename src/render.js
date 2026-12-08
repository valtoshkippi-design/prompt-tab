'use strict';
const { baseModel } = require('./price');

const useColor = (process.stdout.isTTY || !!process.env.FORCE_COLOR) && !process.env.NO_COLOR;
const esc = (code) => (s) => (useColor ? `\x1b[${code}m${s}\x1b[0m` : String(s));
const c = {
  dim: esc('2'), bold: esc('1'), green: esc('32'), yellow: esc('33'),
  red: esc('31'), cyan: esc('36'), magenta: esc('35'), grey: esc('90'),
};

const MODEL_NAMES = {
  'claude-opus-5-5': 'Opus 5.5', 'claude-sonnet-5-5': 'Sonnet 5.5', 'claude-haiku-5-5': 'Haiku 5.5',
  'claude-fable-5-2': 'Fable 5.2', 'claude-mythos-5-2': 'Mythos 5.2',
};
const modelName = (m) => MODEL_NAMES[baseModel(m)] || baseModel(m);

function usd(v) {
  if (v == null) return '?';
  if (v >= 100) return '$' + v.toFixed(0);
  if (v >= 10) return '$' + v.toFixed(1);
  return '$' + v.toFixed(2);
}

function kTokens(n) {
  if (n >= 1e6) return (n / 1e6).toFixed(1) + 'M';
  if (n >= 1e3) return Math.round(n / 1e3) + 'K';
  return String(n);
}

function hhmm(ms) {
  const d = new Date(ms);
  return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
}

function dayLabel(ms) {
  return new Date(ms).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

function duration(ms) {
  const m = Math.round(ms / 60000);
  if (m < 1) return '<1m';
  if (m < 60) return m + 'm';
  return Math.floor(m / 60) + 'h' + String(m % 60).padStart(2, '0');
}

// One line of prompt text, safe for terminal width: no newlines, no wide emoji.
function oneLine(text, width) {
  let s = String(text || '').replace(/\s+/g, ' ').replace(/[\u{1F000}-\u{1FFFF}\u{2600}-\u{27BF}️]/gu, '').trim();
  if (s.length > width) s = s.slice(0, Math.max(0, width - 1)) + '…';
  return s.padEnd(width);
}

function bar(value, max, width) {
  if (!max || value <= 0) return ''.padEnd(width);
  const cells = (value / max) * width;
  const full = Math.floor(cells);
  const parts = ['', '▏', '▎', '▍', '▌', '▋', '▊', '▉'];
  const rest = parts[Math.round((cells - full) * 7)] || '';
  return ('█'.repeat(full) + rest).padEnd(width);
}

function heat(value, max) {
  const r = max ? value / max : 0;
  if (r > 0.6) return c.red;
  if (r > 0.25) return c.yellow;
  return c.green;
}

function promptLabel(t, i, hide) {
  if (hide) return `prompt #${i + 1}`;
  const tag = t.kind === 'auto' ? '[auto] ' : '';
  return tag + t.prompt;
}

function renderTable(tasks, opts) {
  const cols = Math.max(80, Math.min(process.stdout.columns || parseInt(process.env.COLUMNS, 10) || 100, 140));
  const out = [];
  const total = tasks.reduce((a, t) => a + t.cost, 0);
  const max = tasks.reduce((a, t) => Math.max(a, t.cost), 0);
  const byModel = {};
  for (const t of tasks) for (const [m, v] of Object.entries(t.byModel)) byModel[m] = (byModel[m] || 0) + v;
  const rule = c.grey('─'.repeat(cols - 2));

  out.push('');
  out.push(' ' + c.bold(c.cyan('PROMPT TAB')) + c.grey('  ·  what each prompt cost  ·  ') + opts.title);
  out.push(' ' + rule);
  const avg = tasks.length ? total / tasks.length : 0;
  out.push(
    ' ' + c.bold('TOTAL ' + usd(total)) +
    c.grey('   prompts ') + tasks.length +
    c.grey('   avg ') + usd(avg) +
    c.grey('   most expensive ') + usd(max),
  );
  const models = Object.entries(byModel).sort((a, b) => b[1] - a[1]);
  if (models.length) {
    const mmax = models[0][1];
    for (const [m, v] of models) {
      out.push(' ' + c.grey(modelName(m).padEnd(11)) + usd(v).padStart(7) + '  ' + c.magenta(bar(v, mmax, 24)));
    }
  }
  out.push('');

  // By time: the most recent N, oldest first, so the prompt running now is always visible.
  const shown = opts.sort === 'time'
    ? [...tasks].sort((a, b) => a.start - b.start).slice(-opts.top)
    : [...tasks].sort((a, b) => b.cost - a.cost).slice(0, opts.top);
  const skipped = tasks.length - shown.length;
  const barW = 12;
  const fixed = 4 + 6 + 2 + 8 + 2 + 6 + 2 + 6 + 2 + 6 + 2 + barW + 2;
  const promptW = Math.max(20, cols - fixed - 2);
  out.push(' ' + c.grey(
    '#'.padEnd(4) + (opts.multiDay ? 'day   ' : 'time  ') + '  ' + 'cost'.padStart(8) + '  ' + 'calls'.padStart(6) + '  ' +
    'ctx'.padStart(6) + '  ' + 'took'.padStart(6) + '  ' + 'cost bar'.padEnd(barW) + '  ' + 'prompt',
  ));
  if (skipped > 0 && opts.sort === 'time') out.push(c.grey(`   … ${skipped} earlier (use --top)`));
  shown.forEach((t, i) => {
    const col = heat(t.cost, max);
    const when = opts.multiDay ? dayLabel(t.start).padEnd(6) : hhmm(t.start).padEnd(6);
    out.push(
      ' ' + c.grey(String(i + 1 + (opts.sort === 'time' ? skipped : 0)).padEnd(4)) + when + '  ' + col(usd(t.cost).padStart(8)) + '  ' +
      String(t.calls).padStart(6) + '  ' + kTokens(t.peakContext).padStart(6) + '  ' +
      duration(t.end - t.start).padStart(6) + '  ' + col(bar(t.cost, max, barW)) + '  ' +
      (t.kind === 'auto' ? c.grey(oneLine(promptLabel(t, i, opts.hide), promptW)) : oneLine(promptLabel(t, i, opts.hide), promptW)),
    );
  });
  if (skipped > 0 && opts.sort !== 'time') out.push(c.grey(`   … ${skipped} more (use --top)`));
  out.push(' ' + rule);
  out.push(c.grey(' API list prices for logged calls. ctx = biggest context in one call. On a Pro/Max plan this is'));
  out.push(c.grey(' what the same work would cost through the API, not what you pay.'));
  out.push('');
  return out.join('\n');
}

function renderEstimate(query, res, opts) {
  const cols = Math.max(80, Math.min(process.stdout.columns || parseInt(process.env.COLUMNS, 10) || 100, 140));
  const rule = c.grey('─'.repeat(cols - 2));
  const out = [''];
  out.push(' ' + c.bold(c.cyan('PROMPT TAB')) + c.grey('  ·  estimate'));
  out.push(' ' + rule);
  out.push(' ' + c.grey('new prompt  ') + (opts.hide ? '(hidden)' : oneLine(query, cols - 16).trimEnd()));
  out.push('');
  const { matches, baseline, range } = res;
  if (!range) {
    out.push(' ' + c.yellow('No similar jobs in your history yet.'));
  } else {
    const conf = range.confidence === 'ok' ? '' : c.yellow('  (low confidence: few or weak matches)');
    out.push(' ' + c.bold('ESTIMATE ~' + usd(range.mid)) + c.grey('   similar jobs cost ' + usd(range.low) + ' – ' + usd(range.high)) + conf);
    out.push('');
    const max = Math.max(...matches.map((m) => m.cost));
    const promptW = Math.max(20, cols - 4 - 7 - 2 - 8 - 2 - 7 - 2 - 6 - 2 - 12 - 4);
    out.push(' ' + c.grey('match'.padEnd(7) + '  ' + 'job cost'.padStart(8) + '  ' + 'prompts'.padStart(7) + '  ' + 'took'.padStart(6) + '  ' + ''.padEnd(12) + '  similar past job'));
    matches.forEach((m, i) => {
      const col = heat(m.cost, max);
      out.push(' ' + c.grey((Math.round(m.score * 100) + '%').padEnd(7)) + '  ' + col(usd(m.cost).padStart(8)) + '  ' +
        String(m.prompts).padStart(7) + '  ' + duration(m.end - m.start).padStart(6) + '  ' + col(bar(m.cost, max, 12)) + '  ' +
        oneLine(opts.hide ? 'job #' + (i + 1) : m.prompt, promptW));
    });
  }
  out.push('');
  out.push(' ' + c.grey('Your typical job: ' + usd(baseline.median) + ', 80% cost under ' + usd(baseline.p80) + ' (' + baseline.jobs + ' jobs).'));
  out.push(' ' + rule);
  out.push(c.grey(' A rough guide from your own history: being off by 2x is normal. A job = a prompt plus the'));
  out.push(c.grey(' short follow-ups after it ("yes, go", "try again"). API list prices.'));
  out.push('');
  return out.join('\n');
}

module.exports = { renderEstimate, renderTable, usd, kTokens, modelName, oneLine, c };
