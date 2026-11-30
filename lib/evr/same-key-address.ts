import * as bitcoin from "bitcoinjs-lib";
import { ECDH } from "node:crypto";
import { keccak_256 } from "@noble/hashes/sha3";
import { bytesToHex } from "@noble/hashes/utils";
import { EVR_NETWORK } from "./index";
import type { Transaction } from "../satorinet/electrumx";

/**
 * Same-key EVM address derivation: an Evrmore P2PKH spend reveals the
 * address's SEC1 public key on chain, and the same secp256k1 key maps to one
 * EVM (Base) address. This is evidence of key ownership only: it is neither a
 * burn declaration, a memo, nor a verified pool role pair.
 */
export type SameKeyEvidence = {
  evidenceKind: "evrmore-p2pkh-spend-public-key";
  evrmoreAddress: string;
  /** Spend that revealed the key; `inputIndex` is its vin position. */
  txid: string;
  inputIndex: number;
  /** Original on-chain encoding (HASH160 was checked over these exact bytes). */
  publicKey: string;
  publicKeyEncoding: "compressed" | "uncompressed";
  /** EIP-55 checksummed address derived from the same key. */
  evmAddress: string;
};

export type SameKeyResult =
  | ({ status: "found" } & SameKeyEvidence)
  | {
      status: "not-found";
      reason:
        | "invalid-address"
        | "unconfirmed"
        | "no-matching-input"
        | "invalid-public-key";
    };

export function decodeP2pkhAddress(address: string): Uint8Array | null {
  try {
    const { version, hash } = bitcoin.address.fromBase58Check(address);
    return version === EVR_NETWORK.pubKeyHash && hash.length === 20
      ? hash
      : null;
  } catch {
    return null;
  }
}

/** Throws unless `key` is a SEC1 compressed/uncompressed point on secp256k1. */
function uncompressedXY(key: Uint8Array): Uint8Array {
  const prefix = key[0];
  const sized =
    (key.length === 33 && (prefix === 2 || prefix === 3)) ||
    (key.length === 65 && prefix === 4);
  if (!sized) throw new Error("not a SEC1 public key");
  // OpenSSL rejects points that are not on the curve.
  return ECDH.convertKey(
    key,
    "secp256k1",
    undefined,
    undefined,
    "uncompressed",
  ).subarray(1);
}

export function evmAddressFromPublicKey(key: Uint8Array): string {
  const hex = bytesToHex(keccak_256(uncompressedXY(key)).subarray(12));
  const hash = bytesToHex(keccak_256(new TextEncoder().encode(hex)));
  let out = "0x";
  for (let i = 0; i < hex.length; i++) {
    out += parseInt(hash[i]!, 16) >= 8 ? hex[i]!.toUpperCase() : hex[i];
  }
  return out;
}

/** Public key of a standard P2PKH scriptSig (`<DER sig> <pubkey>`), else null. */
function p2pkhScriptSigPublicKey(scriptSigHex: string): Uint8Array | null {
  if (!/^(?:[0-9a-f]{2})+$/i.test(scriptSigHex)) return null;
  const chunks = bitcoin.script.decompile(Buffer.from(scriptSigHex, "hex"));
  if (chunks?.length !== 2) return null;
  const [sig, pubkey] = chunks;
  if (!(sig instanceof Uint8Array) || !(pubkey instanceof Uint8Array)) {
    return null;
  }
  // 0x30 DER sequence + sighash byte; sizes bound the push, not full DER.
  return sig[0] === 0x30 && sig.length >= 9 && sig.length <= 73 ? pubkey : null;
}

/**
 * Derive the EVM address from a confirmed Evrmore transaction that spends
 * `address` (Evrmore mainnet P2PKH). Only inputs whose revealed key hashes
 * (HASH160, original encoding) to `address` count; recipients, other inputs
 * and receive-only transactions never yield a key.
 */
export function deriveSameKeyEvmAddress(
  address: string,
  tx: Pick<Transaction, "txid" | "vin" | "confirmations" | "blockhash">,
): SameKeyResult {
  const target = decodeP2pkhAddress(address);
  if (!target) return { status: "not-found", reason: "invalid-address" };
  if (!tx.blockhash && !(tx.confirmations && tx.confirmations > 0)) {
    return { status: "not-found", reason: "unconfirmed" };
  }

  let sawInvalidKey = false;
  for (const [inputIndex, input] of tx.vin.entries()) {
    const key = p2pkhScriptSigPublicKey(input.scriptSig?.hex ?? "");
    if (!key || !Buffer.from(bitcoin.crypto.hash160(key)).equals(target)) {
      continue;
    }
    try {
      return {
        status: "found",
        evidenceKind: "evrmore-p2pkh-spend-public-key",
        evrmoreAddress: address,
        txid: tx.txid,
        inputIndex,
        publicKey: bytesToHex(key),
        publicKeyEncoding: key.length === 33 ? "compressed" : "uncompressed",
        evmAddress: evmAddressFromPublicKey(key),
      };
    } catch {
      sawInvalidKey = true; // address commits to bytes that are not a curve point
    }
  }
  return {
    status: "not-found",
    reason: sawInvalidKey ? "invalid-public-key" : "no-matching-input",
  };
}
