// Arunika Forex Desk strategy: vol-scaled 3-day reversal basket over the eight
// MASSIVE_FX majors predicted.gg lists for predicted-forex-week-01.
//
// Why reversal: on Kraken daily closes (2025-01-06..2026-12-27, 721 calendar
// days, 8 pairs, 3 bps turnover cost) every momentum horizon lost money
// (median 5-day MPPM(gamma=10) at gross 3 between -0.47 and -0.20), while
// sign(-ret3d) vol-scaled reversal had median +0.01, p75 +0.32, p90 +0.81
// and 51% of weeks above par. Gross 6 lifts the right tail (p75 +0.58,
// p90 +1.38) at a small median cost, which is the right trade in a
// 209-entry / 25-paid-place tournament scored on 5 daily splits.
// Caveat recorded in the repo README: Kraken calendar-day candles include
// weekends and spread bounce can flatter reversal; treat as a projection.

export const PAIRS = [
  { symbol: 'EUR-USD.MASSIVE_FX', kraken: 'EURUSD', base: 'EUR', quote: 'USD' },
  { symbol: 'GBP-USD.MASSIVE_FX', kraken: 'GBPUSD', base: 'GBP', quote: 'USD' },
  { symbol: 'AUD-USD.MASSIVE_FX', kraken: 'AUDUSD', base: 'AUD', quote: 'USD' },
  { symbol: 'USD-CAD.MASSIVE_FX', kraken: 'USDCAD', base: 'USD', quote: 'CAD' },
  { symbol: 'USD-CHF.MASSIVE_FX', kraken: 'USDCHF', base: 'USD', quote: 'CHF' },
  { symbol: 'USD-JPY.MASSIVE_FX', kraken: 'USDJPY', base: 'USD', quote: 'JPY' },
  { symbol: 'EUR-JPY.MASSIVE_FX', kraken: 'EURJPY', base: 'EUR', quote: 'JPY' },
  { symbol: 'EUR-GBP.MASSIVE_FX', kraken: 'EURGBP', base: 'EUR', quote: 'GBP' },
];

export const GROSS = 6;
export const PER_PAIR_CAP = 1.2; // max |weight| as a fraction of equity
export const BANK_DAY_RETURN = 0.015; // trim to half gross once per day above this

/** Log return over the last k closes. */
export function logRet(closes, k) {
  return Math.log(closes[closes.length - 1] / closes[closes.length - 1 - k]);
}

/** Daily vol from the last 20 log returns (root mean square). */
export function dailyVol(closes) {
  let s = 0;
  for (let j = closes.length - 20; j < closes.length; j++) {
    const r = Math.log(closes[j] / closes[j - 1]);
    s += r * r;
  }
  return Math.sqrt(s / 20);
}

/**
 * Target weights (fraction of equity, signed notional) from daily closes
 * per kraken pair. sign(-ret3) / max(vol, 0.15%), normalised to GROSS,
 * per-pair cap applied with one renormalisation pass over uncapped pairs.
 */
export function targetWeights(closesByPair, gross = GROSS, cap = PER_PAIR_CAP) {
  const raw = {};
  for (const p of PAIRS) {
    const closes = closesByPair[p.kraken];
    if (!closes || closes.length < 25) throw new Error(`not enough closes for ${p.kraken}`);
    raw[p.symbol] = -Math.sign(logRet(closes, 3)) / Math.max(dailyVol(closes), 0.0015);
  }
  const weights = {};
  let remaining = gross;
  let pool = Object.keys(raw);
  for (let iter = 0; iter < 4 && pool.length; iter++) {
    const tot = pool.reduce((a, s) => a + Math.abs(raw[s]), 0);
    const capped = [];
    for (const s of pool) {
      const w = (raw[s] / tot) * remaining;
      if (Math.abs(w) > cap) {
        weights[s] = Math.sign(w) * cap;
        remaining -= cap;
        capped.push(s);
      } else {
        weights[s] = w;
      }
    }
    if (!capped.length) break;
    pool = pool.filter((s) => !capped.includes(s));
  }
  return weights;
}

/** USD value of one unit of base currency, given a price map by kraken pair. */
export function unitValueUsd(pair, prices) {
  const price = prices[pair.kraken];
  if (!(price > 0)) throw new Error(`no price for ${pair.kraken}`);
  if (pair.quote === 'USD') return price;
  if (pair.base === 'USD') return 1;
  if (pair.quote === 'GBP') return price * prices.GBPUSD;
  if (pair.quote === 'JPY') return price / prices.USDJPY;
  throw new Error(`cannot value ${pair.symbol} in USD`);
}

/** Annualized MPPM(gamma=10) over daily split returns, 260 trading days/yr. */
export function mppmGamma10(dailyReturns) {
  const mean = dailyReturns.reduce((a, r) => a + Math.pow(1 + r, -9), 0) / dailyReturns.length;
  return (260 / -9) * Math.log(mean);
}
