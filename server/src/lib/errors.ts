/** An error whose message is safe and useful to show to the person who caused it. */
export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly fields?: Record<string, string>,
  ) {
    super(message);
  }
}

export const notFound = (what: string) => new HttpError(404, `${what} was not found`);
export const conflict = (message: string) => new HttpError(409, message);
export const forbidden = (message = "Your account is not allowed to do this") => new HttpError(403, message);

/** The code of a PostgreSQL error, wherever the driver or Drizzle put it. */
function databaseError(error: unknown, wanted: RegExp): { code: string; constraint: string } | null {
  for (let current = error; current instanceof Error; current = current.cause) {
    const { code, constraint } = current as { code?: unknown; constraint?: unknown };
    if (typeof code === "string" && wanted.test(code)) {
      return { code, constraint: typeof constraint === "string" ? constraint : "" };
    }
  }
  return null;
}

/** The constraint that refused a change, or null for any other error. */
export const violatedConstraint = (error: unknown) => databaseError(error, /^23\d{3}$/);
/** True when PostgreSQL stopped one of two changes that were waiting for each other. */
export const isDeadlock = (error: unknown) => databaseError(error, /^40(P01|001)$/) !== null;
