import { and, asc, eq, or, sql } from "drizzle-orm";
import type { z } from "zod";
import type { SessionUser, TeamMember, userBody, userUpdateBody } from "@torsi/shared";
import { endAllSessions } from "../auth.js";
import type { Context } from "../context.js";
import type { Db } from "../db/client.js";
import { users, workOrderEvents, workOrders } from "../db/schema.js";
import { conflict, forbidden, HttpError, notFound } from "../lib/errors.js";
import { hashPassword, verifyPassword } from "../lib/password.js";

export function listTeam(ctx: Context): Promise<TeamMember[]> {
  return ctx.db
    .select({
      id: users.id,
      name: users.name,
      email: users.email,
      role: users.role,
      active: users.active,
      openWorkOrders: sql<number>`(
        select count(*)::int from work_orders w
        where w.assigned_to = users.id and w.status in ('assigned', 'in_progress', 'waiting_parts')
      )`,
    })
    .from(users)
    .orderBy(asc(users.name));
}

export async function createUser(ctx: Context, input: z.infer<typeof userBody>): Promise<number> {
  const { password, ...rest } = input;
  const [row] = await ctx.db
    .insert(users)
    .values({ ...rest, passwordHash: await hashPassword(password) })
    .returning({ id: users.id });
  return row!.id;
}

export async function updateUser(ctx: Context, userId: number, input: z.infer<typeof userUpdateBody>, admin: SessionUser): Promise<void> {
  await ctx.db.transaction(async (tx) => {
    // Every administrator is locked, always in the same order. Otherwise two of them could remove each other at the same moment.
    const locked = await tx
      .select()
      .from(users)
      .where(or(eq(users.id, userId), and(eq(users.role, "admin"), eq(users.active, true))))
      .orderBy(asc(users.id))
      .for("update");
    const user = locked.find((row) => row.id === userId);
    if (!user) throw notFound("The account");
    // The person asking may have lost the role while waiting for the lock.
    if (!locked.some((row) => row.id === admin.id && row.role === "admin" && row.active)) throw forbidden();
    const staysAdmin = input.role === "admin" && input.active;
    if (!staysAdmin && !locked.some((row) => row.id !== userId && row.role === "admin" && row.active)) {
      throw conflict("This is the only administrator. Give someone else that role first");
    }
    if (userId === admin.id && !input.active) throw conflict("You cannot switch off your own account");
    await tx.update(users).set(input).where(eq(users.id, userId));
    if (input.active) return;

    await endAllSessions(tx as Db, userId);
    // Jobs they had not started are free for others again. Started ones keep their name until a planner decides.
    const freed = await tx
      .update(workOrders)
      .set({ status: "open", assignedTo: null })
      .where(and(eq(workOrders.assignedTo, userId), eq(workOrders.status, "assigned")))
      .returning({ id: workOrders.id });
    if (freed.length > 0) {
      const message = `Free again, because the account of ${user.name} was switched off`;
      await tx
        .insert(workOrderEvents)
        .values(freed.map(({ id }) => ({ workOrderId: id, userId: admin.id, kind: "assigned", message, at: ctx.now() })));
    }
  });
}

/** Sets a new password and signs the account out everywhere. */
export async function setPassword(ctx: Context, userId: number, password: string): Promise<void> {
  const passwordHash = await hashPassword(password);
  const updated = await ctx.db.update(users).set({ passwordHash }).where(eq(users.id, userId)).returning({ id: users.id });
  if (updated.length === 0) throw notFound("The account");
  await endAllSessions(ctx.db, userId);
}

export async function changeOwnPassword(ctx: Context, user: SessionUser, current: string, password: string): Promise<void> {
  const [row] = await ctx.db.select({ hash: users.passwordHash }).from(users).where(eq(users.id, user.id));
  if (!(await verifyPassword(current, row?.hash ?? null))) {
    const message = "This is not your current password";
    throw new HttpError(422, message, { current: message });
  }
  await setPassword(ctx, user.id, password);
}

/**
 * On an empty database, creates the administrator named in the environment so that someone can sign in.
 * Answers false when there is still nobody who can.
 */
export async function createFirstAdmin(ctx: Context): Promise<boolean> {
  const [anyone] = await ctx.db.select({ id: users.id }).from(users).limit(1);
  if (anyone) return true;
  const { ADMIN_EMAIL: email, ADMIN_PASSWORD: password } = ctx.config;
  if (!email || !password) return false;
  await createUser(ctx, { name: "Administrator", email: email.toLowerCase(), role: "admin", password });
  return true;
}
