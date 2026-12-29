import { Database } from "bun:sqlite";
import { existsSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { Actions, type Ctx } from "./actions";
import * as schema from "./schema";

const port = Number(process.env.PORT || 3000);
const dbPath = process.env.DATABASE_PATH || join(process.cwd(), "data", "pos.db");
mkdirSync(dirname(dbPath), { recursive: true });

const sqlite = new Database(dbPath, { create: true });
sqlite.exec(`CREATE TABLE IF NOT EXISTS demo_state (
  id INTEGER PRIMARY KEY,
  state_json TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);`);
const db = drizzle(sqlite, { schema });

const ctx: Ctx = {
  db: () => db as never,
  viewer: { isOwner: true },
  invalidateQueries: () => {},
};

const clientDist = join(process.cwd(), "client", "dist");

async function handleAction(req: Request): Promise<Response> {
  let body: { action?: string; args?: unknown };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return Response.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const def = body.action ? Actions[body.action as keyof typeof Actions] : undefined;
  if (!def) return Response.json({ error: "Unknown action" }, { status: 404 });
  const parsed = def.request.safeParse(body.args ?? {});
  if (!parsed.success) {
    return Response.json(
      { error: parsed.error.issues.map((i) => i.message).join("; ") },
      { status: 400 },
    );
  }
  try {
    const result = await def.handler(ctx, parsed.data as never);
    return Response.json({ result });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Server error";
    const status = message.startsWith("CONFLICT:") ? 409 : 400;
    return Response.json({ error: message }, { status });
  }
}

Bun.serve({
  port,
  async fetch(req) {
    const url = new URL(req.url);
    if (url.pathname === "/api/health") return Response.json({ ok: true });
    if (url.pathname === "/api/actions" && req.method === "POST") return handleAction(req);
    if (url.pathname.startsWith("/api/")) {
      return Response.json({ error: "Not found" }, { status: 404 });
    }
    // Serve the built client, falling back to index.html for app routes
    // (guest QR links carry ?table=... query params).
    const filePath = join(clientDist, url.pathname === "/" ? "index.html" : url.pathname);
    if (existsSync(filePath) && !filePath.endsWith("/")) {
      return new Response(Bun.file(filePath));
    }
    const index = join(clientDist, "index.html");
    if (existsSync(index)) return new Response(Bun.file(index));
    return new Response(
      "Client not built yet. Run: bun run build (or bun run dev for development).",
      { status: 503 },
    );
  },
});

console.log(`Restaurant POS running at http://localhost:${port}`);
console.log(`Database: ${dbPath}`);
