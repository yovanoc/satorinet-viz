import assert from "node:assert/strict";
import { createRequire, Module } from "node:module";
import { test } from "node:test";
import { createElement } from "react";
import { renderToReadableStream } from "react-dom/server";

const require = createRequire(import.meta.url);

type Inputs = { price: number | null; live: unknown; earnings: unknown; count?: number; rows?: number };
let inputs: Inputs;

// Each test file runs in its own process, so the stubs are installed once for the module's lifetime.
const mocks: Record<string, object> = {
  "../lib/livecoinwatch": { getSatoriPriceForDateSafe: async () => inputs.price },
  "../lib/satorinet/api": { getSatoriPriceLive: async () => inputs.live },
  "../lib/db/queries/predictors/mining-earnings": { getDailyMiningEarnings: async () => inputs.earnings },
  "../lib/db/queries/predictors/worker-reward-avg": {
    getWorkerRewardAverage: async () => ({ reward_avg: 0.25, sum_rewards: 700, avg_distance: 1, row_count: inputs.rows ?? 3 }),
  },
  "../lib/db/queries/predictors/worker-count-earnings": { getWorkerCountWithEarnings: async () => inputs.count ?? 0 },
  "../lib/db/queries/predictors/max-delegated-stake": { getMaxDelegatedStake: async () => 250 },
};
for (const [id, exports] of Object.entries(mocks)) {
  const path = require.resolve(id);
  require.cache[path] = Object.assign(new Module(path), { loaded: true, exports });
}

async function render(next: Inputs) {
  inputs = next;
  const { SectionCardsPools } = await import("./section-cards-pools");
  const today = new Date();
  const date = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()));
  const page = await SectionCardsPools({ date });
  const stream = await renderToReadableStream(createElement(() => page));
  await stream.allReady;
  return (await new Response(stream).text()).replaceAll("<!-- -->", "");
}

test("no predictor rows or dated price read unavailable, not zero", async () => {
  const html = await render({
    price: null,
    live: { price: 0.2443, source: "uniswap", updated_at: 1796022033 },
    earnings: null,
    rows: 0,
  });
  assert.match(html, /Satori Price \(live\)/);
  assert.match(html, /\$0\.24/);
  assert.match(html, /USD conversions are not shown/);
  assert.equal(html.match(/Unavailable/g)?.length, 5, "two neuron and three worker metrics");
  assert.match(html, /No predictor rows recorded for \d{4}-\d{2}-\d{2} UTC; unavailable, not zero/);
  assert.doesNotMatch(html, /\$NaN|>0</);
});

test("rows with no worker earnings are a reported zero, with the average not applicable", async () => {
  const html = await render({
    price: null,
    live: null,
    earnings: null,
    rows: 3,
  });
  assert.match(html, /Predictor rows exist for \d{4}-\d{2}-\d{2} UTC but none report worker earnings above 0/);
  assert.match(html, />0</, "workers with earnings is a real 0");
  assert.match(html, /0<div[^>]*>SATORI · USD unavailable/, "total worker earnings is a real 0 SATORI");
  assert.match(html, /n\/a<div[^>]*>no workers with earnings/);
  assert.match(html, /0\.25/, "neuron rewards still render");
  assert.doesNotMatch(html, /Unavailable<\/div>[\s\S]*No predictor rows/);
  assert.equal(html.match(/Unavailable/g)?.length, 1, "only the price is unavailable");
});

test("recorded values and a dated price render normally; no live price means unavailable", async () => {
  const dated = await render({
    price: 0.2,
    live: null,
    earnings: { total_miner_earned: 10, avg_miner_earned: 2 },
    count: "5" as unknown as number, // pg returns count() as a string
  });
  assert.match(dated, /\$0\.20/);
  assert.match(dated, /\$2\.00/);
  assert.match(dated, />5</);
  assert.doesNotMatch(dated, /Unavailable/);

  const none = await render({ price: null, live: null, earnings: null });
  assert.match(none, /No Satori price available for/);
});
