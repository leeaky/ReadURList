import { AppFrame } from "@/components/AppFrame";
import { BudgetSwitch } from "@/components/BudgetSwitch";
import { TodayList, type FallenOff, type TodayPick } from "@/components/TodayList";
import { DEFAULT_BUDGET, parseBudget } from "@/lib/budget";
import { GIST_WAITING, onTodayList } from "@/lib/gist";
import { isReadyItem } from "@/lib/item-edit";
import { facetItemsFromPicks, subjectsFromItems } from "@/lib/filters";
import { RANKING_TODAY_BLURB } from "@/lib/ranking-copy";
import { melbourneDay, weekLine, weekStats } from "@/lib/week";
import {
  supabaseAdmin,
  type DailyPickRow,
  type FallenOffRow,
  type ItemRow,
} from "@/lib/supabase";

export const dynamic = "force-dynamic";

function asItem<T>(value: T | T[] | null): T | null {
  if (!value) return null;
  return Array.isArray(value) ? value[0] ?? null : value;
}

export default async function TodayPage() {
  const db = supabaseAdmin();
  const latestPromise = db
    .from("daily_picks")
    .select("run_on")
    .order("run_on", { ascending: false })
    .limit(1)
    .maybeSingle();
  // Stage 17: the switch's setting, and the budget the latest list was built with.
  const settingPromise = db.from("budget_setting").select("budget").eq("id", 1).maybeSingle();
  const dayBudgetPromise = db
    .from("day_budgets")
    .select("run_on, budget")
    .order("run_on", { ascending: false })
    .limit(1)
    .maybeSingle();
  const readyPromise = db
    .from("items")
    .select("subject, topics")
    .eq("ingest_status", "ready");
  const waitingPromise = db
    .from("items")
    .select("id", { count: "exact", head: true })
    .eq("ingest_status", "pending_body");
  // Stage 14: papers waiting for their gist count too.
  const papersWaitingPromise = db
    .from("items")
    .select("id", { count: "exact", head: true })
    .eq("ingest_status", "ready")
    .eq("kind", "paper")
    .in("gist_status", GIST_WAITING);
  // Is it working? Days on budget and takeaways over the last 7 finished days in Melbourne,
  // today left out until it ends, like Monday's Telegram line (stage 19).
  const weekFrom = melbourneDay(new Date(Date.now() - 7 * 24 * 60 * 60 * 1000));
  const weekTo = melbourneDay(new Date(Date.now() - 24 * 60 * 60 * 1000));
  // Fetch a day early: a Melbourne day starts the evening before in UTC; weekStats trims to the exact days.
  const fetchFrom = new Date(Date.now() - 9 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const weekBudgetsPromise = db.from("day_budgets").select("run_on, budget").gte("run_on", weekFrom);
  const weekItemsPromise = db
    .from("items")
    .select("read_at, deeper_at")
    .or(`read_at.gte.${fetchFrom},deeper_at.gte.${fetchFrom}`);
  const weekTakeawaysPromise = db.from("takeaways").select("created_at").gte("created_at", fetchFrom);
  const [latest, setting, dayBudget, ready, waiting, papersWaiting, weekBudgets, weekItems, weekTakeaways] =
    await Promise.all([
      latestPromise,
      settingPromise,
      dayBudgetPromise,
      readyPromise,
      waitingPromise,
      papersWaitingPromise,
      weekBudgetsPromise,
      weekItemsPromise,
      weekTakeawaysPromise,
    ]);
  if (ready.error) {
    throw new Error(ready.error.message);
  }
  const weekError = weekBudgets.error || weekItems.error || weekTakeaways.error;
  if (weekError) {
    throw new Error(weekError.message);
  }
  const weekText = weekLine(
    weekStats({
      budgetDays: weekBudgets.data || [],
      items: weekItems.data || [],
      takeawayDates: (weekTakeaways.data || []).map((row) => row.created_at as string),
      from: weekFrom,
      to: weekTo,
    }),
    "Last 7 days",
  );
  if (waiting.error || papersWaiting.error) {
    throw new Error((waiting.error || papersWaiting.error)!.message);
  }
  if (setting.error || dayBudget.error) {
    throw new Error((setting.error || dayBudget.error)!.message);
  }
  const budget = parseBudget(setting.data?.budget) ?? DEFAULT_BUDGET;
  // The latest day the worker built a list for (paused days included); before the worker
  // records days, the latest day with picks.
  const listBudget = parseBudget(dayBudget.data?.budget);
  const runOn = dayBudget.data?.run_on ?? latest.data?.run_on;
  let picks: TodayPick[] = [];
  let fallen: FallenOff[] = [];
  if (runOn && listBudget !== "paused") {
    const [{ data, error }, fallenRes] = await Promise.all([
      db
        .from("daily_picks")
        .select(
          "run_on, item_id, rank, score, reason, section, subject_points, recency_points, items(*, takeaways(takeaway))",
        )
        .eq("run_on", runOn)
        .order("rank"),
      db
        .from("fallen_off")
        .select("item_id, cause, points_before, points_after, items(url, title)")
        .eq("run_on", runOn)
        .order("points_before", { ascending: false }),
    ]);
    if (error) {
      throw new Error(error.message);
    }
    if (fallenRes.error) {
      throw new Error(fallenRes.error.message);
    }
    fallen = ((fallenRes.data || []) as FallenOffRow[]).map((row) => {
      const item = asItem(row.items);
      return {
        itemId: row.item_id,
        url: item?.url ?? "",
        title: item?.title ?? "",
        cause: row.cause,
        pointsBefore: row.points_before,
        pointsAfter: row.points_after,
      };
    });
    picks = ((data || []) as DailyPickRow[])
      .map((row) => {
        const item = asItem<ItemRow>(row.items);
        if (!item || !isReadyItem(item) || !onTodayList(item)) {
          return null;
        }
        return {
          item,
          reason: row.reason,
          rank: row.rank,
          subjectPoints: row.subject_points ?? null,
          recencyPoints: row.recency_points ?? null,
        };
      })
      .filter((row): row is TodayPick => row !== null);
  }

  const subjects = subjectsFromItems(
    (ready.data || []) as Array<{ subject: string; topics: string[] | null }>,
  ).map((row) => row.name);

  return (
    <AppFrame current="/" showSidebar facetItems={facetItemsFromPicks(picks)}>
      <h1 className="page-title">Today</h1>
      <p className="page-blurb text-muted">{RANKING_TODAY_BLURB}</p>
      <BudgetSwitch setting={budget} listBudget={listBudget} />
      <TodayList
        picks={picks}
        fallen={fallen}
        waitingPapers={papersWaiting.count ?? 0}
        waitingPages={waiting.count ?? 0}
        subjects={subjects}
        listBudget={listBudget}
      />
      <section className="today-section week-panel" aria-label="Is it working?">
        <h2 className="today-heading">Is it working?</h2>
        <p className="text-muted">{weekText}</p>
        <p className="text-muted">
          A day counts when you marked at least one item Done or went deeper. Paused days
          aren&apos;t counted.
        </p>
      </section>
    </AppFrame>
  );
}
