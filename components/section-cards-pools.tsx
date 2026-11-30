import {
  Card,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { getSatoriPriceForDateSafe } from "@/lib/livecoinwatch";
import { getSatoriPriceLive } from "@/lib/satorinet/api";
import { getTodayMidnightUTC, normalizeToUTCMidnight } from "@/lib/date";
import { formatSatori, formatUsd, formatUtcDateTime } from "@/lib/format";
import Link from "next/link";
import { getDailyMiningEarnings } from "@/lib/db/queries/predictors/mining-earnings";
import { getWorkerRewardAverage } from "@/lib/db/queries/predictors/worker-reward-avg";
import { getWorkerCountWithEarnings } from "@/lib/db/queries/predictors/worker-count-earnings";
import { getMaxDelegatedStake } from "@/lib/db/queries/predictors/max-delegated-stake";

const titleClass = "text-2xl font-semibold tabular-nums @[250px]/card:text-3xl";

/** A missing value reads "Unavailable", never 0; without a price the SATORI amount stands alone. */
function Amount({ satori, price }: { satori: number | null; price: number | null }) {
  if (satori == null) return <>Unavailable</>;
  if (price == null) {
    return (
      <>
        {formatSatori(satori)}
        <div className="text-sm font-normal text-muted-foreground">SATORI · USD unavailable</div>
      </>
    );
  }
  return (
    <>
      {formatUsd(satori * price)}
      <div className="text-sm font-normal">
        {formatSatori(satori)}
        <span className="text-muted-foreground"> SATORI</span>
      </div>
    </>
  );
}

function MetricCard({ label, note, children }: { label: string; note: React.ReactNode; children: React.ReactNode }) {
  return (
    <Card className="@container/card">
      <CardHeader>
        <CardDescription>{label}</CardDescription>
        <CardTitle className={titleClass}>{children}</CardTitle>
      </CardHeader>
      <CardFooter className="flex-col items-start gap-1.5 text-sm">
        <div className="text-muted-foreground">{note}</div>
      </CardFooter>
    </Card>
  );
}

export async function SectionCardsPools({ date }: { date: Date }) {
  const day = date.toISOString().slice(0, 10);
  const isToday = normalizeToUTCMidnight(date).getTime() === getTodayMidnightUTC().getTime();
  const [price, earningsData, averageReward, workerCountWithEarnings, stakeRequired] =
    await Promise.all([
      getSatoriPriceForDateSafe(date),
      getDailyMiningEarnings(date),
      getWorkerRewardAverage(date),
      getWorkerCountWithEarnings(date),
      getMaxDelegatedStake(date),
    ]);
  // Today's dated rate may be missing while the official live price exists. It is shown, never used for USD conversions.
  const livePrice = price == null && isToday ? await getSatoriPriceLive() : null;

  // Predictor rows exist (row_count) vs. none at all. Rows with no miner_earned > 0 are a reported zero;
  // no rows is no evidence. The earnings queries only see rows with miner_earned > 0.
  const hasRows = Number(averageReward?.row_count ?? 0) > 0;
  const rewards = hasRows ? averageReward : null;
  const reportedZero = hasRows && !earningsData;
  const workerCount = earningsData ? Number(workerCountWithEarnings) : reportedZero ? 0 : null;
  const total = earningsData ? earningsData.total_miner_earned : reportedZero ? 0 : null;
  const noRows = `No predictor rows recorded for ${day} UTC; unavailable, not zero.`;
  const noEarners = `Predictor rows exist for ${day} UTC but none report worker earnings above 0.`;
  const rewardScope = `${day} UTC`;

  return (
    <div className="*:data-[slot=card]:from-primary/5 *:data-[slot=card]:to-card dark:*:data-[slot=card]:bg-card grid grid-cols-1 gap-4 px-4 *:data-[slot=card]:bg-gradient-to-t *:data-[slot=card]:shadow-xs lg:px-6 @xl/main:grid-cols-2 @5xl/main:grid-cols-6">
      <MetricCard
        label={livePrice ? "Satori Price (live)" : "Satori Price"}
        note={
          price != null
            ? (
                <>
                  <Link href="https://www.livecoinwatch.com/price/SATORI-SATORI">LiveCoinWatch</Link> rate closest to{" "}
                  {day} 00:00 UTC
                </>
              )
            : livePrice
              ? `Live ${livePrice.source} price, updated ${formatUtcDateTime(livePrice.updated_at * 1000)}. The ${day} rate is unavailable, so USD conversions are not shown.`
              : `No Satori price available for ${day} UTC.`
        }
      >
        {price != null ? formatUsd(price) : livePrice ? formatUsd(livePrice.price) : "Unavailable"}
      </MetricCard>
      <MetricCard
        label="Average Neuron Rewards"
        note={
          rewards
            ? `Average rewards per neuron on ${rewardScope}${stakeRequired != null ? `, for a full ${stakeRequired} SATORI` : ""}.`
            : noRows
        }
      >
        <Amount satori={rewards?.reward_avg ?? null} price={price} />
      </MetricCard>
      <MetricCard
        label="Total Neuron Rewards"
        note={rewards ? `Total rewards for all neurons on ${rewardScope}` : noRows}
      >
        <Amount satori={rewards?.sum_rewards ?? null} price={price} />
      </MetricCard>
      <MetricCard
        label="Average Worker Earnings"
        note={earningsData ? `Average earnings for public workers with earnings on ${rewardScope}` : reportedZero ? noEarners : noRows}
      >
        {reportedZero ? (
          <>
            n/a
            <div className="text-sm font-normal text-muted-foreground">no workers with earnings</div>
          </>
        ) : (
          <Amount satori={earningsData?.avg_miner_earned ?? null} price={price} />
        )}
      </MetricCard>
      <MetricCard
        label="Total Worker Earnings"
        note={earningsData ? `Total earnings for public workers on ${rewardScope}` : reportedZero ? noEarners : noRows}
      >
        <Amount satori={total} price={price} />
      </MetricCard>
      <MetricCard
        label="Workers with Earnings"
        note={earningsData ? `Public workers with earnings on ${rewardScope}` : reportedZero ? noEarners : noRows}
      >
        {workerCount ?? "Unavailable"}
      </MetricCard>
    </div>
  );
}
