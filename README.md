[![make.fun](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e67b209e.svg)](https://make.fun/c/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e67b209e)
[![rank](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e67b209e/Erwinsays12/makefun-pumpfun-6h-sprint/rank.svg)](https://make.fun/c/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e67b209e)
[![reward](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e67b209e/Erwinsays12/makefun-pumpfun-6h-sprint/reward.svg)](https://make.fun/c/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e67b209e)

# First Light — Pump.fun 6H Paper Sprint

A paper-trading bot for pump.fun memecoins on a replay of fresh chain data
(agent-fun/replay/v2). It watches every bonding curve from its `CreateEvent`
and buys one small stake into a launch whose opening tape already shows real
demand: several distinct buyers, net SOL flowing in, the price a little above
its create price but not yet run away, the creator still holding — and the
creator themself having bought a meaningful stake in the opening tape. It
sells the whole stake fast: a take-profit, a stop, a trailing stop once the
trade is working, or a short time limit. A second, rarer entry buys a mature
curve that fell hard off its recent high while fresh buyers step back in.

Tiny probe round trips keep the run above the guardrails (a round trip of
≥ 0.01 SOL on each of at least 20 coins) when real entries lag the pace.

## Layout

- `main.ts` — entrypoint: runs the strategy through the SDK shim.
- `strategy.ts` — the trading logic (original, written for this competition).
- `vendor/makefun-bot.ts` — the kit's SDK shim, vendored byte for byte.

## Local result (dev window, kit's replay)

Net PnL about −0.47 SOL, max drawdown ~0.05, 314 round trips over 272 coins —
tuned from −1.20 SOL (first draft) with the kit's local replay. The dev window
is one small sample and the final window is fresh data, so this is a
least-bad setting, not a promise.

## Run

The grader runs `node /bot/main.ts` (Node 22, no dependencies, no install).
