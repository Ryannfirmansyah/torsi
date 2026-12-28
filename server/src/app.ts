import { existsSync } from "node:fs";
import cookie from "@fastify/cookie";
import helmet from "@fastify/helmet";
import rateLimit from "@fastify/rate-limit";
import serveStatic from "@fastify/static";
import Fastify, { type FastifyInstance } from "fastify";
import { ZodError } from "zod";
import type { ApiError } from "@torsi/shared";
import { registerSessions } from "./auth.js";
import type { Context } from "./context.js";
import { HttpError, isDeadlock, violatedConstraint } from "./lib/errors.js";
import { webDist } from "./lib/paths.js";
import { registerRoutes } from "./routes.js";

/** What to tell people when a value that must be unique is already taken. */
const TAKEN: Record<string, { field: string; message: string }> = {
  assets_code_key: { field: "code", message: "Another machine already uses this code" },
  parts_sku_key: { field: "sku", message: "Another part already uses this SKU" },
  users_email_key: { field: "email", message: "This email address already has an account" },
  areas_name_key: { field: "name", message: "This area already exists" },
};

export async function buildApp(ctx: Context): Promise<FastifyInstance> {
  const app = Fastify({
    logger: ctx.config.NODE_ENV === "test" ? false : { level: ctx.config.NODE_ENV === "production" ? "info" : "warn" },
    bodyLimit: 128 * 1024,
    trustProxy: ctx.config.TRUST_PROXY,
  });

  await app.register(helmet, {
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", "data:"],
        fontSrc: ["'self'"],
        upgradeInsecureRequests: ctx.config.COOKIE_SECURE ? [] : null,
      },
    },
    strictTransportSecurity: ctx.config.COOKIE_SECURE,
  });
  await app.register(cookie);
  await app.register(rateLimit, { max: 600, timeWindow: "1 minute" });

  app.setErrorHandler((error, request, reply) => {
    const send = (status: number, body: ApiError) => reply.status(status).send(body);
    if (error instanceof ZodError) {
      const fields: Record<string, string> = {};
      for (const issue of error.issues) fields[issue.path.join(".") || "form"] ??= issue.message;
      return send(422, { error: "Check the highlighted fields", fields });
    }
    if (error instanceof HttpError) {
      return send(error.status, { error: error.message, ...(error.fields && { fields: error.fields }) });
    }
    const violation = violatedConstraint(error);
    if (violation?.code === "23505") {
      const known = TAKEN[violation.constraint];
      return send(409, known ? { error: known.message, fields: { [known.field]: known.message } } : { error: "This already exists" });
    }
    if (isDeadlock(error)) return send(409, { error: "Someone else changed this at the same moment. Try again" });
    const status = error instanceof Error && "statusCode" in error ? Number(error.statusCode) : 500;
    if (status === 429) return send(429, { error: "Too many attempts. Wait a minute and try again" });
    if (status >= 400 && status < 500) return send(status, { error: "The request could not be read" });
    request.log.error(error);
    return send(500, { error: "Something went wrong on the server" });
  });

  registerSessions(app, ctx.db);
  registerRoutes(app, ctx);

  // In production the API also serves the built web app, so there is one process to run.
  if (existsSync(webDist)) {
    await app.register(serveStatic, {
      root: webDist,
      setHeaders: (reply, path) => {
        const fingerprinted = /[\\/]static[\\/]/.test(path.slice(webDist.length));
        reply.header("cache-control", fingerprinted ? "public, max-age=31536000, immutable" : "no-cache");
      },
    });
    app.setNotFoundHandler((request, reply) => {
      if (request.method !== "GET") return reply.status(404).send({ error: "This address was not found" });
      if (request.url.startsWith("/static/")) return reply.status(404).send({ error: "This file was not found" });
      return reply.sendFile("index.html");
    });
  }
  return app;
}
