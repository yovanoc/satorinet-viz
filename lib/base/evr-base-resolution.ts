import { deriveSameKeyEvmAddress, type SameKeyEvidence } from "../evr/same-key-address";
import type { Transaction } from "../satorinet/electrumx";

/** Result of the read-only `evr_to_base` cache lookup; a failure is not a miss. */
export type CachedBaseAddress =
  | { status: "hit"; baseAddress: string }
  | { status: "miss" }
  | { status: "unavailable" };

/**
 * Where a Base address for an Evrmore address came from. `memo` is a `base:`
 * declaration read from the cache. `same-key` is only an inferred candidate:
 * the EVM address of the key that signed an Evrmore spend. It is not observed
 * Base usage and not a verified pool identity.
 */
export type EvrBaseAddress =
  | { provenance: "memo"; baseAddress: string }
  | { provenance: "same-key"; baseAddress: string; evidence: SameKeyEvidence }
  | {
      provenance: "none";
      reason:
        | "cache-unavailable"
        | "transactions-unavailable"
        | "no-transactions"
        | "no-qualifying-spend";
    };

export async function readCachedBaseAddress(
  address: string,
  read: (address: string) => Promise<string | null>,
): Promise<CachedBaseAddress> {
  try {
    const baseAddress = await read(address);
    return baseAddress ? { status: "hit", baseAddress } : { status: "miss" };
  } catch {
    return { status: "unavailable" };
  }
}

/**
 * Cache-first resolution. `getTransactions` is only called on a cache miss and
 * must return transactions the caller already holds (no extra RPC or writes);
 * the first confirmed spend of `address` among them supplies the key.
 */
export async function resolveEvrBaseAddress({
  address,
  cached,
  getTransactions,
}: {
  address: string;
  cached: CachedBaseAddress;
  getTransactions: () => Promise<readonly Transaction[] | null>;
}): Promise<EvrBaseAddress> {
  if (cached.status === "hit") {
    return { provenance: "memo", baseAddress: cached.baseAddress };
  }
  if (cached.status === "unavailable") {
    return { provenance: "none", reason: "cache-unavailable" };
  }

  let transactions: readonly Transaction[] | null;
  try {
    transactions = await getTransactions();
  } catch {
    transactions = null;
  }
  if (!transactions) {
    return { provenance: "none", reason: "transactions-unavailable" };
  }
  for (const tx of transactions) {
    const result = deriveSameKeyEvmAddress(address, tx);
    if (result.status === "found") {
      return { provenance: "same-key", baseAddress: result.evmAddress, evidence: result };
    }
  }
  return {
    provenance: "none",
    reason: transactions.length === 0 ? "no-transactions" : "no-qualifying-spend",
  };
}
