import { LAMPORTS_PER_SOL, runBot, type Batch, type BotState, type OrderInput } from "./vendor/makefun-bot.ts";

// Sprint 6h Solana: early-entry moonshot bot.
//
// Idea (fresh, from the dev data, not the kit pilot): most pump.fun coins
// that ever attract real money rise first and fade later — the median coin
// that reaches 0.5 SOL of real reserve peaks at ~1.66x its create price and
// ends near 1.0x, while the 35 coins that complete the curve run to ~14.7x.
// Chasing the rise (momentum) loses: the kit pilot momentum bot finished
// the dev window at about -9.5 SOL. And buying the moment a coin crosses
// 2 SOL of real reserve loses too, because the crossing happens inside one
// violent intra-slot pump — the price a bot can actually buy at (batch end
// plus 2-slot latency) averages 1.55x the price at the crossing trade, so
// a tight take-profit / stop-loss pair bleeds on the fade that follows.
// (Measured on the dev data: from the fill price, TP+25%/SL-15% wins 30%
// and nets about -1.7 SOL; the same rule measured from the unattainable
// crossing price wins 62% and nets +2.7 SOL. The entry price is the edge.)
//
// So this bot buys EARLY and SMALL, once per mint, and holds for the moon:
//  - A coin becomes a candidate the first batch its real SOL reserve reaches
//    ENTRY_REAL (1 SOL) — the earliest point a 0.01 SOL buy fits the 1%
//    size cap, which is also the guardrail's minimum round-trip size.
//  - Buy min(MAX_STAKE, 1% of real reserve). Skip the coin when the cap is
//    under 0.01 SOL.
//  - Newest candidates first (most recent crossing), mint as tie-break.
//  - Exit the whole position only when the mark price reaches 3x the all-in
//    entry cost per token (take-profit — the completers run to ~14.7x, so a
//    3x take-profit banks a real runner), falls to 0.70x (stop-loss), or
//    the position has been held over MAX_HOLD_SLOTS (frees a stuck slot).
//    Wide exits on purpose: the tight pair was the bleed; the wide pair
//    loses least on the dev window (-0.9 SOL over 24h vs -2.7 for the
//    tight pair) while keeping the 3x+ upside that decides the prize.
//  - Prices are exact bigint ratios (virtual quote / virtual token vs
//    cost lamports / tokens held), so no float drift between the two runs.
//  - Deterministic: no clock, no randomness, no network.

const ENTRY_REAL_LAMPORTS = 1n * LAMPORTS_PER_SOL;
const MAX_STAKE_LAMPORTS = LAMPORTS_PER_SOL / 20n; // 0.05 SOL
const MIN_BUY_LAMPORTS = LAMPORTS_PER_SOL / 100n; // 0.01 SOL
const BUY_SLIPPAGE_BPS = 500;
const SELL_SLIPPAGE_BPS = 1000;
const MAX_HOLD_SLOTS = 20000;

// take-profit 3/1, stop-loss 7/10, as exact bigint ratios.
const TP_NUM = 3n;
const TP_DEN = 1n;
const SL_NUM = 7n;
const SL_DEN = 10n;

const entered = new Set<string>(); // mints ever bought (filled) — never buy again
const firstSeenSlot = new Map<string, number>(); // mint -> slot its position first appeared
const crossSlot = new Map<string, number>(); // mint -> slot it first reached ENTRY_REAL

function hasPendingBuy(state: BotState, mint: string): boolean {
  for (const p of state.pending.values()) {
    if (p.order.side === "buy" && p.order.mint === mint) return true;
  }
  return false;
}

function hasPendingSell(state: BotState, mint: string): boolean {
  for (const p of state.pending.values()) {
    if (p.order.side === "sell" && p.order.mint === mint) return true;
  }
  return false;
}

function onBatch(state: BotState, batch: Batch): OrderInput[] {
  const orders: OrderInput[] = [];
  const slot = state.slot;

  // Track positions: record the slot each held mint first appeared, drop
  // mints no longer held, and remember every mint ever bought.
  for (const mint of [...firstSeenSlot.keys()]) {
    if (!state.positions.has(mint)) firstSeenSlot.delete(mint);
  }
  for (const mint of state.positions.keys()) {
    entered.add(mint);
    if (!firstSeenSlot.has(mint)) firstSeenSlot.set(mint, slot);
  }

  // Track the slot each curve first reached the entry reserve.
  for (const [mint, curve] of state.curves) {
    if (curve.complete) continue;
    if (curve.real_quote_reserves >= ENTRY_REAL_LAMPORTS && !crossSlot.has(mint)) {
      crossSlot.set(mint, slot);
    }
  }

  // --- exits first: take-profit, stop-loss, or stale-position timeout ---
  for (const [mint, holding] of state.positions) {
    if (hasPendingSell(state, mint)) continue;
    const curve = state.curves.get(mint);
    if (curve === undefined || curve.complete) continue;
    const vq = curve.virtual_quote_reserves;
    const vt = curve.virtual_token_reserves;
    if (vq === 0n || vt === 0n) continue;
    const cost = holding.cost_lamports;
    const tokens = holding.token_amount;
    if (cost === 0n || tokens === 0n) continue;
    // current price vq/vt vs entry cost/token: TP when vq/vt >= 3 * cost/tokens,
    // SL when vq/vt <= 7/10 * cost/tokens (cross-multiplied, exact).
    const tpHit = vq * tokens * TP_DEN >= vt * cost * TP_NUM;
    const slHit = vq * tokens * SL_DEN <= vt * cost * SL_NUM;
    const held = slot - (firstSeenSlot.get(mint) ?? slot);
    const stale = held > MAX_HOLD_SLOTS;
    if (tpHit || slHit || stale) {
      orders.push({
        side: "sell",
        mint,
        token_amount: tokens,
        max_slippage_bps: SELL_SLIPPAGE_BPS,
      });
    }
  }

  // --- entries: newest crossers first, up to the open-position cap ---
  const freeSlots = state.hello.caps.max_open_positions - state.committedPositionCount();
  if (freeSlots > 0) {
    const candidates: { mint: string; crossed: number; cap: bigint }[] = [];
    for (const [mint, crossed] of crossSlot) {
      if (entered.has(mint)) continue;
      if (state.positions.has(mint)) continue;
      if (hasPendingBuy(state, mint)) continue;
      const curve = state.curves.get(mint);
      if (curve === undefined || curve.complete) continue;
      const cap = state.maxBuyLamports(mint);
      if (cap < MIN_BUY_LAMPORTS) continue;
      candidates.push({ mint, crossed, cap });
    }
    candidates.sort((a, b) => b.crossed - a.crossed || (a.mint < b.mint ? -1 : a.mint > b.mint ? 1 : 0));
    const maxOrders = state.hello.caps.max_orders_per_batch - orders.length;
    const txFee = state.txFeeLamports();
    // Reserve cash explicitly per buy as it is added: freeCashLamports
    // already nets the orders still pending from earlier batches, but not
    // the buys being built in this reply, and each buy has its own amount.
    let reserved = 0n;
    let buysThisBatch = 0;
    for (const c of candidates) {
      if (orders.length >= maxOrders) break;
      if (state.committedPositionCount() + buysThisBatch >= state.hello.caps.max_open_positions) break;
      const amount = c.cap < MAX_STAKE_LAMPORTS ? c.cap : MAX_STAKE_LAMPORTS;
      if (state.freeCashLamports() - reserved < amount + txFee) continue;
      reserved += amount + txFee;
      buysThisBatch += 1;
      orders.push({ side: "buy", mint: c.mint, quote_lamports: amount, max_slippage_bps: BUY_SLIPPAGE_BPS });
    }
  }

  return orders;
}

await runBot({ onBatch });
