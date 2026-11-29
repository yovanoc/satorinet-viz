import { strict as assert } from "node:assert";
import { test } from "node:test";
import * as bitcoin from "bitcoinjs-lib";
import { EVR_NETWORK } from "./index";
import {
  deriveSameKeyEvmAddress,
  evmAddressFromPublicKey,
} from "./same-key-address";
import {
  lookupSameKeyEvmAddress,
  MAX_INSPECTED_TRANSACTIONS,
  type SameKeySource,
} from "./same-key-lookup";
import type { Transaction } from "../satorinet/electrumx";

const hex = (value: string) => Buffer.from(value, "hex");
const G_X = "79be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798";
const G_Y = "483ada7726a3c4655da4fbfc0e1108a8fd17b448a68554199c47d08ffb10d4b8";
// Private key 1 / 2: the widely published secp256k1 → Ethereum vectors.
const KEY1 = hex(`02${G_X}`);
const KEY1_UNCOMPRESSED = hex(`04${G_X}${G_Y}`);
const KEY1_EVM = "0x7E5F4552091A69125d5DfCb7b8C2659029395Bdf";
const KEY2 = hex(
  "02c6047f9441ed7d6d3045406e95c07cd85c778e4b8cef3ca7abac09b95c709ee5",
);
const KEY2_EVM = "0x2B5AD5c4795c026514f8317c7a215E218DcCD6cF";
// Upstream satorinet-pools evm_address.rs test vector.
const POOLS_KEY = hex(
  "0292dc01f7e386294673d8df440b5c92fe9382895253403e2dc955df1dccaf13cf",
);
const POOLS_EVM = "0xF2955d65FeaFb49D218ca53eF0f036c23C9Ac426";
// Not on secp256k1: x = 5 has no y.
const OFF_CURVE = hex(`02${"00".repeat(31)}05`);
const SIG = hex(
  "3044022079be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b1679802203ada7726a3c4655da4fbfc0e1108a8fd17b448a68554199c47d08ffb10d4b801",
);

const evrAddress = (pubkey: Uint8Array) =>
  bitcoin.payments.p2pkh({ pubkey, network: EVR_NETWORK }).address!;
const spendInput = (pubkey: Uint8Array, chunks = [SIG, pubkey]) => ({
  txid: "aa".repeat(32),
  vout: 0,
  scriptSig: { asm: "", hex: Buffer.from(bitcoin.script.compile(chunks)).toString("hex") },
  sequence: 0xffffffff,
});
const makeTx = (
  txid: string,
  vin: Transaction["vin"],
  confirmed = true,
): Transaction =>
  ({
    txid,
    vin,
    vout: [],
    ...(confirmed ? { blockhash: "bb".repeat(32), confirmations: 3 } : {}),
  }) as unknown as Transaction;

test("derives EVM addresses from independent secp256k1 vectors", () => {
  assert.equal(evmAddressFromPublicKey(KEY1), KEY1_EVM);
  assert.equal(evmAddressFromPublicKey(KEY1_UNCOMPRESSED), KEY1_EVM);
  assert.equal(evmAddressFromPublicKey(KEY2), KEY2_EVM);
  assert.equal(evmAddressFromPublicKey(POOLS_KEY), POOLS_EVM);
});

test("outgoing spend yields the EVM address, skipping an unrelated input", () => {
  const address = evrAddress(KEY1);
  assert.match(address, /^E/);
  const tx = makeTx("11".repeat(32), [spendInput(KEY2), spendInput(KEY1)]);
  assert.deepEqual(deriveSameKeyEvmAddress(address, tx), {
    status: "found",
    evidenceKind: "evrmore-p2pkh-spend-public-key",
    evrmoreAddress: address,
    txid: "11".repeat(32),
    inputIndex: 1,
    publicKey: KEY1.toString("hex"),
    publicKeyEncoding: "compressed",
    evmAddress: KEY1_EVM,
  });
});

test("HASH160 is checked over the original encoding", () => {
  const compressedAddress = evrAddress(KEY1);
  const uncompressedAddress = evrAddress(KEY1_UNCOMPRESSED);
  assert.notEqual(compressedAddress, uncompressedAddress);

  const tx = makeTx("11".repeat(32), [spendInput(KEY1_UNCOMPRESSED)]);
  const found = deriveSameKeyEvmAddress(uncompressedAddress, tx);
  assert.equal(found.status === "found" && found.publicKeyEncoding, "uncompressed");
  assert.equal(found.status === "found" && found.evmAddress, KEY1_EVM);
  assert.deepEqual(deriveSameKeyEvmAddress(compressedAddress, tx), {
    status: "not-found",
    reason: "no-matching-input",
  });
});

test("receive-only and different-input transactions never yield a key", () => {
  const address = evrAddress(KEY1);
  const receiveOnly = {
    ...makeTx("22".repeat(32), [spendInput(KEY2)]),
    vout: [{ scriptPubKey: { addresses: [address] } }],
  } as unknown as Transaction;
  assert.deepEqual(deriveSameKeyEvmAddress(address, receiveOnly), {
    status: "not-found",
    reason: "no-matching-input",
  });
});

test("non-standard scriptSigs are ignored", () => {
  const address = evrAddress(KEY1);
  const notP2pkh = [
    spendInput(KEY1, [SIG, KEY1, KEY1]), // three pushes (multisig-like)
    spendInput(KEY1, [hex("00".repeat(71)), KEY1]), // first push is not DER
    spendInput(KEY1, [KEY1]), // key without a signature
    { ...spendInput(KEY1), scriptSig: { asm: "", hex: "zz" } },
    { ...spendInput(KEY1), scriptSig: undefined },
  ] as Transaction["vin"];
  assert.deepEqual(
    deriveSameKeyEvmAddress(address, makeTx("33".repeat(32), notP2pkh)),
    { status: "not-found", reason: "no-matching-input" },
  );
});

test("an address-matching but off-curve key is rejected, never substituted", () => {
  const address = evrAddress(OFF_CURVE);
  const tx = makeTx("44".repeat(32), [spendInput(OFF_CURVE), spendInput(KEY1)]);
  assert.deepEqual(deriveSameKeyEvmAddress(address, tx), {
    status: "not-found",
    reason: "invalid-public-key",
  });
  assert.throws(() => evmAddressFromPublicKey(hex("06" + G_X + G_Y)));
  assert.throws(() => evmAddressFromPublicKey(KEY1.subarray(0, 32)));
});

test("rejects wrong, foreign and unconfirmed inputs", () => {
  const tx = makeTx("55".repeat(32), [spendInput(KEY1)]);
  const good = evrAddress(KEY1);
  const badChecksum = good.slice(0, -1) + (good.endsWith("a") ? "b" : "a");
  const bitcoinAddress = bitcoin.payments.p2pkh({ pubkey: KEY1 }).address!;
  for (const address of [badChecksum, bitcoinAddress, "", "not an address"]) {
    assert.deepEqual(deriveSameKeyEvmAddress(address, tx), {
      status: "not-found",
      reason: "invalid-address",
    });
  }
  assert.deepEqual(
    deriveSameKeyEvmAddress(evrAddress(KEY2), tx),
    { status: "not-found", reason: "no-matching-input" },
  );
  assert.deepEqual(
    deriveSameKeyEvmAddress(good, makeTx("55".repeat(32), tx.vin, false)),
    { status: "not-found", reason: "unconfirmed" },
  );
});

function stubSource(
  history: { tx_hash: string; height: number }[],
  txs: Record<string, Transaction>,
) {
  const fetched: string[] = [];
  const source: SameKeySource = {
    getHistory: async () => history,
    getTransaction: async (txid) => {
      fetched.push(txid);
      const tx = txs[txid];
      if (!tx) throw new Error("missing");
      return tx;
    },
  };
  return { source, fetched };
}
const txid = (n: number) => n.toString(16).padStart(64, "0");

test("lookup inspects newest confirmed first and stops at one spend", async () => {
  const address = evrAddress(KEY1);
  const { source, fetched } = stubSource(
    [
      { tx_hash: txid(1), height: 10 },
      { tx_hash: txid(2), height: 11 },
      { tx_hash: txid(3), height: 12 },
      { tx_hash: txid(4), height: 0 }, // mempool, skipped
    ],
    {
      [txid(1)]: makeTx(txid(1), [spendInput(KEY1)]),
      [txid(2)]: makeTx(txid(2), [spendInput(KEY2)]), // receive-only
      [txid(3)]: makeTx(txid(3), [spendInput(KEY2)]),
      [txid(4)]: makeTx(txid(4), [spendInput(KEY1)]),
    },
  );
  const result = await lookupSameKeyEvmAddress(address, source);
  assert.equal(result.status === "found" && result.txid, txid(1));
  assert.equal(result.status === "found" && result.evmAddress, KEY1_EVM);
  assert.deepEqual(fetched, [txid(3), txid(2), txid(1)]);
});

test("lookup is bounded and reports truncation", async () => {
  const total = MAX_INSPECTED_TRANSACTIONS + 5;
  const ids = Array.from({ length: total }, (_, i) => txid(i + 1));
  const { source, fetched } = stubSource(
    ids.map((tx_hash) => ({ tx_hash, height: 5 })),
    Object.fromEntries(ids.map((id) => [id, makeTx(id, [spendInput(KEY2)])])),
  );
  assert.deepEqual(await lookupSameKeyEvmAddress(evrAddress(KEY1), source), {
    status: "not-found",
    reason: "no-qualifying-spend",
    inspected: MAX_INSPECTED_TRANSACTIONS,
    truncated: true,
  });
  assert.equal(fetched.length, MAX_INSPECTED_TRANSACTIONS);
});

test("lookup reports unavailable sources and mismatched replies", async () => {
  const address = evrAddress(KEY1);
  const failingHistory: SameKeySource = {
    getHistory: async () => {
      throw new Error("history too large");
    },
    getTransaction: async () => assert.fail("must not fetch"),
  };
  assert.deepEqual(await lookupSameKeyEvmAddress(address, failingHistory), {
    status: "unavailable",
    reason: "history",
  });

  const wrongTx = stubSource([{ tx_hash: txid(1), height: 5 }], {
    [txid(1)]: makeTx(txid(2), [spendInput(KEY1)]), // valid spend, wrong txid
  });
  assert.deepEqual(await lookupSameKeyEvmAddress(address, wrongTx.source), {
    status: "unavailable",
    reason: "transaction",
  });

  const missing = stubSource([{ tx_hash: txid(1), height: 5 }], {});
  assert.deepEqual(await lookupSameKeyEvmAddress(address, missing.source), {
    status: "unavailable",
    reason: "transaction",
  });

  assert.deepEqual(await lookupSameKeyEvmAddress("nope", failingHistory), {
    status: "not-found",
    reason: "invalid-address",
  });
});
