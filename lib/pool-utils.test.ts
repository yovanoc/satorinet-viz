import { strict as assert } from "node:assert";
import { test } from "node:test";

import { KNOWN_POOLS, type Pool } from "./known_pools";
import {
  auditDateParam,
  parseAuditCommission,
  parsedAuditCacheKey,
} from "./satorinet/audit-parser";
import {
  applyFees,
  getAuditCommissionForPool,
  getPoolFeesForDate,
  normalizeLiveCommission,
  resolvePoolFee,
  addressesEqual,
  findKnownPool,
  isSamePool,
  knownVaultFor,
  mergeKnownPool,
  poolAddressForms,
  poolDisplayName,
  matchLivePools,
} from "./pool-utils";

const DATE = new Date("2026-01-15T00:00:00.000Z");

test("normalizes live and audit percentage-point contracts", () => {
  assert.equal(normalizeLiveCommission(21), 0.21);
  assert.equal(normalizeLiveCommission(40), 0.4);
  assert.equal(normalizeLiveCommission(1), 0.01);
  assert.equal(parseAuditCommission("21"), 21);
  assert.equal(parseAuditCommission("not-a-number"), null);
  assert.equal(parseAuditCommission("Infinity"), null);
  assert.equal(parseAuditCommission(""), null);
  assert.equal(auditDateParam(new Date("2026-01-15T23:59:00Z")), "2026-01-15");
  assert.equal(
    parsedAuditCacheKey("stakers", DATE),
    "satorinet:audit:stakers:v3:2026-01-15"
  );
  assert.equal(
    parsedAuditCacheKey("workers", DATE),
    "satorinet:audit:workers:2026-01-15"
  );
});

function auditRow(
  commission: number | null,
  poolWallet = "pool-wallet",
  poolVault: string | null = null
) {
  return {
    pool_wallet: poolWallet,
    pool_vault: poolVault,
    pool_commission: commission,
  };
}

test("uses a matching audit commission, including an unknown pool", () => {
  const fee = resolvePoolFee(
    { address: "unknown-pool" },
    DATE,
    [auditRow(21, "unknown-pool")]
  );
  assert.equal(fee.source, "audit");
  assert.deepEqual(fee.fees, { type: "percent", percent: 0.21 });

  const applied = applyFees({
    poolAddress: "unknown-pool",
    date: DATE,
    fee,
    earnings_per_staking_power: 10,
    current_staked_amount: 2,
    satoriPrice: 1,
    fullStakeAmount: 2,
  });
  assert.equal(applied.type, "single");
  assert.equal(applied.result.feePercent, 0.21);
  assert.equal(applied.result.net, 15.8);
});

test("unmatched audit rows do not provide a pool fee", () => {
  const result = resolvePoolFee(
    { address: "0x1111111111111111111111111111111111111111" },
    new Date("2026-01-01"),
    [auditRow(5, "evr-wallet")]
  );
  assert.equal(result.source, "unknown");
  assert.match(result.warning!, /no audit rows for this pool/);
});

test("enriches address-only known pools before legacy fallback", () => {
  const knownPool = KNOWN_POOLS.find((pool) => pool.name === "Cortex")!;
  const fee = resolvePoolFee({ address: knownPool.address }, DATE, null);
  assert.equal(fee.source, "known");
  assert.deepEqual(fee.fees, getPoolFeesForDate(knownPool, DATE)?.fees);
  assert.match(fee.warning ?? "", /using configured fee/);
});

test("keeps a zero audit commission as a verified fee", () => {
  const fee = resolvePoolFee(
    { address: "zero-pool" },
    DATE,
    [auditRow(0, "zero-pool")]
  );
  assert.equal(fee.source, "audit");
  assert.deepEqual(fee.fees, { type: "percent", percent: 0 });
  assert.equal(fee.warning, undefined);
});

test("rejects malformed, out-of-range, and inconsistent audit commissions", () => {
  const knownPool = KNOWN_POOLS.find((pool) => pool.name === "Cortex")!;

  for (const rows of [
    [auditRow(null, knownPool.address)],
    [auditRow(Number.NaN, knownPool.address)],
    [auditRow(101, knownPool.address)],
    [auditRow(20, knownPool.address), auditRow(21, knownPool.address)],
  ]) {
    const fee = resolvePoolFee(knownPool, DATE, rows);
    assert.equal(fee.source, "known");
    assert.match(fee.warning ?? "", /using configured fee/);
  }
});

test("matches pool wallet identity and validates all lender rows", () => {
  const matching = getAuditCommissionForPool(
    [auditRow(40, "pool-wallet"), auditRow(40, "pool-wallet")],
    "pool-wallet"
  );
  assert.deepEqual(matching, { status: "valid", feePercent: 0.4 });

  const wrongWallet = getAuditCommissionForPool(
    [auditRow(99, "another-wallet", "requested-address")],
    "requested-address"
  );
  assert.equal(wrongWallet.status, "unavailable");
});

test("preserves legacy tiered and temporary-reduction rules on fallback", () => {
  const tiered = KNOWN_POOLS.find((pool) => pool.name === "Satorinet")!;
  const tieredFee = resolvePoolFee(tiered, new Date("2025-01-15T00:00:00Z"), []);
  assert.equal(tieredFee.source, "known");
  assert.deepEqual(tieredFee.fees, { type: "percent", percent: [0.1, 0.15] });

  const reduced = KNOWN_POOLS.find((pool) => pool.name === "Space")!;
  const reducedFee = resolvePoolFee(
    reduced,
    new Date("2025-12-25T00:00:00Z"),
    []
  );
  assert.equal(reducedFee.source, "known");
  assert.deepEqual(reducedFee.fees, { type: "percent", percent: 0 });
  assert.equal(reducedFee.temporaryReductions[0]?.percent, 0.5);
});

test("preserves legacy cost and max-percent fallback", () => {
  const pool: Pool = {
    name: "Cost test",
    color: "#000",
    address: "cost-pool",
    staking_fees: [
      {
        fees: { type: "cost", amount: 100, amount_type: "satori", per: "full_stake" },
        maxPercent: 0.2,
        until: null,
      },
    ],
  };
  const fee = resolvePoolFee(pool, DATE, []);
  const applied = applyFees({
    poolAddress: pool.address,
    date: DATE,
    fee,
    earnings_per_staking_power: 1,
    current_staked_amount: 100,
    satoriPrice: 1,
    fullStakeAmount: 100,
  });
  assert.equal(applied.type, "single");
  assert.equal(applied.result.feePercent, 0.2);
});

const SATORINET_BASE = "0xF2955d65FeaFb49D218ca53eF0f036c23C9Ac426";
const SATORINET_BASE_VAULT = "0xc429790EB40791337BE6d5c9212048CC85cD746B";

test("addressesEqual is case-insensitive for EVM and exact for Evrmore", () => {
  assert.equal(addressesEqual(SATORINET_BASE, SATORINET_BASE.toLowerCase()), true);
  assert.equal(
    addressesEqual("EcJRjWynLxVZcGSY5nXXXMmrQvddeLQRVY", "ecjrjwynlxvzcgsy5nxxxmmrqvddelqrvy"),
    false
  );
  assert.equal(addressesEqual(SATORINET_BASE, SATORINET_BASE_VAULT), false);
  assert.equal(addressesEqual(undefined, undefined), false);
  assert.equal(addressesEqual("", ""), false);
});

test("findKnownPool resolves a pool from any Evrmore or Base address", () => {
  const evrWallet = "EcJRjWynLxVZcGSY5nXXXMmrQvddeLQRVY";
  const pool = findKnownPool(evrWallet);
  assert.equal(pool?.name, "Satorinet");
  assert.equal(findKnownPool(pool!.vault_address), pool);
  assert.equal(findKnownPool(SATORINET_BASE), pool);
  assert.equal(findKnownPool(SATORINET_BASE.toLowerCase()), pool);
  assert.equal(findKnownPool(SATORINET_BASE_VAULT.toLowerCase()), pool);
  assert.equal(findKnownPool("0x0000000000000000000000000000000000000001"), undefined);
  assert.equal(findKnownPool(undefined, null), undefined);
});

test("Synapool resolves from its Base address with its own brand color", () => {
  const pool = findKnownPool("0x8656a54b5570d77d2da7ccc1bc3e927c993def3e");
  assert.equal(pool?.name, "Synapool");
  assert.equal(pool?.url, "https://synapool.com/");
  assert.equal(pool?.color, "#0b63f6");
  assert.equal(KNOWN_POOLS.filter((known) => known.color.toLowerCase() === pool?.color.toLowerCase()).length, 1);
});

test("linked Satorinet wallets retain identity across the migration", () => {
  const legacy = mergeKnownPool({ address: "EcJRjWynLxVZcGSY5nXXXMmrQvddeLQRVY" });
  const base = mergeKnownPool({ address: SATORINET_BASE.toLowerCase() });
  assert.equal(base.name, legacy.name);
  assert.equal(base.color, legacy.color);
  assert.equal(findKnownPool(base.address), findKnownPool(legacy.address));
});

test("recognizing Synapool does not verify a fee without audit data", () => {
  const fee = resolvePoolFee({ address: "0x8656A54B5570d77D2DA7CCC1bc3E927C993DEF3E" }, DATE, null);
  assert.equal(fee.source, "unknown");
  assert.equal(fee.fees, null);
  assert.match(fee.warning ?? "", /Fee not verified.*net is not verified/);
});

test("isSamePool links legacy Evrmore and Base addresses of one pool", () => {
  const evr = "EcJRjWynLxVZcGSY5nXXXMmrQvddeLQRVY";
  assert.equal(isSamePool(evr, SATORINET_BASE.toLowerCase()), true);
  assert.equal(isSamePool(SATORINET_BASE, SATORINET_BASE_VAULT), true);
  assert.equal(isSamePool(evr, "0x0000000000000000000000000000000000000001"), false);
  assert.equal(
    isSamePool("0x0000000000000000000000000000000000000001", "0x0000000000000000000000000000000000000002"),
    false
  );
});

test("poolAddressForms covers all known addresses plus lowercase EVM forms", () => {
  const forms = poolAddressForms(SATORINET_BASE.toLowerCase());
  for (const a of [
    "EcJRjWynLxVZcGSY5nXXXMmrQvddeLQRVY",
    "EKKtydH4pbq86aJmiNuEVR4kP17exCcV25",
    SATORINET_BASE,
    SATORINET_BASE.toLowerCase(),
    SATORINET_BASE_VAULT,
    SATORINET_BASE_VAULT.toLowerCase(),
  ]) {
    assert.ok(forms.includes(a), a);
  }
  assert.equal(new Set(forms).size, forms.length);

  const unknown = poolAddressForms("0xABCDEF0000000000000000000000000000000001", null);
  assert.deepEqual(unknown, [
    "0xABCDEF0000000000000000000000000000000001",
    "0xabcdef0000000000000000000000000000000001",
  ]);
});

test("mergeKnownPool keeps the DB address and picks the matching vault", () => {
  const merged = mergeKnownPool({ address: SATORINET_BASE.toLowerCase() });
  assert.equal(merged.name, "Satorinet");
  assert.equal(merged.address, SATORINET_BASE.toLowerCase());
  assert.equal(merged.vault_address, SATORINET_BASE_VAULT);
  assert.equal(knownVaultFor(findKnownPool(SATORINET_BASE)!, "EcJRjWynLxVZcGSY5nXXXMmrQvddeLQRVY"), "EKKtydH4pbq86aJmiNuEVR4kP17exCcV25");

  const unknown = mergeKnownPool({ address: "0x0000000000000000000000000000000000000001" });
  assert.equal(unknown.name, "Unknown Pool");
});

test("audit commission matches Base rows regardless of address casing", () => {
  const rows = [
    { pool_wallet: SATORINET_BASE.toLowerCase(), pool_vault: SATORINET_BASE_VAULT, pool_commission: 20 },
  ];
  const result = getAuditCommissionForPool(rows, SATORINET_BASE, SATORINET_BASE_VAULT.toLowerCase());
  assert.deepEqual(result, { status: "valid", feePercent: 0.2 });
  // A pool known by its Evrmore address is still found in Base-era audit rows.
  assert.deepEqual(
    getAuditCommissionForPool(rows, "EcJRjWynLxVZcGSY5nXXXMmrQvddeLQRVY", "EKKtydH4pbq86aJmiNuEVR4kP17exCcV25"),
    { status: "valid", feePercent: 0.2 }
  );
});


test("observed vaults decorate names without becoming pool identities", () => {
  const wallet = "0xedEff04f1B58bA671d0ce7a21992c0a18Fe51752";
  const vault = "0x8656A54B5570d77D2DA7CCC1bc3E927C993DEF3E";
  const configured = KNOWN_POOLS.find((pool) => pool.name === "Satorinet")!;
  assert.equal(poolDisplayName(wallet, vault.toLowerCase()), "Synapool");
  assert.equal(poolDisplayName(configured.address, vault), configured.name);
  assert.equal(poolDisplayName(wallet), undefined);
  assert.equal(poolDisplayName(wallet, null), undefined);
  assert.equal(poolDisplayName(wallet, "unconfigured"), undefined);
  assert.equal(mergeKnownPool({ address: wallet }).name, "Unknown Pool");
  assert.deepEqual(poolAddressForms(wallet), [wallet, wallet.toLowerCase()]);
  assert.equal(resolvePoolFee({ address: wallet }, DATE, null).source, "unknown");
  const duplicate: Pool = { name: "duplicate", color: "#000", address: "duplicate", label_vault_address: vault };
  KNOWN_POOLS.push(duplicate);
  try {
    assert.equal(poolDisplayName(wallet, vault), undefined);
  } finally {
    KNOWN_POOLS.pop();
  }
});

/* Dated public audit values (network.satorinet.io, stakers?date=...): the raw key shown on /pools is
 * `pool_alias`; `pool_wallet` is a different address and the CSV has no pool_vault column. */
const NAMASTE_KEY = "0xbB28Ce614addF0C80Cfd860fb0138a32A545f4Db";
const NAMASTE_WALLET = "0x2FadEe6Bab6d8D51DA45B9952348ABfc1e0B5f3D";
const SYNAPOOL_KEY = "0xedEff04f1B58bA671d0ce7a21992c0a18Fe51752";
const SYNAPOOL_WALLET = "0x8656A54B5570d77D2DA7CCC1bc3E927C993DEF3E";
const SATORINET_KEY = "0xF2955d65FeaFb49D218ca53eF0f036c23C9Ac426";
const SATORINET_WALLET = "0xc429790EB40791337BE6d5c9212048CC85cD746B";
const KEY_5D00 = "0x5D00e701438E411c5566a36C16A02D8b1415fB3D";
const WALLET_5D00 = "0x4D2Be8bAe67F37DBdf18962De6e8938445f8DD49";

const aliasRow = (alias: string | null, wallet: string, commission: number | null) => ({
  pool_alias: alias,
  pool_wallet: wallet,
  pool_vault: null,
  pool_commission: commission,
});

const day26 = [
  aliasRow(NAMASTE_KEY, NAMASTE_WALLET, 21),
  aliasRow(SYNAPOOL_KEY, SYNAPOOL_WALLET, 10),
  aliasRow(SATORINET_KEY, SATORINET_WALLET, 40),
  aliasRow(KEY_5D00, WALLET_5D00, 40),
];
const day27 = [
  aliasRow(NAMASTE_KEY, NAMASTE_WALLET, 21),
  aliasRow(SYNAPOOL_KEY, SYNAPOOL_WALLET, 1),
  aliasRow(SATORINET_KEY, SATORINET_WALLET, 40),
  aliasRow(KEY_5D00, WALLET_5D00, 30),
];

test("each selected day's audit alias supplies that day's commission for the raw key", () => {
  const percent = (rows: typeof day26, address: string, vault?: string) => {
    const fee = resolvePoolFee({ address, vault_address: vault }, DATE, rows);
    assert.equal(fee.source, "audit");
    assert.equal(fee.warning, undefined);
    return fee.fees && fee.fees.type === "percent" ? fee.fees.percent : undefined;
  };
  assert.equal(percent(day26, NAMASTE_KEY, NAMASTE_WALLET), 0.21);
  assert.equal(percent(day26, SYNAPOOL_KEY, SYNAPOOL_WALLET), 0.1);
  assert.equal(percent(day27, SYNAPOOL_KEY, SYNAPOOL_WALLET), 0.01);
  assert.equal(percent(day26, KEY_5D00), 0.4);
  assert.equal(percent(day27, KEY_5D00), 0.3);
  assert.equal(percent(day27, SATORINET_KEY), 0.4);
  assert.equal(percent(day27, "EcJRjWynLxVZcGSY5nXXXMmrQvddeLQRVY"), 0.4);
  assert.equal(percent(day27, NAMASTE_KEY.toLowerCase()), 0.21);
});

test("an alias join never invents a fee: missing, unrelated, or blank aliases stay unverified", () => {
  const unknown = "0x9999999999999999999999999999999999999999";
  for (const rows of [
    null,
    day26,
    [aliasRow(null, WALLET_5D00, 5), aliasRow("", NAMASTE_WALLET, 6)],
  ]) {
    const fee = resolvePoolFee({ address: unknown }, DATE, rows);
    assert.equal(fee.source, "unknown");
    assert.equal(fee.fees, null);
    assert.match(fee.warning!, /Fee not verified/);
    assert.ok(!fee.warning!.includes(unknown), "warnings stay address-free");
  }
  // A blank alias does not stop a genuine wallet match.
  const walletMatch = resolvePoolFee({ address: WALLET_5D00 }, DATE, [aliasRow(null, WALLET_5D00, 30)]);
  assert.equal(walletMatch.source, "audit");
});

test("conflicting alias evidence is invalid, not a fee", () => {
  const split = resolvePoolFee({ address: KEY_5D00 }, DATE, [
    aliasRow(KEY_5D00, WALLET_5D00, 30),
    aliasRow(KEY_5D00, NAMASTE_WALLET, 30),
  ]);
  assert.equal(split.source, "unknown");
  assert.match(split.warning!, /alias and wallet identify different pool rows/);

  const shadowed = resolvePoolFee({ address: KEY_5D00 }, DATE, [
    aliasRow(KEY_5D00, WALLET_5D00, 30),
    aliasRow(NAMASTE_KEY, KEY_5D00, 30),
  ]);
  assert.equal(shadowed.source, "unknown");

  for (const rows of [
    [aliasRow(KEY_5D00, WALLET_5D00, 30), aliasRow(KEY_5D00, WALLET_5D00, 31)],
    [aliasRow(KEY_5D00, WALLET_5D00, null)],
  ]) {
    const fee = resolvePoolFee({ address: KEY_5D00 }, DATE, rows);
    assert.equal(fee.source, "unknown");
    assert.match(fee.warning!, /audit pool_commission/);
  }
});

test("an audited zero by alias stays a verified fee, distinct from missing data", () => {
  const zero = resolvePoolFee({ address: KEY_5D00 }, DATE, [aliasRow(KEY_5D00, WALLET_5D00, 0)]);
  assert.equal(zero.source, "audit");
  assert.deepEqual(zero.fees, { type: "percent", percent: 0 });
  assert.equal(zero.warning, undefined);
  assert.equal(resolvePoolFee({ address: KEY_5D00 }, DATE, null).fees, null);
});

test("live registry rows join ranked wallets by verified vault, never ambiguously", () => {
  const live = (address: string, total_lent = 1) => ({
    address, alias: null, commission: 0.4, version: null, worker_count: 0,
    active_workers: 0, lender_count: 0, total_lent, avg_worker_earnings: 0,
  });
  const wallet = "0xedEff04f1B58bA671d0ce7a21992c0a18Fe51752";
  const vault = "0x4D2Be8bAe67F37DBdf18962De6e8938445f8DD49";
  const unique = { pool_address: wallet, label_vault: vault.toLowerCase(), label_vault_status: "unique" as const };

  // A registry row keyed by the vault joins the wallet-keyed ranked pool, case-insensitively.
  assert.equal(matchLivePools([unique], [live(vault)]).get(wallet)?.address, vault);
  // A disputed or absent vault is not join evidence.
  assert.equal(matchLivePools([{ ...unique, label_vault_status: "disputed" }], [live(vault)]).size, 0);
  assert.equal(matchLivePools([{ pool_address: wallet }], [live(vault)]).size, 0);
  // Two rows for one pool are ambiguous; so is one row claimed by two pools.
  assert.equal(matchLivePools([unique], [live(vault), live(wallet)]).size, 0);
  const other = { pool_address: "0x9b0d48c52554A0A03A134af00a21dE4136D8882c", label_vault: vault, label_vault_status: "unique" as const };
  assert.equal(matchLivePools([unique, other], [live(vault)]).size, 0);
  // A curated pool joins through its own vault even without same-day vault evidence.
  const satorinet = KNOWN_POOLS.find(({ name }) => name === "Satorinet")!;
  assert.equal(
    matchLivePools([{ pool_address: satorinet.base_address! }], [live(satorinet.base_vault_address!.toLowerCase())]).size,
    1,
  );
  // The zero address never joins.
  const zero = "0x" + "0".repeat(40);
  assert.equal(matchLivePools([{ ...unique, label_vault: zero }], [live(zero)]).size, 0);
});
