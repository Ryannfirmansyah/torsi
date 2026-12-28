import { and, asc, eq, inArray, ne, sql } from "drizzle-orm";
import { ACTIVE_STATUSES, type PlanInput, type PlanSummary, type PlanUpdate, type Priority } from "@torsi/shared";
import { today, type Context } from "../context.js";
import type { Db } from "../db/client.js";
import { assets, plans, workOrderEvents, workOrders, workOrderTasks, type PlanRow } from "../db/schema.js";
import { daysBetween } from "../domain/dates.js";
import { nextDue, shouldRaise } from "../domain/schedule.js";
import { conflict, HttpError, notFound } from "../lib/errors.js";
import { hoursReachedOn, loadMeters, NO_METER } from "./meters.js";

export async function listPlans(ctx: Context, filter: { assetId?: number; planId?: number } = {}): Promise<PlanSummary[]> {
  const rows = await ctx.db
    .select({ plan: plans, assetCode: assets.code, assetName: assets.name, openWorkOrderId: workOrders.id })
    .from(plans)
    .innerJoin(assets, eq(assets.id, plans.assetId))
    .leftJoin(workOrders, and(eq(workOrders.planId, plans.id), inArray(workOrders.status, [...ACTIVE_STATUSES])))
    .where(
      and(
        ne(assets.status, "retired"),
        filter.assetId ? eq(plans.assetId, filter.assetId) : undefined,
        filter.planId ? eq(plans.id, filter.planId) : undefined,
      ),
    )
    .orderBy(asc(assets.code), asc(plans.id));

  const meters = await loadMeters(ctx, filter.assetId || filter.planId ? rows.map((row) => row.plan.assetId) : undefined);
  const reached = await hoursReachedOn(ctx);
  const day = today(ctx);
  const summaries = rows.map(
    ({ plan: { lastOrderId: _order, skippedHours, skippedOn, ...plan }, assetCode, assetName, openWorkOrderId }): PlanSummary => {
      const meter = { ...(meters.get(plan.assetId) ?? NO_METER), reachedOn: reached.get(plan.id) ?? null };
      const due = plan.active ? nextDue({ ...plan, skippedOn, skippedHours }, meter, day) : { on: null, hours: null };
      return {
        ...plan,
        skippedOn,
        assetCode,
        assetName,
        nextDueOn: due.on,
        nextDueHours: due.hours,
        daysLeft: due.on === null ? null : daysBetween(day, due.on),
        openWorkOrderId,
      };
    },
  );
  return summaries.sort((a, b) => (a.nextDueOn ?? "9999").localeCompare(b.nextDueOn ?? "9999"));
}

/** Holds the machine as it is, so that it cannot be retired while a plan is being saved. */
async function checkMachine(ctx: Context, input: PlanInput): Promise<void> {
  const [asset] = await ctx.db.select().from(assets).where(eq(assets.id, input.assetId)).for("share");
  if (!asset) throw new HttpError(422, "Choose a machine", { assetId: "Choose a machine" });
  if (asset.status === "retired") throw conflict("This machine is retired, so it cannot be scheduled");
  if (input.trigger === "meter" && !asset.hasMeter) {
    const message = "This machine has no hour meter. Schedule it by days instead";
    throw new HttpError(422, message, { trigger: message });
  }
}

/** Keeps only the fields that belong to the chosen trigger. */
const planValues = (input: PlanInput) => ({
  title: input.title,
  trigger: input.trigger,
  intervalDays: input.trigger === "calendar" ? input.intervalDays : null,
  intervalHours: input.trigger === "meter" ? input.intervalHours : null,
  leadDays: input.leadDays,
  estMinutes: input.estMinutes,
  lastDoneOn: input.lastDoneOn,
  lastDoneHours: input.trigger === "meter" ? (input.lastDoneHours ?? 0) : null,
  active: input.active,
  tasks: input.tasks,
});

async function checkLastDone(ctx: Context, input: PlanInput): Promise<void> {
  if (input.lastDoneOn > today(ctx)) {
    const message = "The last service cannot be in the future";
    throw new HttpError(422, message, { lastDoneOn: message });
  }
  const meter = input.trigger === "meter" ? (await loadMeters(ctx, [input.assetId])).get(input.assetId) : undefined;
  if (meter?.hours != null && (input.lastDoneHours ?? 0) > meter.hours) {
    const message = `The meter is only at ${meter.hours} h`;
    throw new HttpError(422, message, { lastDoneHours: message });
  }
}

export async function createPlan(ctx: Context, input: PlanInput): Promise<number> {
  const planId = await ctx.db.transaction(async (tx) => {
    const inside = { ...ctx, db: tx as Db };
    await checkMachine(inside, input);
    await checkLastDone(inside, input);
    const [row] = await tx
      .insert(plans)
      .values({ ...planValues(input), assetId: input.assetId })
      .returning({ id: plans.id });
    return row!.id;
  });
  await raiseDueWorkOrders(ctx);
  return planId;
}

export async function updatePlan(ctx: Context, planId: number, input: PlanUpdate): Promise<void> {
  await ctx.db.transaction(async (tx) => {
    const inside = { ...ctx, db: tx as Db };
    const plan = await lockPlan(inside, planId);
    if (!plan) throw notFound("The plan");
    if (plan.assetId !== input.assetId) throw conflict("A plan stays with its machine. Create a new plan for the other one");
    await checkMachine(inside, input);

    const values = planValues(input);
    const { basedOn } = input;
    const typed = values.lastDoneOn !== basedOn.lastDoneOn || (input.trigger === "meter" && values.lastDoneHours !== basedOn.lastDoneHours);
    const moved = plan.lastDoneOn !== basedOn.lastDoneOn || plan.lastDoneHours !== basedOn.lastDoneHours;
    if (typed && moved) throw conflict("This service was completed while you were editing it. Close this form and open it again");
    if (typed) await checkLastDone(inside, input);
    const sameTrigger = plan.trigger === input.trigger;
    await tx
      .update(plans)
      .set({
        ...values,
        // The form did not touch the last service, so whatever is recorded now stays.
        ...(!typed && { lastDoneOn: plan.lastDoneOn, lastDoneHours: input.trigger === "meter" ? (plan.lastDoneHours ?? 0) : null }),
        ...((typed || !sameTrigger) && { lastOrderId: null, skippedOn: null, skippedHours: null }),
      })
      .where(eq(plans.id, planId));
  });
  await raiseDueWorkOrders(ctx);
}

/**
 * Locks a plan until the transaction ends. Whoever changes a schedule takes the plan first and
 * the machine second, so that two changes can wait for each other but never block each other.
 */
export async function lockPlan(ctx: Context, planId: number): Promise<PlanRow | undefined> {
  const [plan] = await ctx.db.select().from(plans).where(eq(plans.id, planId)).for("no key update");
  return plan;
}

const PRIORITY_BY_CRITICALITY: Record<"A" | "B" | "C", Priority> = { A: "high", B: "normal", C: "low" };

const isDue = (plan: PlanSummary, day: string) =>
  plan.active && plan.openWorkOrderId === null && shouldRaise({ on: plan.nextDueOn, hours: plan.nextDueHours }, plan.leadDays, day);

/**
 * Raises a work order for every plan that is close to due and does not have one yet.
 *
 * It is safe to run at any time and from several processes at once: each plan is locked while it is
 * looked at, and the database allows only one unfinished work order per plan.
 */
export async function raiseDueWorkOrders(ctx: Context): Promise<number[]> {
  const day = today(ctx);
  const candidates = (await listPlans(ctx)).filter((plan) => isDue(plan, day));

  const raised: number[] = [];
  for (const { id } of candidates) {
    const orderId = await ctx.db.transaction((tx) => raise({ ...ctx, db: tx as Db }, id));
    if (orderId !== null) raised.push(orderId);
  }
  return raised;
}

/** Raises one work order, after looking again with the plan locked: it may have been done, moved or raised just now. */
async function raise(ctx: Context, planId: number): Promise<number | null> {
  const locked = await lockPlan(ctx, planId);
  if (!locked) return null;
  const [asset] = await ctx.db.select().from(assets).where(eq(assets.id, locked.assetId)).for("share");
  const [plan] = await listPlans(ctx, { planId });
  if (!plan || !isDue(plan, today(ctx))) return null;
  const [order] = await ctx.db
    .insert(workOrders)
    .values({
      assetId: plan.assetId,
      planId,
      type: "preventive",
      priority: PRIORITY_BY_CRITICALITY[asset!.criticality],
      status: "open",
      title: plan.title,
      dueOn: plan.nextDueOn,
      createdAt: ctx.now(),
    })
    .onConflictDoNothing()
    .returning({ id: workOrders.id });
  if (!order) return null;
  await ctx.db.insert(workOrderTasks).values(plan.tasks.map((label, position) => ({ workOrderId: order.id, position, label })));
  await ctx.db.insert(workOrderEvents).values({
    workOrderId: order.id,
    kind: "created",
    message:
      plan.nextDueHours === null
        ? `Raised from the service plan, due ${plan.nextDueOn}`
        : `Raised from the service plan, due at ${plan.nextDueHours} running hours`,
    at: ctx.now(),
  });
  return order.id;
}

/**
 * Moves the schedule on after a planned service was cancelled. The next one counts from the day this
 * one was due, or from today when that day has already passed. Without this, the same job would come
 * back within the hour. Answers when the next one is due.
 */
export async function skipService(ctx: Context, planId: number): Promise<string> {
  const plan = await lockPlan(ctx, planId);
  if (!plan) throw notFound("The plan");
  const day = today(ctx);
  const meter = (await loadMeters(ctx, [plan.assetId])).get(plan.assetId) ?? NO_METER;
  const due = nextDue(plan, meter, day);
  const skipped =
    plan.trigger === "calendar"
      ? { skippedOn: due.on! > day ? due.on! : day, skippedHours: null }
      : { skippedOn: day, skippedHours: Math.max(due.hours!, meter.hours ?? 0) };
  await ctx.db.update(plans).set(skipped).where(eq(plans.id, planId));
  const next = nextDue({ ...plan, ...skipped }, meter, day);
  return next.hours === null ? next.on! : `${next.hours} running hours`;
}

/** Next due date per machine, for lists. */
export async function nextDueByAsset(ctx: Context): Promise<Map<number, string>> {
  const result = new Map<number, string>();
  for (const plan of await listPlans(ctx)) {
    if (plan.nextDueOn && !result.has(plan.assetId)) result.set(plan.assetId, plan.nextDueOn);
  }
  return result;
}

export const activeOrderCount = sql<number>`(
  select count(*)::int from work_orders w
  where w.asset_id = assets.id and w.status in ('open', 'assigned', 'in_progress', 'waiting_parts')
)`;
