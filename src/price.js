'use strict';
// API list prices in USD per 1M tokens (Anthropic first-party API, checked 2026-12-08).
// The Sonnet 5.5 and Opus 5.5 rows reproduce the costUSD that Claude Code itself
// records in its transcripts ("cost-state") to the cent.
// Cache writes cost 1.25x input (5-minute TTL) or 2x input (1-hour TTL).
const PRICES = {
  'claude-fable-5-2':  { in: 8,    out: 40,   read: 0.20, fast: 2 },
  'claude-mythos-5-2': { in: 8,    out: 40,   read: 0.20 },
  'claude-fable-5-1':  { in: 10,   out: 50 },
  'claude-fable-5':    { in: 10,   out: 50 },
  'claude-opus-5-5':   { in: 4,    out: 20,   read: 0.20, fast: 2 },
  'claude-opus-5':     { in: 5,    out: 25 },
  'claude-opus-4-8':   { in: 5,    out: 25 },
  'claude-opus-4-7':   { in: 5,    out: 25 },
  'claude-opus-4-6':   { in: 5,    out: 25 },
  'claude-sonnet-5-5': { in: 2,    out: 10,   read: 0.10 },
  'claude-sonnet-5':   { in: 2,    out: 10 },
  'claude-sonnet-4-6': { in: 3,    out: 15 },
  // Haiku 5.5 is cheaper for prompts up to 100K tokens and costs 5x beyond that.
  'claude-haiku-5-5':  { in: 0.10, out: 0.50, longAt: 100000, longIn: 0.50, longOut: 2.50 },
  'claude-haiku-4-5':  { in: 1,    out: 5 },
};

function baseModel(model) {
  if (!model) return null;
  return String(model).replace(/\[.*$/, '').replace(/-\d{8}$/, '').trim();
}

function priceOf(model) {
  return PRICES[baseModel(model)] || null;
}

// usage: the `usage` object of one API response, as Claude Code logs it.
// Returns USD, or null when the model has no known price.
function costOf(model, usage, speed) {
  const p = priceOf(model);
  if (!p || !usage) return null;
  const input = usage.input_tokens || 0;
  const output = usage.output_tokens || 0;
  const read = usage.cache_read_input_tokens || 0;
  const write = usage.cache_creation_input_tokens || 0;
  const split = usage.cache_creation || {};
  let w5 = split.ephemeral_5m_input_tokens;
  let w1 = split.ephemeral_1h_input_tokens;
  if (w5 == null && w1 == null) { w5 = write; w1 = 0; }

  let pin = p.in, pout = p.out;
  let pread = p.read != null ? p.read : p.in * 0.1;
  if (p.longAt && input + read + write > p.longAt) {
    const f = p.longIn / p.in;
    pin = p.longIn; pout = p.longOut; pread *= f;
  }
  let usd = (input * pin + output * pout + read * pread + (w5 || 0) * pin * 1.25 + (w1 || 0) * pin * 2) / 1e6;
  if (speed === 'fast') usd *= p.fast || 1;
  return usd;
}

module.exports = { PRICES, baseModel, priceOf, costOf };
