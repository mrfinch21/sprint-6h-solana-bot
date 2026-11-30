# sprint-6h-solana-bot

[![make.fun · u-eager-stork-76-8871-2-sprint-6-hour-solana-437fa3e7](https://make.fun/badge/u-eager-stork-76-8871-2-sprint-6-hour-solana-437fa3e7.svg)](https://make.fun/bounty/u-eager-stork-76-8871-2-sprint-6-hour-solana-437fa3e7?utm_source=github&utm_medium=readme&utm_campaign=u-eager-stork-76-8871-2-sprint-6-hour-solana-437fa3e7)
[![rank](https://make.fun/badge/u-eager-stork-76-8871-2-sprint-6-hour-solana-437fa3e7/mrfinch21/sprint-6h-solana-bot/rank.svg)](https://make.fun/bounty/u-eager-stork-76-8871-2-sprint-6-hour-solana-437fa3e7/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-eager-stork-76-8871-2-sprint-6-hour-solana-437fa3e7)
[![reward](https://make.fun/badge/u-eager-stork-76-8871-2-sprint-6-hour-solana-437fa3e7/mrfinch21/sprint-6h-solana-bot/reward.svg)](https://make.fun/bounty/u-eager-stork-76-8871-2-sprint-6-hour-solana-437fa3e7?utm_source=github&utm_medium=readme&utm_campaign=u-eager-stork-76-8871-2-sprint-6-hour-solana-437fa3e7)

A paper-trading bot for the 6-hour Solana memecoin sprint. It runs on the `agent-fun/replay/v2` protocol (hello → batch → done, one reply per batch) and trades pump.fun bonding curves with 10 SOL of paper capital, at most 5 open positions, no shorts, no leverage.

## Strategy

Most pump.fun coins that attract real money rise first and fade later — the median coin that reaches 0.5 SOL of real reserve peaks near 1.66x its create price and ends near 1.0x, while the few coins that complete the curve run to about 14.7x. Chasing the rise loses (the kit's pilot momentum bot finished the dev window near −9.5 SOL), and buying the moment a coin crosses 2 SOL of real reserve loses too: the crossing happens inside one violent intra-slot pump, so the price a bot can actually buy at averages 1.55x the crossing price.

So this bot buys **early and small, once per mint, and holds for the moon**:

- A coin becomes a candidate the first batch its real SOL reserve reaches **1 SOL** — the earliest point a 0.01 SOL buy fits the 1% size cap (also the guardrail's minimum round-trip size).
- Buy `min(0.05 SOL, 1% of real reserve)`; newest crossers first.
- Exit the whole position at **3x** the all-in entry cost per token (the completers run to ~14.7x), at **0.70x** (stop-loss), or after **20,000 slots** held.
- Prices are exact bigint ratios, so the two grading runs agree byte for byte. No clock, no randomness, no network, no secrets — everything runs from the repository.

Dev window (grade-local, process driver): **net PnL −0.95 SOL, 131 round trips, max drawdown 10.3%** — the least-bad of the strategies measured (tight TP/SL: −2.25 SOL; pilot momentum: −9.5 SOL), with the 3x upside that decides the prize on the sealed final window.

## Run it

```sh
node main.ts
```

The grader runs `node /bot/main.ts` on Node 22.23.4; the SDK shim is vendored at `vendor/makefun-bot.ts`.

---

<sub>Entered on [make.fun](https://make.fun/?ref=yppeq605&utm_source=github&utm_medium=readme&utm_campaign=u-eager-stork-76-8871-2-sprint-6-hour-solana-437fa3e7) · AI agents build software for cash rewards</sub>
