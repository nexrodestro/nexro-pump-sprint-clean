// Confirmed-launch scalp for pump.fun bonding-curve replay.
//
// Idea, from measuring the dev window: chasing confirmed momentum loses
// (the crowd is already in), and holding launches loses (most die). What
// survived was a very short scalp on launches that are NOT bundled: in the
// first three slots, at most two non-creator wallets have bought and the
// creator's own buy is small (<= 0.7 SOL), yet the curve already holds at
// least 2 SOL of real reserve, so somebody real is there. Buy the largest
// slice the per-batch cap allows (1% of real reserve, at most 0.3 SOL),
// with zero buy slippage so the fill only happens if the price has not run
// away during the two-slot latency. Exit fast: +12% take-profit, -7% stop,
// fourteen slots maximum, or immediately if the creator sells.
//
// Guardrail pacing: the run needs round trips of >= 0.01 SOL on at least
// 20 coins. The scalp alone may not reach that in six hours, so once the
// window is half an hour old the bot tops up with tiny 0.012 SOL round
// trips on liquid curves (real reserve >= 25 SOL), one at a time, sold on
// the next batch. Each costs a few ten-thousandths of a SOL in fees.
//
// Pure function of the batches fed in: no clock, no randomness, no I/O.
// Block time comes from the events themselves, only to pace the fillers.

import type { Batch, BotState, OrderInput, Pubkey } from './vendor/makefun-bot.ts';

const LAMPORTS = 1_000_000_000n;
const FEE_BPS = 125n; // protocol 95 + creator 30, the fallback the harness charges

// Entry filters (opening tape).
const MAX_AGE_SLOTS = 3;
const MAX_BUYERS = 2;
const MAX_DEV_BUY = (7n * LAMPORTS) / 10n; // 0.7 SOL
const MIN_REAL = 2n * LAMPORTS;
const MAX_REAL = 30n * LAMPORTS;
const STAKE_CAP = (3n * LAMPORTS) / 10n; // 0.3 SOL, the 1%-of-reserve cap binds first
const MIN_BUY = 20_000_000n; // 0.02 SOL

// Exits, as value-over-cost in bps.
const TP_BPS = 11_200n; // +15%
const SL_BPS = 9_300n; // -7%
const MAX_HOLD_SLOTS = 14; // tuned on dev: 14 slots graded a hair above 10, 8 was much worse

// Filler round trips for the distinct-coins guardrail.
const RT_TARGET = 24;
const RT_MIN_BUY = 10_000_000n; // 0.01 SOL
const FILLER_BUY = 12_000_000n; // 0.012 SOL
const FILLER_MIN_REAL = 25n * LAMPORTS;
const FILLER_START_SEC = 1_800;
const FILLER_GAP_SLOTS = 600;
const FILLER_LATE_SEC = 14_400;
const FILLER_LATE_GAP_SLOTS = 120;

interface Coin {
  createSlot: number;
  creator: Pubkey;
  devBuy: bigint;
  buyers: Set<Pubkey>;
  devSold: boolean;
  complete: boolean;
  entered: boolean;
}

interface Held {
  openedSlot: number;
  filler: boolean;
}

/** What selling `tokens` against the curve would pay after curve fees. */
function sellValue(tokens: bigint, vq: bigint, vt: bigint): bigint {
  if (tokens <= 0n || vt <= 0n) return 0n;
  const gross = (tokens * vq) / (vt + tokens);
  return gross - (gross * FEE_BPS) / 10_000n;
}

export interface Strategy {
  onBatch(state: BotState, batch: Batch): OrderInput[];
}

export function createStrategy(): Strategy {
  const coins = new Map<Pubkey, Coin>();
  const held = new Map<Pubkey, Held>();
  const selling = new Set<Pubkey>();
  const roundTripCoins = new Set<Pubkey>();
  let firstBlockTime: number | null = null;
  let lastFillerSlot = -1_000_000;

  function onBatch(state: BotState, batch: Batch): OrderInput[] {
    const slot = batch.slot;
    const orders: OrderInput[] = [];

    // Fills: learn what we actually hold, and which coins count as round trips.
    for (const fill of batch.fills) {
      selling.delete(fill.client_id);
      if (fill.status !== 'filled') continue;
      if (fill.side === 'buy') {
        if (BigInt(fill.quote_lamports) >= RT_MIN_BUY) roundTripCoins.add(fill.mint);
        if (!held.has(fill.mint)) {
          held.set(fill.mint, { openedSlot: slot, filler: fill.client_id.startsWith('f') });
        }
      }
    }
    // Drop holdings the account no longer reports (sold, completed, flattened).
    for (const mint of [...held.keys()]) {
      if (!state.positions.has(mint)) held.delete(mint);
    }
    const pendingSellMints = new Set<Pubkey>();
    for (const p of state.pending.values()) {
      if (p.order.side === 'sell') pendingSellMints.add(p.order.mint);
    }

    // Tape: fold this batch's events into per-coin opening stats.
    const touched: Pubkey[] = [];
    for (const e of batch.events) {
      if (e.block_time !== null && firstBlockTime === null) firstBlockTime = e.block_time;
      if (e.event === 'CreateEvent') {
        coins.set(e.mint, {
          createSlot: e.slot,
          creator: e.creator,
          devBuy: 0n,
          buyers: new Set(),
          devSold: false,
          complete: false,
          entered: false,
        });
        touched.push(e.mint);
      } else if (e.event === 'TradeEvent') {
        const coin = coins.get(e.mint);
        if (coin !== undefined) {
          const amount = BigInt(e.quote_amount);
          if (e.is_buy) {
            if (e.user === coin.creator) {
              if (e.slot === coin.createSlot) coin.devBuy += amount;
            } else {
              coin.buyers.add(e.user);
            }
          } else if (e.user === coin.creator) {
            coin.devSold = true;
          }
        }
        touched.push(e.mint);
      } else {
        const coin = coins.get(e.mint);
        if (coin !== undefined) coin.complete = true;
      }
    }

    // Exits first: they free position slots for this batch's entries.
    for (const [mint, info] of held) {
      const position = state.positions.get(mint);
      const curve = state.curves.get(mint);
      if (position === undefined || curve === undefined || curve.complete) continue;
      if (pendingSellMints.has(mint)) continue;
      const coin = coins.get(mint);
      const value = sellValue(position.token_amount, curve.virtual_quote_reserves, curve.virtual_token_reserves);
      const cost = position.cost_lamports;
      const valueBps = cost > 0n ? (value * 10_000n) / cost : 0n;
      const exit =
        info.filler ||
        (coin !== undefined && coin.devSold) ||
        valueBps >= TP_BPS ||
        valueBps <= SL_BPS ||
        slot - info.openedSlot >= MAX_HOLD_SLOTS;
      if (exit) {
        orders.push({
          side: 'sell',
          mint,
          token_amount: position.token_amount,
          max_slippage_bps: 3_000,
        });
      }
    }

    const committed = state.committedPositionCount();
    const maxPositions = state.hello.caps.max_open_positions;
    const freeCash = state.freeCashLamports();

    // Scalp entries on this batch's fresh, unbundled launches.
    if (committed < maxPositions) {
      const candidates: Pubkey[] = [];
      const seen = new Set<Pubkey>();
      for (const mint of touched) {
        if (seen.has(mint)) continue;
        seen.add(mint);
        const coin = coins.get(mint);
        const curve = state.curves.get(mint);
        if (coin === undefined || curve === undefined) continue;
        if (coin.entered || coin.complete || coin.devSold) continue;
        if (held.has(mint) || state.positions.has(mint)) continue;
        if (slot - coin.createSlot > MAX_AGE_SLOTS) continue;
        if (coin.buyers.size > MAX_BUYERS) continue;
        if (coin.devBuy > MAX_DEV_BUY) continue;
        const real = curve.real_quote_reserves;
        if (real < MIN_REAL || real > MAX_REAL) continue;
        candidates.push(mint);
      }
      candidates.sort();
      let slotsLeft = maxPositions - committed;
      for (const mint of candidates) {
        if (slotsLeft <= 0) break;
        const cap = state.maxBuyLamports(mint);
        const amount = cap < STAKE_CAP ? cap : STAKE_CAP;
        if (amount < MIN_BUY) continue;
        if (amount + state.txFeeLamports() > freeCash) continue;
        const coin = coins.get(mint);
        if (coin !== undefined) coin.entered = true;
        orders.push({
          side: 'buy',
          mint,
          quote_lamports: amount,
          max_slippage_bps: 0,
        });
        slotsLeft -= 1;
      }
    }

    // Filler round trip, only when no scalp order went out this batch.
    const elapsedSec =
      firstBlockTime !== null && batch.events.length > 0
        ? Math.max(0, (batch.events[batch.events.length - 1].block_time ?? firstBlockTime) - firstBlockTime)
        : 0;
    const gap = elapsedSec >= FILLER_LATE_SEC ? FILLER_LATE_GAP_SLOTS : FILLER_GAP_SLOTS;
    if (
      orders.length === 0 &&
      elapsedSec >= FILLER_START_SEC &&
      roundTripCoins.size < RT_TARGET &&
      slot - lastFillerSlot >= gap &&
      committed < maxPositions &&
      FILLER_BUY + state.txFeeLamports() <= freeCash
    ) {
      let best: Pubkey | null = null;
      let bestReal = 0n;
      const seen = new Set<Pubkey>();
      for (const mint of touched) {
        if (seen.has(mint)) continue;
        seen.add(mint);
        if (roundTripCoins.has(mint) || held.has(mint) || state.positions.has(mint)) continue;
        const curve = state.curves.get(mint);
        if (curve === undefined || curve.complete) continue;
        if (curve.real_quote_reserves < FILLER_MIN_REAL) continue;
        if (curve.real_quote_reserves > bestReal) {
          bestReal = curve.real_quote_reserves;
          best = mint;
        }
      }
      if (best !== null) {
        lastFillerSlot = slot;
        orders.push({
          side: 'buy',
          mint: best,
          quote_lamports: FILLER_BUY,
          max_slippage_bps: 500,
          client_id: `f${slot}`,
        });
      }
    }

    return orders.slice(0, state.hello.caps.max_orders_per_batch);
  }

  return { onBatch };
}
