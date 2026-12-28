import { createHash, randomBytes } from "node:crypto";
import { and, eq, gt, lt } from "drizzle-orm";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { Role, SessionUser } from "@torsi/shared";
import type { Db } from "./db/client.js";
import { sessions, users } from "./db/schema.js";
import { DAY_MS } from "./domain/dates.js";
import { forbidden, HttpError } from "./lib/errors.js";

const SESSION_COOKIE = "torsi_session";
const SESSION_DAYS = 7;

declare module "fastify" {
  interface FastifyRequest {
    session: SessionUser | null;
  }
}

/** Only the hash is stored, so a leaked database does not contain usable sessions. */
const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

export async function startSession(db: Db, reply: FastifyReply, userId: number, secure: boolean): Promise<void> {
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + SESSION_DAYS * DAY_MS);
  await db.delete(sessions).where(lt(sessions.expiresAt, new Date()));
  await db.insert(sessions).values({ tokenHash: hashToken(token), userId, expiresAt });
  reply.setCookie(SESSION_COOKIE, token, { path: "/", httpOnly: true, sameSite: "strict", secure, expires: expiresAt });
}

export async function endSession(db: Db, request: FastifyRequest, reply: FastifyReply): Promise<void> {
  const token = request.cookies[SESSION_COOKIE];
  if (token) await db.delete(sessions).where(eq(sessions.tokenHash, hashToken(token)));
  reply.clearCookie(SESSION_COOKIE, { path: "/" });
}

export const endAllSessions = (db: Db, userId: number) => db.delete(sessions).where(eq(sessions.userId, userId));

/** Reads the session on every request. Accounts that were switched off lose access at once. */
export function registerSessions(app: FastifyInstance, db: Db): void {
  app.decorateRequest("session", null);
  app.addHook("onRequest", async (request) => {
    const token = request.cookies[SESSION_COOKIE];
    if (!token || !request.url.startsWith("/api/")) return;
    const [row] = await db
      .select({ id: users.id, name: users.name, email: users.email, role: users.role })
      .from(sessions)
      .innerJoin(users, eq(users.id, sessions.userId))
      .where(and(eq(sessions.tokenHash, hashToken(token)), gt(sessions.expiresAt, new Date()), eq(users.active, true)));
    request.session = row ?? null;
  });
}

export function requireUser(request: FastifyRequest): SessionUser {
  if (!request.session) throw new HttpError(401, "Sign in to continue");
  return request.session;
}

export function requireRole(request: FastifyRequest, ...roles: Role[]): SessionUser {
  const user = requireUser(request);
  if (!roles.includes(user.role)) throw forbidden();
  return user;
}
