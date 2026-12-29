// Typed RPC client: POSTs { action, args } to /api/actions and returns
// the typed response. Types come from server/src/actions.ts (type-only).
import type { Actions } from "../../server/src/actions";

type Client = {
  [K in keyof Actions]: Actions[K] extends {
    handler: (ctx: never, args: infer A) => Promise<infer R>;
  }
    ? (args: A) => Promise<R>
    : never;
};

export const api = new Proxy({} as Client, {
  get(_target, action: string) {
    return async (args: unknown) => {
      const res = await fetch("/api/actions", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action, args }),
      });
      const body = (await res.json().catch(() => null)) as
        | { result?: unknown; error?: string }
        | null;
      if (!res.ok || body?.error) {
        throw new Error(body?.error || `Request failed (${res.status})`);
      }
      return body?.result;
    };
  },
});
