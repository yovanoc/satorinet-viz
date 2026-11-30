import assert from "node:assert/strict";
import { createRequire, Module } from "node:module";
import { test } from "node:test";
import { createElement } from "react";
import { renderToReadableStream } from "react-dom/server";
import type { getTopPools } from "../lib/db/queries/contributors";
import type { AuditStakerRow } from "../lib/satorinet/audit";
import type { LivePool } from "../lib/satorinet/api";

const require = createRequire(import.meta.url);
const today = "2026-11-30";
const past = "2026-11-26";
const dayKey = (date: Date) => date.toISOString().slice(0, 10);

// Raw key first, DB vault second. 5D00 is Cortex (same-key curated); the Nov. 30 registry lists its vault with no name.
const synapool = ["0xedEff04f1B58bA671d0ce7a21992c0a18Fe51752", "0x8656A54B5570d77D2DA7CCC1bc3E927C993DEF3E"] as const;
const unnamedA = ["0x5D00e701438E411c5566a36C16A02D8b1415fB3D", "0x4D2Be8bAe67F37DBdf18962De6e8938445f8DD49"] as const;
const unnamedB = ["0x7eA9218b909eE7379b5EAB3fdB7dCE4e09770620", "0x0000000000000000000000000000000000000abc"] as const;
const pools = [synapool, unnamedA, unnamedB];

const liveRow = (address: string, pool_name: string | null, commission: number): LivePool => ({
  address, pool_name: pool_name as string, alias: null, commission, version: "live-v",
  worker_count: 9, active_workers: 8, lender_count: 7, total_lent: 5, avg_worker_earnings: 0.04,
});
const registry = [liveRow(synapool[1], "synapool.com", 0.34), liveRow(unnamedA[1], null, 0.21)];

// Public audit shape: the raw key is pool_alias, pool_wallet is a different address.
const audit = (commission: number) =>
  [{ pool_alias: synapool[0], pool_wallet: synapool[1], pool_vault: null, pool_commission: commission }] as unknown as AuditStakerRow[];
const auditByDay: Record<string, AuditStakerRow[]> = { "2026-11-29": audit(10), [today]: audit(1) };

test("/pools shows distinct names, dated audited fees and honest live metrics together", { timeout: 20_000 }, async (t) => {
  const mock = (id: string, exports: object) => {
    const path = require.resolve(id);
    const original = require.cache[path];
    require.cache[path] = Object.assign(new Module(path), { loaded: true, exports });
    t.after(() => { if (original) require.cache[path] = original; else delete require.cache[path]; });
  };
  t.mock.timers.enable({ apis: ["Date"], now: new Date(`${today}T12:00:00Z`) });

  // Only external reads are faked: registry, DB, audit, price. Name, fee, join and render code are real.
  mock("../lib/satorinet/api", {
    getLivePools: async () => registry,
    getSatoriPriceLive: async () => ({ price: 0.2443, source: "uniswap", updated_at: 1796022033 }),
  });
  mock("../lib/satorinet/audit", { getAuditStakers: async (date: Date) => auditByDay[dayKey(date)] ?? null });
  const rows: Awaited<ReturnType<typeof getTopPools>> = pools.map(([address, vault], i) => ({
    pool_address: address, label_vault: vault.toLowerCase(), label_vault_status: "unique",
    total_staking_power: 50 - i * 10, contributor_count: i + 1,
  }));
  mock("../lib/db/queries/contributors", {
    getTopPools: async (date: Date) => [today, past].includes(dayKey(date)) ? rows : [],
  });
  mock("../lib/evr/wallet-vault", { getVaultsForWallet: async () => [] });
  mock("../lib/db/cache-utils", { cacheLifeForDate: () => {} });
  mock("../lib/db/queries/pools/historical-data", {});
  mock("../lib/db/queries/pools/historical-earnings", {
    getPoolsHistoricalEarnings: async (inputs: { address: string }[], date: Date) => inputs.map((pool) => ({
      pool,
      // The selected day and the one before it.
      data: [dayKey(new Date(date.getTime() - 864e5)), dayKey(date)].map((date) => ({ date, earnings_per_staking_power: 0.001 })),
    })),
  });
  mock("../lib/db/queries/predictors/max-delegated-stake", { getMaxDelegatedStake: async () => 1500 });
  mock("../lib/livecoinwatch", { getSatoriPriceForDateSafe: async () => null });
  mock("../lib/db/queries/predictors/mining-earnings", { getDailyMiningEarnings: async () => null });
  mock("../lib/db/queries/predictors/worker-reward-avg", { getWorkerRewardAverage: async () => ({ row_count: 0 }) });
  mock("../lib/db/queries/predictors/worker-count-earnings", { getWorkerCountWithEarnings: async () => 0 });
  const pass = ({ children }: { children?: React.ReactNode }) => createElement("div", null, children);
  mock("recharts", { ComposedChart: pass, XAxis: () => null, YAxis: () => null, Area: () => null, Tooltip: () => null, Legend: () => null });
  mock("../components/ui/chart", { ChartContainer: pass });
  mock("../components/date-picker-wrapper", { __esModule: true, default: () => null });
  for (const id of ["../app/pools/page"]) t.after(() => { delete require.cache[require.resolve(id)]; });

  const { default: PoolsPage } = await import("../app/pools/page");
  async function render(date: string) {
    const page = await PoolsPage({ searchParams: Promise.resolve({ date }) });
    const stream = await renderToReadableStream(createElement(() => page));
    await stream.allReady;
    return (await new Response(stream).text()).replaceAll("<!-- -->", "");
  }
  const rowOf = (table: string, address: string) =>
    (table.match(/<tr\b[\s\S]*?<\/tr>/g) ?? []).find((row) => row.includes(address))!;

  const html = await render(today);
  const [top, returns] = html.match(/<table\b[\s\S]*?<\/table>/g)!;

  // 1. Names: verified name, else distinct address labels linking the raw address in both tables.
  const labelA = "Cortex"; // inferred display label only; its fee and registry join stay unverified/unchanged below
  const labelB = "Unknown Pool 0x7eA9…0620";
  for (const [table, path] of [[top!, "/address/"], [returns!, "/pools/single?pool="]] as const) {
    for (const [address, label] of [[synapool[0], "Synapool"], [unnamedA[0], labelA], [unnamedB[0], labelB]]) {
      const row = rowOf(table, `href="${path}${address}"`);
      assert.ok(row?.includes(`>${label}<`), `${address} is labelled ${label}`);
    }
  }
  assert.doesNotMatch(html, />Unknown Pool</);

  // 2. Fees: the audit alias supplies the dated fee; unmatched pools stay unverified with a native summary.
  assert.match(rowOf(returns!, synapool[0]), />Audit 1%</);
  assert.doesNotMatch(rowOf(returns!, synapool[0]), /Net not verified/);
  for (const address of [unnamedA[0], unnamedB[0]]) {
    assert.match(rowOf(returns!, address), /Unverified[\s\S]*Net not verified/);
  }
  assert.match(html, /<details[^>]*><summary[^>]*>Fee not verified for 2 pools; net returns unverified/);
  assert.doesNotMatch(html, /<summary[^>]*>[^<]*Synapool/);

  // 3. Live metrics: registry values only where the join is unambiguous; others n/a; live price is not a USD conversion.
  assert.match(rowOf(top!, synapool[0]), /34\.0%[\s\S]*live-v/);
  assert.match(rowOf(top!, unnamedA[0]), /21\.0%/);
  assert.match(rowOf(top!, unnamedB[0]), /n\/a/);
  assert.match(html, /Live columns are the current satorinet\.io registry snapshot \(2 of 3 pools listed\)/);
  assert.match(html, /Staking power and contributors are the 2026-11-30 UTC snapshot/);
  assert.match(html, /Satori Price \(live\)[\s\S]*\$0\.24/);
  assert.match(html, /USD conversions are not shown/);

  // A past day shows no live columns and no dated USD it does not have; names and fees still hold.
  const old = await render(past);
  const [oldTop, oldReturns] = old.match(/<table\b[\s\S]*?<\/table>/g)!;
  assert.doesNotMatch(oldTop!, /Workers \(Live\)|34\.0%|live-v/);
  assert.match(old, /Live registry columns are shown only when the selected day is today \(UTC\)/);
  assert.match(old, /Staking power and contributors are the 2026-11-26 UTC snapshot/);
  assert.match(old, /No Satori price available for 2026-11-26 UTC/);
  assert.doesNotMatch(old, /Satori Price \(live\)|\$0\.24/);
  assert.ok(rowOf(oldTop!, unnamedA[0]).includes(`>${labelA}<`));
  assert.match(rowOf(oldReturns!, synapool[0]), /Unverified/, "a day without audit never inherits another day's fee");
});
