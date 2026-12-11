// Entry point: a confirmed-launch scalp on pump.fun bonding curves.
// The strategy lives in strategy.ts; the wire protocol in the vendored
// kit SDK (vendor/makefun-bot.ts). Run by the grader as `node main.ts`.

import { runBot } from './vendor/makefun-bot.ts';
import { createStrategy } from './strategy.ts';

const strategy = createStrategy();

await runBot({
  onBatch: (state, batch) => strategy.onBatch(state, batch),
});
