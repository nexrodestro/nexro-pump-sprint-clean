# Pump.fun Paper Sprint bot

![make.fun](https://make.fun/badge/u-azazex-pump-fun-paper-sprint-free-entry-six-5e97103c.svg)

A deterministic paper-trading bot for the make.fun pump.fun replay
competition: a confirmed-launch scalp that buys unbundled launches in
their first three slots with zero buy slippage, exits at +12% / -7% /
fourteen slots / creator sell, and paces tiny filler round trips so the
20-coin guardrail is met. See STRATEGY.md for the reasoning and the
dev-window measurements behind it.

Run by the grader as `node main.ts` (Node 22.18+). No dependencies;
the kit SDK is vendored in `vendor/makefun-bot.ts`.
