import { and, eq, inArray, or } from "drizzle-orm";
import { KNOWN_POOLS } from "../../known_pools";
import { isEvmAddress } from "../../pool-utils";
import type { db } from "..";
import { evmAddressLinks } from "../schema";
import { resolvePoolLabelIdentity, type PoolLabelEvidence, type PoolLabelSeed } from "./pool-label-identity";

const MAX_BASE_ENDPOINTS = 64;

function baseAddress(address: string | undefined) {
  return address?.length === 42 && isEvmAddress(address) && !/^0x0{40}$/i.test(address)
    ? address.toLowerCase()
    : null;
}

const curated = KNOWN_POOLS.map((pool, index) => ({
  type: "curated",
  // Ordinals identify distinct records within this fixed curated list, not across releases.
  recordId: `known-pools:${index}`,
  slots: {
    evrWallet: isEvmAddress(pool.address) ? null : pool.address,
    evrVault: pool.vault_address,
    baseWallet: baseAddress(pool.base_address),
    baseVault: baseAddress(pool.base_vault_address),
  },
} satisfies PoolLabelEvidence));

type AttestedBasePoolPair = { wallet: string; vault: string };
type LinkStatus = "complete" | "invalid-attestation" | "candidate-cap" | "unavailable";

/**
 * Display only. Supply all competing, independently verified Base operator wallet↔vault
 * pairs in the intended scope, not just displayed pools. EVM syntax and the dated audit
 * alone don't attest Base. "complete" means scoped, not globally unique. A valid unmatched
 * seed is echoed, not independently verified. If the scope is malformed, exceeds 64 distinct
 * Base (role, address) endpoints, or cannot be read, results use only curated evidence.
 * Results follow seed order.
 */
export async function lookupPoolLabelIdentities(
  seeds: readonly PoolLabelSeed[],
  attestedBasePairs: readonly AttestedBasePoolPair[],
  database?: Pick<typeof db, "select">,
) {
  const result = (linkStatus: LinkStatus, evidence: readonly PoolLabelEvidence[] = curated) => ({
    linkStatus,
    identities: seeds.map((seed) => resolvePoolLabelIdentity(seed, evidence)),
  });
  if (seeds.length === 0) return result("complete");

  const wallets = new Set<string>();
  const vaults = new Set<string>();
  for (const { slots } of curated) {
    if (slots.baseWallet) wallets.add(slots.baseWallet);
    if (slots.baseVault) vaults.add(slots.baseVault);
  }
  if (wallets.size + vaults.size > MAX_BASE_ENDPOINTS) return result("candidate-cap");

  const pairs = new Map<string, PoolLabelEvidence>();
  for (const pair of attestedBasePairs) {
    const wallet = baseAddress(pair.wallet);
    const vault = baseAddress(pair.vault);
    if (!wallet || !vault) return result("invalid-attestation");
    wallets.add(wallet);
    vaults.add(vault);
    if (wallets.size + vaults.size > MAX_BASE_ENDPOINTS) return result("candidate-cap");
    pairs.set(`${wallet}:${vault}`, { type: "wallet-vault", chain: "base", wallet, vault });
  }
  if (wallets.size + vaults.size === 0) return result("complete");

  const { kind, confidence, evm_address, evr_address } = evmAddressLinks;
  const links = await (async () => {
    try {
      const reader = database ?? (await import("..")).db;
      return await reader.select({ kind, confidence, evmAddress: evm_address, evrAddress: evr_address })
        .from(evmAddressLinks)
        .where(and(eq(confidence, "certain"), or(
          and(eq(kind, "wallet"), inArray(evm_address, [...wallets])),
          and(eq(kind, "vault"), inArray(evm_address, [...vaults])),
        )));
    } catch {
      return null;
    }
  })();
  if (links === null) return result("unavailable");

  return result("complete", [
    ...curated,
    ...pairs.values(),
    ...links.map((link): PoolLabelEvidence => ({ type: "cross-chain", evmChain: "base", ...link })),
  ]);
}
