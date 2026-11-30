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
  assert.doesNotMatch(html, /using configured fee/);
  assert.match(html, /no commission deducted/i);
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
  assert.match(configuredHtml, /using configured fee/);
  assert.doesNotMatch(configuredHtml, /no configured fee|no commission deducted/);
  const missingHtml = render(missing);
  assert.match(missingHtml, /Unverified/);
  assert.match(missingHtml, /no configured fee/);
  assert.match(missingHtml, /no commission deducted, so net is not verified/i);
  const zeroHtml = render(zero);
  assert.equal(zero.source, "audit");
  assert.equal(zero.warning, undefined);
  assert.match(zeroHtml, /Audit 0%/);
  assert.doesNotMatch(zeroHtml, /Unverified|no commission deducted|using configured fee/);

  const mixed = renderToStaticMarkup(createElement(PoolReturnsTable, {
    series: [{ address, name: "Fixture", days: [
      { date: "2026-09-18", eps: 0.001, fee: configured },
      { date: "2026-09-19", eps: 0.001, fee: missing },
    ] }], satoriPrice: 1, fullStakeAmount: 1,
  }));
  assert.match(mixed, /Mixed/);
  assert.match(mixed, /using configured fee/);
  assert.match(mixed, /no commission deducted, so net is not verified/i);
});

test("repeated days collapse into one accessible per-pool disclosure that keeps the uncertainty visible", () => {
  const address = "0x5D00e701438E411c5566a36C16A02D8b1415fB3D";
  const fee = resolvePoolFee({ address }, new Date("2026-10-31T00:00:00Z"), null);
  const days = ["2026-10-30", "2026-10-31", "2026-11-01"].map((date) => ({ date, eps: 0.001, fee }));
  const html = renderToStaticMarkup(createElement(PoolReturnsTable, {
    series: [{ address, name: "Unknown Pool", days }], satoriPrice: 1, fullStakeAmount: 1,
  }));
  assert.equal(html.match(/<details/g)?.length, 1);
  assert.equal(html.split(fee.warning!).length - 1, 1, "one entry per pool and reason, not per day");
  assert.match(html, /<summary[^>]*>Fee not verified for 1 pool; net returns unverified — details<\/summary>/);
  assert.match(html, /Net not verified/);
  assert.ok(!fee.warning!.includes(address));
  assert.ok(html.includes(`<code class="break-all">${address}</code>`), "full address stays in the details");
});
