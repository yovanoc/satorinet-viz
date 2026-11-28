import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { PoolReturnsTable } from "./pools/pool-returns-table";
import { KNOWN_POOLS } from "../lib/known_pools";
import { resolvePoolFee } from "../lib/pool-utils";

test("pool return rows visibly warn when audit fees are unavailable", () => {
  for (const pool of [KNOWN_POOLS[0]!, { address: "unknown-pool", name: "Unknown" }]) {
    const fee = resolvePoolFee(pool, new Date("2026-09-19T00:00:00Z"), null);
    const html = renderToStaticMarkup(createElement(PoolReturnsTable, {
      series: [{ address: pool.address, name: pool.name,
        days: [{ date: "2026-09-19", eps: 0.001, fee }] }],
      satoriPrice: 0.18,
      fullStakeAmount: 1500,
    }));
    assert.ok(fee.warning);
    assert.ok(html.includes(fee.warning), "Fallback warning must be visible in the rendered row");
    if (fee.source === "unknown") assert.ok(html.includes("Unverified"));
  }
});

test("unverified fees disclose the unchanged net calculation without claiming a configured fee", () => {
  const fee = resolvePoolFee({ address: "unknown-pool" }, new Date("2026-09-19T00:00:00Z"), null);
  const html = renderToStaticMarkup(createElement(PoolReturnsTable, {
    series: [{ address: "unknown-pool", name: "Unknown", days: [{ date: "2026-09-19", eps: 0.001, fee }] }],
    satoriPrice: 0.18, fullStakeAmount: 1500,
  }));
  assert.doesNotMatch(html, /using configured pool fee/);
  assert.match(html, /no commission was deducted/i);
  assert.match(html, /net is not verified/i);
});

test("configured fallback, missing fee, and audited zero render distinctly", () => {
  const date = new Date("2026-09-19T00:00:00Z");
  const address = "fee-fixture";
  const configured = resolvePoolFee({ address, staking_fees: [{ fees: { type: "percent", percent: 0.3 }, until: null }] }, date, null);
  const missing = resolvePoolFee({ address }, date, null);
  const zero = resolvePoolFee({ address }, date, [{ pool_wallet: address, pool_vault: null, pool_commission: 0 }]);
  const render = (fee: typeof missing) => renderToStaticMarkup(createElement(PoolReturnsTable, {
    series: [{ address, name: "Fixture", days: [{ date: "2026-09-19", eps: 0.001, fee }] }],
    satoriPrice: 1, fullStakeAmount: 1,
  }));
  const configuredHtml = render(configured);
  assert.equal(configured.source, "known");
  assert.match(configuredHtml, /Configured 30%/);
  assert.match(configuredHtml, /using configured pool fee/);
  assert.doesNotMatch(configuredHtml, /no configured pool fee|no commission was deducted/);
  const missingHtml = render(missing);
  assert.match(missingHtml, /Unverified/);
  assert.match(missingHtml, /no configured pool fee/);
  assert.match(missingHtml, /no commission was deducted.*Net is not verified/i);
  const zeroHtml = render(zero);
  assert.equal(zero.source, "audit");
  assert.equal(zero.warning, undefined);
  assert.match(zeroHtml, /Audit 0%/);
  assert.doesNotMatch(zeroHtml, /Unverified|no commission was deducted|using configured pool fee/);

  const mixed = renderToStaticMarkup(createElement(PoolReturnsTable, {
    series: [{ address, name: "Fixture", days: [
      { date: "2026-09-18", eps: 0.001, fee: configured },
      { date: "2026-09-19", eps: 0.001, fee: missing },
    ] }], satoriPrice: 1, fullStakeAmount: 1,
  }));
  assert.match(mixed, /Mixed/);
  assert.match(mixed, /using configured pool fee/);
  assert.match(mixed, /no commission was deducted.*Net is not verified/i);
});
