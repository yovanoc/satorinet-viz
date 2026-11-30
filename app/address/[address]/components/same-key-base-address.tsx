import type { EvrBaseAddress } from "@/lib/base/evr-base-resolution";

export function SameKeyBaseAddress({ result }: { result: EvrBaseAddress }) {
  if (result.provenance === "same-key") {
    const { baseAddress, evidence } = result;
    return (
      <div className="text-sm text-muted-foreground" data-testid="same-key-base-address">
        <div className="font-medium text-primary">Same-key EVM address (inferred)</div>
        <div className="break-all">{baseAddress}</div>
        <p className="mt-1">
          Derived from the public key revealed by this address&apos;s Evrmore
          spend{" "}
          <a
            className="text-primary"
            href={`https://evr.cryptoscope.io/tx/?txid=${evidence.txid}`}
            target="_blank"
            rel="noopener noreferrer"
          >
            {evidence.txid.slice(0, 10)}…
          </a>
          . The same key controls this EVM address; Base activity was not
          checked and this is not a verified pool identity.
        </p>
      </div>
    );
  }
  if (result.provenance === "none" && result.reason !== "cache-unavailable" && result.reason !== "transactions-unavailable") {
    return (
      <div className="text-sm text-muted-foreground italic">
        No same-key EVM address could be derived: no confirmed spend by this
        address among its latest transactions.
      </div>
    );
  }
  return null;
}
