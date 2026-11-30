import assert from "node:assert/strict";
import test from "node:test";
import { crypto as bitcoinCrypto } from "bitcoinjs-lib";
import { hexToBytes } from "@noble/hashes/utils";
import { drizzle } from "drizzle-orm/pg-proxy";
import { lookupPoolLabelIdentities } from "./db/queries/pool-label-identity-query";
import { decodeP2pkhAddress, evmAddressFromPublicKey } from "./evr/same-key-address";
import { KNOWN_POOLS } from "./known_pools";
import { INFERRED_LABEL_EVIDENCE } from "./pool-label-evidence";
import {
  findKnownPool,
  isSamePool,
  matchLivePools,
  mergeKnownPool,
  poolAddressForms,
  poolDisplayName,
  poolLabel,
  resolvePoolFee,
} from "./pool-utils";
import type { LivePool } from "./satorinet/api";

const evidence = (pool: string, role: "wallet" | "vault") =>
  INFERRED_LABEL_EVIDENCE.find((e) => e.pool === pool && e.role === role)!;
const cortexWallet = evidence("Cortex", "wallet").baseAddress;
const cortexVault = evidence("Cortex", "vault").baseAddress;
const axonWallet = evidence("Axon", "wallet").baseAddress;
const spaceVault = evidence("Space", "vault").baseAddress;
// Raw ranked wallet of the Nov. 30 Space row; its audit pool_wallet is spaceVault.
const spaceRankedWallet = "0x9b0d48c52554A0A03A134af00a21dE4136D8882c";
const synapoolRankedWallet = "0xedEff04f1B58bA671d0ce7a21992c0a18Fe51752";
const synapoolVault = "0x8656A54B5570d77D2DA7CCC1bc3E927C993DEF3E";
const unknownWallet = "0x7eA9218b909eE7379b5EAB3fdB7dCE4e09770620";
const unique = (vault: string) => ({ label_vault: vault.toLowerCase(), label_vault_status: "unique" as const });
const registryRow = (address: string, pool_name: string | null): LivePool => ({
  address, pool_name: pool_name as string, alias: null, commission: 0.3, version: "v", worker_count: 1,
  active_workers: 1, lender_count: 1, total_lent: 1, avg_worker_earnings: 0,
});

test("every inferred record is a real same-key link to an exact curated endpoint", () => {
  assert.equal(INFERRED_LABEL_EVIDENCE.length, 4);
  for (const e of INFERRED_LABEL_EVIDENCE) {
    const curated = KNOWN_POOLS.find((pool) => pool.name === e.pool);
    assert.ok(curated, `${e.pool} is a curated pool`);
    assert.equal(e.evrAddress, e.role === "wallet" ? curated.address : curated.vault_address, `${e.pool} ${e.role} endpoint`);
    assert.match(e.txid, /^[0-9a-f]{64}$/);
    const key = hexToBytes(e.publicKey);
    // The spend's public key must hash to the Evrmore endpoint and map to the Base address.
    assert.deepEqual(Buffer.from(bitcoinCrypto.hash160(key)), Buffer.from(decodeP2pkhAddress(e.evrAddress)!));
    assert.equal(evmAddressFromPublicKey(key), e.baseAddress);
  }
  assert.equal(new Set(INFERRED_LABEL_EVIDENCE.map((e) => e.baseAddress.toLowerCase())).size, 4);
});

test("single-sided inference is visibly flagged; paired or confirmed names are not", () => {
  // Cortex: wallet AND vault both evidenced on the row (as on the dated audit row), so no flag.
  assert.equal(poolLabel(cortexWallet, unique(cortexVault), []), "Cortex");
  // The same pool seen through one endpoint only is single-sided like Axon and Space.
  assert.equal(poolLabel(cortexWallet, undefined, []), "Cortex (inferred)");
  assert.equal(poolLabel("0x1111111111111111111111111111111111111111", unique(cortexVault), []), "Cortex (inferred)");
  // Axon: wallet only; its missing vault is never inferred.
  assert.equal(poolLabel(axonWallet, undefined, []), "Axon (inferred)");
  assert.equal(poolLabel(axonWallet, unique("0x2222222222222222222222222222222222222222"), []), "Axon (inferred)");
  // Space: vault only, and only through the row's unique selected-day vault.
  assert.equal(poolLabel(spaceRankedWallet, unique(spaceVault), []), "Space (inferred)");
  assert.equal(poolLabel(spaceRankedWallet, unique(spaceVault.toUpperCase().replace("0X", "0x")), []), "Space (inferred)");
  assert.equal(poolLabel(spaceRankedWallet, { label_vault: spaceVault, label_vault_status: "disputed" }, []), "Unknown Pool 0x9b0d…882c");
  assert.equal(poolLabel(spaceRankedWallet, { label_vault: null, label_vault_status: "absent" }, []), "Unknown Pool 0x9b0d…882c");
  // Truly unknown rows stay unknown.
  assert.equal(poolLabel(unknownWallet, undefined, []), "Unknown Pool 0x7eA9…0620");
  // An independently confirmed name (registry agrees, any casing/spacing) is never tagged.
  assert.equal(poolDisplayName(axonWallet, null, [registryRow(axonWallet, " AXON ")]), "Axon");
  assert.equal(poolDisplayName(spaceRankedWallet, spaceVault, [registryRow(spaceVault, "Space")]), "Space");
  // The registry comparison is on the bare name, so an inference-flagged string cannot agree or double up.
  assert.equal(poolDisplayName(axonWallet, null, [registryRow(axonWallet, "Axon (inferred)")]), undefined);
  for (const label of [poolLabel(axonWallet, undefined, []), poolLabel(spaceRankedWallet, unique(spaceVault), [])]) {
    assert.equal(label.match(/\(inferred\)/g)?.length, 1);
  }
});

test("one vault claimed by several ranked rows names none of them", () => {
  const other = "0x3333333333333333333333333333333333333333";
  const row = (pool_address: string, vault: string) => ({ pool_address, ...unique(vault) });
  const alone = [row(spaceRankedWallet, spaceVault)];
  assert.equal(poolLabel(spaceRankedWallet, alone[0], [], alone), "Space (inferred)");
  // Upstream already marks shared vaults "disputed"; this holds even if two rows both arrive "unique".
  for (const reused of [spaceVault, spaceVault.toUpperCase().replace("0X", "0x")]) {
    const ranked = [row(spaceRankedWallet, spaceVault), row(other, reused)];
    assert.equal(poolLabel(spaceRankedWallet, ranked[0], [], ranked), "Unknown Pool 0x9b0d…882c");
    assert.equal(poolLabel(other, ranked[1], [], ranked), "Unknown Pool 0x3333…3333");
  }
  // A row whose own status is disputed does not make another row's unique vault ambiguous.
  const mixed = [row(spaceRankedWallet, spaceVault), { pool_address: other, label_vault: null, label_vault_status: "disputed" }];
  assert.equal(poolLabel(spaceRankedWallet, mixed[0], [], mixed), "Space (inferred)");
});

test("an endpoint only counts in its own role", () => {
  assert.equal(poolDisplayName(unknownWallet, axonWallet), undefined);
  assert.equal(poolDisplayName(unknownWallet, cortexWallet), undefined);
  assert.equal(poolDisplayName(spaceVault, null), undefined);
  assert.equal(poolDisplayName(cortexVault, null), undefined);
});

test("contradictory or ambiguous evidence never relabels", () => {
  // Wallet says Cortex, unique vault says Space / the curated Synapool vault.
  assert.equal(poolDisplayName(cortexWallet, spaceVault), undefined);
  assert.equal(poolDisplayName(cortexWallet, synapoolVault), undefined);
  assert.equal(poolDisplayName(axonWallet, cortexVault), undefined);
  // The same Base wallet spelled twice among ranked rows is two claimants.
  assert.equal(poolDisplayName(cortexWallet, null, [], [cortexWallet, cortexWallet.toLowerCase()]), undefined);
  assert.equal(poolDisplayName(cortexWallet, null, [], [cortexWallet, unknownWallet]), "Cortex (inferred)");
  // An official registry name that disagrees blocks the inference; an agreeing one is fine.
  assert.equal(poolDisplayName(cortexWallet, cortexVault, [registryRow(cortexVault, "Someone Else")]), undefined);
  assert.equal(poolDisplayName(cortexWallet, cortexVault, [registryRow(cortexVault, " cortex ")]), "Cortex");
  assert.equal(poolDisplayName(cortexWallet, null, [registryRow(cortexWallet, "Cortex")]), "Cortex");
  // Curated raw-address naming is still decided first and unchanged.
  assert.equal(poolDisplayName(synapoolRankedWallet, synapoolVault), "Synapool");
  // Name-only registry fallback is unchanged: Namaste is named by the registry and by nothing else.
  const namaste = ["0xbB28Ce614addF0C80Cfd860fb0138a32A545f4Db", "0x2FadEe6Bab6d8D51DA45B9952348ABfc1e0B5f3D"] as const;
  assert.equal(poolDisplayName(namaste[0], namaste[1], [registryRow(namaste[1], "Namaste Club")]), "Namaste Club");
  assert.equal(poolDisplayName(namaste[0], namaste[1], []), undefined);
});

test("inferred evidence changes no finance, SQL, registry-join or identity key", async () => {
  for (const name of ["Cortex", "Axon", "Space"]) {
    const entry = KNOWN_POOLS.find((pool) => pool.name === name)!;
    for (const key of ["base_address", "base_vault_address", "label_vault_address"] as const) {
      assert.equal(entry[key], undefined, `${name} curated entry gains no ${key}`);
    }
  }
  const date = new Date("2026-11-30T00:00:00Z");
  for (const e of INFERRED_LABEL_EVIDENCE) {
    const base = e.baseAddress;
    assert.equal(findKnownPool(base), undefined);
    assert.equal(isSamePool(base, e.evrAddress), false);
    assert.deepEqual(poolAddressForms(base), [base, base.toLowerCase()]);
    assert.deepEqual(mergeKnownPool({ address: base }), { name: "Unknown Pool", color: "#888", address: base, vault_address: undefined });
    // No configured fee for the Base spelling; the curated EVR endpoint keeps its configured fee.
    const baseFee = resolvePoolFee({ address: base }, date, null);
    assert.equal(baseFee.source, "unknown");
    assert.equal(baseFee.fees, null);
    const audited = resolvePoolFee({ address: base }, date, [
      { pool_alias: base, pool_wallet: spaceVault, pool_vault: null, pool_commission: 20 },
    ]);
    assert.equal(audited.source, "audit");
    assert.deepEqual(audited.fees, { type: "percent", percent: 0.2 });
  }
  assert.equal(resolvePoolFee({ address: evidence("Cortex", "wallet").evrAddress }, date, null).source, "known");
  // Live registry join: unchanged, still keyed by the raw address and the unique vault only.
  const ranked = [{ pool_address: cortexWallet, ...unique(cortexVault) }, { pool_address: axonWallet }];
  const vaultRow = registryRow(cortexVault, null);
  assert.deepEqual([...matchLivePools(ranked, [vaultRow, registryRow(spaceVault, null)])], [[cortexWallet, vaultRow]]);
  assert.equal(matchLivePools([{ pool_address: axonWallet }], [registryRow(cortexVault, null)]).size, 0);
  // Identity resolver: the Base endpoint resolves to itself, with no Evrmore side invented.
  const database = drizzle(async () => ({ rows: [] }));
  const { identities } = await lookupPoolLabelIdentities(
    [{ chain: "base", role: "wallet", address: cortexWallet }, { chain: "base", role: "vault", address: spaceVault }],
    [],
    database,
  );
  for (const identity of identities) {
    assert.equal(identity.status, "resolved");
    assert.equal(identity.slots.evrWallet, null);
    assert.equal(identity.slots.evrVault, null);
  }
});
