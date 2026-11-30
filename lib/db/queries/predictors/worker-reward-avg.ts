import { sql } from "drizzle-orm";
import { cacheLife } from "next/cache";
import { db } from "../..";
import { dailyPredictorAddress } from "../../schema";

export async function getWorkerRewardAverage(date: Date) {
  "use cache";
  cacheLife("hours");

  const res = await db
    .select({
      reward_avg: sql<number>`avg(${dailyPredictorAddress.reward})`,
      sum_rewards: sql<number>`sum(${dailyPredictorAddress.reward})`,
      /** Predictor rows recorded for the day; zero means no evidence at all, not zero rewards. */
      row_count: sql<number>`count(*)`,
      avg_distance: sql<number>`avg(${dailyPredictorAddress.score})`,
    })
    .from(dailyPredictorAddress)
    .where(sql`${dailyPredictorAddress.date} = ${date}`)
    .execute();

  return res[0] || null;
}

