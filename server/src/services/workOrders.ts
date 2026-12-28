import { and, asc, desc, eq, inArray, isNotNull, isNull, or, sql, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import type { z } from "zod";
import {
  ACTIVE_STATUSES,
  workOrderNumber,
  type completeBody,
  type Priority,
  type SessionUser,
  type taskBody,
  type WorkOrderAction,
  type WorkOrderDetail,
  type WorkOrderInput,
  type WorkOrderStatus,
  type WorkOrderSummary,
} from "@torsi/shared";
import { today, type Context } from "../context.js";
import type { Db } from "../db/client.js";
import { assets, parts, plans, stockMovements, users, workOrderEvents, workOrders, workOrderTasks, type WorkOrderRow } from "../db/schema.js";
import { HOUR_MS } from "../domain/dates.js";
import { allowedActions, canMove } from "../domain/workflow.js";
import { conflict, forbidden, HttpError, notFound, violatedConstraint } from "../lib/errors.js";
import { loadMeters, recordReading } from "./meters.js";
import { lockPlan, skipService } from "./plans.js";

const assignee = alias(users, "assignee");

/* ---------- Reading ---------- */

const summaryColumns = {
  order: workOrders,
  assetCode: assets.code,
  assetName: assets.name,
  assignee: sql<string | null>`case when ${assignee.active} then ${assignee.name} else ${assignee.name} || ' (switched off)' end`,
};

type SummaryRow = { order: WorkOrderRow; assetCode: string; assetName: string; assignee: string | null };

/** What a technician can do on a job of their own. */
const TECHNICIAN_ACTIONS: readonly WorkOrderAction[] = ["start", "wait", "resume", "log", "complete", "restore"];

const isActive = (status: WorkOrderStatus) => (ACTIVE_STATUSES as readonly string[]).includes(status);

function toSummary({ order, assetCode, assetName, assignee }: SummaryRow, day: string): WorkOrderSummary {
  return {
    id: order.id,
    number: workOrderNumber(order.id),
    assetId: order.assetId,
    assetCode,
    assetName,
    type: order.type,
    priority: order.priority,
    status: order.status,
    title: order.title,
    dueOn: order.dueOn,
    overdue: isActive(order.status) && order.dueOn !== null && order.dueOn < day,
    assetStopped: order.stoppedAt !== null && order.restoredAt === null && isActive(order.status),
    assigneeId: order.assignedTo,
    assignee,
    createdAt: order.createdAt.toISOString(),
    completedAt: order.completedAt?.toISOString() ?? null,
  };
}

export interface WorkOrderFilter {
  view?: "active" | "completed" | "verified" | "cancelled" | "all";
  assignee?: number | "none";
  assetId?: number;
  overdue?: boolean;
  search?: string;
  limit?: number;
  offset?: number;
}

export async function listWorkOrders(ctx: Context, filter: WorkOrderFilter): Promise<{ items: WorkOrderSummary[]; total: number }> {
  const day = today(ctx);
  const conditions: (SQL | undefined)[] = [];
  const view = filter.view ?? "active";
  if (view === "active") conditions.push(inArray(workOrders.status, [...ACTIVE_STATUSES]));
  else if (view !== "all") conditions.push(eq(workOrders.status, view));
  if (filter.assignee === "none") conditions.push(isNull(workOrders.assignedTo));
  else if (filter.assignee) conditions.push(eq(workOrders.assignedTo, filter.assignee));
  if (filter.assetId) conditions.push(eq(workOrders.assetId, filter.assetId));
  if (filter.overdue) {
    conditions.push(sql`${workOrders.dueOn} < ${day}`, inArray(workOrders.status, [...ACTIVE_STATUSES]));
  }
  if (filter.search) {
    const pattern = `%${filter.search.replace(/[\\%_]/g, "\\$&")}%`;
    const number = /^(?:wo-?)?0*(\d{1,9})$/i.exec(filter.search)?.[1];
    conditions.push(
      or(
        sql`${workOrders.title} ilike ${pattern}`,
        sql`${assets.code} ilike ${pattern}`,
        sql`${assets.name} ilike ${pattern}`,
        number ? eq(workOrders.id, Number(number)) : undefined,
      ),
    );
  }
  const where = and(...conditions);

  // Unfinished work: stopped machines first, then by priority and due date. Finished work: newest first.
  const urgency = sql`case ${workOrders.priority} when 'urgent' then 0 when 'high' then 1 when 'normal' then 2 else 3 end`;
  const order =
    view === "active"
      ? [
          sql`(${workOrders.stoppedAt} is not null and ${workOrders.restoredAt} is null) desc`,
          urgency,
          sql`${workOrders.dueOn} asc nulls last`,
          asc(workOrders.id),
        ]
      : [sql`${workOrders.completedAt} desc nulls last`, desc(workOrders.id)];

  const rows = await ctx.db
    .select(summaryColumns)
    .from(workOrders)
    .innerJoin(assets, eq(assets.id, workOrders.assetId))
    .leftJoin(assignee, eq(assignee.id, workOrders.assignedTo))
    .where(where)
    .orderBy(...order)
    .limit(filter.limit ?? 50)
    .offset(filter.offset ?? 0);
  const [count] = await ctx.db
    .select({ total: sql<number>`count(*)::int` })
    .from(workOrders)
    .innerJoin(assets, eq(assets.id, workOrders.assetId))
    .where(where);
  return { items: rows.map((row) => toSummary(row, day)), total: count?.total ?? 0 };
}

export async function getWorkOrder(ctx: Context, orderId: number, viewer: SessionUser): Promise<WorkOrderDetail> {
  const requester = alias(users, "requester");
  const completer = alias(users, "completer");
  const [row] = await ctx.db
    .select({
      ...summaryColumns,
      planTrigger: plans.trigger,
      requestedBy: requester.name,
      completedBy: completer.name,
    })
    .from(workOrders)
    .innerJoin(assets, eq(assets.id, workOrders.assetId))
    .leftJoin(assignee, eq(assignee.id, workOrders.assignedTo))
    .leftJoin(requester, eq(requester.id, workOrders.requestedBy))
    .leftJoin(completer, eq(completer.id, workOrders.completedBy))
    .leftJoin(plans, eq(plans.id, workOrders.planId))
    .where(eq(workOrders.id, orderId));
  if (!row) throw notFound("The work order");
  const { order } = row;

  const tasks = await ctx.db
    .select({ task: workOrderTasks, by: users.name })
    .from(workOrderTasks)
    .leftJoin(users, eq(users.id, workOrderTasks.doneBy))
    .where(eq(workOrderTasks.workOrderId, orderId))
    .orderBy(asc(workOrderTasks.position));
  const used = await ctx.db
    .select({
      partId: parts.id,
      sku: parts.sku,
      name: parts.name,
      unit: parts.unit,
      quantity: sql<number>`-sum(${stockMovements.delta})::int`,
      cost: sql<number>`(-sum(${stockMovements.delta}::bigint * ${stockMovements.unitCost}))::float8`,
    })
    .from(stockMovements)
    .innerJoin(parts, eq(parts.id, stockMovements.partId))
    .where(eq(stockMovements.workOrderId, orderId))
    .groupBy(parts.id)
    .having(sql`sum(${stockMovements.delta}) <> 0`)
    .orderBy(asc(parts.sku));
  const events = await ctx.db
    .select({ event: workOrderEvents, by: users.name })
    .from(workOrderEvents)
    .leftJoin(users, eq(users.id, workOrderEvents.userId))
    .where(eq(workOrderEvents.workOrderId, orderId))
    .orderBy(desc(workOrderEvents.id));

  const needsMeter = row.planTrigger === "meter" ? { lastHours: (await loadMeters(ctx, [order.assetId])).get(order.assetId)?.hours ?? null } : null;

  return {
    ...toSummary(row, today(ctx)),
    description: order.description,
    planId: order.planId,
    needsMeter,
    requestedBy: row.requestedBy,
    completedBy: row.completedBy,
    startedAt: order.startedAt?.toISOString() ?? null,
    verifiedAt: order.verifiedAt?.toISOString() ?? null,
    stoppedAt: order.stoppedAt?.toISOString() ?? null,
    restoredAt: order.restoredAt?.toISOString() ?? null,
    cause: order.cause,
    resolution: order.resolution,
    laborMinutes: order.laborMinutes,
    tasks: tasks.map(({ task, by }) => ({
      id: task.id,
      label: task.label,
      result: task.result,
      note: task.note,
      by,
      at: task.doneAt?.toISOString() ?? null,
    })),
    parts: used,
    events: events.map(({ event, by }) => ({
      id: event.id,
      at: event.at.toISOString(),
      by,
      kind: event.kind,
      message: event.message,
    })),
    actions: allowedActions(order, viewer),
  };
}

/* ---------- Changing ---------- */

/**
 * Locks a work order, checks that this person may do this to it now, and runs the
 * change in the same transaction. Two people acting at once are handled in turn, and
 * the second one is judged by what the first one left behind.
 */
async function act<T>(
  ctx: Context,
  orderId: number,
  user: SessionUser,
  action: WorkOrderAction,
  change: (tx: Context, order: WorkOrderRow) => Promise<T>,
): Promise<T> {
  return ctx.db.transaction(async (tx) => {
    const [order] = await tx.select().from(workOrders).where(eq(workOrders.id, orderId)).for("update");
    if (!order) throw notFound("The work order");
    if (!allowedActions(order, user).includes(action)) {
      // Someone who could never do this gets a different answer from someone who is too late.
      const couldEver = user.role !== "technician" || order.assignedTo === user.id || action === "claim";
      if (!couldEver) throw forbidden(TECHNICIAN_ACTIONS.includes(action) ? "This job is not assigned to you" : undefined);
      throw conflict(`This cannot be done while the work order is ${order.status.replace("_", " ")}`);
    }
    return change({ ...ctx, db: tx as Db }, order);
  });
}

const logEvent = (ctx: Context, orderId: number, userId: number, kind: string, message: string) =>
  ctx.db.insert(workOrderEvents).values({ workOrderId: orderId, userId, kind, message, at: ctx.now() });

async function move(ctx: Context, order: WorkOrderRow, to: WorkOrderStatus, values: Partial<WorkOrderRow> = {}) {
  if (!canMove(order.status, to)) throw conflict(`A work order cannot go from ${order.status} to ${to}`);
  await ctx.db
    .update(workOrders)
    .set({ ...values, status: to })
    .where(eq(workOrders.id, order.id));
}

export async function createWorkOrder(ctx: Context, input: WorkOrderInput, user: SessionUser): Promise<number> {
  return ctx.db.transaction(async (tx) => {
    const [asset] = await tx.select().from(assets).where(eq(assets.id, input.assetId)).for("update");
    if (!asset) throw new HttpError(422, "Choose a machine", { assetId: "Choose a machine" });
    if (asset.status === "retired") throw conflict("This machine is retired");
    const now = ctx.now();
    const [order] = await tx
      .insert(workOrders)
      .values({
        assetId: asset.id,
        type: "corrective",
        priority: input.priority,
        status: "open",
        title: input.title,
        description: input.description,
        dueOn: input.dueOn,
        requestedBy: user.id,
        createdAt: now,
        stoppedAt: input.assetStopped ? now : null,
      })
      .returning({ id: workOrders.id });
    if (input.assetStopped && asset.status !== "down") {
      await tx
        .update(assets)
        .set({ status: "down", wasStandby: asset.status === "standby" })
        .where(eq(assets.id, asset.id));
    }
    await logEvent({ ...ctx, db: tx as Db }, order!.id, user.id, "created", input.assetStopped ? "Reported. The machine is stopped" : "Reported");
    return order!.id;
  });
}

/** Holds the account as it is, so that it cannot be switched off while it is being given a job. */
async function activePerson(ctx: Context, userId: number) {
  const [person] = await ctx.db
    .select({ name: users.name })
    .from(users)
    .where(and(eq(users.id, userId), eq(users.active, true)))
    .for("share");
  return person;
}

export const assignWorkOrder = (ctx: Context, orderId: number, userId: number | null, user: SessionUser) =>
  act(ctx, orderId, user, "assign", async (tx, order) => {
    if (userId === order.assignedTo) return;
    if (userId === null) {
      if (order.status !== "assigned") throw conflict("Work has started. Assign someone else instead");
      await move(tx, order, "open", { assignedTo: null });
      await logEvent(tx, order.id, user.id, "assigned", "Assignment removed");
      return;
    }
    const target = await activePerson(tx, userId);
    if (!target) throw new HttpError(422, "Choose someone from the team", { userId: "Choose someone from the team" });
    if (order.status === "open") await move(tx, order, "assigned", { assignedTo: userId });
    else await tx.db.update(workOrders).set({ assignedTo: userId }).where(eq(workOrders.id, order.id));
    await logEvent(tx, order.id, user.id, "assigned", `Assigned to ${target.name}`);
  });

export const claimWorkOrder = (ctx: Context, orderId: number, user: SessionUser) =>
  act(ctx, orderId, user, "claim", async (tx, order) => {
    if (!(await activePerson(tx, user.id))) throw forbidden();
    await move(tx, order, "assigned", { assignedTo: user.id });
    await logEvent(tx, order.id, user.id, "assigned", "Took the job");
  });

export const planWork = (ctx: Context, orderId: number, input: { priority: Priority; dueOn: string | null }, user: SessionUser) =>
  act(ctx, orderId, user, "plan", async (tx, order) => {
    const changes: string[] = [];
    if (input.priority !== order.priority) changes.push(`priority ${order.priority} to ${input.priority}`);
    if (input.dueOn !== order.dueOn) changes.push(`due date ${order.dueOn ?? "none"} to ${input.dueOn ?? "none"}`);
    if (changes.length === 0) return;
    await tx.db.update(workOrders).set(input).where(eq(workOrders.id, order.id));
    await logEvent(tx, order.id, user.id, "planned", `Changed ${changes.join(" and ")}`);
  });

export async function transition(
  ctx: Context,
  orderId: number,
  to: "in_progress" | "waiting_parts" | "verified" | "cancelled",
  note: string,
  user: SessionUser,
): Promise<void> {
  const requireNote = (message: string) => {
    if (!note) throw new HttpError(422, message, { note: message });
  };

  if (to === "waiting_parts") {
    return act(ctx, orderId, user, "wait", async (tx, order) => {
      requireNote("Say which part the job is waiting for");
      await move(tx, order, to);
      await logEvent(tx, order.id, user.id, "waiting", `Waiting for parts: ${note}`);
    });
  }

  if (to === "verified") {
    return act(ctx, orderId, user, "verify", async (tx, order) => {
      await move(tx, order, to, { verifiedAt: ctx.now(), verifiedBy: user.id });
      await logEvent(tx, order.id, user.id, "verified", note ? `Checked and closed: ${note}` : "Checked and closed");
    });
  }

  if (to === "cancelled") {
    return act(ctx, orderId, user, "cancel", async (tx, order) => {
      requireNote("Say why this work order is cancelled");
      if (order.stoppedAt && !order.restoredAt) throw conflict("Mark the machine as running before you cancel");
      const [used] = await tx.db
        .select({ parts: sql<number>`coalesce(sum(${stockMovements.delta}), 0)::int` })
        .from(stockMovements)
        .where(eq(stockMovements.workOrderId, order.id));
      if (used && used.parts !== 0) throw conflict("Return the parts to the store before you cancel");
      const next = order.planId ? await skipService(tx, order.planId) : null;
      await move(tx, order, to);
      await logEvent(
        tx,
        order.id,
        user.id,
        "cancelled",
        `Cancelled: ${note}${next ? `. The next one is due ${/^\d+ /.test(next) ? "at" : "on"} ${next}` : ""}`,
      );
    });
  }

  const [current] = await ctx.db.select({ status: workOrders.status }).from(workOrders).where(eq(workOrders.id, orderId));
  const action = current?.status === "completed" ? "reopen" : current?.status === "waiting_parts" ? "resume" : "start";
  return act(ctx, orderId, user, action, async (tx, order) => {
    if (action === "reopen") {
      requireNote("Say what still has to be done");
      const plan = order.planId ? await lockPlan(tx, order.planId) : undefined;
      const [asset] = await tx.db.select({ status: assets.status }).from(assets).where(eq(assets.id, order.assetId)).for("share");
      if (asset!.status === "retired") throw conflict("This machine is retired, so its jobs stay as they are");
      try {
        await move(tx, order, to, { completedAt: null, completedBy: null });
      } catch (error) {
        if (violatedConstraint(error)?.constraint === "work_orders_one_active_per_plan") {
          throw conflict("The next work order for this service has already been raised. Record the remaining work there");
        }
        throw error;
      }
      // Only put back what this job wrote. A later service, or a date that a planner typed, stays.
      if (plan && plan.lastOrderId === order.id && order.prevDoneOn) {
        await tx.db
          .update(plans)
          .set({ lastDoneOn: order.prevDoneOn, lastDoneHours: order.prevDoneHours, lastOrderId: null })
          .where(eq(plans.id, plan.id));
      }
      await logEvent(tx, order.id, user.id, "reopened", `Sent back: ${note}`);
      return;
    }
    await move(tx, order, to, { startedAt: order.startedAt ?? ctx.now() });
    await logEvent(tx, order.id, user.id, "started", action === "resume" ? "Parts arrived, work resumed" : "Work started");
  });
}

export const restoreAsset = (ctx: Context, orderId: number, user: SessionUser) =>
  act(ctx, orderId, user, "restore", async (tx, order) => {
    const [asset] = await tx.db.select().from(assets).where(eq(assets.id, order.assetId)).for("update");
    const now = ctx.now();
    await tx.db.update(workOrders).set({ restoredAt: now }).where(eq(workOrders.id, order.id));
    const [other] = await tx.db
      .select({ id: workOrders.id })
      .from(workOrders)
      .where(
        and(
          eq(workOrders.assetId, order.assetId),
          inArray(workOrders.status, [...ACTIVE_STATUSES]),
          isNotNull(workOrders.stoppedAt),
          isNull(workOrders.restoredAt),
        ),
      )
      .limit(1);
    if (!other) {
      await tx.db
        .update(assets)
        .set({ status: asset!.wasStandby ? "standby" : "running", wasStandby: false })
        .where(eq(assets.id, order.assetId));
    }
    const hours = (now.getTime() - order.stoppedAt!.getTime()) / HOUR_MS;
    await logEvent(
      tx,
      order.id,
      user.id,
      "restored",
      other
        ? `This fault is cleared after ${hours.toFixed(1)} h. The machine is still stopped by ${workOrderNumber(other.id)}`
        : `The machine is ${asset!.wasStandby ? "ready" : "running"} again after ${hours.toFixed(1)} h`,
    );
  });

export const setTask = (ctx: Context, orderId: number, taskId: number, input: z.infer<typeof taskBody>, user: SessionUser) =>
  act(ctx, orderId, user, "log", async (tx) => {
    if ((input.result === "issue" || input.result === "skipped") && !input.note) {
      const message = input.result === "issue" ? "Describe what you found" : "Say why this step was skipped";
      throw new HttpError(422, message, { note: message });
    }
    const done = input.result !== null;
    const updated = await tx.db
      .update(workOrderTasks)
      .set({
        result: input.result,
        note: done ? input.note : "",
        doneBy: done ? user.id : null,
        doneAt: done ? ctx.now() : null,
      })
      .where(and(eq(workOrderTasks.id, taskId), eq(workOrderTasks.workOrderId, orderId)))
      .returning({ id: workOrderTasks.id });
    if (updated.length === 0) throw notFound("The checklist step");
  });

export const completeWorkOrder = (ctx: Context, orderId: number, input: z.infer<typeof completeBody>, user: SessionUser) =>
  act(ctx, orderId, user, "complete", async (tx, order) => {
    const fields: Record<string, string> = {};
    if (order.type === "corrective") {
      if (!input.cause) fields.cause = "Choose the cause of the fault";
      if (!input.resolution) fields.resolution = "Describe what was done";
    }
    const plan = order.planId ? await lockPlan(tx, order.planId) : undefined;
    if (plan?.trigger === "meter" && input.meterHours === null) fields.meterHours = "Read the hour meter";
    if (input.laborMinutes === null) fields.laborMinutes = "Enter the time you spent";
    if (Object.keys(fields).length > 0) throw new HttpError(422, "Some details are missing", fields);

    const [unanswered] = await tx.db
      .select({ count: sql<number>`count(*)::int` })
      .from(workOrderTasks)
      .where(and(eq(workOrderTasks.workOrderId, order.id), isNull(workOrderTasks.result)));
    if (unanswered && unanswered.count > 0) {
      throw conflict(`${unanswered.count} checklist ${unanswered.count === 1 ? "step has" : "steps have"} no result yet`);
    }
    if (order.stoppedAt && !order.restoredAt) throw conflict("Mark the machine as running before you complete the job");

    if (input.meterHours !== null) await recordReading(tx, order.assetId, input.meterHours, user.id);
    await move(tx, order, "completed", {
      completedAt: ctx.now(),
      completedBy: user.id,
      cause: order.type === "corrective" ? input.cause : null,
      resolution: input.resolution,
      laborMinutes: input.laborMinutes,
      prevDoneOn: plan?.lastDoneOn ?? null,
      prevDoneHours: plan?.lastDoneHours ?? null,
    });
    if (plan) {
      await tx.db
        .update(plans)
        .set({
          lastDoneOn: today(ctx),
          lastDoneHours: plan.trigger === "meter" ? input.meterHours : null,
          lastOrderId: order.id,
          skippedOn: null,
          skippedHours: null,
        })
        .where(eq(plans.id, plan.id));
    }
    await logEvent(tx, order.id, user.id, "completed", `Completed in ${input.laborMinutes} min of work`);
  });

export async function addComment(ctx: Context, orderId: number, message: string, user: SessionUser): Promise<void> {
  const [order] = await ctx.db.select({ id: workOrders.id }).from(workOrders).where(eq(workOrders.id, orderId));
  if (!order) throw notFound("The work order");
  await logEvent(ctx, orderId, user.id, "comment", message);
}

/** Takes parts from the store for a job, or puts unused ones back. */
export const moveParts = (
  ctx: Context,
  orderId: number,
  input: { partId: number; quantity: number },
  direction: "use" | "return",
  user: SessionUser,
) =>
  act(ctx, orderId, user, "log", async (tx, order) => {
    const [part] = await tx.db.select().from(parts).where(eq(parts.id, input.partId)).for("update");
    if (!part) throw new HttpError(422, "Choose a part", { partId: "Choose a part" });

    let unitCost = part.unitCost;
    if (direction === "use") {
      if (part.stock < input.quantity) {
        const message = part.stock === 0 ? "None in stock" : `Only ${part.stock} ${part.unit} in stock`;
        throw new HttpError(422, message, { quantity: message });
      }
    } else {
      const [used] = await tx.db
        .select({
          quantity: sql<number>`coalesce(-sum(${stockMovements.delta}), 0)::int`,
          cost: sql<number>`coalesce(-sum(${stockMovements.delta}::bigint * ${stockMovements.unitCost}), 0)::float8`,
        })
        .from(stockMovements)
        .where(and(eq(stockMovements.workOrderId, order.id), eq(stockMovements.partId, part.id)));
      if (!used || used.quantity < input.quantity) {
        const message = `This job used ${used?.quantity ?? 0} ${part.unit}`;
        throw new HttpError(422, message, { quantity: message });
      }
      // Credit what the job was charged, even if the price has changed since.
      unitCost = Math.round(used.cost / used.quantity);
    }
    const delta = direction === "use" ? -input.quantity : input.quantity;
    const balance = part.stock + delta;
    await tx.db.update(parts).set({ stock: balance }).where(eq(parts.id, part.id));
    await tx.db.insert(stockMovements).values({
      partId: part.id,
      workOrderId: order.id,
      userId: user.id,
      reason: direction,
      delta,
      balance,
      unitCost,
      at: ctx.now(),
    });
    await logEvent(tx, order.id, user.id, "parts", `${direction === "use" ? "Used" : "Returned"} ${input.quantity} ${part.unit} ${part.name}`);
  });
