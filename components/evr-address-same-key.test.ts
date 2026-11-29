import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import * as bitcoin from "bitcoinjs-lib";
import ts from "typescript";
import { EVR_NETWORK } from "../lib/evr";
import { resolveEvrBaseAddress } from "../lib/base/evr-base-resolution";

const KEY1 = Buffer.from("0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798", "hex");
const SIG = Buffer.from(
  "3044022079be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b1679802203ada7726a3c4655da4fbfc0e1108a8fd17b448a68554199c47d08ffb10d4b801",
  "hex",
);
const address = bitcoin.payments.p2pkh({ pubkey: KEY1, network: EVR_NETWORK }).address!;
const spendTx = {
  txid: "ab".repeat(32),
  hash: "ab".repeat(32),
  blockhash: "cd".repeat(32),
  vin: [{ scriptSig: { hex: Buffer.from(bitcoin.script.compile([SIG, KEY1])).toString("hex") } }],
};

type Props = { address: string; baseLookup?: { status: string; baseAddress?: string } };
async function render(props: Props, txs: Record<string, unknown>) {
  let fetches = 0;
  const SameKeyBaseAddress = () => null;
  const exports: { EvrAddress?: (props: Props) => Promise<unknown> } = {};
  const source = readFileSync(new URL("../app/address/[address]/components/evr.tsx", import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022,
  } }).outputText;
  const jsxRuntime = await import("react/jsx-runtime");
  runInNewContext(compiled, { exports, Object, require: (id: string) => {
    if (id === "react/jsx-runtime") return jsxRuntime;
    if (id === "@/lib/evr") return { isValidAddress: () => true };
    if (id === "@/lib/evr/tx") return { getAddressDataOnElectrumx: async () => {
      fetches++;
      return { txs, rank: 1, total: 2, tier: null, percent: 1, balance: 0, filteredData: [] };
    } };
    if (id === "@/lib/evr/wallet-vault") return { resolveAddress: async () => ({ type: "unknown" }) };
    if (id === "@/lib/base/evr-base-resolution") return { resolveEvrBaseAddress };
    if (id === "@/lib/format") return { formatSatori: String };
    if (id === "./same-key-base-address") return { SameKeyBaseAddress };
    return {};
  } });
  const tree = await exports.EvrAddress!(props);
  const found: unknown[] = [];
  (function walk(node: unknown) {
    if (Array.isArray(node)) return node.forEach(walk);
    if (!node || typeof node !== "object" || !("props" in node)) return;
    const el = node as { type: unknown; props: { children?: unknown; result?: unknown } };
    if (el.type === SameKeyBaseAddress) found.push(el.props.result);
    walk(el.props.children);
  })(tree);
  return { found, fetches };
}

test("Evrmore panel derives from the transactions it already fetched, only on a cache miss", async () => {
  const txs = { [spendTx.hash]: spendTx };
  const miss = await render({ address, baseLookup: { status: "miss" } }, txs);
  assert.equal(miss.fetches, 1);
  assert.equal(miss.found.length, 1);
  assert.equal((miss.found[0] as { provenance: string }).provenance, "same-key");
  assert.equal(
    (miss.found[0] as { baseAddress: string }).baseAddress,
    "0x7E5F4552091A69125d5DfCb7b8C2659029395Bdf",
  );

  for (const baseLookup of [
    { status: "hit", baseAddress: "0xabc" },
    { status: "unavailable" },
    undefined,
  ]) {
    assert.deepEqual((await render({ address, baseLookup }, txs)).found, []);
  }
  const none = await render({ address, baseLookup: { status: "miss" } }, {});
  assert.deepEqual(none.found, [{ provenance: "none", reason: "no-transactions" }]);
});

test("same-key block states inference and does not claim Base usage or identity", async () => {
  const exports: { SameKeyBaseAddress?: (props: { result: unknown }) => unknown } = {};
  const source = readFileSync(new URL("../app/address/[address]/components/same-key-base-address.tsx", import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022,
  } }).outputText;
  const jsxRuntime = await import("react/jsx-runtime");
  runInNewContext(compiled, { exports, require: () => jsxRuntime });
  const { createElement } = await import("react");
  const { renderToStaticMarkup } = await import("react-dom/server");
  const html = (result: unknown) =>
    renderToStaticMarkup(createElement(exports.SameKeyBaseAddress as never, { result }));

  const found = html({
    provenance: "same-key",
    baseAddress: "0x7E5F4552091A69125d5DfCb7b8C2659029395Bdf",
    evidence: { txid: "ab".repeat(32) },
  });
  assert.match(found, /Same-key EVM address \(inferred\)/);
  assert.match(found, /0x7E5F4552091A69125d5DfCb7b8C2659029395Bdf/);
  assert.match(found, /Base activity was not\s+checked and this is not a verified pool identity/);
  assert.match(html({ provenance: "none", reason: "no-qualifying-spend" }), /No same-key EVM address/);
  assert.equal(html({ provenance: "none", reason: "transactions-unavailable" }), "");
  assert.equal(html({ provenance: "none", reason: "cache-unavailable" }), "");
});
