import { getPoolsHistoricalEarnings } from "@/lib/db/queries/pools/historical-earnings";
import { feeDateKey, getPoolFeeSnapshots } from "@/lib/db/queries/pools/fees";
import { getMaxDelegatedStake } from "@/lib/db/queries/predictors/max-delegated-stake";
import { getSatoriPriceForDateSafe } from "@/lib/livecoinwatch";
import { mergeKnownPool, poolDisplayName } from "@/lib/pool-utils";
import type { getLivePools } from "@/lib/satorinet/api";
import type { PoolAndDate, TopPoolWithName } from "@/lib/get-pool-and-date-params";
import { cacheLifeForDate } from "@/lib/db/cache-utils";
import {
  PoolReturnsTable,
  type PoolReturnSeries,
} from "./pool-returns-table";

interface PoolReturnsProps {
  topPools: TopPoolWithName[];
  date: Date;
  rankedPools: PoolAndDate["rankedPools"];
  registry: ReturnType<typeof getLivePools>;
}

async function getPoolReturnData({ topPools, date }: Pick<PoolReturnsProps, "topPools" | "date">) {
  "use cache";
  cacheLifeForDate(date);

  const pools = topPools
    .map((pool) => mergeKnownPool(pool))
    .filter((pool) => !pool.closed || pool.closed > date);

  if (pools.length === 0) return null;

  const [earnings, satoriPrice, fullStakeAmount] = await Promise.all([
    getPoolsHistoricalEarnings(pools, date, 90),
    getSatoriPriceForDateSafe(date),
    getMaxDelegatedStake(date),
  ]);

  const feeDates = Array.from(
    new Map(
      earnings
        .flatMap(({ data }) => data ?? [])
        .map((row) => {
          const date = new Date(row.date);
          return [feeDateKey(date), date] as const;
        })
    ).values()
  );
  const feeSnapshots = await getPoolFeeSnapshots(pools, feeDates);

  const series: PoolReturnSeries[] = earnings
    .map(({ pool, data }) => ({
      address: pool.address,
      name: pool.name,
      days: (data ?? [])
        .flatMap((d) => {
          const date = new Date(d.date);
          const fee = feeSnapshots[feeDateKey(date)]?.[pool.address];
          return fee
            ? [
                {
                  date: String(d.date),
                  eps: Number(d.earnings_per_staking_power) || 0,
                  fee,
                },
              ]
            : [];
        })
        .sort((a, b) => a.date.localeCompare(b.date)),
    }))
    .filter((s) => s.days.length > 0);

  if (series.length === 0) return null;

  return { series, satoriPrice, fullStakeAmount: fullStakeAmount ?? 0 };
}

export async function PoolReturns({ topPools, date, rankedPools, registry }: PoolReturnsProps) {
  // Registry names and their evidence are display-only, not financial cache inputs.
  const data = await getPoolReturnData({ topPools, date });
  if (!data) return null;

  const rows = await registry;
  const series = data.series.map((pool) => {
    const evidence = rankedPools.find((topPool) => topPool.pool_address === pool.address);
    return {
      ...pool,
      name: poolDisplayName(
        pool.address,
        evidence?.label_vault_status === "unique" ? evidence.label_vault : null,
        rows
      ) ?? "Unknown Pool",
    };
  });

  return <PoolReturnsTable {...data} series={series} />;
}
