import { eq, sql } from "drizzle-orm";
import type { Priority, SessionUser } from "@torsi/shared";
import type { Context } from "../context.js";
import { areas, assets, meterReadings, parts, plans, stockMovements, users, workOrderTasks, workOrders } from "../db/schema.js";
import { addDays, DAY_MS, dayIn, daysBetween, HOUR_MS, startOfDay } from "../domain/dates.js";
import { hashPassword } from "../lib/password.js";
import { recordReading } from "../services/meters.js";
import { changeStock } from "../services/parts.js";
import { raiseDueWorkOrders } from "../services/plans.js";
import {
  assignWorkOrder,
  claimWorkOrder,
  completeWorkOrder,
  createWorkOrder,
  moveParts,
  restoreAsset,
  setTask,
  transition,
} from "../services/workOrders.js";
import { DEMO_DOMAIN, DEMO_PASSWORD, people } from "./people.js";
import { areaNames, machines, partList, type Fault, type Machine } from "./plant.js";

const MINUTE_MS = 60_000;
const HISTORY_DAYS = 365;

/** A small seeded generator (mulberry32), so the same end date always gives the same year. */
function randomSource(seed: number) {
  let state = seed;
  const next = () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
  return {
    next,
    between: (low: number, high: number) => low + next() * (high - low),
    chance: (probability: number) => next() < probability,
    pick: <T>(items: readonly T[]): T => items[Math.floor(next() * items.length)]!,
  };
}

/**
 * Runs the sample plant through a year.
 *
 * Nothing is written to the tables behind the application's back: people report
 * faults, take jobs, use parts and sign off work through the same services the API
 * uses, with a clock that this function moves forward. The history therefore obeys
 * every rule, and what is unfinished when the clock reaches today is simply today's work.
 */
export async function simulatePlant(base: Omit<Context, "now">, end: Date, log: (line: string) => void = () => {}): Promise<void> {
  const random = randomSource(20_261);
  const zone = base.config.PLANT_TZ;
  let clock = new Date(end.getTime() - HISTORY_DAYS * DAY_MS);
  const ctx: Context = { ...base, now: () => clock };
  const firstDay = dayIn(zone, clock);
  const start = clock;

  /* ---------- People, areas, machines, plans and stock ---------- */

  const passwordHash = await hashPassword(DEMO_PASSWORD);
  const staff = await ctx.db
    .insert(users)
    .values(people.map(({ key, name, role }) => ({ name, role, email: `${key}@${DEMO_DOMAIN}`, passwordHash })))
    .returning();
  const byKey = new Map(staff.map((user): [string, SessionUser] => [user.email.split("@")[0]!, user]));
  const planner = byKey.get("planner")!;
  const admin = byKey.get("admin")!;
  const technicians = staff.filter((user) => user.role === "technician") as SessionUser[];

  const areaRows = await ctx.db
    .insert(areas)
    .values(areaNames.map((name) => ({ name })))
    .returning();
  const areaId = (name: string) => areaRows.find((area) => area.name === name)!.id;
  const fleet: (Machine & { id: number })[] = [];
  for (const item of machines) {
    const { area, kind, failuresPerYear: _f, hoursPerDay: _h, startHours, ...asset } = item;
    const [row] = await ctx.db
      .insert(assets)
      .values({ ...asset, areaId: areaId(area), category: kind.category })
      .returning({ id: assets.id });
    fleet.push({ ...item, id: row!.id });
    if (startHours !== undefined) {
      await ctx.db.insert(meterReadings).values({ assetId: row!.id, hours: startHours, readAt: start, userId: planner.id });
    }
    for (const service of kind.services) {
      // Start each plan part of the way through its interval, so that services are spread over the year.
      const progress = random.between(0.1, 0.9);
      await ctx.db.insert(plans).values({
        assetId: row!.id,
        title: service.title,
        trigger: service.hours ? "meter" : "calendar",
        intervalDays: service.days ?? null,
        intervalHours: service.hours ?? null,
        leadDays: service.lead ?? 10,
        estMinutes: service.minutes,
        lastDoneOn: addDays(firstDay, -Math.round(progress * (service.days ?? 30))),
        lastDoneHours: service.hours ? startHours! - Math.round(progress * service.hours) : null,
        tasks: service.tasks,
      });
    }
  }

  const partIds = new Map<string, number>();
  for (const { stock, ...part } of partList) {
    const [row] = await ctx.db
      .insert(parts)
      .values({ ...part, stock })
      .returning({ id: parts.id });
    partIds.set(part.sku, row!.id);
    await ctx.db.insert(stockMovements).values({
      partId: row!.id,
      userId: planner.id,
      reason: "receive",
      delta: stock,
      balance: stock,
      unitCost: part.unitCost,
      note: "Opening balance",
      at: start,
    });
  }

  /* ---------- The clock ---------- */

  const queue: { at: number; order: number; run: () => Promise<void> }[] = [];
  let sequence = 0;
  const schedule = (at: number, run: () => Promise<void>) => {
    if (at <= end.getTime()) queue.push({ at, order: sequence++, run });
  };
  const at = (day: string, hour: number) => startOfDay(day, zone).getTime() + hour * HOUR_MS;
  const later = (hours: number) => clock.getTime() + hours * HOUR_MS;
  /** The same moment, moved into the working day if it falls at night. */
  const inShift = (time: number) => {
    const day = dayIn(zone, new Date(time));
    const hour = (time - at(day, 0)) / HOUR_MS;
    if (hour < 7) return at(day, 7) + random.between(5, 50) * MINUTE_MS;
    if (hour > 17) return at(addDays(day, 1), 7) + random.between(5, 50) * MINUTE_MS;
    return time;
  };

  const meterAt = (item: Machine): number => Math.floor(item.startHours! + (item.hoursPerDay! * (clock.getTime() - start.getTime())) / DAY_MS);

  const crewFor = (item: Machine) => technicians[random.pick(item.kind.crew)]!;

  /** Takes a part if it is on the shelf; the planner tops it up a few days after it runs low. */
  async function takePart(orderId: number, sku: string, quantity: number, technician: SessionUser): Promise<boolean> {
    const partId = partIds.get(sku)!;
    const [part] = await ctx.db.select().from(parts).where(eq(parts.id, partId));
    if (part!.stock < quantity) return false;
    await moveParts(ctx, orderId, { partId, quantity }, "use", technician);
    if (part!.stock - quantity <= part!.minStock) orderMore(sku);
    return true;
  }
  const onOrder = new Set<string>();
  function orderMore(sku: string) {
    if (onOrder.has(sku)) return;
    onOrder.add(sku);
    const item = partList.find((part) => part.sku === sku)!;
    schedule(inShift(later(24 * random.between(4, 13))), async () => {
      onOrder.delete(sku);
      await changeStock(
        ctx,
        partIds.get(sku)!,
        { reason: "receive", quantity: Math.max(1, item.stock - item.minStock), note: "Delivery from supplier" },
        planner,
      );
    });
  }

  const verifyLater = (orderId: number) =>
    schedule(inShift(later(random.between(3, 30))), async () => {
      await transition(ctx, orderId, "verified", "", random.chance(0.85) ? planner : admin);
    });

  /* ---------- Planned services ---------- */

  async function doService(orderId: number, item: Machine & { id: number }, technician: SessionUser): Promise<void> {
    const [order] = await ctx.db.select().from(workOrders).where(eq(workOrders.id, orderId));
    const service = item.kind.services.find((candidate) => candidate.title === order!.title)!;
    await transition(ctx, orderId, "in_progress", "", technician);
    const tasks = await ctx.db.select().from(workOrderTasks).where(eq(workOrderTasks.workOrderId, orderId)).orderBy(workOrderTasks.position);
    const minutes = Math.round(service.minutes * random.between(0.75, 1.35));

    tasks.forEach((task, index) => {
      schedule(later(((index + 1) / (tasks.length + 1)) * (minutes / 60)), async () => {
        const roll = random.next();
        const input =
          roll < 0.03
            ? {
                result: "issue" as const,
                note: random.pick([
                  "Slight wear, look again at the next service",
                  "Small leak, tightened",
                  "Corrosion starting, cleaned and painted",
                ]),
              }
            : roll < 0.045
              ? { result: "skipped" as const, note: "Machine was needed for production" }
              : { result: "ok" as const, note: "" };
        await setTask(ctx, orderId, task.id, input, technician);
      });
    });
    schedule(later((minutes / 60) * 0.6), async () => {
      for (const [sku, quantity] of service.parts ?? []) await takePart(orderId, sku, quantity, technician);
    });
    schedule(later(minutes / 60), async () => {
      await completeWorkOrder(
        ctx,
        orderId,
        { cause: null, resolution: "", laborMinutes: minutes, meterHours: service.hours ? meterAt(item) : null },
        technician,
      );
      verifyLater(orderId);
    });
  }

  async function planServices(day: string): Promise<void> {
    for (const orderId of await raiseDueWorkOrders(ctx)) {
      const [order] = await ctx.db.select().from(workOrders).where(eq(workOrders.id, orderId));
      const item = fleet.find((candidate) => candidate.id === order!.assetId)!;
      const technician = crewFor(item);
      // Most services are done in the last days before they are due, and some slip.
      const daysToDue = daysBetween(day, order!.dueOn!);
      const late = random.chance(0.12);
      const doOn = addDays(
        day,
        late ? Math.max(0, daysToDue) + 1 + Math.floor(random.between(0, 6)) : Math.floor(Math.sqrt(random.next()) * (Math.max(0, daysToDue) + 0.99)),
      );
      const workAt = Math.max(at(doOn, random.between(8, 14.5)), later(1.5));
      const assignAt = Math.min(workAt - 30 * MINUTE_MS, inShift(later(random.between(1, 30))));
      schedule(assignAt, () => assignWorkOrder(ctx, orderId, technician.id, planner));
      schedule(workAt, () => doService(orderId, item, technician));
    }
  }

  /* ---------- Faults ---------- */

  async function breakDown(item: Machine & { id: number }, fault: Fault, options: { hoursFactor?: number; wait?: boolean } = {}): Promise<void> {
    const [current] = await ctx.db.select({ status: assets.status }).from(assets).where(eq(assets.id, item.id));
    if (current!.status === "down") return;
    const stops = fault.hours !== null;
    const urgency: Record<string, Priority> = stops ? { A: "urgent", B: "high", C: "normal" } : { A: "high", B: "normal", C: "low" };
    const reporter = random.chance(0.7) ? random.pick(technicians) : planner;
    const orderId = await createWorkOrder(
      ctx,
      {
        assetId: item.id,
        title: fault.title,
        description: fault.description,
        priority: urgency[item.criticality]!,
        dueOn: addDays(dayIn(zone, clock), stops ? 0 : 5),
        assetStopped: stops,
      },
      reporter,
    );
    const technician = crewFor(item);
    const response = stops ? random.between(0.2, 1.2) : random.between(2, 60);
    const takeOver = stops ? later(response) : inShift(later(response));
    schedule(takeOver, async () => {
      if (random.chance(0.4)) await claimWorkOrder(ctx, orderId, technician);
      else await assignWorkOrder(ctx, orderId, technician.id, planner);
    });
    const repairHours = (fault.hours ?? random.between(1, 3)) * (options.hoursFactor ?? Math.exp(random.between(-0.5, 0.55)));
    schedule(takeOver + 10 * MINUTE_MS, async () => {
      await transition(ctx, orderId, "in_progress", "", technician);
      if (options.wait) {
        schedule(later(1.2), () => transition(ctx, orderId, "waiting_parts", "drive sprockets, expected tomorrow morning", technician));
        return;
      }
      schedule(later(repairHours * 0.7), () => fit(0));
    });

    async function fit(attempt: number): Promise<void> {
      const missing: string[] = [];
      for (const [sku, quantity] of fault.parts ?? []) {
        if (!(await takePart(orderId, sku, quantity, technician)) && attempt === 0) missing.push(sku);
      }
      if (missing.length > 0) {
        const name = partList.find((part) => part.sku === missing[0])!.name.toLowerCase();
        await transition(ctx, orderId, "waiting_parts", name, technician);
        schedule(later(random.between(6, 20)), async () => {
          for (const sku of missing) {
            const quantity = fault.parts!.find(([wanted]) => wanted === sku)![1];
            await changeStock(ctx, partIds.get(sku)!, { reason: "receive", quantity, note: "Urgent order" }, planner);
          }
          await transition(ctx, orderId, "in_progress", "", technician);
          for (const sku of missing) await takePart(orderId, sku, fault.parts!.find(([wanted]) => wanted === sku)![1], technician);
          schedule(later(repairHours * 0.3), finish);
        });
        return;
      }
      schedule(later(repairHours * 0.3), finish);
    }

    async function finish(): Promise<void> {
      if (stops) await restoreAsset(ctx, orderId, technician);
      schedule(later(0.3), async () => {
        const laborMinutes = Math.round((repairHours * 60 * random.between(0.6, 1)) / 5) * 5 || 5;
        await completeWorkOrder(ctx, orderId, { cause: fault.cause, resolution: fault.fix, laborMinutes, meterHours: null }, technician);
        verifyLater(orderId);
      });
    }
  }

  /* ---------- One year ---------- */

  const lastDay = dayIn(zone, end);
  for (let day = firstDay; day <= lastDay; day = addDays(day, 1)) {
    schedule(at(day, 7), () => planServices(day));
    if (new Date(`${day}T00:00:00Z`).getUTCDay() === 1) {
      schedule(at(day, 8), async () => {
        for (const item of fleet) if (item.startHours !== undefined) await recordReading(ctx, item.id, meterAt(item), random.pick(technicians).id);
      });
    }
    for (const item of fleet) {
      // Packing had a bad spell in the third quarter, before the junction boxes were sealed.
      const spell = item.code === "CNV-02" && daysBetween(day, lastDay) > 60 && daysBetween(day, lastDay) < 110 ? 3 : 1;
      if (day > firstDay && daysBetween(day, lastDay) > 1 && random.chance((item.failuresPerYear * spell) / 365)) {
        const fault = random.pick<Fault>(item.kind.faults);
        schedule(at(day, random.between(5, 21)), () => breakDown(item, fault));
      }
    }
  }

  // Leave something happening right now, whatever the time of day.
  const find = (code: string) => fleet.find((item) => item.code === code)!;
  schedule(end.getTime() - 5.4 * HOUR_MS, () => breakDown(find("CNV-01"), find("CNV-01").kind.faults[0]!, { wait: true }));
  schedule(end.getTime() - 3.1 * HOUR_MS, () => breakDown(find("PLF-01"), find("PLF-01").kind.faults[2]!, { hoursFactor: 8 }));
  schedule(end.getTime() - 1.3 * HOUR_MS, async () => {
    await createWorkOrder(
      ctx,
      {
        assetId: find("BLR-01").id,
        title: "Steam trap is blowing through",
        description: "Steam comes out of the condensate line next to the boiler room door.",
        priority: "normal",
        dueOn: addDays(lastDay, 3),
        assetStopped: false,
      },
      byKey.get("sari")!,
    );
  });

  let steps = 0;
  while (queue.length > 0) {
    let first = 0;
    for (let index = 1; index < queue.length; index++) {
      const a = queue[index]!;
      const b = queue[first]!;
      if (a.at < b.at || (a.at === b.at && a.order < b.order)) first = index;
    }
    const [event] = queue.splice(first, 1);
    clock = new Date(Math.max(clock.getTime(), event!.at));
    await event!.run();
    if (++steps % 500 === 0) log(`  ${dayIn(zone, clock)}`);
  }

  const [total] = await ctx.db.select({ count: sql<number>`count(*)::int` }).from(workOrders);
  log(`Seeded ${fleet.length} machines and ${total!.count} work orders over ${HISTORY_DAYS} days`);
}
