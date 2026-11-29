import { sql } from "drizzle-orm";
import { check, integer, pgTable, primaryKey, text, varchar, date, doublePrecision, smallint, timestamp } from "drizzle-orm/pg-core";

// Read-only mapping of the upstream relation; the table has no chain column.
export const evmAddressLinks = pgTable("evm_address_links", {
  evm_address: text().notNull(),
  evr_address: text().notNull(),
  kind: text().notNull(),
  confidence: text().notNull(),
  created_at: timestamp({ withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  primaryKey({ name: "evm_address_links_pkey", columns: [table.evm_address, table.kind] }),
  check("chk_evm_address_links_lowercase", sql`${table.evm_address} = lower(${table.evm_address})`),
  check("chk_evm_address_links_kind", sql`${table.kind} in ('vault', 'wallet')`),
  check("chk_evm_address_links_confidence", sql`${table.confidence} in ('certain', 'probable')`),
]);

export const dailyPredictorAddress = pgTable("daily_predictor_address", {
  id: integer().primaryKey().generatedAlwaysAsIdentity(),
  date: date().notNull(),
  observation_ts: timestamp({ withTimezone: true }).notNull(),
  worker_address: varchar({ length: 255 }).notNull(),
  worker_vault_address: varchar({ length: 255 }),
  reward_address: varchar({ length: 255 }).notNull(),
  pool_wallet: varchar({ length: 255 }).notNull(),
  pool_vault: varchar({ length: 255 }),
  score: doublePrecision().notNull(),
  reward: doublePrecision().notNull(),
  distributed_reward: doublePrecision().notNull(),
  balance: doublePrecision().notNull(),
  delegated_stake: doublePrecision().notNull(),
  worker_reward_calculated: doublePrecision().notNull(),
  pool_miner_percent: doublePrecision().notNull(),
  miner_earned: doublePrecision().notNull(),
});

export const dailyContributorAddress = pgTable("daily_contributor_address", {
  id: integer().primaryKey().generatedAlwaysAsIdentity(),
  date: date().notNull(),
  observation_ts: timestamp({ withTimezone: true }).notNull(),
  contributor: varchar({ length: 255 }).notNull(),
  pool_address: varchar({ length: 255 }).notNull(),
  pool_vault: varchar({ length: 255 }),
  staking_power_contribution: doublePrecision().notNull(),
  contributor_vault: varchar({ length: 255 }),
  pools_own_staking_power: doublePrecision(),
  share: doublePrecision().notNull(),
  reward_calculated: doublePrecision().notNull(),
  distributed_reward: doublePrecision().notNull(),
});

export const dailyInviterAddress = pgTable("daily_inviter_address", {
  id: integer().primaryKey().generatedAlwaysAsIdentity(),
  date: date().notNull(),
  sponsor_preferred: varchar({ length: 255 }),
  sponsor_address: varchar({ length: 255 }),
  sponsor_vault_address: varchar({ length: 255 }),
  sponsor_reward_address: varchar({ length: 255 }),
  wallet: varchar({ length: 255 }).notNull(),
  vault: varchar({ length: 255 }).notNull(),
  reward_address: varchar({ length: 255 }),
  score: doublePrecision().notNull(),
  credit: varchar({ length: 255 }).notNull(), // TODO enum? "staker", "sovereign worker", "content creator", "public worker", "private worker"
});

export const dailyManifestAddress = pgTable("daily_manifest_address", {
  id: integer().primaryKey().generatedAlwaysAsIdentity(),
  date: date().notNull(),
  wallet: varchar({ length: 255 }).notNull(),
  vault: varchar({ length: 255 }),
  voting_power: doublePrecision().notNull(),
  predictors: smallint().notNull(),
  oracles: smallint().notNull(),
  inviters: smallint().notNull(),
  creators: smallint().notNull(),
  managers: smallint().notNull(),
  predictors_weighted: doublePrecision().notNull(),
  oracles_weighted: doublePrecision().notNull(),
  inviters_weighted: doublePrecision().notNull(),
  creators_weighted: doublePrecision().notNull(),
  managers_weighted: doublePrecision().notNull(),
});
