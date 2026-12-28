import type { ApiError } from "@torsi/shared";
import { QueryClient } from "@tanstack/react-query";

export class RequestError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly fields: Record<string, string> = {},
  ) {
    super(message);
  }
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`/api${path}`, {
      method,
      ...(body !== undefined && { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
    });
  } catch {
    throw new RequestError(0, "No connection to the server. Check the network and try again");
  }
  const data: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const error = data as ApiError | null;
    // The session ended somewhere else. Reload its state so that the sign-in page appears.
    if (response.status === 401 && path !== "/session") void queryClient.invalidateQueries({ queryKey: ["session"] });
    throw new RequestError(response.status, error?.error ?? "The server did not answer properly. Try again", error?.fields);
  }
  return data as T;
}

export const api = {
  get: <T>(path: string) => request<T>("GET", path),
  post: <T>(path: string, body: unknown = {}) => request<T>("POST", path, body),
  put: <T>(path: string, body: unknown) => request<T>("PUT", path, body),
  delete: <T>(path: string) => request<T>("DELETE", path),
};

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 15_000,
      retry: (count, error) => count < 2 && error instanceof RequestError && (error.status === 0 || error.status >= 500),
    },
  },
});

/** After a change, everything on screen is refreshed: one repair touches machines, stock and figures alike. */
export const refreshAll = () => queryClient.invalidateQueries({ predicate: (query) => query.queryKey[0] !== "session" });
