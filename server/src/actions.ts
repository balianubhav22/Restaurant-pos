import { z } from "zod";
import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";

/* Standalone action layer: each action declares a zod request/response
   schema and a handler. server/src/index.ts exposes them over
   POST /api/actions and supplies the database context. */
export interface Ctx {
  db: <T extends Record<string, unknown>>() => BunSQLiteDatabase<T>;
  viewer: { isOwner: boolean };
  invalidateQueries: () => void;
}
type ActionDef<Req, Res> = {
  description: string;
  request: z.ZodType<Req>;
  response: z.ZodType<Res>;
  handler: (ctx: Ctx, args: Req) => Promise<Res>;
};
function defineAction<Req, Res>(def: ActionDef<Req, Res>): ActionDef<Req, Res> {
  return def;
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type ActionsModule = Record<string, ActionDef<any, any>>;
import { eq } from "drizzle-orm";
import * as schema from "./schema";

const STATE_ID = 1;

/* The workspace is one JSON document (menu, tables, orders, settings…).
   Guest QR orders are placed through a dedicated action that reads and
   rewrites that document on the server, so a guest phone can never
   overwrite staff changes with a stale copy — and the kitchen/POS
   screens pick the new order up on their next poll. */
interface WsTable { id: string; name: string; seats: number; zone: string; billing: boolean; qrToken?: string }
interface WsMenuItem { id: string; name: string; price: number; available: boolean; byWeight?: boolean }
interface WsOrderLine { menuId: string; name: string; price: number; qty: number; note?: string }
interface WsOrder {
  id: string; code: string; tableId: string | null; tableName: string;
  type: string; source: string; status: string; items: WsOrderLine[];
  createdAt: number; updatedAt: number; discountPct: number; customer?: string;
  historical?: boolean; paidAt?: number;
}
interface AuditEntry { id: string; label: string; at: number; kind: string }
interface Notification { id: string; label: string; at: number; kind: string; read: boolean }
interface ProcessedQr { key: string; fingerprint: string; orderId: string; code: string; tableId: string; tableName: string; status: string; at: number }
interface GuestHit { tableId: string; kind: string; at: number }
interface Ws {
  tables: WsTable[]; menu: WsMenuItem[]; orders: WsOrder[];
  orderSeq: number; activity: { id: string; label: string; at: number }[];
  audit?: AuditEntry[]; notifications?: Notification[];
  processedQr?: ProcessedQr[]; guestHits?: GuestHit[]; _v?: number;
  [key: string]: unknown;
}
const uid = () => Math.random().toString(36).slice(2, 9);
/* Audit history (who/what/when, capped) + staff notification inbox.
   Guest events notify; staff actions are audited client-side and merged
   on save so a stale screen can never erase server-side entries. */
function pushAudit(ws: Ws, label: string, kind: string, notify = false): void {
  const at = Date.now();
  if (!Array.isArray(ws.audit)) ws.audit = [];
  ws.audit = [{ id: uid(), label, at, kind }, ...ws.audit].slice(0, 200);
  if (notify) {
    if (!Array.isArray(ws.notifications)) ws.notifications = [];
    ws.notifications = [{ id: uid(), label, at, kind, read: false }, ...ws.notifications].slice(0, 100);
  }
}

/* Real Indo American Diner menu-board items/prices (owner's Google-linked
   location, 2026-12-26). Saved workspaces still holding the earlier demo
   menu are migrated here so guest QR ordering uses real prices even before
   staff next open the POS. Keep in sync with dinerMenu() in the client. */
const REAL_MENU = [
  { id: "butter-toast", name: "Butter Toast", hi: "Butter Toast", cat: "All Day Breakfast", price: 99, veg: true, prep: 10, recipe: [], available: true },
  { id: "aloo-paratha", name: "Aloo Paratha", hi: "Aloo Paratha", cat: "All Day Breakfast", price: 129, veg: true, prep: 10, recipe: [], available: true },
  { id: "pyaz-paratha", name: "Pyaz Paratha", hi: "Pyaz Paratha", cat: "All Day Breakfast", price: 139, veg: true, prep: 10, recipe: [], available: true },
  { id: "mix-paratha", name: "Mix Paratha", hi: "Mix Paratha", cat: "All Day Breakfast", price: 149, veg: true, prep: 10, recipe: [], available: true },
  { id: "paneer-paratha", name: "Paneer Paratha", hi: "Paneer Paratha", cat: "All Day Breakfast", price: 159, veg: true, prep: 10, recipe: [], available: true },
  { id: "junglee-paratha", name: "Junglee Paratha", hi: "Junglee Paratha", cat: "All Day Breakfast", price: 169, veg: true, prep: 10, recipe: [], available: true },
  { id: "american-paratha", name: "American Paratha", hi: "American Paratha", cat: "All Day Breakfast", price: 199, veg: true, prep: 10, recipe: [], available: true },
  { id: "veg-coleslaw-sandwich", name: "Veg Coleslaw Sandwich", hi: "Veg Coleslaw Sandwich", cat: "All Day Breakfast", price: 199, veg: true, prep: 10, recipe: [], available: true },
  { id: "the-cold-club-sandwich", name: "The Cold Club Sandwich", hi: "The Cold Club Sandwich", cat: "All Day Breakfast", price: 249, veg: true, prep: 10, recipe: [], available: true },
  { id: "classic-salted-fries", name: "Classic Salted Fries", hi: "Classic Salted Fries", cat: "Fries & Sides", price: 149, veg: true, prep: 7, recipe: [], available: true },
  { id: "peri-peri-fries", name: "Peri Peri Fries", hi: "Peri Peri Fries", cat: "Fries & Sides", price: 169, veg: true, prep: 7, recipe: [], available: true },
  { id: "potato-wedges", name: "Potato Wedges", hi: "Potato Wedges", cat: "Fries & Sides", price: 169, veg: true, prep: 7, recipe: [], available: true },
  { id: "loaded-nachos", name: "Loaded Nachos", hi: "Loaded Nachos", cat: "Fries & Sides", price: 249, veg: true, prep: 7, recipe: [], available: true },
  { id: "loaded-cheesy-fries", name: "Loaded Cheesy Fries", hi: "Loaded Cheesy Fries", cat: "Fries & Sides", price: 349, veg: true, prep: 7, recipe: [], available: true },
  { id: "veggie-delight", name: "Veggie Delight", hi: "Veggie Delight", cat: "Sandwiches", price: 249, veg: true, prep: 10, recipe: [], available: true },
  { id: "smoked-mushroom-club", name: "Smoked Mushroom Club", hi: "Smoked Mushroom Club", cat: "Sandwiches", price: 299, veg: true, prep: 10, recipe: [], available: true },
  { id: "cottage-cheese-house-club", name: "Cottage Cheese House Club", hi: "Cottage Cheese House Club", cat: "Sandwiches", price: 299, veg: true, prep: 10, recipe: [], available: true },
  { id: "herb-chilly", name: "Herb Chilly", hi: "Herb Chilly", cat: "Wraps", price: 169, veg: true, prep: 8, recipe: [], available: true },
  { id: "mushroom-chilly", name: "Mushroom Chilly", hi: "Mushroom Chilly", cat: "Wraps", price: 199, veg: true, prep: 8, recipe: [], available: true },
  { id: "paneer-tikka-wrap", name: "Paneer Tikka", hi: "Paneer Tikka", cat: "Wraps", price: 229, veg: true, prep: 8, recipe: [], available: true },
  { id: "classic-coney", name: "Classic Coney", hi: "Classic Coney", cat: "Hot Dogs", price: 129, veg: false, prep: 7, recipe: [], available: true },
  { id: "green-bay", name: "Green Bay", hi: "Green Bay", cat: "Hot Dogs", price: 149, veg: false, prep: 7, recipe: [], available: true },
  { id: "diggity-dog", name: "Diggity Dog", hi: "Diggity Dog", cat: "Hot Dogs", price: 229, veg: false, prep: 7, recipe: [], available: true },
  { id: "veg-alfredo", name: "Veg Alfredo", hi: "Veg Alfredo", cat: "Pasta", price: 299, veg: true, prep: 12, recipe: [], available: true },
  { id: "veg-arrabbiata", name: "Veg Arrabbiata", hi: "Veg Arrabbiata", cat: "Pasta", price: 299, veg: true, prep: 12, recipe: [], available: true },
  { id: "veg-mix-max", name: "Veg Mix-Max", hi: "Veg Mix-Max", cat: "Pasta", price: 329, veg: true, prep: 12, recipe: [], available: true },
  { id: "plain-garlic-bread", name: "Plain Garlic Bread", hi: "Plain Garlic Bread", cat: "Garlic Breads", price: 159, veg: true, prep: 8, recipe: [], available: true },
  { id: "cheesy-garlic-bread", name: "Cheesy Garlic Bread", hi: "Cheesy Garlic Bread", cat: "Garlic Breads", price: 199, veg: true, prep: 8, recipe: [], available: true },
  { id: "corn-jalapeno-bread", name: "Corn Jalapeno Bread", hi: "Corn Jalapeno Bread", cat: "Garlic Breads", price: 219, veg: true, prep: 8, recipe: [], available: true },
  { id: "hara-bhara-kebab-8-pcs", name: "Hara Bhara Kebab (8 Pcs)", hi: "Hara Bhara Kebab (8 Pcs)", cat: "Starters", price: 329, veg: true, prep: 12, recipe: [], available: true },
  { id: "dahi-kebab-8-pcs", name: "Dahi Kebab (8 Pcs)", hi: "Dahi Kebab (8 Pcs)", cat: "Starters", price: 329, veg: true, prep: 12, recipe: [], available: true },
  { id: "spinach-corn-roll-8-pcs", name: "Spinach Corn Roll (8 Pcs)", hi: "Spinach Corn Roll (8 Pcs)", cat: "Starters", price: 329, veg: true, prep: 12, recipe: [], available: true },
  { id: "veg-seekh-kebab", name: "Veg Seekh Kebab", hi: "Veg Seekh Kebab", cat: "Starters", price: 329, veg: true, prep: 12, recipe: [], available: true },
  { id: "paneer-tikka", name: "Paneer Tikka", hi: "Paneer Tikka", cat: "Starters", price: 369, veg: true, prep: 12, recipe: [], available: true },
  { id: "mushroom-tikka", name: "Mushroom Tikka", hi: "Mushroom Tikka", cat: "Starters", price: 369, veg: true, prep: 12, recipe: [], available: true },
  { id: "soya-chaap-tikka", name: "Soya Chaap Tikka", hi: "Soya Chaap Tikka", cat: "Starters", price: 349, veg: true, prep: 12, recipe: [], available: true },
  { id: "veg-tandoori-platter", name: "Veg Tandoori Platter", hi: "Veg Tandoori Platter", cat: "Starters", price: 429, veg: true, prep: 12, recipe: [], available: true },
  { id: "rajma-rice", name: "Rajma Rice", hi: "Rajma Rice", cat: "Meals", price: 229, veg: true, prep: 14, recipe: [], available: true },
  { id: "kadhi-rice", name: "Kadhi Rice", hi: "Kadhi Rice", cat: "Meals", price: 229, veg: true, prep: 14, recipe: [], available: true },
  { id: "veg-thaali", name: "Veg Thaali", hi: "Veg Thaali", cat: "Meals", price: 299, veg: true, prep: 14, recipe: [], available: true },
  { id: "veg-deluxe-thaali", name: "Veg Deluxe Thaali", hi: "Veg Deluxe Thaali", cat: "Meals", price: 399, veg: true, prep: 14, recipe: [], available: true },
  { id: "fried-rice-or-noodles-with-manchurian", name: "Fried Rice or Noodles with Manchurian", hi: "Fried Rice or Noodles with Manchurian", cat: "Meals", price: 379, veg: true, prep: 14, recipe: [], available: true },
  { id: "cheese-naan-with-gravy", name: "Cheese Naan with Gravy", hi: "Cheese Naan with Gravy", cat: "Meals", price: 329, veg: true, prep: 14, recipe: [], available: true },
  { id: "plain-rice", name: "Plain Rice", hi: "Plain Rice", cat: "Rice", price: 179, veg: true, prep: 12, recipe: [], available: true },
  { id: "jeera-rice", name: "Jeera Rice", hi: "Jeera Rice", cat: "Rice", price: 199, veg: true, prep: 12, recipe: [], available: true },
  { id: "peas-pulao", name: "Peas Pulao", hi: "Peas Pulao", cat: "Rice", price: 229, veg: true, prep: 12, recipe: [], available: true },
  { id: "veg-pulao", name: "Veg Pulao", hi: "Veg Pulao", cat: "Rice", price: 249, veg: true, prep: 12, recipe: [], available: true },
  { id: "veg-biryani-with-raita", name: "Veg Biryani with Raita", hi: "Veg Biryani with Raita", cat: "Rice", price: 349, veg: true, prep: 12, recipe: [], available: true },
  { id: "tandoori-roti", name: "Tandoori Roti", hi: "Tandoori Roti", cat: "Breads", price: 30, veg: true, prep: 5, recipe: [], available: true },
  { id: "tawa-roti", name: "Tawa Roti", hi: "Tawa Roti", cat: "Breads", price: 35, veg: true, prep: 5, recipe: [], available: true },
  { id: "butter-tandoori-roti", name: "Butter Tandoori Roti", hi: "Butter Tandoori Roti", cat: "Breads", price: 35, veg: true, prep: 5, recipe: [], available: true },
  { id: "butter-tawa-roti", name: "Butter Tawa Roti", hi: "Butter Tawa Roti", cat: "Breads", price: 40, veg: true, prep: 5, recipe: [], available: true },
  { id: "missi-roti", name: "Missi Roti", hi: "Missi Roti", cat: "Breads", price: 55, veg: true, prep: 5, recipe: [], available: true },
  { id: "lachha-parantha", name: "Lachha Parantha", hi: "Lachha Parantha", cat: "Breads", price: 79, veg: true, prep: 5, recipe: [], available: true },
  { id: "plain-naan", name: "Plain Naan", hi: "Plain Naan", cat: "Breads", price: 79, veg: true, prep: 5, recipe: [], available: true },
  { id: "butter-naan", name: "Butter Naan", hi: "Butter Naan", cat: "Breads", price: 89, veg: true, prep: 5, recipe: [], available: true },
  { id: "garlic-lachha", name: "Garlic Lachha", hi: "Garlic Lachha", cat: "Breads", price: 99, veg: true, prep: 5, recipe: [], available: true },
  { id: "garlic-naan", name: "Garlic Naan", hi: "Garlic Naan", cat: "Breads", price: 109, veg: true, prep: 5, recipe: [], available: true },
  { id: "veg-fried-rice", name: "Veg Fried Rice", hi: "Veg Fried Rice", cat: "Chinese", price: 279, veg: true, prep: 12, recipe: [], available: true },
  { id: "hakka-noodles", name: "Hakka Noodles", hi: "Hakka Noodles", cat: "Chinese", price: 299, veg: true, prep: 12, recipe: [], available: true },
  { id: "chilly-garlic-noodles", name: "Chilly Garlic Noodles", hi: "Chilly Garlic Noodles", cat: "Chinese", price: 299, veg: true, prep: 12, recipe: [], available: true },
  { id: "street-special-noodles", name: "Street Special Noodles", hi: "Street Special Noodles", cat: "Chinese", price: 299, veg: true, prep: 12, recipe: [], available: true },
  { id: "veg-spring-rolls", name: "Veg Spring Rolls", hi: "Veg Spring Rolls", cat: "Chinese", price: 249, veg: true, prep: 12, recipe: [], available: true },
  { id: "cheese-noodles", name: "Cheese Noodles", hi: "Cheese Noodles", cat: "Chinese", price: 349, veg: true, prep: 12, recipe: [], available: true },
  { id: "veg-manchurian-dry-gravy", name: "Veg Manchurian (Dry/Gravy)", hi: "Veg Manchurian (Dry/Gravy)", cat: "Chinese", price: 299, veg: true, prep: 12, recipe: [], available: true },
  { id: "honey-chilly-cauliflower", name: "Honey Chilly Cauliflower", hi: "Honey Chilly Cauliflower", cat: "Chinese", price: 299, veg: true, prep: 12, recipe: [], available: true },
  { id: "honey-chilly-potato", name: "Honey Chilly Potato", hi: "Honey Chilly Potato", cat: "Chinese", price: 299, veg: true, prep: 12, recipe: [], available: true },
  { id: "veg-crispy-corn", name: "Veg Crispy Corn", hi: "Veg Crispy Corn", cat: "Chinese", price: 299, veg: true, prep: 12, recipe: [], available: true },
  { id: "veg-salt-pepper", name: "Veg Salt & Pepper", hi: "Veg Salt & Pepper", cat: "Chinese", price: 349, veg: true, prep: 12, recipe: [], available: true },
  { id: "mushroom-chilly-dry-gravy", name: "Mushroom Chilly (Dry/Gravy)", hi: "Mushroom Chilly (Dry/Gravy)", cat: "Chinese", price: 349, veg: true, prep: 12, recipe: [], available: true },
  { id: "cheese-chilly-dry-gravy", name: "Cheese Chilly (Dry/Gravy)", hi: "Cheese Chilly (Dry/Gravy)", cat: "Chinese", price: 349, veg: true, prep: 12, recipe: [], available: true },
  { id: "indian-tea", name: "Indian Tea", hi: "Indian Tea", cat: "Tea & Coffee", price: 27, veg: true, prep: 5, recipe: [], available: true },
  { id: "tent-house-coffee", name: "Tent House Coffee", hi: "Tent House Coffee", cat: "Tea & Coffee", price: 49, veg: true, prep: 5, recipe: [], available: true },
  { id: "masala-tea", name: "Masala Tea", hi: "Masala Tea", cat: "Tea & Coffee", price: 49, veg: true, prep: 5, recipe: [], available: true },
  { id: "black-tea", name: "Black Tea", hi: "Black Tea", cat: "Tea & Coffee", price: 49, veg: true, prep: 5, recipe: [], available: true },
  { id: "green-tea", name: "Green Tea", hi: "Green Tea", cat: "Tea & Coffee", price: 69, veg: true, prep: 5, recipe: [], available: true },
  { id: "lemon-tea", name: "Lemon Tea", hi: "Lemon Tea", cat: "Tea & Coffee", price: 69, veg: true, prep: 5, recipe: [], available: true },
  { id: "espresso-shot", name: "Espresso Shot", hi: "Espresso Shot", cat: "Tea & Coffee", price: 119, veg: true, prep: 5, recipe: [], available: true },
  { id: "americano", name: "Americano", hi: "Americano", cat: "Tea & Coffee", price: 139, veg: true, prep: 5, recipe: [], available: true },
  { id: "cappuccino", name: "Cappuccino", hi: "Cappuccino", cat: "Tea & Coffee", price: 199, veg: true, prep: 5, recipe: [], available: true },
  { id: "latte", name: "Latte", hi: "Latte", cat: "Tea & Coffee", price: 219, veg: true, prep: 5, recipe: [], available: true },
  { id: "mocha", name: "Mocha", hi: "Mocha", cat: "Tea & Coffee", price: 229, veg: true, prep: 5, recipe: [], available: true },
  { id: "fresh-lime-soda", name: "Fresh Lime Soda", hi: "Fresh Lime Soda", cat: "Mocktails", price: 99, veg: true, prep: 5, recipe: [], available: true },
  { id: "iced-tea", name: "Iced Tea", hi: "Iced Tea", cat: "Mocktails", price: 129, veg: true, prep: 5, recipe: [], available: true },
  { id: "minty-mojito", name: "Minty Mojito", hi: "Minty Mojito", cat: "Mocktails", price: 179, veg: true, prep: 5, recipe: [], available: true },
  { id: "blueberry-lagoon", name: "Blueberry Lagoon", hi: "Blueberry Lagoon", cat: "Mocktails", price: 179, veg: true, prep: 5, recipe: [], available: true },
  { id: "sunrise-peach-ice-tea", name: "Sunrise Peach Ice Tea", hi: "Sunrise Peach Ice Tea", cat: "Mocktails", price: 179, veg: true, prep: 5, recipe: [], available: true },
  { id: "pink-lady", name: "Pink Lady", hi: "Pink Lady", cat: "Mocktails", price: 179, veg: true, prep: 5, recipe: [], available: true },
];

/* An order still open a full day later is a forgotten ticket, not a live
   kitchen job (its timer otherwise reads thousands of minutes). Close it
   as a past bill — historical, so no sale/payment is invented — before
   any read or guest order, so QR items never merge into a stale order.
   Keep in sync with closeStaleOrders() in the client. */
const STALE_ORDER_MS = 24 * 60 * 60000;
function closeStaleOrders(ws: Ws, now = Date.now()): number {
  let closed = 0;
  for (const o of ws.orders) {
    if (o.status === "completed" || o.historical) continue;
    const created = Number.isFinite(o.createdAt) && o.createdAt > 0
      ? (o.createdAt < 1e11 ? o.createdAt * 1000 : o.createdAt)
      : 0;
    if (created && now - created <= STALE_ORDER_MS) continue;
    o.status = "completed";
    o.historical = true;
    o.paidAt = o.paidAt ?? (created ? created + 45 * 60000 : now);
    o.updatedAt = now;
    closed += 1;
  }
  if (closed > 0) {
    for (const t of ws.tables) {
      if (!ws.orders.some((x) => x.tableId === t.id && x.status !== "completed" && !x.historical)) {
        t.billing = false;
      }
    }
    if (!Array.isArray(ws.activity)) ws.activity = [];
    ws.activity = [
      { id: uid(), label: `Closed ${closed} stale order${closed === 1 ? "" : "s"} left open from a previous day`, at: now },
      ...ws.activity,
    ].slice(0, 30);
    pushAudit(ws, `Auto-closed ${closed} stale order${closed === 1 ? "" : "s"} left open over 24h`, "stale", true);
  }
  return closed;
}

async function loadWs(ctx: Ctx): Promise<Ws | null> {
  const db = ctx.db<typeof schema>();
  const rows = await db
    .select()
    .from(schema.demoState)
    .where(eq(schema.demoState.id, STATE_ID))
    .limit(1);
  const row = rows[0];
  if (!row) return null;
  try {
    const parsed = JSON.parse(row.stateJson) as Ws;
    if (!Array.isArray(parsed.tables) || !Array.isArray(parsed.menu) || !Array.isArray(parsed.orders)) return null;
    if (!Array.isArray(parsed.audit)) parsed.audit = [];
    if (!Array.isArray(parsed.notifications)) parsed.notifications = [];
    if (!Array.isArray(parsed.processedQr)) parsed.processedQr = [];
    if (!Array.isArray(parsed.guestHits)) parsed.guestHits = [];
    if (typeof parsed._v !== "number") parsed._v = 0;
    let dirty = false;
    if (!parsed.menuV2) {
      parsed.menu = REAL_MENU as unknown as WsMenuItem[];
      parsed.menuV2 = true;
      dirty = true;
    }
    if (!parsed.loyaltyPriceV2) {
      parsed.loyaltyPriceV2 = true;
      dirty = true;
    }
    if (closeStaleOrders(parsed) > 0) dirty = true;
    if (dirty) await storeWs(ctx, parsed);
    return parsed;
  } catch {
    return null;
  }
}

async function storeWs(ctx: Ctx, ws: Ws): Promise<number> {
  const db = ctx.db<typeof schema>();
  const now = new Date();
  ws._v = (typeof ws._v === "number" ? ws._v : 0) + 1;
  const stateJson = JSON.stringify(ws);
  await db
    .insert(schema.demoState)
    .values({ id: STATE_ID, stateJson, updatedAt: now })
    .onConflictDoUpdate({
      target: schema.demoState.id,
      set: { stateJson, updatedAt: now },
    });
  ctx.invalidateQueries();
  return ws._v;
}

/* Full workspace (contacts, sales, settings) is staff-only: the owner, or
   a collaborator the owner shared with Can Use / Can Edit. A guest who
   scans a table QR on the public link gets only getGuestState below —
   menu, their table, their order — and the two guest write actions. */
function isStaff(ctx: Ctx): boolean {
  // Standalone build has no account system: whoever can reach the staff
  // app is treated as the owner. Put it behind your own login/reverse
  // proxy before exposing it publicly. Guest QR actions stay token-gated.
  return ctx.viewer.isOwner;
}
function requireStaff(ctx: Ctx): void {
  if (!isStaff(ctx)) {
    throw new Error("View-only link: saving needs staff access. Guests can order from their table QR.");
  }
}
/* What a public-link viewer may see: enough to run the demo screens and
   watch QR orders land in Kitchen, but no guest contacts, no sales
   history, no customer names, no messages. */
function redactForPublic(ws: Ws): Ws {
  // Table QR tokens never leave the server except on the printed card.
  (ws as Record<string, unknown>).publicView = true;
  if (Array.isArray(ws.tables)) {
    ws.tables = ws.tables.map((t) => ({ ...t, qrToken: undefined }));
  }
  const copy = JSON.parse(JSON.stringify(ws)) as Ws & Record<string, unknown>;
  copy.audit = [];
  copy.notifications = [];
  copy.processedQr = [];
  copy.guestHits = [];
  copy.contacts = [];
  copy.campaigns = [];
  copy.msgLog = [];
  copy.activity = [];
  copy.queue = [];
  copy.banquets = [];
  copy.orders = (copy.orders as WsOrder[])
    .filter((o) => o.status !== "completed" && !o.historical)
    .map((o) => ({ ...o, customer: undefined, couponCode: undefined }));
  if (Array.isArray(copy.inventory)) {
    copy.inventory = (copy.inventory as Record<string, unknown>[]).map((i) => ({ ...i, stock: (Number(i.par) || 0) * 2 }));
  }
  const st = copy.settings as Record<string, unknown> | undefined;
  if (st) st.upi = "";
  return copy;
}
const findTable = (ws: Ws, tableRef: string) =>
  ws.tables.find((t) => t.id === tableRef) ??
  ws.tables.find((t) => t.name.toLowerCase() === tableRef.trim().toLowerCase());
/* Printed QRs carry an unguessable per-table token; guessing "T1" is not
   enough to order. Staff can rotate tokens to invalidate old prints. */
const validTableToken = (table: WsTable, token: string | undefined) =>
  Boolean(table.qrToken && token && token.length === table.qrToken.length && token === table.qrToken);
const newQrToken = () =>
  (globalThis.crypto?.randomUUID?.() ?? `${uid()}${uid()}${uid()}${uid()}`).replace(/-/g, "");

/* Server-side validation for staff saves: shape, size caps and sane
   numbers, so a buggy/stale client can never persist a corrupt or
   absurd workspace. Menu prices stay owner-editable (Setup), but guest
   QR prices always come from this saved menu, never the guest device. */
function validateWorkspace(rec: Record<string, unknown>): void {
  const arr = (k: string, max: number) => {
    const v = rec[k];
    if (v !== undefined && (!Array.isArray(v) || v.length > max)) {
      throw new Error(`Invalid ${k}: expected a list of at most ${max}. Nothing was saved.`);
    }
    return (Array.isArray(v) ? v : []) as Record<string, unknown>[];
  };
  const menu = arr("menu", 500);
  arr("tables", 200); arr("orders", 5000); arr("inventory", 1000);
  arr("contacts", 5000); arr("campaigns", 1000);
  const ids = new Set<string>();
  for (const m of menu) {
    const id = String(m.id ?? "");
    if (!id || ids.has(id)) throw new Error("Menu items need unique ids. Nothing was saved.");
    ids.add(id);
    const price = Number(m.price);
    if (!Number.isFinite(price) || price < 0 || price > 100000) {
      throw new Error(`Invalid price for ${String(m.name ?? id)}. Nothing was saved.`);
    }
  }
  for (const o of arr("orders", 5000)) {
    if (!Array.isArray(o.items) || o.items.length > 200) throw new Error("Invalid order items. Nothing was saved.");
    for (const l of o.items as Record<string, unknown>[]) {
      const qty = Number(l.qty); const price = Number(l.price);
      if (!Number.isFinite(qty) || qty < 0 || qty > 500 || !Number.isFinite(price) || price < 0 || price > 100000) {
        throw new Error("Invalid order line quantity or price. Nothing was saved.");
      }
    }
  }
  const st = rec.settings as Record<string, unknown> | undefined;
  if (st && st.gst !== undefined) {
    const gst = Number(st.gst);
    if (!Number.isFinite(gst) || gst < 0 || gst > 28) throw new Error("GST rate must be 0-28%. Nothing was saved.");
  }
}
/* Per-table guest rate limit: generous for a real table, stops QR abuse. */
function guestRateLimited(ws: Ws, tableId: string, kind: string, max: number, windowMs: number): boolean {
  const now = Date.now();
  ws.guestHits = (ws.guestHits ?? []).filter((h) => now - h.at < 60 * 60000).slice(-500);
  const recent = ws.guestHits.filter((h) => h.tableId === tableId && h.kind === kind && now - h.at < windowMs);
  if (recent.length >= max) return true;
  ws.guestHits.push({ tableId, kind, at: now });
  return false;
}

export const Actions = {
  getState: defineAction({
    description:
      "Loads the saved restaurant POS demo workspace (menu, tables, orders, inventory, settings), or null on first run so the client seeds the labelled demo data.",
    request: z.object({}),
    response: z.object({
      stateJson: z.string().nullable(),
      updatedAt: z.string().nullable(),
    }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.demoState)
        .where(eq(schema.demoState.id, STATE_ID))
        .limit(1);
      const row = rows[0];
      if (!row) return { stateJson: null, updatedAt: null };
      const ws = await loadWs(ctx);
      if (!ws) return { stateJson: isStaff(ctx) ? row.stateJson : null, updatedAt: row.updatedAt.toISOString() };
      return {
        stateJson: JSON.stringify(isStaff(ctx) ? ws : redactForPublic(ws)),
        updatedAt: row.updatedAt.toISOString(),
      };
    },
  }),

  saveState: defineAction({
    description:
      "Persists the whole POS demo workspace after any change (order placed, kitchen bump, payment, menu or setup edit) so it survives reloads.",
    request: z.object({
      stateJson: z.string().min(2).max(2_000_000),
      baseVersion: z.number().int().min(0).optional(),
    }),
    response: z.object({ ok: z.boolean(), updatedAt: z.string(), version: z.number() }),
    async handler(ctx, args) {
      requireStaff(ctx);
      // Reject anything that is not a JSON object so a corrupt write can
      // never replace a good workspace.
      let parsed: unknown;
      try {
        parsed = JSON.parse(args.stateJson);
      } catch {
        throw new Error("Demo state was not valid JSON; nothing was saved.");
      }
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        throw new Error("Demo state must be a JSON object; nothing was saved.");
      }
      const rec = parsed as Record<string, unknown>;
      validateWorkspace(rec);
      if (!rec.menuV2) { rec.menu = REAL_MENU; rec.menuV2 = true; }
      if (!rec.loyaltyPriceV2) {
        rec.loyaltyPriceV2 = true;
      }
      if (Array.isArray(rec.orders) && Array.isArray(rec.tables)) {
        closeStaleOrders(rec as unknown as Ws);
      }
      const current = await loadWs(ctx);
      if (current) {
        const curV = typeof current._v === "number" ? current._v : 0;
        // Optimistic concurrency: a screen saving over newer server
        // changes (e.g. a guest QR order) is rejected, not silently
        // overwriting them. Identical retries stay idempotent.
        if (args.baseVersion !== undefined && args.baseVersion !== curV) {
          const strip = (o: Record<string, unknown>) => {
            const c = { ...o }; delete c._v; delete c.audit; delete c.notifications;
            delete c.processedQr; delete c.guestHits; return JSON.stringify(c);
          };
          if (strip(rec) !== strip(current as unknown as Record<string, unknown>)) {
            throw new Error("CONFLICT: This POS changed on another screen (maybe a QR order). Reload the latest before saving.");
          }
          return { ok: true, updatedAt: new Date().toISOString(), version: curV };
        }
        // Server-owned fields survive any client copy: audit/notification
        // entries merge by id, idempotency + rate-limit state and table
        // QR tokens come from the server (rotation only via its action).
        const mergeById = (a: unknown, b: unknown) => {
          const map = new Map<string, unknown>();
          for (const e of [...(Array.isArray(a) ? a : []), ...(Array.isArray(b) ? b : [])]) {
            const id = String((e as Record<string, unknown>).id ?? "");
            if (id && !map.has(id)) map.set(id, e);
          }
          return [...map.values()]
            .sort((x, y) => Number((y as Record<string, unknown>).at ?? 0) - Number((x as Record<string, unknown>).at ?? 0))
            .slice(0, 200);
        };
        rec.audit = mergeById(rec.audit, current.audit);
        rec.notifications = mergeById(rec.notifications, current.notifications).slice(0, 100);
        rec.processedQr = current.processedQr ?? [];
        rec.guestHits = current.guestHits ?? [];
        const serverTokens = new Map(current.tables.map((t) => [t.id, t.qrToken]));
        if (Array.isArray(rec.tables)) {
          for (const t of rec.tables as Record<string, unknown>[]) {
            const tok = serverTokens.get(String(t.id));
            if (tok) t.qrToken = tok;
          }
        }
        rec._v = curV;
      }
      const version = await storeWs(ctx, rec as unknown as Ws);
      return { ok: true, updatedAt: new Date().toISOString(), version };
    },
  }),

  placeQrOrder: defineAction({
    description:
      "Places a guest table-QR order straight into the kitchen/POS: the table is taken from the scanned QR, prices come from the saved menu, and items merge into that table's open order if one exists.",
    request: z.object({
      tableId: z.string().trim().min(1).max(60),
      token: z.string().trim().max(80).optional(),
      customer: z.string().trim().max(60).optional(),
      idempotencyKey: z.string().trim().min(8).max(80).optional(),
      lines: z
        .array(
          z.object({
            menuId: z.string().trim().min(1).max(80),
            qty: z.number().int().min(1).max(50),
          }),
        )
        .min(1)
        .max(50),
    }),
    response: z.object({
      ok: z.boolean(),
      orderId: z.string(),
      code: z.string(),
      tableName: z.string(),
      status: z.string(),
    }),
    async handler(ctx, args) {
      const ws = await loadWs(ctx);
      if (!ws) throw new Error("The POS is not set up yet. Ask the counter to open the POS once, then scan again.");
      const table = findTable(ws, args.tableId);
      if (!table || !validTableToken(table, args.token)) {
        throw new Error("This QR code is not valid for ordering. Please scan the QR on your table, or ask a waiter.");
      }

      // Idempotency / duplicate guard: a double-tap or retry with the
      // same key (or identical cart within 15s) returns the first order
      // instead of adding the items twice.
      const fingerprint = `${table.id}|${args.lines.map((l) => `${l.menuId}x${l.qty}`).sort().join(",")}`;
      const nowMs = Date.now();
      ws.processedQr = (ws.processedQr ?? []).filter((x) => nowMs - x.at < 24 * 3600000).slice(-200);
      const dup = ws.processedQr.find((x) =>
        (args.idempotencyKey && x.key === args.idempotencyKey) ||
        (!args.idempotencyKey && x.fingerprint === fingerprint && nowMs - x.at < 15000));
      if (dup) return { ok: true, orderId: dup.orderId, code: dup.code, tableName: dup.tableName, status: dup.status };
      if (guestRateLimited(ws, table.id, "order", 12, 10 * 60000)) {
        throw new Error("Too many orders from this table in a short time. Please ask a waiter.");
      }
      if (args.lines.reduce((sum, l) => sum + l.qty, 0) > 100) {
        throw new Error("That order is too large for one table. Please ask a waiter for a group order.");
      }
      const lines: WsOrderLine[] = [];
      for (const line of args.lines) {
        const item = ws.menu.find((m) => m.id === line.menuId);
        if (!item || item.byWeight || !(item.price > 0)) throw new Error("One item is no longer on the menu (or its price is still to confirm). Please refresh and try again.");
        if (!item.available) throw new Error(`${item.name} is sold out right now. Please remove it and try again.`);
        const existing = lines.find((l) => l.menuId === item.id);
        if (existing) existing.qty += line.qty;
        else lines.push({ menuId: item.id, name: item.name, price: item.price, qty: line.qty });
      }

      const now = Date.now();
      const open = [...ws.orders]
        .reverse()
        .find((o) => o.tableId === table.id && o.status !== "completed" && !o.historical);
      let order: WsOrder;
      if (open) {
        for (const line of lines) {
          const existing = open.items.find((i) => i.menuId === line.menuId && !i.note);
          if (existing) existing.qty += line.qty;
          else open.items.push({ ...line });
        }
        open.updatedAt = now;
        table.billing = false;
        if (open.status === "ready" || open.status === "served") open.status = "new";
        if (args.customer) open.customer = args.customer;
        order = open;
      } else {
        ws.orderSeq = (typeof ws.orderSeq === "number" ? ws.orderSeq : 100) + 1;
        order = {
          id: uid(), code: `#${ws.orderSeq}`, tableId: table.id, tableName: table.name,
          type: "Dine-in", source: "QR", status: "new", items: lines,
          createdAt: now, updatedAt: now, discountPct: 0,
          ...(args.customer ? { customer: args.customer } : {}),
        };
        ws.orders.push(order);
        table.billing = false;
      }
      if (!Array.isArray(ws.activity)) ws.activity = [];
      ws.activity = [
        { id: uid(), label: `QR order ${order.code} received from Table ${table.name}`, at: now },
        ...ws.activity,
      ].slice(0, 30);
      pushAudit(ws, `QR order ${order.code} received from Table ${table.name}`, "qr-order", true);
      ws.processedQr = [...(ws.processedQr ?? []), {
        key: args.idempotencyKey ?? uid(), fingerprint, orderId: order.id,
        code: order.code, tableId: table.id, tableName: table.name, status: order.status, at: now,
      }].slice(-200);
      await storeWs(ctx, ws);
      return { ok: true, orderId: order.id, code: order.code, tableName: table.name, status: order.status };
    },
  }),

  guestSignal: defineAction({
    description:
      "Records a guest table-QR request (call waiter or ask for the bill) against that table so staff screens show it.",
    request: z.object({
      tableId: z.string().trim().min(1).max(60),
      token: z.string().trim().max(80).optional(),
      kind: z.enum(["waiter", "bill"]),
    }),
    response: z.object({ ok: z.boolean(), tableName: z.string() }),
    async handler(ctx, args) {
      const ws = await loadWs(ctx);
      if (!ws) throw new Error("The POS is not set up yet. Please ask a waiter for help.");
      const table = findTable(ws, args.tableId);
      if (!table || !validTableToken(table, args.token)) {
        throw new Error("This QR code is not valid. Please scan the QR on your table, or ask a waiter.");
      }
      // Duplicate guard: repeated taps of the same request within a
      // minute count once; rate limit stops signal spam.
      const recentSame = (ws.guestHits ?? []).some(
        (h) => h.tableId === table.id && h.kind === args.kind && Date.now() - h.at < 60000);
      if (recentSame) return { ok: true, tableName: table.name };
      if (guestRateLimited(ws, table.id, args.kind, 8, 10 * 60000)) {
        throw new Error("We already have your request. Please give staff a moment.");
      }
      if (args.kind === "bill") table.billing = true;
      pushAudit(ws, args.kind === "bill" ? `Bill requested at Table ${table.name}` : `Waiter called to Table ${table.name}`, args.kind, true);
      if (!Array.isArray(ws.activity)) ws.activity = [];
      ws.activity = [
        {
          id: uid(),
          label: args.kind === "bill" ? `Bill requested at Table ${table.name}` : `Waiter called to Table ${table.name}`,
          at: Date.now(),
        },
        ...ws.activity,
      ].slice(0, 30);
      await storeWs(ctx, ws);
      return { ok: true, tableName: table.name };
    },
  }),

  getGuestState: defineAction({
    description:
      "Guest table-QR view: only the restaurant identity, the menu, the scanned table and that table's open order. Never contacts, sales or other tables' orders.",
    request: z.object({ tableId: z.string().trim().min(1).max(60), token: z.string().trim().max(80).optional() }),
    response: z.object({
      found: z.boolean(),
      name: z.string(), tagline: z.string(), address: z.string(),
      phone: z.string(), hours: z.string(), mode: z.string(), gst: z.number(),
      table: z.object({ id: z.string(), name: z.string(), zone: z.string(), seats: z.number() }).nullable(),
      menu: z.array(z.object({
        id: z.string(), name: z.string(), hi: z.string(), cat: z.string(),
        price: z.number(), veg: z.boolean(), available: z.boolean(), prep: z.number(),
      })),
      order: z.object({
        id: z.string(), code: z.string(), status: z.string(),
        items: z.array(z.object({ menuId: z.string(), name: z.string(), price: z.number(), qty: z.number() })),
      }).nullable(),
    }),
    async handler(ctx, args) {
      const empty = {
        found: false, name: "", tagline: "", address: "", phone: "", hours: "",
        mode: "generic", gst: 5, table: null, menu: [], order: null,
      };
      const ws = await loadWs(ctx);
      if (!ws) return empty;
      const table = findTable(ws, args.tableId);
      if (!table || !validTableToken(table, args.token)) return empty;
      const st = (ws.settings ?? {}) as Record<string, unknown>;
      const str = (k: string) => (typeof st[k] === "string" ? (st[k] as string) : "");
      const mode = str("mode") === "generic" ? "generic" : "mehak";
      const open = [...ws.orders]
        .reverse()
        .find((o) => o.tableId === table.id && o.status !== "completed" && !o.historical);
      return {
        found: true,
        name: mode === "generic" ? (str("genericName") || "Your Restaurant") : str("name"),
        tagline: mode === "generic" ? "" : str("tagline"),
        address: mode === "generic" ? "" : str("address"),
        phone: mode === "generic" ? "" : str("phone"),
        hours: mode === "generic" ? "" : str("hours"),
        mode,
        gst: typeof st.gst === "number" ? st.gst : 5,
        table: { id: table.id, name: table.name, zone: table.zone, seats: table.seats },
        menu: (ws.menu as unknown as Record<string, unknown>[])
          .filter((m) => !m.byWeight && Number(m.price) > 0 && !(mode === "mehak" && m.onlyGeneric))
          .map((m) => ({
            id: String(m.id), name: String(m.name), hi: String(m.hi ?? m.name),
            cat: String(m.cat), price: Number(m.price) || 0,
            veg: m.veg !== false, available: m.available !== false,
            prep: Number(m.prep) || 10,
          })),
        order: open
          ? {
              id: open.id, code: open.code, status: open.status,
              items: open.items.map((l) => ({ menuId: l.menuId, name: l.name, price: l.price, qty: l.qty })),
            }
          : null,
      };
    },
  }),

  rotateTableQrTokens: defineAction({
    description:
      "Staff only: generates the unguessable token inside each table's printed QR (missing ones, or all when force is true, which invalidates previously printed cards).",
    request: z.object({ force: z.boolean() }),
    response: z.object({
      ok: z.boolean(),
      tables: z.array(z.object({ id: z.string(), name: z.string(), token: z.string() })),
    }),
    async handler(ctx, args) {
      requireStaff(ctx);
      const ws = await loadWs(ctx);
      if (!ws) throw new Error("Open the POS once to set it up, then generate QR codes.");
      for (const t of ws.tables) {
        if (args.force || !t.qrToken) t.qrToken = newQrToken();
      }
      pushAudit(ws, args.force ? "Table QR codes regenerated — old prints invalidated" : "Table QR codes generated", "qr-rotate", true);
      await storeWs(ctx, ws);
      return {
        ok: true,
        tables: ws.tables.map((t) => ({ id: t.id, name: t.name, token: t.qrToken ?? "" })),
      };
    },
  }),

  resetState: defineAction({
    description:
      "Clears the saved demo workspace so the next load re-seeds the original labelled demo restaurant, menu and orders.",
    request: z.object({}),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx) {
      requireStaff(ctx);
      const db = ctx.db<typeof schema>();
      await db.delete(schema.demoState).where(eq(schema.demoState.id, STATE_ID));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),
} satisfies ActionsModule;

export type Actions = typeof Actions;
