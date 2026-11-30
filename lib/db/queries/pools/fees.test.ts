import { strict as assert } from "node:assert";
import { createRequire, Module } from "node:module";
import { test } from "node:test";

import { applyFees } from "../../../pool-utils";
import type { AuditStakerRow } from "../../../satorinet/audit";

const require = createRequire(import.meta.url);

// Public audit values: the pool's raw key is `pool_alias`; `pool_wallet` is a different address.
const SYNAPOOL_KEY = "0xedEff04f1B58bA671d0ce7a21992c0a18Fe51752";
const SYNAPOOL_WALLET = "0x8656A54B5570d77D2DA7CCC1bc3E927C993DEF3E";
const nov26 = new Date("2026-11-26T00:00:00Z");
const nov27 = new Date("2026-11-27T00:00:00Z");
const nov28 = new Date("2026-11-28T00:00:00Z");

const row = (commission: number) =>
  ({ pool_alias: SYNAPOOL_KEY, pool_wallet: SYNAPOOL_WALLET, pool_vault: null, pool_commission: commission }) as unknown as AuditStakerRow;

test("real fee snapshots take each UTC day's audit commission, with no prior-day bleed", async (t) => {
  // Fake only the audit read; the date keying, per-day resolution and fee math are the real code.
  const mock = (id: string, exports: object) => {
    const path = require.resolve(id);
    const original = require.cache[path];
    require.cache[path] = Object.assign(new Module(path), { loaded: true, exports });
    t.after(() => { if (original) require.cache[path] = original; else delete require.cache[path]; });
  };
  const audits: Record<string, AuditStakerRow[] | null> = {
    "2026-11-26": [row(10)],
    "2026-11-27": [row(1)],
    "2026-11-28": null,
  };
  const reads: string[] = [];
  mock("../../../satorinet/audit", {
    getAuditStakers: async (date: Date) => {
      reads.push(date.toISOString().slice(0, 10));
      return audits[date.toISOString().slice(0, 10)];
    },
  });
  mock("../../cache-utils", { cacheLifeForDate: () => {} });
  const { getPoolFeeSnapshots, feeDateKey } = await import("./fees");

  const pool = { address: SYNAPOOL_KEY, vault_address: SYNAPOOL_WALLET };
  const snapshots = await getPoolFeeSnapshots([pool], [nov27, nov26, nov28, nov26]);

  assert.deepEqual([...reads].sort(), ["2026-11-26", "2026-11-27", "2026-11-28"], "one audit read per distinct day");
  const fee = (date: Date) => snapshots[feeDateKey(date)]![SYNAPOOL_KEY]!;
  assert.deepEqual([fee(nov26).source, fee(nov26).fees], ["audit", { type: "percent", percent: 0.1 }]);
  assert.deepEqual([fee(nov27).source, fee(nov27).fees], ["audit", { type: "percent", percent: 0.01 }]);
  // A day without an audit is unverified, never the previous day's 1%.
  assert.equal(fee(nov28).source, "unknown");
  assert.equal(fee(nov28).fees, null);
  assert.match(fee(nov28).warning!, /Fee not verified/);

  // The downstream math deducts exactly the audited percent for each day.
  const net = (date: Date) => {
    const applied = applyFees({
      poolAddress: SYNAPOOL_KEY, date, fee: fee(date),
      earnings_per_staking_power: 1, current_staked_amount: 100, satoriPrice: 1, fullStakeAmount: 1000,
    });
    assert.equal(applied.type, "single");
    return applied.type === "single" ? applied.result : undefined;
  };
  assert.equal(net(nov26)?.feePercent, 0.1);
  assert.equal(net(nov26)?.net, 90);
  assert.equal(net(nov27)?.feePercent, 0.01);
  assert.equal(net(nov27)?.net, 99);
  assert.equal(applyFees({
    poolAddress: SYNAPOOL_KEY, date: nov28, fee: fee(nov28),
    earnings_per_staking_power: 1, current_staked_amount: 100, satoriPrice: 1, fullStakeAmount: 1000,
  }).type, "not_found");
});
