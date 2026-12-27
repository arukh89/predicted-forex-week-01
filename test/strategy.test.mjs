// Strategy tests: node test/strategy.test.mjs
import assert from 'node:assert';
import { PAIRS, targetWeights, unitValueUsd, mppmGamma10, logRet, dailyVol } from '../node/strategy.mjs';
import { computeBindNonce, toLowerBase32 } from '../node/bind.mjs';
import { tradingDayKey, inRolloverPause } from '../node/bot.mjs';

// Synthetic closes: EURUSD fell 3 days (reversal long), GBPUSD rose (short).
const closes = {};
for (const p of PAIRS) closes[p.kraken] = Array.from({ length: 40 }, (_, i) => 1 + i * 0.0001);
closes.EURUSD = Array.from({ length: 40 }, (_, i) => 1.1 - Math.max(0, i - 36) * 0.004);
closes.GBPUSD = Array.from({ length: 40 }, (_, i) => 1.27 + Math.max(0, i - 36) * 0.004);

const w = targetWeights(closes, 6, 1.2);
assert.ok(w['EUR-USD.MASSIVE_FX'] > 0, 'fell 3d -> long');
assert.ok(w['GBP-USD.MASSIVE_FX'] < 0, 'rose 3d -> short');
const gross = Object.values(w).reduce((a, x) => a + Math.abs(x), 0);
assert.ok(Math.abs(gross - 6) < 1e-9, `gross ${gross}`);
for (const [s, x] of Object.entries(w)) assert.ok(Math.abs(x) <= 1.2 + 1e-9, `${s} cap ${x}`);

// Cap binds when one pair has tiny vol.
const calm = {};
for (const p of PAIRS) calm[p.kraken] = Array.from({ length: 40 }, () => 1);
calm.EURGBP = Array.from({ length: 40 }, (_, i) => 0.84 - Math.max(0, i - 36) * 0.001);
for (const p of PAIRS) if (p.kraken !== 'EURGBP') calm[p.kraken][39] = 1.01;
const w2 = targetWeights(calm, 6, 1.2);
assert.ok(Math.abs(w2['EUR-GBP.MASSIVE_FX']) <= 1.2 + 1e-9, 'cap respected');

// Unit values.
const prices = { EURUSD: 1.07, GBPUSD: 1.28, AUDUSD: 0.65, USDCAD: 1.44, USDCHF: 0.86, USDJPY: 162, EURJPY: 173, EURGBP: 0.838 };
const bySymbol = Object.fromEntries(PAIRS.map((p) => [p.symbol, p]));
assert.equal(unitValueUsd(bySymbol['EUR-USD.MASSIVE_FX'], prices), 1.07);
assert.equal(unitValueUsd(bySymbol['USD-JPY.MASSIVE_FX'], prices), 1);
assert.ok(Math.abs(unitValueUsd(bySymbol['EUR-GBP.MASSIVE_FX'], prices) - 0.838 * 1.28) < 1e-12);
assert.ok(Math.abs(unitValueUsd(bySymbol['EUR-JPY.MASSIVE_FX'], prices) - 173 / 162) < 1e-12);

// MPPM: flat = 0, steady +1%/day for 5 splits ~ 260*ln(1.01) - small penalty.
assert.ok(Math.abs(mppmGamma10([0, 0, 0, 0, 0])) < 1e-12);
const steady = mppmGamma10([0.01, 0.01, 0.01, 0.01, 0.01]);
assert.ok(steady > 2.5 && steady < 2.65, `steady ${steady}`);
const swingy = mppmGamma10([0.05, -0.04, 0.05, -0.04, 0.01]);
assert.ok(swingy < steady, 'variance penalised at gamma 10');

// Bind nonce shape and base32 known vector (RFC 4648 "f" -> "my======").
assert.equal(toLowerBase32(Buffer.from('f')), 'my');
assert.match(computeBindNonce('predicted-forex-week-01', 'acct', 'agt_x'), /^mf1:[a-z2-7]{40}$/);

// Trading day key rolls at 17:00 New York (22:00Z in winter).
assert.equal(tradingDayKey(new Date('2026-12-28T21:59:00Z')), '2026-12-28');
assert.equal(tradingDayKey(new Date('2026-12-28T22:01:00Z')), '2026-12-29');

assert.ok(logRet([1, 1.01], 1) > 0);
assert.ok(dailyVol(Array.from({ length: 30 }, () => 1)) === 0);
assert.equal(inRolloverPause(new Date('2026-12-28T22:00:00Z')), true); // 17:00 NY
assert.equal(inRolloverPause(new Date('2026-12-28T23:00:00Z')), false);
console.log('all strategy tests passed');
