import assert from "node:assert/strict";
import test from "node:test";
import { address } from "bitcoinjs-lib";
import { drizzle } from "drizzle-orm/pg-proxy";
import type { PoolLabelSeed } from "./pool-label-identity";
import { lookupPoolLabelIdentities } from "./pool-label-identity-query";

const evr = (byte: number) => address.toBase58Check(new Uint8Array(20).fill(byte), 0x21);
const base = (hex: string) => `0x${hex.padStart(40, "0")}`;
const full = { evrWallet: evr(1), evrVault: evr(2), baseWallet: base("ab"), baseVault: base("cd") };
const known = {
  evrWallet: "EcJRjWynLxVZcGSY5nXXXMmrQvddeLQRVY",
  evrVault: "EKKtydH4pbq86aJmiNuEVR4kP17exCcV25",
  baseWallet: "0xF2955d65FeaFb49D218ca53eF0f036c23C9Ac426",
  baseVault: "0xc429790EB40791337BE6d5c9212048CC85cD746B",
};
const synapoolLabel = "0x8656A54B5570d77D2DA7CCC1bc3E927C993DEF3E";
const upper = (value: string) => `0x${value.slice(2).toUpperCase()}`;
const pair = { wallet: upper(full.baseWallet), vault: upper(full.baseVault) };
const offPage = { wallet: base("ef"), vault: base("bc") };
const empty = { evrWallet: null, evrVault: null, baseWallet: null, baseVault: null };
const resolved = (slots: Partial<typeof full>) => ({ status: "resolved", slots: { ...empty, ...slots } });
const curated = resolved({ ...known, baseWallet: known.baseWallet.toLowerCase(), baseVault: known.baseVault.toLowerCase() });

function seeds(slots: typeof full): PoolLabelSeed[] {
  return [
    { chain: "evr", role: "wallet", address: slots.evrWallet },
    { chain: "evr", role: "vault", address: slots.evrVault },
    { chain: "base", role: "wallet", address: upper(slots.baseWallet) },
    { chain: "base", role: "vault", address: upper(slots.baseVault) },
  ];
}
const seed: PoolLabelSeed = { chain: "evr", role: "wallet", address: full.evrWallet };

type LinkRow = [kind: "wallet" | "vault", confidence: "certain" | "probable", base: string, evr: string];
const links: LinkRow[] = [
  ["wallet", "certain", full.baseWallet, full.evrWallet],
  ["vault", "certain", full.baseVault, full.evrVault],
];

function fixture(rows: LinkRow[], failure?: Error) {
  const calls: { sql: string; params: unknown[]; method: string }[] = [];
  const database = drizzle(async (sql, params, method) => {
    calls.push({ sql, params, method });
    if (failure) throw failure;
    const [confidence, walletKind, ...endpoints] = params;
    const vaultIndex = endpoints.indexOf("vault");
    return { rows: rows.filter(([kind, certainty, evm]) => certainty === confidence && (
      kind === walletKind ? endpoints.slice(0, vaultIndex).includes(evm) : endpoints.slice(vaultIndex + 1).includes(evm)
    )) };
  });
  return { database, calls };
}

function expectedSelect(wallets: string[], vaults: string[]) {
  let index = 2;
  const branch = (endpoints: string[]) => {
    const kind = `$${index++}`;
    const membership = endpoints.map(() => `$${index++}`).join(", ");
    return `("evm_address_links"."kind" = ${kind} and "evm_address_links"."evm_address" in (${membership}))`;
  };
  return [{
    method: "all",
    sql: `select "kind", "confidence", "evm_address", "evr_address" from "evm_address_links" where ("evm_address_links"."confidence" = $1 and (${branch(wallets)} or ${branch(vaults)}))`,
    params: ["certain", "wallet", ...wallets, "vault", ...vaults],
  }];
}

const curatedWallet = known.baseWallet.toLowerCase();
const curatedVault = known.baseVault.toLowerCase();

test("all four seeds converge through one parameterized SELECT of the full eligible scope", async () => {
  const { database, calls } = fixture([
    ...links,
    ["wallet", "probable", offPage.wallet, full.evrWallet],
    ["wallet", "certain", base("ff"), full.evrWallet],
    ["wallet", "certain", full.baseVault, full.evrWallet],
  ]);
  assert.deepEqual(await lookupPoolLabelIdentities(seeds(full), [pair, offPage, {
    wallet: full.baseWallet, vault: full.baseVault,
  }], database), {
    linkStatus: "complete",
    identities: Array.from({ length: 4 }, () => resolved(full)),
  });
  assert.deepEqual(calls, expectedSelect(
    [curatedWallet, full.baseWallet, offPage.wallet],
    [curatedVault, full.baseVault, offPage.vault],
  ));
});

test("an eligible off-page reverse claimant makes the result conflict, not globally unique", async () => {
  const { database, calls } = fixture([...links, ["wallet", "certain", offPage.wallet, full.evrWallet]]);
  assert.deepEqual(await lookupPoolLabelIdentities([seed], [pair, offPage], database), {
    linkStatus: "complete",
    identities: [{ status: "conflict", slots: { ...empty, evrWallet: full.evrWallet } }],
  });
  assert.deepEqual(calls, expectedSelect(
    [curatedWallet, full.baseWallet, offPage.wallet],
    [curatedVault, full.baseVault, offPage.vault],
  ));
});

test("empty attestation queries only explicit curated roles and never promotes the real Synapool label", async () => {
  const { database, calls } = fixture([...links,
    ["wallet", "certain", synapoolLabel.toLowerCase(), full.evrWallet],
    ["vault", "certain", synapoolLabel.toLowerCase(), full.evrVault],
  ]);
  assert.deepEqual(await lookupPoolLabelIdentities([
    ...seeds(known), seed,
    { chain: "evr", role: "wallet", address: synapoolLabel },
    { chain: "base", role: "wallet", address: synapoolLabel },
    { chain: "base", role: "vault", address: synapoolLabel },
  ], [], database), {
    linkStatus: "complete",
    identities: [curated, curated, curated, curated, resolved({ evrWallet: full.evrWallet }),
      { status: "invalid", slots: empty },
      resolved({ baseWallet: synapoolLabel.toLowerCase() }),
      resolved({ baseVault: synapoolLabel.toLowerCase() }),
    ],
  });
  assert.deepEqual(calls, expectedSelect([curatedWallet], [curatedVault]));
});

test("declines the whole dynamic scope before querying on overflow or invalid attestation", async () => {
  const { database, calls } = fixture(links);
  const input = [seed, ...seeds(known)];
  const identities = [resolved({ evrWallet: full.evrWallet }), curated, curated, curated, curated];
  const overflow = Array.from({ length: 31 }, (_, i) => ({ wallet: base(`${i + 1}aa`), vault: base(`${i + 1}bb`) }));
  assert.deepEqual(await lookupPoolLabelIdentities(input, [pair, ...overflow], database), {
    linkStatus: "candidate-cap", identities,
  });
  assert.deepEqual(await lookupPoolLabelIdentities(input, [pair, { wallet: base("0"), vault: offPage.vault }], database), {
    linkStatus: "invalid-attestation", identities,
  });
  assert.deepEqual(calls, []);
});

test("failed reads are not successful absence, and keep only curated results", async () => {
  const input = [seed, ...seeds(known), { chain: "base", role: "wallet", address: pair.wallet } as const];
  for (const error of [new Error("statement timeout"), new Error("permission denied")]) {
    const { database, calls } = fixture(links, error);
    assert.deepEqual(await lookupPoolLabelIdentities(input, [pair], database), {
      linkStatus: "unavailable",
      identities: [resolved({ evrWallet: full.evrWallet }), curated, curated, curated, curated,
        resolved({ baseWallet: full.baseWallet })],
    });
    assert.deepEqual(calls, expectedSelect([curatedWallet, full.baseWallet], [curatedVault, full.baseVault]));
  }
});
