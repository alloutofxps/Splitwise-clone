"use client";

/**
 * The client's single door to the server.
 *
 * Everything goes through `request`, which gives one place to attach the
 * offline behaviour, normalise errors into something showable, and keep the
 * BigInt-as-string convention from leaking into components.
 */

export class ApiError extends Error {
  status: number;
  details: string[];
  code?: string;

  constructor(status: number, message: string, details: string[] = [], code?: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.details = details;
    this.code = code;
  }

  /** True when the request never reached the server. */
  get isOffline(): boolean {
    return this.status === 0;
  }

  get isUnauthorized(): boolean {
    return this.status === 401;
  }

  /** Somebody else changed the row while this edit was open. */
  get isConflict(): boolean {
    return this.status === 409;
  }
}

/** Bad gateway, unavailable, gateway timeout. */
const UNREACHABLE = new Set([502, 503, 504]);
/** Marks the offline error that means Divvy's server, not the phone, is down. */
const UNREACHABLE_CODE = "unreachable";
const SOMETHING_WENT_WRONG = "Something went wrong. Please try again.";

/**
 * The second line of a "Couldn't …" message, so one never ends at its title:
 * the server's own reason when it gave one, and otherwise what to do next.
 *
 * The offline errors say a change "will be sent" because queued changes are.
 * A message that reaches this wasn't queued, so it says to try again instead.
 */
export function reasonFor(error: unknown): string {
  if (!(error instanceof ApiError)) return "Please try again.";
  if (!error.isOffline) return error.message;
  return error.code === UNREACHABLE_CODE
    ? "Divvy can't be reached right now. Try again in a moment."
    : "You're offline. Try again when you're back online.";
}

interface RequestOptions {
  method?: "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
  body?: unknown;
  signal?: AbortSignal;
}

export async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const { method = "GET", body, signal } = options;

  let response: Response;
  try {
    response = await fetch(path, {
      method,
      signal,
      headers: body ? { "Content-Type": "application/json" } : undefined,
      body: body === undefined ? undefined : JSON.stringify(body),
      // The identity cookie is httpOnly; without this it is not sent at all.
      credentials: "same-origin",
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") throw error;
    throw new ApiError(0, "You're offline. This will be sent when you're back online.");
  }

  // Divvy couldn't answer for itself: the host's own error page while it
  // restarts (each deploy is a few seconds of this), a gateway timeout, or
  // Divvy saying the database is too busy right now. These are treated as
  // being offline, so a change is kept on the phone and sent again shortly,
  // rather than "Something went wrong (502)" and the person typing it again.
  // A resend can't save anything twice: new rows carry their own id, edits
  // their version, and deletes are idempotent.
  if (UNREACHABLE.has(response.status)) {
    throw new ApiError(0, "Divvy can't be reached right now. This will be sent when it's back.", [], UNREACHABLE_CODE);
  }

  if (response.status === 204) return undefined as T;

  const isJson = response.headers
    .get("content-type")
    ?.includes("application/json");

  if (!response.ok) {
    if (isJson) {
      const payload = (await response.json().catch(() => null)) as
        | { error?: string; details?: string[]; code?: string }
        | null;
      throw new ApiError(
        response.status,
        payload?.error ?? SOMETHING_WENT_WRONG,
        payload?.details ?? [],
        payload?.code,
      );
    }
    throw new ApiError(response.status, SOMETHING_WENT_WRONG);
  }

  return isJson ? ((await response.json()) as T) : (undefined as T);
}

export const api = {
  get: <T>(path: string, signal?: AbortSignal) => request<T>(path, { signal }),
  post: <T>(path: string, body?: unknown) => request<T>(path, { method: "POST", body }),
  patch: <T>(path: string, body?: unknown) => request<T>(path, { method: "PATCH", body }),
  put: <T>(path: string, body?: unknown) => request<T>(path, { method: "PUT", body }),
  del: <T>(path: string, body?: unknown) => request<T>(path, { method: "DELETE", body }),
};
