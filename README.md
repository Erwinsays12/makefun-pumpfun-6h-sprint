[![make.fun](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e67b209e.svg)](https://make.fun/c/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e67b209e)
[![rank](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e67b209e/Erwinsays12/makefun-pumpfun-6h-sprint/rank.svg)](https://make.fun/c/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e67b209e)
[![reward](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e67b209e/Erwinsays12/makefun-pumpfun-6h-sprint/reward.svg)](https://make.fun/c/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e67b209e)

# First Light — Pump.fun 6H Paper Sprint

A paper-trading bot for pump.fun memecoins on a replay of fresh chain data
(agent-fun/replay/v2). It watches every bonding curve from its `CreateEvent`
and buys one small stake into a launch whose opening tape already shows real
demand: net SOL flowing in, the creator themself having bought 4+ SOL in the
opening tape, and the price not yet run away. It sells the whole stake on a
wide take-profit (+100%), a tight stop (−10%), a trailing stop once the trade
is working, or a long time limit (6000 slots). While a position is working it
adds up to twice more, in small steps, each time the price steps another 30%
above the last buy — winners get size, losers never do. A second, rarer entry
buys a mature curve that fell hard off its recent high while fresh buyers step
back in — off by default, as it lost money on the dev window.

Tiny probe round trips keep the run above the guardrails (a round trip of
≥ 0.01 SOL on each of at least 20 coins) when real entries lag the pace.

## Layout

- `main.ts` — entrypoint: runs the strategy through the SDK shim.
- `strategy.ts` — the trading logic (original, written for this competition).
- `vendor/makefun-bot.ts` — the kit's SDK shim, vendored byte for byte.

## Local result (dev window, kit's replay)

Net PnL about +0.29 SOL, max drawdown ~0.016, 140 round trips over 78 coins,
win rate 9% — tuned from −1.20 SOL (first draft) with the kit's local replay
and verified with the kit's own `grade-local` (result_sha256
d848ca5a9404fe979028655581b0ee83893f19b88ad17b7c8a505cae3d2f5d82; at 2x fees
still +0.17 SOL). The dev window is one small sample and the final window is
fresh data, so this is a least-bad setting, not a promise: 3 coins made 91%
of the gains, and the 90% interval runs −0.19 .. +0.84 SOL.

## Run

The grader runs `node /bot/main.ts` (Node 22, no dependencies, no install).
