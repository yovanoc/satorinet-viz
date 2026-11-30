import { matchLivePools, poolLabel } from "@/lib/pool-utils";
import { PoolsStakingComparison } from "@/components/pools/pools-staking-comparison";
import { PoolReturns } from "@/components/pools/pool-returns";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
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

// Covers the registry's own bounded fetch (4s) plus the shared 1.2s request spacing, so a normal
// cold response is used; only a stalled upstream is dropped, and the page never waits longer.
const REGISTRY_WAIT_MS = 6_000;

async function getOptionalRegistry(): ReturnType<typeof getLivePools> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      getLivePools(),
      new Promise<[]>((resolve) => {
        timer = setTimeout(() => resolve([]), REGISTRY_WAIT_MS);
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
  const live = isToday ? matchLivePools(rankedPools, rows) : new Map();
  const namedPools = rankedPools.map((pool) => ({
    pool_address: pool.pool_address,
    total_staking_power: pool.total_staking_power,
    contributor_count: pool.contributor_count,
    pool_name: poolLabel(pool.pool_address, pool, rows, rankedPools),
    live: live.get(pool.pool_address),
  }));
  const liveScope = !isToday
    ? "Live registry columns are shown only when the selected day is today (UTC)."
    : rows.length === 0
      ? "Live registry columns are hidden: the satorinet.io pool registry is unavailable."
      : live.size === 0
        ? "Live registry columns are hidden: no registry entry matches these pools."
        : `Live columns are the current satorinet.io registry snapshot (${live.size} of ${rankedPools.length} pools listed); n/a means not listed.`;

  return (
      <Card className="@container/card overflow-hidden">
        <CardHeader>
          <CardTitle className="font-bold text-2xl">Top {rankedPools.length} Pools</CardTitle>
          <CardDescription>
            Staking power and contributors are the {ymd(date)} UTC snapshot. {liveScope}
          </CardDescription>
        </CardHeader>
        <CardContent className="pt-0">
          <div className="-mx-6">
            <TopPools
              key={date.toISOString()}
              pools={namedPools}
              date={date}
              showLiveMetrics={live.size > 0}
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
          ? `Daily staking pools overview for ${ymd(selectedDate)} UTC — earnings, contributors, and comparisons`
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
