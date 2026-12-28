import { asc, desc, eq } from "drizzle-orm";
import type { z } from "zod";
import { workOrderNumber, type PartInput, type PartMovement, type PartSummary, type SessionUser, type stockBody } from "@torsi/shared";
import type { Context } from "../context.js";
import { parts, stockMovements, users } from "../db/schema.js";
import { conflict, notFound } from "../lib/errors.js";

export async function listParts(ctx: Context): Promise<PartSummary[]> {
  const rows = await ctx.db.select().from(parts).orderBy(asc(parts.name));
  return rows.map((part) => ({ ...part, low: part.stock <= part.minStock }));
}

export async function partMovements(ctx: Context, partId: number): Promise<PartMovement[]> {
  const rows = await ctx.db
    .select({ movement: stockMovements, by: users.name })
    .from(stockMovements)
    .leftJoin(users, eq(users.id, stockMovements.userId))
    .where(eq(stockMovements.partId, partId))
    .orderBy(desc(stockMovements.id))
    .limit(50);
  return rows.map(({ movement, by }) => ({
    id: movement.id,
    at: movement.at.toISOString(),
    delta: movement.delta,
    balance: movement.balance,
    reason: movement.reason,
    note: movement.note,
    by,
    workOrder: movement.workOrderId ? { id: movement.workOrderId, number: workOrderNumber(movement.workOrderId) } : null,
  }));
}

export async function createPart(ctx: Context, input: PartInput): Promise<number> {
  const [row] = await ctx.db.insert(parts).values(input).returning({ id: parts.id });
  return row!.id;
}

export async function updatePart(ctx: Context, partId: number, input: PartInput): Promise<void> {
  const updated = await ctx.db.update(parts).set(input).where(eq(parts.id, partId)).returning({ id: parts.id });
  if (updated.length === 0) throw notFound("The part");
}

/** Receives a delivery, or corrects the balance to what was counted on the shelf. */
export async function changeStock(ctx: Context, partId: number, input: z.infer<typeof stockBody>, user: SessionUser): Promise<void> {
  await ctx.db.transaction(async (tx) => {
    const [part] = await tx.select().from(parts).where(eq(parts.id, partId)).for("update");
    if (!part) throw notFound("The part");
    const balance = input.reason === "receive" ? part.stock + input.quantity : input.counted;
    if (balance === part.stock) throw conflict(`The balance is already ${balance}`);
    await tx.update(parts).set({ stock: balance }).where(eq(parts.id, partId));
    await tx.insert(stockMovements).values({
      partId,
      userId: user.id,
      reason: input.reason,
      delta: balance - part.stock,
      balance,
      unitCost: part.unitCost,
      note: input.note,
      at: ctx.now(),
    });
  });
}
