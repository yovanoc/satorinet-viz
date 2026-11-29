import { strict as assert } from "node:assert";
import { test } from "node:test";
import * as bitcoin from "bitcoinjs-lib";
import { EVR_NETWORK } from "../evr";
import type { Transaction } from "../satorinet/electrumx";
import {
  readCachedBaseAddress,
  resolveEvrBaseAddress,
  type CachedBaseAddress,
} from "./evr-base-resolution";

const KEY1 = Buffer.from(
  "0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798",
  "hex",
);
const KEY2 = Buffer.from(
  "02c6047f9441ed7d6d3045406e95c07cd85c778e4b8cef3ca7abac09b95c709ee5",
  "hex",
);
const KEY1_EVM = "0x7E5F4552091A69125d5DfCb7b8C2659029395Bdf"; // private key 1
const SIG = Buffer.from(
  "3044022079be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b1679802203ada7726a3c4655da4fbfc0e1108a8fd17b448a68554199c47d08ffb10d4b801",
  "hex",
);
const address = bitcoin.payments.p2pkh({ pubkey: KEY1, network: EVR_NETWORK }).address!;
const spend = (key: Buffer, confirmed = true) =>
  ({
    txid: "ab".repeat(32),
    vin: [
      {
        scriptSig: {
          hex: Buffer.from(bitcoin.script.compile([SIG, key])).toString("hex"),
        },
      },
    ],
    ...(confirmed ? { blockhash: "cd".repeat(32) } : {}),
  }) as unknown as Transaction;

function counted(txs: Transaction[] | null | Error) {
  const calls = { n: 0 };
  return {
    calls,
    getTransactions: async () => {
      calls.n++;
      if (txs instanceof Error) throw txs;
      return txs;
    },
  };
}

test("cache read keeps hit, miss and failure distinct", async () => {
  assert.deepEqual(await readCachedBaseAddress("E1", async () => "0xabc"), {
    status: "hit",
    baseAddress: "0xabc",
  });
  assert.deepEqual(await readCachedBaseAddress("E1", async () => null), {
    status: "miss",
  });
  assert.deepEqual(
    await readCachedBaseAddress("E1", async () => {
      throw new Error("redis down");
    }),
    { status: "unavailable" },
  );
});

test("a cache hit is memo provenance and never looks at transactions", async () => {
  const source = counted([spend(KEY1)]);
  const cached: CachedBaseAddress = { status: "hit", baseAddress: "0xabc" };
  assert.deepEqual(await resolveEvrBaseAddress({ address, cached, ...source }), {
    provenance: "memo",
    baseAddress: "0xabc",
  });
  assert.equal(source.calls.n, 0);
});

test("a cache failure is not a miss: no derivation is attempted", async () => {
  const source = counted([spend(KEY1)]);
  assert.deepEqual(
    await resolveEvrBaseAddress({ address, cached: { status: "unavailable" }, ...source }),
    { provenance: "none", reason: "cache-unavailable" },
  );
  assert.equal(source.calls.n, 0);
});

test("a cache miss derives a same-key candidate from supplied spends", async () => {
  const source = counted([spend(KEY2), spend(KEY1)]);
  const result = await resolveEvrBaseAddress({ address, cached: { status: "miss" }, ...source });
  assert.equal(source.calls.n, 1);
  assert.equal(result.provenance, "same-key");
  assert.equal(result.provenance === "same-key" && result.baseAddress, KEY1_EVM);
  assert.equal(result.provenance === "same-key" && result.evidence.evidenceKind, "evrmore-p2pkh-spend-public-key");
});

test("a cache miss without a qualifying spend yields none, never a guess", async () => {
  const miss: CachedBaseAddress = { status: "miss" };
  const resolve = (txs: Transaction[] | null | Error) =>
    resolveEvrBaseAddress({ address, cached: miss, ...counted(txs) });
  assert.deepEqual(await resolve([]), { provenance: "none", reason: "no-transactions" });
  assert.deepEqual(await resolve([spend(KEY2)]), { provenance: "none", reason: "no-qualifying-spend" });
  assert.deepEqual(await resolve([spend(KEY1, false)]), { provenance: "none", reason: "no-qualifying-spend" });
  assert.deepEqual(await resolve(null), { provenance: "none", reason: "transactions-unavailable" });
  assert.deepEqual(await resolve(new Error("rpc")), { provenance: "none", reason: "transactions-unavailable" });
});
