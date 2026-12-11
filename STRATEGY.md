# Strategy

Confirmed-launch scalp on pump.fun bonding curves, built from measuring
the dev window (128k events, 1,222 launches).

What the data said:

- Chasing confirmed momentum loses badly: buying after a curve reaches
  15-40 SOL of real reserve with strong recent flow, then laddering in,
  lost most of the 10 SOL stake on the dev window. The crowd is already
  in; exits happen after the dump.
- Holding launches loses: the median launch ends near zero reserve.
  Only about 3% complete the curve.
- The house pilot bots lose on dev too (sniper -0.46 SOL, momentum
  -9.58 SOL, reversion -3.91 SOL), so the bar is a small positive PnL
  with the guardrails met, not a moonshot.

What survived: a very short scalp on launches that are not bundled.
In the first three slots, at most two non-creator wallets have bought
and the creator's own buy is at most 0.7 SOL, yet the curve already
holds at least 2 SOL of real reserve. Buy the largest slice the
per-batch cap allows (1% of real reserve, at most 0.3 SOL) with zero
buy slippage, so the fill only happens if the price has not run away
during the two-slot latency; that slippage filter alone cut the
simulated loss by more than half. Exit fast: +12% take-profit, -7%
stop, fourteen slots maximum, or immediately if the creator sells.

Guardrail pacing: round trips of at least 0.01 SOL on at least 20
coins, max drawdown at most 50%, prize only if net PnL > 0. The scalp
trades roughly 40 coins on the 24-hour dev window, which may be under
20 in the six-hour final, so after the first half hour the bot tops up
with tiny 0.012 SOL round trips on liquid curves (real reserve at
least 25 SOL), one at a time, sold on the next batch, until 24 coins
are counted.

Dev grade (grade-local, process driver): net PnL +0.053 SOL, max
drawdown 0.86%, 82 fills, 41 distinct coins. Deterministic: pure
function of the batches, no clock, no randomness, no network.
