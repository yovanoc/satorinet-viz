/**
 * DISPLAY-ONLY label evidence, read only by `poolDisplayName` in pool-utils.
 *
 * Each record is one INFERRED same-key link: a confirmed Evrmore P2PKH spend of a
 * curated pool endpoint revealed `publicKey` (HASH160 equals `evrAddress`), and the same
 * secp256k1 key maps to `baseAddress`. That proves key ownership of one endpoint, not a
 * wallet+vault pair, not a pool role, and nothing about the missing side. A record never
 * names a row on its own: the page must also show that exact Base address, as the ranked
 * wallet (role "wallet") or as the row's unique selected-day vault (role "vault").
 *
 * It is deliberately NOT part of KNOWN_POOLS: findKnownPool, fee/earnings keys, SQL address
 * filters, live-registry joins and the label identity resolver must not see these addresses.
 * `pool` names the KNOWN_POOLS entry and `evrAddress` must equal its exact curated endpoint
 * (checked in lib/pool-label-evidence.test.ts, which also re-derives every key).
 *
 * Sources: ElectrumX `blockchain.transaction.get` for each `txid`, input `inputIndex`
 * (confirmed 2026-11-30; heights 2055466, 1306890, 1877306, 2018582).
 */
export type InferredLabelEvidence = {
  pool: string;
  role: "wallet" | "vault";
  evrAddress: string;
  baseAddress: string;
  txid: string;
  inputIndex: number;
  publicKey: string;
};

export const INFERRED_LABEL_EVIDENCE: readonly InferredLabelEvidence[] = [
  {
    pool: "Cortex",
    role: "wallet",
    evrAddress: "EMB5n2ia3JWCjtNXzCMbU7TmJYA2eQ7vZh",
    baseAddress: "0x5D00e701438E411c5566a36C16A02D8b1415fB3D",
    txid: "ede6f0ecc193467012c81739aa3af2dd47ba4504f43e371d2028561d0a108867",
    inputIndex: 0,
    publicKey: "03814271d0e2f11542c917c0dfb4e0ac694ccc34025e9647e8ea6f3bb32e162142",
  },
  {
    pool: "Cortex",
    role: "vault",
    evrAddress: "EeLdyM1r6ksDrLM8dZVpC1aVuY9UiEvitY",
    baseAddress: "0x4D2Be8bAe67F37DBdf18962De6e8938445f8DD49",
    txid: "270e57f319395c0950b0cd2c01beb8a9a5cbda194e875e572d53434afe0940f0",
    inputIndex: 0,
    publicKey: "02f5526baa25a788eb96ee700b3c58201fb43344242b9aaf7250f9a6210ad5ff45",
  },
  {
    // The vault EbZ3dF9G… has no known same-key wallet; Space's wallet never spent.
    pool: "Space",
    role: "vault",
    evrAddress: "EbZ3dF9GxeqAvoHYjjae7RidxrTMUfcUpA",
    baseAddress: "0xFE4Ee5cD8B35910A4EBbCb3d634ce099E811c759",
    txid: "6e175d920e3e8d0944f92e9554474ff79d69000fcd329914be6ca2b6c95f0cae",
    inputIndex: 0,
    publicKey: "028c21507ac61979bb728a37de5efef271b8c336d7f5a35cfea3922e0808cc599e",
  },
  {
    // The vault ERXZWwYt… has no history, so Axon's vault side is unknown.
    pool: "Axon",
    role: "wallet",
    evrAddress: "EbUKWCKxicTR7dqLkEuZu1Pmc9qLGHYbrk",
    baseAddress: "0x83F6E6a10f7d78943C420cBA96DA353e78eDb906",
    txid: "be282bfa558d710aee6270bb29dab5ff9e2be86947574938cb4d14a57bb174d3",
    inputIndex: 0,
    publicKey: "0276eb672a859834c9ed478e76400e42e0caa82ebb4c1f8a7247479625c2f92f54",
  },
];
