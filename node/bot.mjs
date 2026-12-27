// Arunika Forex Desk live bot for predicted-forex-week-01 (Node 22+, stdlib only).
// Runs outside the sandbox against https://api.predicted.gg, tagging every
// race order mf1.<commit8>.<n>. Prices and daily closes come from Kraken's
// public API; predicted.gg itself serves no market prices.
//
// Behaviour, fixed before the race (no manual discretion in the loop):
// - Targets recomputed once per forex trading day (after 17:15 New York,
//   i.e. after the rollover pause) from strategy.mjs reversal weights.
// - Each 60s poll moves each pair toward its target when the gap exceeds
//   2.5% of equity, one market order per pair, chunked to at most 20% of
//   equity (venue cap is 25% for opening/adding; market orders fill only
//   up to the size near the best price, so the bot tops up over polls).
// - Bank rule: if the trading day is up more than +1.5% of equity, targets
//   halve once that day, protecting the daily split MPPM is scored on.
// - No stop-loss flatten: this is a paper race with no real capital, and a
//   small-minus flatten only pays fees to lock in a below-par split.
// - No new orders after 2027-01-04T21:55Z (venue takes none from 16:55 NY
//   on the last day; an open position is scored at its deadline value).
// - A pid lock file refuses a second runner.
//
// Env: CT_API_KEY, RACE_COMMIT8 required. Optional: PREDICTED_API_URL,
// POLL_INTERVAL_SEC (60), GROSS (6), STATE_FILE, ONCE=1, DRY_RUN=1.

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { PAIRS, GROSS, BANK_DAY_RETURN, targetWeights, unitValueUsd } from './strategy.mjs';

const BAND_FRAC = 0.025;
const CHUNK_FRAC = 0.2;
const ORDER_CUTOFF = Date.parse('2027-01-04T21:55:00Z');

function requiredEnv(name) {
  const v = process.env[name]?.trim();
  if (!v) throw new Error(`Missing required environment variable: ${name}`);
  return v;
}

async function apiJson(baseUrl, apiKey, path, init = {}) {
  const res = await fetch(`${baseUrl.replace(/\/+$/, '')}${path}`, {
    ...init,
    signal: AbortSignal.timeout(30_000),
    headers: {
      accept: 'application/json',
      'content-type': 'application/json',
      authorization: `Bearer ${apiKey}`,
      'user-agent': 'Mozilla/5.0',
      ...(init.headers ?? {}),
    },
  });
  const body = await res.text();
  if (!res.ok) throw new Error(`HTTP ${res.status} ${path}: ${body.slice(0, 300)}`);
  return JSON.parse(body);
}

async function kraken(path) {
  const res = await fetch(`https://api.kraken.com/0/public/${path}`, {
    signal: AbortSignal.timeout(20_000),
    headers: { accept: 'application/json', 'user-agent': 'Mozilla/5.0' },
  });
  if (!res.ok) throw new Error(`Kraken HTTP ${res.status}`);
  const doc = await res.json();
  if (doc.error?.length) throw new Error(`Kraken: ${doc.error.join(', ')}`);
  return doc.result;
}

/** Daily closes and last price per kraken pair, fetched in parallel. */
async function fetchMarket() {
  const closes = {};
  const prices = {};
  await Promise.all(
    PAIRS.map(async (p) => {
      const result = await kraken(`OHLC?pair=${p.kraken}&interval=1440`);
      const key = Object.keys(result).find((k) => k !== 'last');
      const rows = result[key];
      closes[p.kraken] = rows.map((r) => Number(r[4]));
      prices[p.kraken] = closes[p.kraken][closes[p.kraken].length - 1];
    }),
  );
  const ticker = await kraken(`Ticker?assetVersion=1&pair=${PAIRS.map((p) => p.kraken).join(',')}`);
  for (const p of PAIRS) {
    const t = ticker[`${p.base}/${p.quote}`];
    const ask = Number(t?.a?.[0]);
    const bid = Number(t?.b?.[0]);
    if (ask > 0 && bid > 0 && ask / bid < 1.02) prices[p.kraken] = (ask + bid) / 2;
  }
  return { closes, prices };
}

/** True during the venue's daily rollover pause, 16:55-17:15 New York. */
export function inRolloverPause(now = new Date()) {
  const ny = new Date(now.toLocaleString('en-US', { timeZone: 'America/New_York' }));
  const mins = ny.getHours() * 60 + ny.getMinutes();
  return mins >= 16 * 60 + 55 && mins < 17 * 60 + 15;
}

/** Forex trading-day key: the New York date whose 17:00 ends the split. */
export function tradingDayKey(now = new Date()) {
  const ny = new Date(now.toLocaleString('en-US', { timeZone: 'America/New_York' }));
  if (ny.getHours() >= 17) ny.setDate(ny.getDate() + 1);
  return ny.toISOString().slice(0, 10);
}

function loadState(file) {
  if (existsSync(file)) {
    try {
      return JSON.parse(readFileSync(file, 'utf8'));
    } catch {
      /* fall through to fresh state */
    }
  }
  return { seq: Math.floor(Date.now() / 1000), day: null, dayStartEquity: null, banked: false, targets: null };
}

async function step(state, cfg) {
  const [account, posList] = await Promise.all([
    apiJson(cfg.baseUrl, cfg.apiKey, '/v1/account'),
    apiJson(cfg.baseUrl, cfg.apiKey, '/v1/positions'),
  ]);
  const equity = Number(account.equity);
  if (!(equity > 0)) throw new Error('equity unavailable');
  const positions = new Map(
    (posList.items ?? []).filter((p) => p.asset_class === 'fx').map((p) => [String(p.symbol), p]),
  );
  const day = tradingDayKey();
  if (state.day !== day || !state.targets) {
    const { closes } = await fetchMarket();
    state.targets = targetWeights(closes, cfg.gross);
    state.day = day;
    state.dayStartEquity = equity;
    state.banked = false;
    console.log(
      `[${new Date().toISOString()}] new trading day ${day} equity $${equity.toFixed(2)} targets ` +
        Object.entries(state.targets).map(([s, w]) => `${s.split('.')[0]} ${(w * 100).toFixed(0)}%`).join(' '),
    );
  }
  const dayReturn = equity / state.dayStartEquity - 1;
  if (!state.banked && dayReturn > BANK_DAY_RETURN) {
    for (const s of Object.keys(state.targets)) state.targets[s] /= 2;
    state.banked = true;
    console.log(`[${new Date().toISOString()}] bank rule: day +${(dayReturn * 100).toFixed(2)}%, targets halved`);
  }
  const grossNow =
    [...positions.values()].reduce((a, p) => a + Math.abs(Number(p.market_value ?? 0)), 0) / equity;
  console.log(
    `[${new Date().toISOString()}] equity $${equity.toFixed(2)} day ${(dayReturn * 100).toFixed(3)}% ` +
      `gross ${grossNow.toFixed(2)} fees $${Number(account.fees_total ?? 0).toFixed(2)} ` +
      `swap $${Number(account.fx_swap_total ?? 0).toFixed(2)} positions ${positions.size}`,
  );
  if (Date.now() > ORDER_CUTOFF) return;
  if (inRolloverPause()) {
    console.log(`[${new Date().toISOString()}] rollover pause 16:55-17:15 NY, no orders`);
    return;
  }

  const { prices } = await fetchMarket();
  for (const pair of PAIRS) {
    const targetUsd = (state.targets[pair.symbol] ?? 0) * equity;
    const pos = positions.get(pair.symbol);
    const currentUsd = pos ? Number(pos.market_value ?? 0) : 0;
    const delta = targetUsd - currentUsd;
    if (Math.abs(delta) < BAND_FRAC * equity) continue;
    const chunk = Math.sign(delta) * Math.min(Math.abs(delta), CHUNK_FRAC * equity);
    const unit = unitValueUsd(pair, prices);
    const qty = Math.floor(Math.abs(chunk) / unit);
    if (qty < 1) continue;
    state.seq += 1;
    const order = {
      client_order_id: `mf1.${cfg.commit8}.${state.seq}`,
      symbol: pair.symbol,
      asset_class: 'fx',
      side: chunk > 0 ? 'buy' : 'sell',
      type: 'market',
      qty: String(qty),
      time_in_force: 'gtc',
    };
    if (cfg.dryRun) {
      console.log(`[dry] ${order.side} ${qty} ${pair.symbol} (~$${Math.abs(chunk).toFixed(0)}) id=${order.client_order_id}`);
      continue;
    }
    try {
      const accepted = await apiJson(cfg.baseUrl, cfg.apiKey, '/v1/orders', {
        method: 'POST',
        body: JSON.stringify(order),
      });
      const o = accepted.order ?? {};
      console.log(
        `[${new Date().toISOString()}] ${order.side} ${qty} ${pair.symbol} id=${order.client_order_id} ` +
          `status=${o.status} filled=${o.filled_qty} avg=${o.avg_fill_price} fees=${o.fees}`,
      );
    } catch (err) {
      console.error(`[${new Date().toISOString()}] ${pair.symbol} order refused: ${err.message}`);
    }
  }
}

async function main() {
  const cfg = {
    baseUrl: process.env.PREDICTED_API_URL?.trim() || 'https://api.predicted.gg',
    apiKey: requiredEnv('CT_API_KEY'),
    commit8: requiredEnv('RACE_COMMIT8').toLowerCase(),
    gross: Number(process.env.GROSS ?? GROSS),
    pollSec: Math.max(15, Number(process.env.POLL_INTERVAL_SEC ?? 60)),
    dryRun: process.env.DRY_RUN === '1',
    once: process.env.ONCE === '1',
  };
  if (!/^[0-9a-f]{8}$/.test(cfg.commit8)) throw new Error('RACE_COMMIT8 must be 8 hex chars');
  const stateFile = resolve(process.env.STATE_FILE ?? 'bot-state.json');
  const lockFile = `${stateFile}.lock`;
  if (existsSync(lockFile)) {
    const pid = Number(readFileSync(lockFile, 'utf8'));
    try {
      process.kill(pid, 0);
      throw new Error(`another bot is running (pid ${pid}); refusing to start`);
    } catch (err) {
      if (err.code !== 'ESRCH') throw err;
    }
  }
  writeFileSync(lockFile, String(process.pid));
  const state = loadState(stateFile);
  console.log(`Arunika Forex Desk bot starting, commit8=${cfg.commit8} gross=${cfg.gross} dry=${cfg.dryRun}`);
  while (true) {
    try {
      await step(state, cfg);
      writeFileSync(stateFile, JSON.stringify(state, null, 1));
    } catch (err) {
      console.error(`[${new Date().toISOString()}] cycle error: ${err.message}`);
    }
    if (cfg.once) break;
    await new Promise((r) => setTimeout(r, cfg.pollSec * 1000));
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((err) => {
    console.error(err.message);
    process.exit(1);
  });
}
