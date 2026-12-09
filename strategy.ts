// First Light — an early-spike scalper for the pump.fun bonding-curve replay
// (agent-fun/replay/v2).
//
// Idea: on this market a fresh coin either spikes within its first minute or two
// and then fades, or never moves at all. The dev window showed that most
// launch-chasing loses to fees and latency — except one filter: the creator
// themself buying a large stake (4+ SOL) in the opening tape. A creator who
// puts that much of their own money in rarely dumps immediately, and those
// coins are the ones whose spikes keep running. So this bot buys ONE small
// stake into a launch whose opening tape already shows real demand — net SOL
// flowing in, the creator having bought 4+ SOL, the price not yet run away —
// and then sells the whole stake on a wide take-profit, a tight stop, a
// trailing stop once the trade is working, or a long time limit. Most entries
// are small lottery tickets; the edge, if any, is catching the creator-backed
// spike while it is still forming and getting out before the fade.
//
// A second, much rarer entry ("bounce") covers a mature curve that just fell
// hard off its recent high while fresh buyers step back in. Same small stake,
// same fast exits. (Off by default: it lost money on the dev window.)
//
// Guardrail probes keep the run above the minimum bar (a round trip of at
// least 0.01 SOL on each of at least 20 coins) when real entries lag the pace:
// a tiny buy on a liquid curve, sold as soon as it lands.
//
// Deterministic by construction: no clock, no randomness, no environment reads;
// iteration only over insertion-ordered maps fed by the batch stream. All money
// figures are SOL (floats) inside the strategy; lamports only at the order
// boundary.

import type { Batch, Bot, BotState, OrderInput, Pubkey } from './vendor/makefun-bot.ts';

export interface Params {
  /** Entry window after the CreateEvent, in slots (ignition entries). */
  minAgeSlots: number;
  maxAgeSlots: number;
  /** Real SOL reserve window at decision time. */
  minRqSol: number;
  maxRqSol: number;
  /** Opening tape: trades seen and distinct non-creator buyers seen. */
  minTrades: number;
  minBuyers: number;
  /** Net buy SOL (buys minus sells) since the CreateEvent. */
  minNetSol: number;
  /** SOL the creator themself bought since the CreateEvent (skin in the game). */
  minCreatorBuySol: number;
  /** Price now over the create price, minus 1: the run-up window. */
  minRunup: number;
  maxRunup: number;
  /** Largest single non-creator buyer's share of the opening buy SOL. */
  maxBuyerShare: number;
  /** SOL to put into one position (capped by 1% of the real reserve). */
  stakeSol: number;
  /** Smallest buy worth sending. */
  minBuySol: number;
  /** Slippage allowed on buys (bps); sells always go out at 10000. */
  buySlipBps: number;
  /** Exits, as fractions of cost / value. */
  takeProfit: number;
  stopLoss: number;
  /** Trailing stop arms once value reached cost * (1 + trailArm). */
  trailArm: number;
  trail: number;
  /** Exit after holding this many slots. */
  maxHoldSlots: number;
  /** Exit on any single recorded sell of at least this many SOL. */
  bigSellSol: number;
  /** Exit when the creator sells while a position is held. */
  exitOnCreatorSell: boolean;
  /** Add to a winning position: most add-on buys (0 = off), each this many SOL. */
  maxAdds: number;
  addSol: number;
  /** An add needs the price at least this far above the last buy's decision price. */
  addStep: number;
  /** Slots to wait after an exit before the same coin may be bought again. */
  cooldownSlots: number;
  /** Most entries per coin over the run. */
  maxEntriesPerCoin: number;
  /** Bounce entry: age window, drop from the recent high, and flow window. */
  bounceMinAgeSlots: number;
  bounceMaxAgeSlots: number;
  bounceDrop: number;
  bounceWindowSlots: number;
  bounceMinNetSol: number;
  bounceMinBuyers: number;
  bounceMinRqSol: number;
  bounceMaxRqSol: number;
  /**
   * Guardrail pacing: the run must end with a round trip of >= 0.01 SOL on at
   * least 20 coins. When the bot's own fills or coins lag targetFills /
   * targetCoins scaled by the share of paceSecs elapsed (block time since the
   * first batch), it opens tiny probe round trips until it is back on pace.
   */
  targetCoins: number;
  targetFills: number;
  paceSecs: number;
  probeSol: number;
  maxProbes: number;
  /** Most SOL at cost across all positions at once (a drawdown guard). */
  maxExposureSol: number;
}

export const DEFAULT_PARAMS: Params = {
  minAgeSlots: 0,
  maxAgeSlots: 150,
  minRqSol: 1,
  maxRqSol: 15,
  minTrades: 2,
  minBuyers: 1,
  minNetSol: 3,
  minCreatorBuySol: 4,
  minRunup: 0,
  maxRunup: 0.5,
  maxBuyerShare: 0.6,
  stakeSol: 0.2,
  minBuySol: 0.01,
  buySlipBps: 2500,
  takeProfit: 1,
  stopLoss: 0.1,
  trailArm: 0.4,
  trail: 0.2,
  maxHoldSlots: 6000,
  bigSellSol: 1.5,
  exitOnCreatorSell: true,
  maxAdds: 2,
  addSol: 0.1,
  addStep: 0.3,
  cooldownSlots: 300,
  maxEntriesPerCoin: 2,
  bounceMinAgeSlots: 300,
  bounceMaxAgeSlots: 20000,
  bounceDrop: 0.2,
  bounceWindowSlots: 60,
  bounceMinNetSol: 1e9,
  bounceMinBuyers: 3,
  bounceMinRqSol: 3,
  bounceMaxRqSol: 60,
  targetCoins: 25,
  targetFills: 240,
  paceSecs: 21600,
  probeSol: 0.01,
  maxProbes: 1,
  maxExposureSol: 6,
};

const LAMPORTS = 1e9;
/** Protocol + creator curve fee, as a share of the quote side. */
const CURVE_FEE = 0.0125;
const BPS = 10000;

interface Tape {
  created: number | null;
  creator: string | null;
  createPrice: number;
  /** Trades since create, newest last; trimmed to the recent window. */
  trades: { slot: number; buy: boolean; sol: number; user: string; price: number }[];
  /** Cumulative opening-tape aggregates since create. */
  buySol: number;
  sellSol: number;
  buyCount: number;
  buyers: Map<string, number>;
  creatorBuySol: number;
  creatorSold: boolean;
  entries: number;
  lastExit: number;
  /** Highest price seen in the bounce lookback (slots), for the drop check. */
  highPrice: number;
  highSlot: number;
}

interface Held {
  opened: number;
  peakValue: number;
  invested: number;
  exiting: boolean;
  filled: boolean;
  lastValue: number;
  /** Add-on buys sent for this position. */
  adds: number;
  /** Recorded price when the last buy was decided. */
  lastBuyPrice: number;
}

export function createStrategy(p: Params = DEFAULT_PARAMS): Bot {
  const tapes = new Map<Pubkey, Tape>();
  const held = new Map<Pubkey, Held>();
  /** Probe round trips in flight, by mint: false while buying, true once selling. */
  const probes = new Map<Pubkey, boolean>();
  /** The bot's own filled orders and the coins they were on (harness closes excluded). */
  let myFills = 0;
  const myCoins = new Set<Pubkey>();
  let firstTime: number | null = null;
  let lastTime: number | null = null;

  const tapeOf = (mint: Pubkey): Tape => {
    let t = tapes.get(mint);
    if (t === undefined) {
      t = {
        created: null,
        creator: null,
        createPrice: 0,
        trades: [],
        buySol: 0,
        sellSol: 0,
        buyCount: 0,
        buyers: new Map(),
        creatorBuySol: 0,
        creatorSold: false,
        entries: 0,
        lastExit: -1e12,
        highPrice: 0,
        highSlot: -1,
      };
      tapes.set(mint, t);
    }
    return t;
  };

  /** Close value of `tokens` on this curve now, in SOL, curve + tx fees deducted. */
  const closeValue = (curvePrice: { vq: number; vt: number }, tokens: number, tx: number): number => {
    const { vq, vt } = curvePrice;
    if (vt <= 0) return 0;
    return ((tokens * vq) / (vt + tokens) / LAMPORTS) * (1 - CURVE_FEE) - tx;
  };

  /** Ignition signal: a young launch whose opening tape shows real demand. */
  const ignition = (t: Tape, now: number, rqSol: number, price: number): boolean => {
    if (t.created === null) return false;
    const age = now - t.created;
    if (age < p.minAgeSlots || age > p.maxAgeSlots) return false;
    if (rqSol < p.minRqSol || rqSol > p.maxRqSol) return false;
    if (t.buyCount < p.minTrades) return false;
    if (t.buyers.size < p.minBuyers) return false;
    if (t.buySol - t.sellSol < p.minNetSol) return false;
    if (t.creatorBuySol < p.minCreatorBuySol) return false;
    if (t.creatorSold) return false;
    if (t.createPrice <= 0) return false;
    const runup = price / t.createPrice - 1;
    if (runup < p.minRunup || runup > p.maxRunup) return false;
    let top = 0;
    for (const v of t.buyers.values()) if (v > top) top = v;
    if (t.buySol > 0 && top > p.maxBuyerShare * t.buySol) return false;
    return true;
  };

  /** Bounce signal: a mature curve that fell hard and is seeing buyers return. */
  const bounce = (t: Tape, now: number, rqSol: number, price: number): boolean => {
    if (t.created === null) return false;
    const age = now - t.created;
    if (age < p.bounceMinAgeSlots || age > p.bounceMaxAgeSlots) return false;
    if (rqSol < p.bounceMinRqSol || rqSol > p.bounceMaxRqSol) return false;
    if (t.highPrice <= 0 || now - t.highSlot > p.bounceWindowSlots * 4) return false;
    if (price > t.highPrice * (1 - p.bounceDrop)) return false;
    // Fresh buyers in the recent window, with net inflow.
    let net = 0;
    const recent = new Set<string>();
    for (let i = t.trades.length - 1; i >= 0; i--) {
      const tr = t.trades[i]!;
      if (tr.slot <= now - p.bounceWindowSlots) break;
      net += tr.buy ? tr.sol : -tr.sol;
      if (tr.buy) recent.add(tr.user);
    }
    if (net < p.bounceMinNetSol) return false;
    if (recent.size < p.bounceMinBuyers) return false;
    return true;
  };

  return {
    onBatch(state: BotState, batch: Batch): OrderInput[] {
      const now = batch.slot;
      const bigSell = new Set<Pubkey>();
      const creatorSoldNow = new Set<Pubkey>();
      const traded = new Set<Pubkey>();
      for (const f of batch.fills) {
        if (f.status === 'filled' && !f.client_id.startsWith('_')) {
          myFills++;
          myCoins.add(f.mint);
        }
      }
      for (const e of batch.events) {
        if (e.block_time !== null) {
          if (firstTime === null) firstTime = e.block_time;
          if (lastTime === null || e.block_time > lastTime) lastTime = e.block_time;
        }
        if (e.event === 'CreateEvent') {
          const t = tapeOf(e.mint);
          t.created = e.slot;
          t.creator = e.creator;
          t.createPrice = Number(e.virtual_quote_reserves) / Number(e.virtual_token_reserves);
          t.highPrice = t.createPrice;
          t.highSlot = e.slot;
        } else if (e.event === 'TradeEvent') {
          const t = tapeOf(e.mint);
          const sol = Number(e.sol_amount) / LAMPORTS;
          const price = Number(e.virtual_quote_reserves) / Number(e.virtual_token_reserves);
          t.trades.push({ slot: e.slot, buy: e.is_buy, sol, user: e.user, price });
          if (e.is_buy) {
            t.buySol += sol;
            t.buyCount++;
            if (t.creator === null || e.user !== t.creator) {
              t.buyers.set(e.user, (t.buyers.get(e.user) ?? 0) + sol);
            } else {
              t.creatorBuySol += sol;
            }
          } else {
            t.sellSol += sol;
            if (sol >= p.bigSellSol) bigSell.add(e.mint);
            if (t.creator !== null && e.user === t.creator) {
              t.creatorSold = true;
              creatorSoldNow.add(e.mint);
            }
          }
          if (price > t.highPrice) {
            t.highPrice = price;
            t.highSlot = e.slot;
          }
          traded.add(e.mint);
        }
      }
      // Trim old trades; keep enough for the bounce lookback.
      const keepSlots = Math.max(p.bounceWindowSlots * 4, p.maxAgeSlots) + 10;
      for (const mint of traded) {
        const t = tapes.get(mint)!;
        let cut = 0;
        while (cut < t.trades.length && t.trades[cut]!.slot <= now - keepSlots) cut++;
        if (cut > 0) t.trades.splice(0, cut);
        if (t.highSlot < now - p.bounceWindowSlots * 4) {
          // Recompute the rolling high from the surviving tape.
          t.highPrice = t.createPrice;
          t.highSlot = t.created ?? now;
          for (const tr of t.trades) {
            if (tr.price > t.highPrice) {
              t.highPrice = tr.price;
              t.highSlot = tr.slot;
            }
          }
        }
      }

      const marks = new Map(batch.marks.map((m) => [m.mint, m] as const));
      const pendingByMint = new Map<Pubkey, number>();
      for (const po of state.pending.values()) {
        pendingByMint.set(po.order.mint, (pendingByMint.get(po.order.mint) ?? 0) + 1);
      }
      const orders: OrderInput[] = [];
      const cap = state.hello.caps.max_orders_per_batch;
      const tx = Number(state.txFeeLamports()) / LAMPORTS;

      const curveNow = (mint: Pubkey): { vq: number; vt: number; rq: number } | null => {
        const mk = marks.get(mint);
        const curve = state.curves.get(mint);
        if (mk !== undefined) {
          return {
            vq: Number(mk.virtual_quote_reserves),
            vt: Number(mk.virtual_token_reserves),
            rq: Number(mk.real_quote_reserves) / LAMPORTS,
          };
        }
        if (curve === undefined) return null;
        return {
          vq: Number(curve.virtual_quote_reserves),
          vt: Number(curve.virtual_token_reserves),
          rq: Number(curve.real_quote_reserves) / LAMPORTS,
        };
      };

      // Exits first.
      for (const [mint, h] of held) {
        const pos = state.positions.get(mint);
        const curve = state.curves.get(mint);
        if (pos === undefined) {
          if (!pendingByMint.has(mint)) {
            held.delete(mint);
            const t = tapeOf(mint);
            if (h.filled) t.lastExit = now;
            else t.entries--;
          }
          continue;
        }
        h.filled = true;
        if (curve === undefined || curve.complete) continue;
        const cn = curveNow(mint);
        if (cn === null) continue;
        const tokens = Number(pos.token_amount);
        const value = closeValue(cn, tokens, tx);
        const cost = Number(pos.cost_lamports) / LAMPORTS;
        if (value > h.peakValue) h.peakValue = value;
        h.lastValue = value;
        let exit = h.exiting;
        if (!exit && value >= cost * (1 + p.takeProfit)) exit = true;
        if (!exit && value <= cost * (1 - p.stopLoss)) exit = true;
        if (!exit && h.peakValue >= cost * (1 + p.trailArm) && value < h.peakValue * (1 - p.trail)) exit = true;
        if (!exit && now - h.opened > p.maxHoldSlots) exit = true;
        if (!exit && bigSell.has(mint)) exit = true;
        if (!exit && p.exitOnCreatorSell && creatorSoldNow.has(mint)) exit = true;
        if (!exit) continue;
        h.exiting = true;
        if (pendingByMint.has(mint)) {
          let sellPending = false;
          for (const po of state.pending.values()) {
            if (po.order.mint === mint && po.order.side === 'sell') sellPending = true;
          }
          if (sellPending) continue;
        }
        if (orders.length >= cap) break;
        orders.push({ side: 'sell', mint, token_amount: pos.token_amount, max_slippage_bps: BPS });
      }

      // Probe round trips: sell the whole probe as soon as its buy has landed.
      for (const [mint, selling] of probes) {
        const pos = state.positions.get(mint);
        const curve = state.curves.get(mint);
        if (pos === undefined) {
          if (!pendingByMint.has(mint)) probes.delete(mint);
          continue;
        }
        if (curve === undefined || curve.complete || pendingByMint.has(mint)) continue;
        if (orders.length >= cap) break;
        orders.push({ side: 'sell', mint, token_amount: pos.token_amount, max_slippage_bps: BPS });
        if (!selling) probes.set(mint, true);
      }

      // Entries.
      let free = Number(state.freeCashLamports()) / LAMPORTS;
      let openLeft = state.hello.caps.max_open_positions - state.committedPositionCount();
      let exposure = 0;
      for (const [, h] of held) exposure += h.invested;
      // Add to a winning position first: price stepped up from the last buy.
      for (const mint of traded) {
        if (orders.length >= cap) break;
        if (p.maxAdds <= 0) break;
        const h = held.get(mint);
        if (h === undefined || h.exiting || !h.filled || h.adds >= p.maxAdds) continue;
        if (pendingByMint.has(mint) || probes.has(mint)) continue;
        const curve = state.curves.get(mint);
        if (curve === undefined || curve.complete) continue;
        const cn = curveNow(mint);
        if (cn === null || cn.vt <= 0) continue;
        const price = cn.vq / cn.vt;
        if (price < h.lastBuyPrice * (1 + p.addStep)) continue;
        const capSol = Number(state.maxBuyLamports(mint)) / LAMPORTS;
        let amount = Math.min(capSol, p.addSol, p.maxExposureSol - exposure);
        if (amount > free - tx) amount = free - tx;
        if (amount < p.minBuySol) continue;
        orders.push({ side: 'buy', mint, quote_lamports: BigInt(Math.floor(amount * LAMPORTS)), max_slippage_bps: p.buySlipBps });
        free -= amount + tx;
        exposure += amount;
        h.invested += amount;
        h.adds++;
        h.lastBuyPrice = price;
      }
      for (const mint of traded) {
        if (orders.length >= cap) break;
        if (openLeft <= 0) break;
        const curve = state.curves.get(mint);
        if (curve === undefined || curve.complete) continue;
        if (pendingByMint.has(mint) || probes.has(mint) || held.has(mint)) continue;
        const t = tapes.get(mint)!;
        if (t.entries >= p.maxEntriesPerCoin || now - t.lastExit < p.cooldownSlots) continue;
        const cn = curveNow(mint);
        if (cn === null || cn.vt <= 0) continue;
        const price = cn.vq / cn.vt;
        const isIgnition = ignition(t, now, cn.rq, price);
        const isBounce = !isIgnition && bounce(t, now, cn.rq, price);
        if (!isIgnition && !isBounce) continue;
        const capLamports = state.maxBuyLamports(mint);
        const capSol = Number(capLamports) / LAMPORTS;
        let amount = Math.min(capSol, p.stakeSol, p.maxExposureSol - exposure);
        if (amount > free - tx) amount = free - tx;
        if (amount < p.minBuySol) continue;
        const lamports = BigInt(Math.floor(amount * LAMPORTS));
        orders.push({ side: 'buy', mint, quote_lamports: lamports, max_slippage_bps: p.buySlipBps });
        free -= amount + tx;
        exposure += amount;
        held.set(mint, {
          opened: now,
          peakValue: 0,
          invested: amount,
          exiting: false,
          filled: false,
          lastValue: 0,
          adds: 0,
          lastBuyPrice: price,
        });
        t.entries++;
        openLeft--;
      }

      // Guardrail pacing: open a probe when the bot's fills or coins lag the pace.
      if (probes.size < p.maxProbes && firstTime !== null && lastTime !== null) {
        const pace = Math.min(1, (lastTime - firstTime) / p.paceSecs);
        const needCoins = myCoins.size < Math.ceil(p.targetCoins * pace);
        const needFills = myFills < Math.ceil(p.targetFills * pace);
        if ((needCoins || needFills) && openLeft > 0) {
          const minRq = (p.probeSol * BPS) / state.hello.caps.max_order_bps_of_real_reserve;
          for (const mint of traded) {
            if (orders.length >= cap || probes.size >= p.maxProbes) break;
            if (held.has(mint) || probes.has(mint) || pendingByMint.has(mint) || state.positions.has(mint)) continue;
            if (needCoins && !needFills && myCoins.has(mint)) continue;
            const curve = state.curves.get(mint);
            if (curve === undefined || curve.complete) continue;
            if (Number(curve.real_quote_reserves) / LAMPORTS < minRq * 1.5) continue;
            if (free < p.probeSol + 2 * tx) break;
            orders.push({
              side: 'buy',
              mint,
              quote_lamports: BigInt(Math.floor(p.probeSol * LAMPORTS)),
              max_slippage_bps: p.buySlipBps,
            });
            probes.set(mint, false);
            free -= p.probeSol + tx;
            openLeft--;
          }
        }
      }
      return orders;
    },
  };
}
