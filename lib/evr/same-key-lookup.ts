import {
  getElectrumxClient,
  type Transaction,
  type TxHistory,
} from "../satorinet/electrumx";
import {
  decodeP2pkhAddress,
  deriveSameKeyEvmAddress,
  type SameKeyEvidence,
} from "./same-key-address";

/** Newest confirmed history entries inspected; one qualifying spend suffices. */
export const MAX_INSPECTED_TRANSACTIONS = 20;

export type SameKeySource = {
  getHistory(address: string): Promise<TxHistory[]>;
  getTransaction(txid: string): Promise<Transaction>;
};

export type SameKeyLookup =
  | ({ status: "found" } & SameKeyEvidence)
  | { status: "not-found"; reason: "invalid-address" }
  | {
      status: "not-found";
      reason: "no-qualifying-spend";
      inspected: number;
      /** More confirmed history existed beyond the inspected bound. */
      truncated: boolean;
    }
  | { status: "unavailable"; reason: "history" | "transaction" };

const electrumxSource: SameKeySource = {
  getHistory: async (address) =>
    (await getElectrumxClient()).getTransactionHistory(address),
  getTransaction: async (txid) =>
    (await getElectrumxClient()).getTransaction(txid),
};

/**
 * Read-only ElectrumX scripthash lookup: derive the EVM address from the
 * newest confirmed outgoing spend of `address` found within the bound.
 * Returns inferred same-key evidence only, never a verified pool identity.
 */
export async function lookupSameKeyEvmAddress(
  address: string,
  source: SameKeySource = electrumxSource,
): Promise<SameKeyLookup> {
  if (!decodeP2pkhAddress(address)) {
    return { status: "not-found", reason: "invalid-address" };
  }

  let history: TxHistory[];
  try {
    history = await source.getHistory(address);
  } catch {
    return { status: "unavailable", reason: "history" };
  }
  // Electrum reports mempool entries with height <= 0; history is oldest-first.
  const confirmed = history.filter((entry) => entry.height > 0).reverse();
  const candidates = confirmed.slice(0, MAX_INSPECTED_TRANSACTIONS);

  let failed = false;
  for (const { tx_hash } of candidates) {
    let tx: Transaction;
    try {
      tx = await source.getTransaction(tx_hash);
    } catch {
      failed = true;
      continue;
    }
    // A reply for another transaction is never evidence for this one.
    if (tx.txid !== tx_hash) {
      failed = true;
      continue;
    }
    const result = deriveSameKeyEvmAddress(address, tx);
    if (result.status === "found") return result;
  }

  return failed
    ? { status: "unavailable", reason: "transaction" }
    : {
        status: "not-found",
        reason: "no-qualifying-spend",
        inspected: candidates.length,
        truncated: confirmed.length > candidates.length,
      };
}
