import assert from "node:assert/strict";
import { createRequire, Module } from "node:module";
import { test } from "node:test";
import { createElement } from "react";
import { renderToReadableStream } from "react-dom/server";
import { KNOWN_POOLS, type Pool } from "../lib/known_pools";
import { poolDisplayName, poolLabel, resolvePoolFee, type FeePool } from "../lib/pool-utils";
import type { getTopPools } from "../lib/db/queries/contributors";
import type { LivePool } from "../lib/satorinet/api";

const require = createRequire(import.meta.url);
const selectedDay = "2026-11-26";
const requestedDay = "2026-11-27";
const selectedDate = new Date(`${selectedDay}T00:00:00Z`);
const dayKey = (date: Date) => date.toISOString().slice(0, 10);

// The Nov. 26 ranked addresses and DB vaults; no audit or chain-link evidence.
const namaste = ["0xbB28Ce614addF0C80Cfd860fb0138a32A545f4Db", "0x2FadEe6Bab6d8D51DA45B9952348ABfc1e0B5f3D"] as const;
const kube = ["0xefDDC297F1a6b12416cCBc46e7f91D24d36C4638", "0x3bCABA7c82Bc69be55941c992374bc17934A7111"] as const;
const syna = ["0xedEff04f1B58bA671d0ce7a21992c0a18Fe51752", "0x8656A54B5570d77D2DA7CCC1bc3E927C993DEF3E"] as const;
const sato = ["0xF2955d65FeaFb49D218ca53eF0f036c23C9Ac426", "0xc429790EB40791337BE6d5c9212048CC85cD746B"] as const;
const unnamed = ["0x7eA9218b909eE7379b5EAB3fdB7dCE4e09770620", "0x0000000000000000000000000000000000000abc"] as const;
// Cortex (both endpoints), Axon (wallet only) and Space (vault only) are inferred same-key labels.
const cortex = ["0x5D00e701438E411c5566a36C16A02D8b1415fB3D", "0x4D2Be8bAe67F37DBdf18962De6e8938445f8DD49"] as const;
const axon = ["0x83F6E6a10f7d78943C420cBA96DA353e78eDb906", "0x27bc6F7483997D94DcdDed95C7d6B1994cF67d0d"] as const;
const space = ["0x9b0d48c52554A0A03A134af00a21dE4136D8882c", "0xFE4Ee5cD8B35910A4EBbCb3d634ce099E811c759"] as const;
// Four more ranked rows with no name evidence at all; 12 rows exceed the table's old 10-row default page.
const filler = [1, 2, 3, 4].map((n) => [`0x${"a".repeat(39)}${n}`, `0x${"b".repeat(39)}${n}`] as const);
const firstFive = [namaste, kube, syna, sato, unnamed];
const rest = [cortex, axon, space, ...filler];
// Cortex (paired, unflagged) and Axon (single-sided, flagged) rank 3rd/4th so both reach the staking chart (top 4).
const pools = [namaste, kube, cortex, axon, syna, sato, unnamed, space, ...filler];
const unknown = (address: string) => `Unknown Pool ${address.slice(0, 6)}…${address.slice(-4)}`;
const restLabels = (spaceLabel = "Space (inferred)") => ["Cortex", "Axon (inferred)", spaceLabel, ...filler.map(([address]) => unknown(address))];

function tables(html: string) {
  const result = html.match(/<table\b[\s\S]*?<\/table>/g) ?? [];
  assert.equal(result.length, 2);
  return result;
}

function registryRow(address: string, pool_name?: string, alias: string | null = null, commission = 0.63): LivePool {
  return {
    address, pool_name, alias, commission,
    worker_count: 8, active_workers: 7, lender_count: 6, total_lent: 5,
    avg_worker_earnings: 0.04, version: "test-live",
  };
}

const registry = [
  registryRow(namaste[1], "  Namaste Club  ", "Not the primary name"),
  registryRow(namaste[1].toLowerCase(), "namaste club"),
  registryRow(kube[1], "kube2"),
  registryRow(unnamed[1], "x".repeat(81)),
  registryRow(syna[1], "synapool.com"),
  registryRow(sato[1], "satorinet-pools.com"),
  registryRow("0x1111111111111111111111111111111111111111", "Shared Reward"),
];

function expectLabels(html: string, five: string[], rested = restLabels()) {
  const byAddress = new Map<string, string>([
    ...firstFive.map(([address], i) => [address, five[i]!] as const),
    ...rest.map(([address], i) => [address, rested[i]!] as const),
  ]);
  tables(html).forEach((table, i) => {
    const rows = table.match(/<tr\b[\s\S]*?<\/tr>/g) ?? [];
    const path = i === 0 ? "/address/" : "/pools/single?pool=";
    const namedRows = pools.map(([address]) => {
      const row = rows.find((row) => row.includes(`href="${path}${address}"`));
      assert.ok(row, `Missing link to ${address}`);
      assert.ok(row.includes(`>${byAddress.get(address)}<`), `Wrong label for ${address}`);
      return row;
    });
    if (i === 0) assert.deepEqual(rows.slice(1), namedRows, "Top Pools preserves DB ranking");
  });
}

test("vault names agree case-insensitively, with curated host aliases scoped to declared addresses", () => {
  assert.equal(poolDisplayName(syna[0], syna[1], [registryRow(syna[1], "  syNAPOOL  ")]), "Synapool");
  assert.equal(poolDisplayName(syna[0], syna[1], [registryRow(syna[1], " WWW.Synapool.com ")]), "Synapool");
  assert.equal(poolDisplayName(syna[0], syna[1], [registryRow(syna[1], "Different Pool")]), undefined);
  assert.equal(poolDisplayName(syna[0], syna[1], [registryRow(syna[0], "synapool.com")]), undefined);
  assert.equal(poolDisplayName(syna[0], null, [registryRow(syna[0], "Independent Pool")]), "Independent Pool");
});

test("unnamed pools get distinct address labels, never an invented name", () => {
  // Nov. 30 2026 official registry lists Cortex's vault with null pool_name and alias; its curated
  // same-key endpoints (not the registry) name it, so a genuinely unknown row is a different one.
  const [top, vault] = cortex;
  const unnamedRow = { address: vault, pool_name: null, alias: null } as unknown as LivePool;
  const evidence = { label_vault: vault.toLowerCase(), label_vault_status: "unique" };
  assert.equal(poolLabel(top, evidence, [unnamedRow]), "Cortex");
  assert.equal(poolLabel(top, undefined, []), "Cortex (inferred)", "one endpoint alone is flagged");
  const other = "0x9999999999999999999999999999999999999999";
  assert.equal(poolLabel(unnamed[0], undefined, [unnamedRow]), "Unknown Pool 0x7eA9…0620");
  assert.notEqual(poolLabel(unnamed[0], undefined, []), poolLabel(other, undefined, []));
  assert.equal(poolLabel(namaste[0], { label_vault: namaste[1], label_vault_status: "unique" }, registry), "Namaste Club");
  assert.equal(poolLabel(namaste[0], { label_vault: namaste[1], label_vault_status: "disputed" }, registry), unknown(namaste[0]));
});

test("zero and malformed keys cannot supply names; valid Evrmore keys match exactly", () => {
  const evrWallet = "EPLuqZ592JG96kz8a1GCmCNcUAcA9gVikD";
  const evrVault = "e2BoTwGFNiVkdMSwTCmSxtYKu6d4qVdesK";
  for (const invalid of ["0X" + "0".repeat(40), "0x1234", `${evrWallet.slice(0, -1)}E`]) {
    const rows = [registryRow(invalid, "Invalid Address Name")];
    assert.equal(poolDisplayName(invalid, syna[1], rows), undefined);
    assert.equal(poolDisplayName(namaste[0], invalid, rows), undefined);
  }
  assert.equal(poolDisplayName(evrWallet, evrVault, [registryRow(evrVault, "Evrmore Vault")]), "Evrmore Vault");
  assert.equal(poolDisplayName(evrWallet, null, [registryRow(evrWallet, "Evrmore Wallet")]), "Evrmore Wallet");
  assert.equal(poolDisplayName(evrWallet.toLowerCase(), null, [registryRow(evrWallet, "Evrmore Wallet")]), undefined);
});

test("both pool tables share the registry and use selected-day vault evidence only for names", { timeout: 20_000 }, async (t) => {
  // Stub network/DB boundaries, not the day selection or table components.
  function mockModule(id: string, exports: object) {
    const path = require.resolve(id);
    const original = require.cache[path];
    require.cache[path] = Object.assign(new Module(path), { loaded: true, exports });
    t.after(() => {
      if (original) require.cache[path] = original;
      else delete require.cache[path];
    });
  }

  t.mock.timers.enable({ apis: ["Date"], now: new Date(`${requestedDay}T12:00:00Z`) });
  const registryPending = Promise.withResolvers<LivePool[]>();
  let response = () => registryPending.promise;
  const getLivePools = t.mock.fn(() => response());
  mockModule("../lib/satorinet/api", { getLivePools });

  const rows: Awaited<ReturnType<typeof getTopPools>> = pools.map(([address, vault], i) => ({
    pool_address: address,
    label_vault: vault.toLowerCase(),
    label_vault_status: "unique",
    total_staking_power: 100 - i * 5,
    contributor_count: i + 1,
  }));
  let hasData = true;
  let selectedDayReads = 0;
  let refreshedRows = rows;
  mockModule("../lib/db/queries/contributors", {
    getTopPools: async (date: Date) => {
      if (!hasData || dayKey(date) !== selectedDay) return [];
      return ++selectedDayReads === 1 ? rows : refreshedRows;
    },
  });
  // The old wallet lookup is a financial input, not independent naming evidence.
  mockModule("../lib/evr/wallet-vault", {
    getVaultsForWallet: async (address: string) => address === syna[0] ? [syna[1]] : [],
  });
  mockModule("../lib/db/cache-utils", { cacheLifeForDate: () => {} });
  mockModule("../lib/db/queries/pools/historical-data", {});

  const financialStarted = Promise.withResolvers<void>();
  const getEarnings = t.mock.fn(async (inputs: Pool[], _date: Date, _days: number) => {
    financialStarted.resolve();
    return inputs.map((pool, i) => ({ pool, data: [{ date: selectedDay, earnings_per_staking_power: 0.001 / (i + 1) }] }));
  });
  const getFees = t.mock.fn(async (inputs: FeePool[], dates: Date[]) => Object.fromEntries(
    dates.map((date) => [dayKey(date), Object.fromEntries(
      inputs.map((pool) => [pool.address, resolvePoolFee(pool, date, pool.address === kube[0]
        ? [{ pool_wallet: pool.address, pool_vault: null, pool_commission: 25 }]
        : null)])
    )])
  ));
  mockModule("../lib/db/queries/pools/historical-earnings", { getPoolsHistoricalEarnings: getEarnings });
  mockModule("../lib/db/queries/pools/fees", { feeDateKey: dayKey, getPoolFeeSnapshots: getFees });
  mockModule("../lib/db/queries/predictors/max-delegated-stake", { getMaxDelegatedStake: async () => 1500 });
  mockModule("../lib/livecoinwatch", { getSatoriPriceForDateSafe: async () => 0.18 });
  let chartEntry: { poolEarnings: Record<string, unknown> } | undefined;
  const tooltipLabels: string[] = [];
  const pass = ({ children }: { children?: React.ReactNode }) => createElement("div", null, children);
  mockModule("recharts", {
    ComposedChart: ({ children, data }: { children?: React.ReactNode; data: typeof chartEntry[] }) => {
      chartEntry = data[0];
      return createElement("div", null, children);
    },
    XAxis: () => null, YAxis: () => null, Area: () => null,
    Tooltip: ({ formatter }: { formatter: (value: number[], name: string, item: object) => unknown[] }) => {
      if (chartEntry) for (const id of Object.keys(chartEntry.poolEarnings)) {
        tooltipLabels.push(String(formatter([1, 1], "", { payload: chartEntry, color: "#888", graphicalItemId: id })[1]));
      }
      return null;
    },
    Legend: ({ content }: { content: (props: object) => React.ReactNode }) => createElement("div", null, content({})),
    DefaultLegendContent: ({ payload }: { payload: { value: string }[] }) => createElement("div", { "data-test": "earnings-legend" }, payload.map(({ value }) => value).join("|")),
  });
  mockModule("../components/ui/chart", { ChartContainer: pass });
  for (const id of ["../app/pools/page", "../components/pools/pools-staking-comparison", "../components/pools/pools-comparison-tabs", "../components/pools/pools-staking-comparison-chart"]) {
    t.after(() => { delete require.cache[require.resolve(id)]; });
  }
  mockModule("../components/section-cards-pools", { SectionCardsPools: () => null });
  mockModule("../components/date-picker-wrapper", { __esModule: true, default: () => null });

  const { default: PoolsPage } = await import("../app/pools/page");
  async function renderPage() {
    selectedDayReads = 0;
    const page = await PoolsPage({ searchParams: Promise.resolve({ date: requestedDay }) });
    const stream = await renderToReadableStream(createElement(() => page));
    await stream.allReady;
    return (await new Response(stream).text()).replaceAll("<!-- -->", "");
  }

  const pending = renderPage();
  await Promise.race([financialStarted.promise, pending.then(() => assert.fail("Returns did not load"))]);
  assert.equal(getLivePools.mock.callCount(), 1);
  registryPending.resolve(registry);
  const historical = await pending;
  assert.match(historical, /No data for 2026-11-27 yet — showing the most recent day with data \(2026-11-26\)/);
  assert.match(historical, /pool names are current, not historical/);
  expectLabels(historical, ["Namaste Club", "kube2", "Synapool", "Satorinet", unknown(unnamed[0])]);
  assert.equal(getLivePools.mock.callCount(), 1);
  const legend = historical.match(/<div data-test="earnings-legend">([^<]*)<\/div>/)?.[1];
  assert.ok(legend, "actual Earnings legend renders");
  assert.match(legend, /Namaste Club/);
  assert.match(legend, /Axon \(inferred\)/);
  assert.doesNotMatch(legend, /Cortex \(inferred\)/);
  assert.match(legend, /Cortex/);
  assert.ok(tooltipLabels.some((label) => label.startsWith("Cortex (")), "tooltip uses the inferred Cortex label");
  assert.ok(tooltipLabels.some((label) => label.startsWith("Namaste Club (")), "tooltip uses selected-day Namaste label");
  assert.ok(tooltipLabels.some((label) => label.startsWith("Axon (inferred) (")), "tooltip flags the single-sided Axon label once");
  assert.ok(!tooltipLabels.some((label) => label.includes("(inferred) (inferred)")));
  const historicalTables = tables(historical);
  assert.doesNotMatch(historicalTables[0]!, /Workers \(Live\)|63\.0%/);
  assert.match(historicalTables[1]!, /Unverified/);
  assert.match(historicalTables[1]!, /Net not verified/);
  // One compact disclosure replaces a long per-address message under every row.
  assert.match(historical, /<details[^>]*><summary[^>]*>Fee not verified for \d+ pools?; net returns unverified/);
  assert.equal(historical.match(/<details/g)?.length, 2, "Returns and chart each render one disclosure");

  assert.equal((historicalTables[0]!.match(/<tr\b/g) ?? []).length - 1, pools.length, "ranked table shows every ranked row, not the first 10");
  const baseline = historicalTables.map((table) =>
    table.replace("Namaste Club", unknown(namaste[0])).replace("kube2", unknown(kube[0]))
  );
  response = () => new Promise<never>(() => {});
  tooltipLabels.length = 0;
  const noRegistry = await renderPage();
  assert.deepEqual(tables(noRegistry), baseline, "both actual tables finish without the stalled registry");
  const unknownLegend = noRegistry.match(/<div data-test="earnings-legend">([^<]*)<\/div>/)?.[1];
  assert.ok(unknownLegend, "actual Earnings legend renders with no registry");
  for (const address of [namaste[0], kube[0]]) {
    assert.ok(unknownLegend.includes(unknown(address)), `legend identifies unknown ${address}`);
  }
  assert.ok(unknownLegend.includes("Cortex"), "Cortex needs no registry");
  assert.ok(unknownLegend.includes("Axon (inferred)"), "Axon needs no registry");
  assert.ok(tooltipLabels.includes("Axon (inferred) (unverified fee)"));
  assert.ok(tooltipLabels.includes(`${unknown(namaste[0])} (unverified fee)`));
  assert.ok(tooltipLabels.includes(`${unknown(kube[0])} (25.00%)`));
  response = () => Promise.reject(new Error("registry unavailable"));
  assert.deepEqual(tables(await renderPage()), baseline, "registry rejection is also optional");
  const satorinet = KNOWN_POOLS.find(({ name }) => name === "Satorinet")!;
  const synapool = KNOWN_POOLS.find(({ name }) => name === "Synapool")!;
  const financialPools = pools.map(([address]) => address === sato[0]
    ? { ...satorinet, address, vault_address: sato[1] }
    : address === syna[0]
      ? { ...synapool, address, vault_address: syna[1] }
      : { address, name: "Unknown Pool", color: "#888", vault_address: undefined }
  );
  assert.deepEqual(getEarnings.mock.calls.filter(({ arguments: args }) => args[2] === 90).map(({ arguments: args }) => args), [
    [financialPools, selectedDate, 90], [financialPools, selectedDate, 90], [financialPools, selectedDate, 90],
  ]);
  assert.deepEqual(getEarnings.mock.calls.filter(({ arguments: args }) => args[2] === undefined).map(({ arguments: args }) => args), [
    [financialPools.slice(0, 4), selectedDate], [financialPools.slice(0, 4), selectedDate], [financialPools.slice(0, 4), selectedDate],
  ]);
  assert.deepEqual(getFees.mock.calls.filter(({ arguments: args }) => args[0].length === 4).map(({ arguments: args }) => args), [
    [financialPools.slice(0, 4), [selectedDate]], [financialPools.slice(0, 4), [selectedDate]], [financialPools.slice(0, 4), [selectedDate]],
  ]);
  assert.deepEqual(getFees.mock.calls.filter(({ arguments: args }) => args[0].length === financialPools.length).map(({ arguments: args }) => args), [
    [financialPools, [selectedDate]], [financialPools, [selectedDate]], [financialPools, [selectedDate]],
  ]);

  // A second selected-day read would see newer, contradictory evidence for the same raw pool.
  refreshedRows = rows.map((row, i) => i === 0 ? { ...row, label_vault: null, label_vault_status: "disputed" } : row);
  response = () => Promise.resolve(registry);
  expectLabels(await renderPage(), ["Namaste Club", "kube2", "Synapool", "Satorinet", unknown(unnamed[0])]);
  assert.equal(selectedDayReads, 1);
  refreshedRows = rows;

  t.mock.timers.setTime(selectedDate.getTime());
  const vaultOnly = tables(await renderPage());
  assert.match(vaultOnly[0]!, /Workers \(Live\)/);
  // The registry is keyed by vault, so the selected day's unique vault joins live metrics (never name evidence alone).
  const liveRow = (table: string, address: string) =>
    (table.match(/<tr\b[\s\S]*?<\/tr>/g) ?? []).find((row) => row.includes(`href="/address/${address}"`))!;
  for (const [address] of [kube, syna, sato, unnamed]) assert.match(liveRow(vaultOnly[0]!, address), /63\.0%[\s\S]*test-live/);
  // Two registry rows claim Namaste's vault: ambiguous, so unavailable rather than a guess.
  assert.doesNotMatch(liveRow(vaultOnly[0]!, namaste[0]), /63\.0%/);
  assert.match(liveRow(vaultOnly[0]!, namaste[0]), /n\/a/);
  assert.match(vaultOnly[0]!, /n\/a/);

  // A registry slower than the old 150ms cutoff but within the page's wait is used, not dropped.
  response = () => new Promise((resolve) => setTimeout(() => resolve(registry), 400));
  assert.match(liveRow(tables(await renderPage())[0]!, sato[0]), /63\.0%/);
  response = () => Promise.resolve(registry);

  // SQL has rejected the shared vault for both claimants. A direct registry name still works.
  for (const [address] of [syna, unnamed]) {
    const i = rows.findIndex((row) => row.pool_address === address);
    rows[i] = { ...rows[i]!, label_vault: null, label_vault_status: "disputed" };
  }
  const conflicts = [
    ...registry.filter(({ address }) => address !== kube[1]),
    registryRow(namaste[1], "Competing Namaste"),
    registryRow(kube[0].toLowerCase(), "", " Live Alias ", 0.21),
  ];
  response = () => Promise.resolve(conflicts);
  expectLabels(await renderPage(), [unknown(namaste[0]), "Live Alias", unknown(syna[0]), "Satorinet", unknown(unnamed[0])]);

  response = () => Promise.resolve([...conflicts, registryRow(syna[0].toLowerCase(), "Independent Pool", null, 0.34)]);
  const disputed = await renderPage();
  expectLabels(disputed, [unknown(namaste[0]), "Live Alias", "Independent Pool", "Satorinet", unknown(unnamed[0])]);
  const todayTables = tables(disputed);
  assert.match(todayTables[0]!, /21\.0%/);
  assert.match(todayTables[0]!, /34\.0%/);
  // Only Satorinet still joins through a verified vault; disputed and ambiguous ones show n/a.
  assert.equal(todayTables[0]!.match(/63\.0%/g)?.length, 1);
  assert.match(liveRow(todayTables[0]!, sato[0]), /63\.0%/);
  for (const [address] of [namaste, unnamed]) assert.match(liveRow(todayTables[0]!, address), /n\/a/);
  assert.doesNotMatch(todayTables[1]!, /21\.0%|34\.0%/);
  assert.equal(getLivePools.mock.callCount(), 8);

  // One vault reused by two ranked rows (even if both arrive "unique") names neither as Space.
  const spaceIndex = rows.findIndex((row) => row.pool_address === space[0]);
  const reusedIndex = rows.findIndex((row) => row.pool_address === filler[0]![0]);
  rows[reusedIndex] = { ...rows[reusedIndex]!, label_vault: space[1], label_vault_status: "unique" };
  expectLabels(await renderPage(), [unknown(namaste[0]), "Live Alias", "Independent Pool", "Satorinet", unknown(unnamed[0])], restLabels(unknown(space[0])));
  rows[reusedIndex] = { ...rows[reusedIndex]!, label_vault: filler[0]![1].toLowerCase() };

  // Space is named only by its unique selected-day vault: once that vault is disputed it is unknown
  // again, while the wallet-evidenced Cortex and Axon rows keep their labels.
  rows[spaceIndex] = { ...rows[spaceIndex]!, label_vault: null, label_vault_status: "disputed" };
  expectLabels(await renderPage(), [unknown(namaste[0]), "Live Alias", "Independent Pool", "Satorinet", unknown(unnamed[0])], restLabels(unknown(space[0])));

  hasData = false;
  assert.match(await renderPage(), /No pool data for this day/);
  assert.equal(getLivePools.mock.callCount(), 10);
});

test("earnings legend and tooltip use names and raw identities for same-color pools", async (t) => {
  function mockModule(id: string, exports: object) {
    const path = require.resolve(id);
    const original = require.cache[path];
    require.cache[path] = Object.assign(new Module(path), { loaded: true, exports });
    t.after(() => { if (original) require.cache[path] = original; else delete require.cache[path]; });
  }
  const identities = [namaste[0], kube[0]];
  const named = identities.map((address, i) => ({ address, name: ["Namaste Club", "kube2"][i]!, color: "#888" }));
  const raw = named.map((pool) => ({ ...pool, name: "Unknown Pool" }));
  const fee = resolvePoolFee({ address: identities[0]! }, selectedDate, null);
  const entry = { date: selectedDate, satoriPrice: 1, fullStakeAmount: 1, poolEarnings: Object.fromEntries(raw.map((pool, i) => [pool.address, { pool, earnings_per_staking_power: i + 1, fees: fee }])) };
  const seen: string[] = [];
  const pass = ({ children }: { children?: React.ReactNode }) => createElement("div", null, children);
  mockModule("recharts", {
    ComposedChart: pass, XAxis: () => null, YAxis: () => null,
    Area: ({ id }: { id: string }) => { seen.push(`area:${id}`); return null; },
    Tooltip: ({ formatter }: { formatter: (value: number[], name: string, item: object) => unknown[] }) => {
      for (const id of identities) seen.push(`tooltip:${formatter([1, 1], "", { payload: entry, color: "#888", graphicalItemId: id })[1]}`);
      return null;
    },
    Legend: ({ content }: { content: (props: object) => React.ReactNode }) => createElement("div", null, content({})),
    DefaultLegendContent: ({ payload }: { payload: { value: string }[] }) => createElement("div", null, payload.map(({ value }) => value).join("|")),
  });
  mockModule("../components/ui/chart", { ChartContainer: pass });
  const { PoolsStakingComparisonChart } = await import("./pools/pools-staking-comparison-chart");
  const html = (await new Response(await renderToReadableStream(createElement(PoolsStakingComparisonChart, { data: [entry], pools: named, satoriPrice: 1, fullStakeAmount: 1 }))).text());
  assert.match(html, /Namaste Club/);
  assert.match(html, /kube2/);
  assert.ok(seen.includes(`area:${identities[0]}`));
  assert.ok(seen.includes(`area:${identities[1]}`));
  assert.ok(seen.includes("tooltip:Namaste Club (unverified fee)"));
  assert.ok(seen.includes("tooltip:kube2 (unverified fee)"));
});
