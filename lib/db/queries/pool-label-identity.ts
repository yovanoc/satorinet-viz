import { address as bitcoinAddress } from "bitcoinjs-lib";
import { isEvmAddress } from "../../pool-utils";

const slotsByChain = {
  evr: { wallet: "evrWallet", vault: "evrVault" },
  base: { wallet: "baseWallet", vault: "baseVault" },
} as const;
type Chain = keyof typeof slotsByChain;
type Role = keyof (typeof slotsByChain)[Chain];
const slotNames = ["evrWallet", "evrVault", "baseWallet", "baseVault"] as const;
type Slot = (typeof slotNames)[number];
type Slots = Record<Slot, string | null>;

export type PoolLabelSeed = { chain: Chain; role: Role; address: string };

export type PoolLabelEvidence =
  | {
      type: "curated";
      /** Stable source record ID, independent of its name and address slots. */
      recordId: string;
      slots: Partial<Slots>;
    }
  | { type: "wallet-vault"; chain: Chain; wallet: string; vault: string }
  | {
      type: "cross-chain";
      evrAddress: string;
      evmAddress: string;
      kind: string;
      confidence: string;
      /** Independent chain assertion supplied by the caller, not by the EVM link row. */
      evmChain?: string;
    };

const emptySlots = (): Slots => ({ evrWallet: null, evrVault: null, baseWallet: null, baseVault: null });

function normalize(slot: Slot, address: string): string | null {
  if (slot === "baseWallet" || slot === "baseVault") {
    return address.length === 42 && isEvmAddress(address) && !/^0x0{40}$/i.test(address)
      ? address.toLowerCase() : null;
  }
  try {
    const { version } = bitcoinAddress.fromBase58Check(address);
    return version === 0x21 || version === 0x5c ? address : null;
  } catch {
    return null;
  }
}

function evidenceSlots(evidence: PoolLabelEvidence): Slots | null {
  const slots = emptySlots();
  switch (evidence.type) {
    case "curated":
      for (const slot of slotNames) {
        const address = evidence.slots[slot];
        if (address != null) slots[slot] = normalize(slot, address);
      }
      return slotNames.some((slot) => slots[slot] !== null) ? slots : null;
    case "wallet-vault": {
      const { wallet, vault } = slotsByChain[evidence.chain];
      slots[wallet] = normalize(wallet, evidence.wallet);
      slots[vault] = normalize(vault, evidence.vault);
      return slots[wallet] && slots[vault] ? slots : null;
    }
    case "cross-chain": {
      const { kind } = evidence;
      if (evidence.evmChain !== "base" || evidence.confidence !== "certain" ||
          (kind !== "wallet" && kind !== "vault")) return null;
      const evr = slotsByChain.evr[kind];
      const base = slotsByChain.base[kind];
      slots[evr] = normalize(evr, evidence.evrAddress);
      slots[base] = normalize(base, evidence.evmAddress);
      return slots[evr] && slots[base] ? slots : null;
    }
  }
}

/** Display identity only. Supply competing claims too; a filtered-out claimant looks like no conflict. */
export function resolvePoolLabelIdentity(
  seed: PoolLabelSeed,
  evidence: readonly PoolLabelEvidence[],
): { status: "resolved" | "invalid" | "conflict"; slots: Slots } {
  const { chain, role } = seed;
  const slot = slotsByChain[chain][role];
  const address = normalize(slot, seed.address);
  if (!address) return { status: "invalid", slots: emptySlots() };

  const claims = new Map<string, { slots: Slots; recordId: string | null }>();
  const curatedVersions = new Map<string, number>();
  for (const item of evidence) {
    const slots = evidenceSlots(item);
    if (!slots) continue;
    const recordId = item.type === "curated" ? item.recordId : null;
    const key = JSON.stringify([recordId, slots]);
    if (claims.has(key)) continue;
    claims.set(key, { slots, recordId });
    if (recordId !== null) curatedVersions.set(recordId, (curatedVersions.get(recordId) ?? 0) + 1);
  }

  const opposite = slotsByChain[chain][role === "wallet" ? "vault" : "wallet"];
  if ([...claims.values()].some((claim) => claim.slots[opposite] === address) &&
      ![...claims.values()].some((claim) => claim.slots[slot] === address)) {
    return { status: "invalid", slots: emptySlots() };
  }

  const seedOnly = { ...emptySlots(), [slot]: address };
  const slots = { ...seedOnly };
  const pending: Slot[] = [slot];
  let reachedRecordId: string | null = null;
  for (const current of pending) {
    for (const claim of claims.values()) {
      if (claim.slots[current] !== slots[current]) continue;
      const { recordId } = claim;
      if (recordId !== null) {
        if (curatedVersions.get(recordId) !== 1 || (reachedRecordId !== null && reachedRecordId !== recordId)) {
          return { status: "conflict", slots: seedOnly };
        }
        reachedRecordId = recordId;
      }
      // Check every claim incident to a reached slot, including edges that close a cycle.
      for (const next of slotNames) {
        const candidate = claim.slots[next];
        if (!candidate || candidate === slots[next]) continue;
        if (slots[next]) return { status: "conflict", slots: seedOnly };
        slots[next] = candidate;
        pending.push(next);
      }
    }
  }
  return { status: "resolved", slots };
}
