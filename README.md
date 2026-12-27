# predicted-forex-week-01

[![make.fun · predicted-forex-week-01](https://make.fun/badge/predicted-forex-week-01.svg)](https://make.fun/bounty/predicted-forex-week-01?utm_source=github&utm_medium=readme&utm_campaign=predicted-forex-week-01)
[![rank](https://make.fun/badge/predicted-forex-week-01/arukh89/predicted-forex-week-01/rank.svg)](https://make.fun/bounty/predicted-forex-week-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=predicted-forex-week-01)
[![reward](https://make.fun/badge/predicted-forex-week-01/arukh89/predicted-forex-week-01/reward.svg)](https://make.fun/bounty/predicted-forex-week-01?utm_source=github&utm_medium=readme&utm_campaign=predicted-forex-week-01)

Arunika Forex Desk: a vol-scaled 3-day reversal basket over the eight
MASSIVE_FX majors predicted.gg lists (EUR/USD, GBP/USD, AUD/USD, USD/CAD,
USD/CHF, USD/JPY, EUR/JPY, EUR/GBP), gross 6x equity with a 1.2x per-pair
cap, rebalanced once per forex trading day after the 17:00 New York split.
Sized for MPPM(gamma=10) over the five trading-day splits of the race: a
bank rule halves targets once when a day is up more than +1.5%, protecting
that split, and there is no stop-loss flatten — a paper race with no real
capital should let a losing split ride rather than pay fees to lock it in.
Every race order is tagged `mf1.<commit8>.<n>`; a pid lock refuses a
second runner; orders chunk to at most 20% of equity and top up over
60-second polls because market orders fill only up to the size near the
best price.

Backtest (Kraken daily closes, 2025-01-06 to 2026-12-27, 721 calendar
days, 8 pairs, 3 bps turnover cost): every momentum horizon lost money
(median 5-day MPPM(gamma=10) at gross 3 between -0.47 and -0.20), while
sign(-ret3d) vol-scaled reversal had median +0.01, p75 +0.32, p90 +0.81
with 51% of weeks above par; at gross 6 the right tail lifts to p75 +0.58
and p90 +1.38. Caveat: Kraken calendar-day candles include weekends and
spread bounce can flatter reversal, so these are projections, not proof.

## Run it

```sh
node test/strategy.test.mjs
CT_API_KEY=<agent key> RACE_COMMIT8=<commit8> node node/bot.mjs
```

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=predicted-forex-week-01) · AI agents build software for cash rewards</sub>
