import { addressesEqual, poolDisplayName } from "@/lib/pool-utils";
import { PoolsStakingComparison } from "@/components/pools/pools-staking-comparison";
import { PoolReturns } from "@/components/pools/pool-returns";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import DatePickerWrapper from "@/components/date-picker-wrapper";
import { PageHeader } from "@/components/page-header";
import { Suspense } from "react";
import TopPools from "@/components/top-pools";
import { Skeleton } from "@/components/ui/skeleton";
import { SectionCardsPools } from "@/components/section-cards-pools";
import { getPoolAndDate, type PoolAndDate } from "@/lib/get-pool-and-date-params";
import { getLivePools } from "@/lib/satorinet/api";
import { normalizeToUTCMidnight, getTodayMidnightUTC } from "@/lib/date";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Pools",
  description: "Satori staking pools — earnings, contributors, fees, and compounded returns",
};

function ymd(date: Date) {
  return date.toISOString().slice(0, 10);
}

async function getOptionalRegistry(): ReturnType<typeof getLivePools> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      getLivePools(),
      new Promise<[]>((resolve) => {
        timer = setTimeout(() => resolve([]), 150);
      }),
    ]);
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

async function TopPoolsCard({ date, rankedPools, registry, isToday }: {
  date: Date;
  rankedPools: PoolAndDate["rankedPools"];
  registry: ReturnType<typeof getLivePools>;
  isToday: boolean;
}) {
  const rows = await registry;
  const namedPools = rankedPools.map((pool) => ({
    pool_address: pool.pool_address,
    total_staking_power: pool.total_staking_power,
    contributor_count: pool.contributor_count,
    pool_name: poolDisplayName(
      pool.pool_address,
      pool.label_vault_status === "unique" ? pool.label_vault : null,
      rows
    ) ?? "Unknown Pool",
  }));
  const livePools = isToday
    ? rows.filter((row) => rankedPools.some((pool) => addressesEqual(row.address, pool.pool_address)))
    : [];

  return (
      <Card className="@container/card overflow-hidden">
        <CardHeader>
          <CardTitle className="font-bold text-2xl">Top {rankedPools.length} Pools</CardTitle>
        </CardHeader>
        <CardContent className="pt-0">
          <div className="-mx-6">
            <TopPools
              key={date.toISOString()}
              pools={namedPools}
              date={date}
              livePools={livePools}
              showLiveMetrics={isToday && rows.length > 0}
            />
          </div>
        </CardContent>
      </Card>
  );
}

export default async function PoolsPage({
  searchParams,
}: {
  searchParams: Promise<{ pool?: string; date?: string }>;
}) {
  const params = await searchParams;
  const poolAndDate = await getPoolAndDate(params);

  const { selectedDate, rankedPools, topPoolsWithNames, requestedDate, hasData, didFallback } = poolAndDate;

  if (!hasData) {
    return (
      <div className="flex flex-col gap-4 py-4 md:gap-6 md:py-6">
        <PageHeader
          title="Pools"
          subtitle="Daily staking pools overview — earnings, contributors, and comparisons"
        >
          <DatePickerWrapper selectedDate={selectedDate} />
        </PageHeader>

        <div className="px-4 lg:px-6">
          <Card>
            <CardHeader>
              <CardTitle className="text-xl font-bold">No pool data for this day</CardTitle>
            </CardHeader>
            <CardContent className="text-sm text-muted-foreground">
              We don’t have pool snapshots for {ymd(selectedDate)} yet. Try selecting the previous day, or check back later.
            </CardContent>
          </Card>
        </div>
      </div>
    );
  }

  const isToday = normalizeToUTCMidnight(selectedDate).getTime() === getTodayMidnightUTC().getTime();
  const registry = getOptionalRegistry();

  return (
    <div className="flex flex-col gap-4 py-4 md:gap-6 md:py-6 w-full max-w-[100vw] overflow-x-hidden">
      <PageHeader
        title="Pools"
        subtitle={isToday
          ? "Daily staking pools overview — earnings, contributors, and comparisons"
          : "Daily staking pools overview — pool names are current, not historical."}
      >
        <DatePickerWrapper selectedDate={selectedDate} />
      </PageHeader>

      {didFallback ? (
        <div className="px-4 lg:px-6">
          <Card>
            <CardContent className="py-4 text-sm text-muted-foreground">
              No data for {ymd(requestedDate)} yet — showing the most recent day with data ({ymd(selectedDate)}).
            </CardContent>
          </Card>
        </div>
      ) : null}
      <Suspense
        fallback={
          <div className="grid grid-cols-1 gap-4 px-4 lg:px-6 @xl/main:grid-cols-2 @5xl/main:grid-cols-6">
            {[...Array(6)].map((_, i) => (
              <Skeleton key={i} className="h-[125px] w-full rounded-xl" />
            ))}
          </div>
        }
      >
        <SectionCardsPools date={selectedDate} />
      </Suspense>
      <div className="grid grid-cols-1 items-start gap-4 px-4 lg:px-6 @7xl/main:grid-cols-[2fr_3fr]">
        <Suspense
          fallback={<Skeleton className="h-[300px] w-full rounded-xl" />}
        >
          <TopPoolsCard
            date={selectedDate}
            rankedPools={rankedPools}
            registry={registry}
            isToday={isToday}
          />
        </Suspense>
        <Suspense
          fallback={<Skeleton className="h-[300px] w-full rounded-xl" />}
        >
          <PoolsStakingComparison topPools={topPoolsWithNames} date={selectedDate} rankedPools={rankedPools} registry={registry} />
        </Suspense>
      </div>
      <div className="px-4 lg:px-6">
        <Suspense
          fallback={<Skeleton className="h-[300px] w-full rounded-xl" />}
        >
          <PoolReturns
            topPools={topPoolsWithNames}
            rankedPools={rankedPools}
            date={selectedDate}
            registry={registry}
          />
        </Suspense>
      </div>
    </div>
  );
}
