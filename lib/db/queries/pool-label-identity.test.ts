import assert from "node:assert/strict";
import test from "node:test";
import { address } from "bitcoinjs-lib";
import { KNOWN_POOLS } from "../../known_pools";
import {
  resolvePoolLabelIdentity,
  type PoolLabelEvidence,
  type PoolLabelSeed,
} from "./pool-label-identity";

const evr = (byte: number) => address.toBase58Check(new Uint8Array(20).fill(byte), 0x21);
const base = (byte: string) => `0x${byte.repeat(20)}`;
const evrWallet = evr(1);
const evrVault = evr(2);
const baseWallet = base("ab");
const baseVault = base("cd");
const full = { evrWallet, evrVault, baseWallet, baseVault };
const empty = { evrWallet: null, evrVault: null, baseWallet: null, baseVault: null };
const upper = (value: string) => `0x${value.slice(2).toUpperCase()}`;

const evrPair = { type: "wallet-vault", chain: "evr", wallet: evrWallet, vault: evrVault } as const;
const basePair = { type: "wallet-vault", chain: "base", wallet: baseWallet, vault: baseVault } as const;
const walletLink = {
  type: "cross-chain", kind: "wallet", confidence: "certain", evmChain: "base",
  evrAddress: evrWallet, evmAddress: baseWallet,
} as const;
const vaultLink = { ...walletLink, kind: "vault", evrAddress: evrVault, evmAddress: baseVault };
const dynamic = [evrPair, basePair, walletLink, vaultLink];
const seed = { chain: "evr", role: "wallet", address: evrWallet } as const;

function seeds(slots: typeof full): PoolLabelSeed[] {
  return [
    { chain: "evr", role: "wallet", address: slots.evrWallet },
    { chain: "evr", role: "vault", address: slots.evrVault },
    { chain: "base", role: "wallet", address: upper(slots.baseWallet) },
    { chain: "base", role: "vault", address: upper(slots.baseVault) },
  ];
}

const resolved = (slots: Partial<typeof full>) => ({ status: "resolved", slots: { ...empty, ...slots } });

test("resolves every typed seed through attested dynamic claims", () => {
  for (const input of seeds(full)) {
    assert.deepEqual(resolvePoolLabelIdentity(input, dynamic), resolved(full));
  }
});

test("resolves every seed from explicit curated Satorinet slots", () => {
  const curated = KNOWN_POOLS.find((pool) => pool.name === "Satorinet");
  assert.ok(curated?.vault_address && curated.base_address && curated.base_vault_address);
  const slots = {
    evrWallet: curated.address,
    evrVault: curated.vault_address,
    baseWallet: curated.base_address,
    baseVault: curated.base_vault_address,
  };
  const evidence = [{ type: "curated", recordId: "satorinet", slots }] as const;
  const normalized = { ...slots, baseWallet: slots.baseWallet.toLowerCase(), baseVault: slots.baseVault.toLowerCase() };
  for (const input of seeds(slots)) {
    assert.deepEqual(resolvePoolLabelIdentity(input, evidence), resolved(normalized));
  }
});

test("collapses repeated claims and Base case variants", () => {
  const evidence: PoolLabelEvidence[] = [
    ...dynamic, ...dynamic,
    { ...basePair, wallet: upper(baseWallet), vault: upper(baseVault) },
    { ...walletLink, evmAddress: upper(baseWallet) },
    { type: "curated", recordId: "pool-a", slots: full },
    { type: "curated", recordId: "pool-a", slots: { ...full, baseVault: upper(baseVault) } },
  ];
  for (const input of seeds(full)) {
    assert.deepEqual(resolvePoolLabelIdentity(input, evidence), resolved(full));
    assert.deepEqual(resolvePoolLabelIdentity(input, evidence.toReversed()), resolved(full));
  }
});

test("returns partial slots and does not join disconnected or role-swapped evidence", () => {
  assert.deepEqual(resolvePoolLabelIdentity(seed, [evrPair, basePair, { ...basePair, vault: base("ef") }]),
    resolved({ evrWallet, evrVault }));
  assert.deepEqual(resolvePoolLabelIdentity(seed, [vaultLink]), resolved({ evrWallet }));
  assert.deepEqual(resolvePoolLabelIdentity(seed, [walletLink, { ...basePair, vault: baseWallet, wallet: baseVault }]),
    resolved({ evrWallet, baseWallet }));
  assert.deepEqual(resolvePoolLabelIdentity({ ...seed, role: "vault" }, [evrPair]), { status: "invalid", slots: empty });
  assert.deepEqual(resolvePoolLabelIdentity(seed, [
    { type: "curated", recordId: "pool-a", slots: { evrWallet, evrVault } }, walletLink,
  ]), resolved({ evrWallet, evrVault, baseWallet }));
});

test("rejects competing endpoints and inconsistent closed paths from any affected seed", () => {
  const contradictions: PoolLabelEvidence[] = [
    { ...walletLink, evrAddress: evr(3) },
    { ...walletLink, evmAddress: base("ef") },
    { ...evrPair, vault: evr(3) },
    { ...evrPair, wallet: evr(3) },
  ];
  for (const contradiction of contradictions) {
    for (const input of seeds(full)) {
      const slot = input.chain === "evr"
        ? input.role === "wallet" ? "evrWallet" : "evrVault"
        : input.role === "wallet" ? "baseWallet" : "baseVault";
      const expected = { status: "conflict", slots: { ...empty, [slot]: full[slot] } };
      assert.deepEqual(resolvePoolLabelIdentity(input, [...dynamic, contradiction]), expected);
      assert.deepEqual(resolvePoolLabelIdentity(input, [contradiction, ...dynamic.toReversed()]), expected);
    }
  }
  // Every individual edge family is one-to-one, but walking around the square reaches a second Evrmore wallet.
  const inconsistentPath = [
    evrPair, walletLink, basePair,
    { ...vaultLink, evrAddress: evr(4) },
    { ...evrPair, wallet: evr(3), vault: evr(4) },
  ];
  assert.deepEqual(resolvePoolLabelIdentity(seed, inconsistentPath), { status: "conflict", slots: { ...empty, evrWallet } });
});

test("does not merge two different curated records, even if their slots fit", () => {
  const evidence: PoolLabelEvidence[] = [
    { type: "curated", recordId: "pool-a", slots: { evrWallet, evrVault } },
    { type: "curated", recordId: "pool-b", slots: { baseWallet, baseVault } },
    walletLink,
  ];
  assert.deepEqual(resolvePoolLabelIdentity(seed, evidence), { status: "conflict", slots: { ...empty, evrWallet } });
});

test("distinct curated record IDs with identical normalized slots block cross-chain inference", () => {
  const records = [
    { type: "curated", recordId: "pool-a", slots: { evrWallet, baseWallet } },
    { type: "curated", recordId: "pool-b", slots: { evrWallet, baseWallet: upper(baseWallet) } },
  ] as const;
  const expected = { status: "conflict", slots: { ...empty, evrWallet } };
  assert.deepEqual(resolvePoolLabelIdentity(seed, [...records, walletLink]), expected);
  assert.deepEqual(resolvePoolLabelIdentity(seed, [walletLink, ...records.toReversed()]), expected);
});

test("inconsistent observations of one curated record fail closed even without shared endpoints", () => {
  const otherWallet = evr(3);
  const records = [
    { type: "curated", recordId: "pool-a", slots: { evrWallet, evrVault } },
    { type: "curated", recordId: "pool-a", slots: { evrWallet: otherWallet, evrVault: evr(4) } },
  ] as const;
  for (const address of [evrWallet, otherWallet]) {
    const expected = { status: "conflict", slots: { ...empty, evrWallet: address } };
    assert.deepEqual(resolvePoolLabelIdentity({ ...seed, address }, records), expected);
    assert.deepEqual(resolvePoolLabelIdentity({ ...seed, address }, records.toReversed()), expected);
  }
});

test("ignores invalid addresses, chainless or wrong-chain links, invalid kinds and unapproved confidence", () => {
  const badLinks = [
    { ...walletLink, evmChain: undefined },
    { ...walletLink, evmChain: "ethereum" },
    { ...walletLink, kind: "alias" },
    { ...walletLink, confidence: "probable" },
    { ...walletLink, confidence: "unknown" },
    { ...walletLink, evmAddress: base("00") },
    { ...walletLink, evmAddress: `${baseWallet}\n` },
    { ...walletLink, evmAddress: evrWallet },
    { ...walletLink, evrAddress: evrWallet.toLowerCase() },
  ];
  for (const link of badLinks) {
    assert.deepEqual(resolvePoolLabelIdentity(seed, [link]), resolved({ evrWallet }));
    assert.deepEqual(resolvePoolLabelIdentity({ chain: "base", role: "wallet", address: baseWallet }, [link]), resolved({ baseWallet }));
  }
  for (const invalid of [
    { ...seed, address: evrWallet.toLowerCase() },
    { ...seed, address: baseWallet },
    { chain: "base", role: "wallet", address: base("00") },
  ] satisfies PoolLabelSeed[]) {
    assert.deepEqual(resolvePoolLabelIdentity(invalid, dynamic), { status: "invalid", slots: empty });
  }
});
