import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import {
AlertTriangle, Banknote, BarChart3, Bell, Boxes, Check, ChefHat, ChevronRight,
ClipboardList, Clock, Copy, CreditCard, FileText, Flame, IndianRupee, LayoutGrid,
Minus, Phone, Plus, QrCode, Receipt, Search, Settings, Smartphone, Sparkles, Store, Candy, CalendarDays, MapPin, Clock3,
Trash2, TrendingUp, Users, UtensilsCrossed, Wifi, WifiOff,
Gift, Mail, MessageCircle, Send, Download, Upload, Cake, Megaphone, ShieldCheck, Ticket, Home, MoreHorizontal, Printer, Lock,
} from "lucide-react";
import QRCode from "qrcode";
import dinerBooths from "./assets/diner-booths.svg";
import { api } from "./api";
/* Top safe-area scrim for notched phones. */
function SafeAreaTopScrim({ backgroundColor }: { backgroundColor: string }) {
  return (
    <div
      aria-hidden
      style={{ backgroundColor, height: "env(safe-area-inset-top, 0px)" }}
      className="pointer-events-none fixed inset-x-0 top-0 z-50"
    />
  );
}

/* ---------------- types ---------------- */

type Tab = "home" | "pos" | "sweets" | "qr" | "waiter" | "kds" | "tables" | "loyalty" | "inventory" | "reports" | "setup";
type OrderStatus = "new" | "preparing" | "ready" | "served" | "completed";
type Source = "POS" | "QR" | "Waiter" | "Counter";
type Payment = "Cash" | "UPI" | "Card";

interface RecipeLine { inv: string; qty: number }
interface MenuItem {
  id: string; name: string; hi: string; cat: string; price: number;
  veg: boolean; available: boolean; prep: number; recipe: RecipeLine[];
  byWeight?: boolean; // price is per kg, sold in 250g/500g/1kg packs at the dessert counter
  onlyGeneric?: boolean; // legacy flag, unused
}
interface InvItem { id: string; name: string; unit: string; stock: number; par: number }
interface TableT { id: string; name: string; seats: number; zone: string; billing: boolean; qrToken?: string }
interface OrderLine { menuId: string; name: string; price: number; qty: number; note?: string; weightKg?: number }
interface Order {
  id: string; code: string; tableId: string | null; tableName: string;
  type: "Dine-in" | "Takeaway" | "Counter"; source: Source; status: OrderStatus;
  items: OrderLine[]; createdAt: number; updatedAt: number;
  discountPct: number; payment?: Payment; paidAt?: number;
  deducted?: boolean; customer?: string;
  couponCode?: string; couponValue?: number; // loyalty coupon applied to this bill
  historical?: boolean; // past demo bills used only for slow-hour intelligence
}
interface Settings {
  name: string; tagline: string; gst: number; upi: string;
  mode: "mehak" | "generic";
  address: string; phone: string; instagram: string; hours: string;
  genericName: string; banquetCapacity: number;
  phone2: string;
  snackRate: number; vegRate: number; nonvegRate: number; djRate: number;
  welcomeOffer: string; welcomeValue: number; freqCapDays: number;
  orderBaseUrl: string; // public link guests open when they scan a table QR
}
interface Banquet {
  id: string; name: string; phone: string; date: string; eventType: string;
  guests: number; estimate: number; advance: number;
  status: "enquiry" | "confirmed" | "completed" | "cancelled";
  notes: string; createdAt: number;
  packageId?: string; packageName?: string; perPlate?: number; djDecoration?: boolean;
  selections?: Record<string, string[]>;
}
/* ---- loyalty & marketing automation ---- */
type CouponStatus = "active" | "redeemed" | "expired" | "none";
interface Contact {
  id: string; name: string; phone: string; email: string; birthday: string; // MM-DD or ""
  consent: boolean; tags: string[]; visits: number; spend: number;
  lastVisit: number | null; joinedAt: number; source: string;
  couponCode: string; couponOffer: string; couponValue: number; couponStatus: CouponStatus;
  lastCampaignAt: number | null;
}
type Segment = "all" | "lapsed" | "birthday" | "banquet" | "high";
type Channel = "WhatsApp" | "SMS" | "Email";
interface Campaign {
  id: string; name: string; segment: Segment; channel: Channel; template: string;
  offer: string; code: string; couponValue: number;
  status: "sent" | "scheduled"; scheduledAt: string; createdAt: number; sentAt: number | null;
  audience: number; delivered: number; opened: number; redeemed: number; revenue: number;
}
interface MsgLog { id: string; at: number; channel: string; to: string; body: string; kind: string }
interface QueueItem { id: string; label: string; at: number }
interface Activity { id: string; label: string; at: number }
interface AuditEntry { id: string; label: string; at: number; kind: string }
interface AppNotification { id: string; label: string; at: number; kind: string; read: boolean }
interface Ws {
  settings: Settings; menu: MenuItem[]; inventory: InvItem[]; tables: TableT[];
  orders: Order[]; queue: QueueItem[]; activity: Activity[];
  online: boolean; orderSeq: number;
  banquets: Banquet[]; mehakV2?: boolean; dinerV1?: boolean; menuV2?: boolean; publicView?: boolean;
  audit?: AuditEntry[]; notifications?: AppNotification[]; _v?: number; loyaltyPriceV2?: boolean;
  contacts: Contact[]; campaigns: Campaign[]; msgLog: MsgLog[]; loyaltyV1?: boolean;
}

export const DINER = {
  name: "Indo American Diner",
  tagline: "Highway Food Expert",
};
function identity(ws: Ws) {
  if (ws.settings.mode === "generic") {
    return { name: ws.settings.genericName || "Your Restaurant", tagline: "Personalise in Setup", address: "", phone: "", phone2: "", instagram: "", hours: "", upi: "yourrestaurant@upi" };
  }
  return { name: ws.settings.name, tagline: ws.settings.tagline, address: ws.settings.address, phone: ws.settings.phone, phone2: ws.settings.phone2, instagram: ws.settings.instagram, hours: ws.settings.hours, upi: ws.settings.upi };
}

const dishName = (_ws: Ws, name: string) => name;
const CATEGORIES = ["All Day Breakfast", "Fries & Sides", "Sandwiches", "Wraps", "Hot Dogs", "Pasta", "Garlic Breads", "Starters", "Meals", "Rice", "Breads", "Chinese", "Tea & Coffee", "Mocktails", "Dessert Counter"];
/* Indo American Diner real menu — items and prices read from the menu
   boards at the Google-linked location (owner-supplied link, 2026-12-26).
   Categories whose board prices were unreadable (pizza, burgers, iced
   coffee, milkshakes, pancakes & waffles, desserts, Indian mains) are
   omitted rather than priced by guess — add them in Setup once confirmed.
   Prices stay editable in Setup. */
function dinerMenu(): MenuItem[] {
  const M = (
    id: string, name: string, hi: string, cat: string, price: number,
    veg: boolean, prep: number, recipe: RecipeLine[] = [],
  ): MenuItem => ({ id, name, hi, cat, price, veg, prep, recipe, available: true });
  return [
    M("butter-toast", "Butter Toast", "Butter Toast", "All Day Breakfast", 99, true, 10),
    M("aloo-paratha", "Aloo Paratha", "Aloo Paratha", "All Day Breakfast", 129, true, 10),
    M("pyaz-paratha", "Pyaz Paratha", "Pyaz Paratha", "All Day Breakfast", 139, true, 10),
    M("mix-paratha", "Mix Paratha", "Mix Paratha", "All Day Breakfast", 149, true, 10),
    M("paneer-paratha", "Paneer Paratha", "Paneer Paratha", "All Day Breakfast", 159, true, 10),
    M("junglee-paratha", "Junglee Paratha", "Junglee Paratha", "All Day Breakfast", 169, true, 10),
    M("american-paratha", "American Paratha", "American Paratha", "All Day Breakfast", 199, true, 10),
    M("veg-coleslaw-sandwich", "Veg Coleslaw Sandwich", "Veg Coleslaw Sandwich", "All Day Breakfast", 199, true, 10),
    M("the-cold-club-sandwich", "The Cold Club Sandwich", "The Cold Club Sandwich", "All Day Breakfast", 249, true, 10),
    M("classic-salted-fries", "Classic Salted Fries", "Classic Salted Fries", "Fries & Sides", 149, true, 7),
    M("peri-peri-fries", "Peri Peri Fries", "Peri Peri Fries", "Fries & Sides", 169, true, 7),
    M("potato-wedges", "Potato Wedges", "Potato Wedges", "Fries & Sides", 169, true, 7),
    M("loaded-nachos", "Loaded Nachos", "Loaded Nachos", "Fries & Sides", 249, true, 7),
    M("loaded-cheesy-fries", "Loaded Cheesy Fries", "Loaded Cheesy Fries", "Fries & Sides", 349, true, 7),
    M("veggie-delight", "Veggie Delight", "Veggie Delight", "Sandwiches", 249, true, 10),
    M("smoked-mushroom-club", "Smoked Mushroom Club", "Smoked Mushroom Club", "Sandwiches", 299, true, 10),
    M("cottage-cheese-house-club", "Cottage Cheese House Club", "Cottage Cheese House Club", "Sandwiches", 299, true, 10),
    M("herb-chilly", "Herb Chilly", "Herb Chilly", "Wraps", 169, true, 8),
    M("mushroom-chilly", "Mushroom Chilly", "Mushroom Chilly", "Wraps", 199, true, 8),
    M("paneer-tikka-wrap", "Paneer Tikka", "Paneer Tikka", "Wraps", 229, true, 8),
    M("classic-coney", "Classic Coney", "Classic Coney", "Hot Dogs", 129, false, 7),
    M("green-bay", "Green Bay", "Green Bay", "Hot Dogs", 149, false, 7),
    M("diggity-dog", "Diggity Dog", "Diggity Dog", "Hot Dogs", 229, false, 7),
    M("veg-alfredo", "Veg Alfredo", "Veg Alfredo", "Pasta", 299, true, 12),
    M("veg-arrabbiata", "Veg Arrabbiata", "Veg Arrabbiata", "Pasta", 299, true, 12),
    M("veg-mix-max", "Veg Mix-Max", "Veg Mix-Max", "Pasta", 329, true, 12),
    M("plain-garlic-bread", "Plain Garlic Bread", "Plain Garlic Bread", "Garlic Breads", 159, true, 8),
    M("cheesy-garlic-bread", "Cheesy Garlic Bread", "Cheesy Garlic Bread", "Garlic Breads", 199, true, 8),
    M("corn-jalapeno-bread", "Corn Jalapeno Bread", "Corn Jalapeno Bread", "Garlic Breads", 219, true, 8),
    M("hara-bhara-kebab-8-pcs", "Hara Bhara Kebab (8 Pcs)", "Hara Bhara Kebab (8 Pcs)", "Starters", 329, true, 12),
    M("dahi-kebab-8-pcs", "Dahi Kebab (8 Pcs)", "Dahi Kebab (8 Pcs)", "Starters", 329, true, 12),
    M("spinach-corn-roll-8-pcs", "Spinach Corn Roll (8 Pcs)", "Spinach Corn Roll (8 Pcs)", "Starters", 329, true, 12),
    M("veg-seekh-kebab", "Veg Seekh Kebab", "Veg Seekh Kebab", "Starters", 329, true, 12),
    M("paneer-tikka", "Paneer Tikka", "Paneer Tikka", "Starters", 369, true, 12),
    M("mushroom-tikka", "Mushroom Tikka", "Mushroom Tikka", "Starters", 369, true, 12),
    M("soya-chaap-tikka", "Soya Chaap Tikka", "Soya Chaap Tikka", "Starters", 349, true, 12),
    M("veg-tandoori-platter", "Veg Tandoori Platter", "Veg Tandoori Platter", "Starters", 429, true, 12),
    M("rajma-rice", "Rajma Rice", "Rajma Rice", "Meals", 229, true, 14),
    M("kadhi-rice", "Kadhi Rice", "Kadhi Rice", "Meals", 229, true, 14),
    M("veg-thaali", "Veg Thaali", "Veg Thaali", "Meals", 299, true, 14),
    M("veg-deluxe-thaali", "Veg Deluxe Thaali", "Veg Deluxe Thaali", "Meals", 399, true, 14),
    M("fried-rice-or-noodles-with-manchurian", "Fried Rice or Noodles with Manchurian", "Fried Rice or Noodles with Manchurian", "Meals", 379, true, 14),
    M("cheese-naan-with-gravy", "Cheese Naan with Gravy", "Cheese Naan with Gravy", "Meals", 329, true, 14),
    M("plain-rice", "Plain Rice", "Plain Rice", "Rice", 179, true, 12),
    M("jeera-rice", "Jeera Rice", "Jeera Rice", "Rice", 199, true, 12),
    M("peas-pulao", "Peas Pulao", "Peas Pulao", "Rice", 229, true, 12),
    M("veg-pulao", "Veg Pulao", "Veg Pulao", "Rice", 249, true, 12),
    M("veg-biryani-with-raita", "Veg Biryani with Raita", "Veg Biryani with Raita", "Rice", 349, true, 12),
    M("tandoori-roti", "Tandoori Roti", "Tandoori Roti", "Breads", 30, true, 5),
    M("tawa-roti", "Tawa Roti", "Tawa Roti", "Breads", 35, true, 5),
    M("butter-tandoori-roti", "Butter Tandoori Roti", "Butter Tandoori Roti", "Breads", 35, true, 5),
    M("butter-tawa-roti", "Butter Tawa Roti", "Butter Tawa Roti", "Breads", 40, true, 5),
    M("missi-roti", "Missi Roti", "Missi Roti", "Breads", 55, true, 5),
    M("lachha-parantha", "Lachha Parantha", "Lachha Parantha", "Breads", 79, true, 5),
    M("plain-naan", "Plain Naan", "Plain Naan", "Breads", 79, true, 5),
    M("butter-naan", "Butter Naan", "Butter Naan", "Breads", 89, true, 5),
    M("garlic-lachha", "Garlic Lachha", "Garlic Lachha", "Breads", 99, true, 5),
    M("garlic-naan", "Garlic Naan", "Garlic Naan", "Breads", 109, true, 5),
    M("veg-fried-rice", "Veg Fried Rice", "Veg Fried Rice", "Chinese", 279, true, 12),
    M("hakka-noodles", "Hakka Noodles", "Hakka Noodles", "Chinese", 299, true, 12),
    M("chilly-garlic-noodles", "Chilly Garlic Noodles", "Chilly Garlic Noodles", "Chinese", 299, true, 12),
    M("street-special-noodles", "Street Special Noodles", "Street Special Noodles", "Chinese", 299, true, 12),
    M("veg-spring-rolls", "Veg Spring Rolls", "Veg Spring Rolls", "Chinese", 249, true, 12),
    M("cheese-noodles", "Cheese Noodles", "Cheese Noodles", "Chinese", 349, true, 12),
    M("veg-manchurian-dry-gravy", "Veg Manchurian (Dry/Gravy)", "Veg Manchurian (Dry/Gravy)", "Chinese", 299, true, 12),
    M("honey-chilly-cauliflower", "Honey Chilly Cauliflower", "Honey Chilly Cauliflower", "Chinese", 299, true, 12),
    M("honey-chilly-potato", "Honey Chilly Potato", "Honey Chilly Potato", "Chinese", 299, true, 12),
    M("veg-crispy-corn", "Veg Crispy Corn", "Veg Crispy Corn", "Chinese", 299, true, 12),
    M("veg-salt-pepper", "Veg Salt & Pepper", "Veg Salt & Pepper", "Chinese", 349, true, 12),
    M("mushroom-chilly-dry-gravy", "Mushroom Chilly (Dry/Gravy)", "Mushroom Chilly (Dry/Gravy)", "Chinese", 349, true, 12),
    M("cheese-chilly-dry-gravy", "Cheese Chilly (Dry/Gravy)", "Cheese Chilly (Dry/Gravy)", "Chinese", 349, true, 12),
    M("indian-tea", "Indian Tea", "Indian Tea", "Tea & Coffee", 27, true, 5),
    M("tent-house-coffee", "Tent House Coffee", "Tent House Coffee", "Tea & Coffee", 49, true, 5),
    M("masala-tea", "Masala Tea", "Masala Tea", "Tea & Coffee", 49, true, 5),
    M("black-tea", "Black Tea", "Black Tea", "Tea & Coffee", 49, true, 5),
    M("green-tea", "Green Tea", "Green Tea", "Tea & Coffee", 69, true, 5),
    M("lemon-tea", "Lemon Tea", "Lemon Tea", "Tea & Coffee", 69, true, 5),
    M("espresso-shot", "Espresso Shot", "Espresso Shot", "Tea & Coffee", 119, true, 5),
    M("americano", "Americano", "Americano", "Tea & Coffee", 139, true, 5),
    M("cappuccino", "Cappuccino", "Cappuccino", "Tea & Coffee", 199, true, 5),
    M("latte", "Latte", "Latte", "Tea & Coffee", 219, true, 5),
    M("mocha", "Mocha", "Mocha", "Tea & Coffee", 229, true, 5),
    M("fresh-lime-soda", "Fresh Lime Soda", "Fresh Lime Soda", "Mocktails", 99, true, 5),
    M("iced-tea", "Iced Tea", "Iced Tea", "Mocktails", 129, true, 5),
    M("minty-mojito", "Minty Mojito", "Minty Mojito", "Mocktails", 179, true, 5),
    M("blueberry-lagoon", "Blueberry Lagoon", "Blueberry Lagoon", "Mocktails", 179, true, 5),
    M("sunrise-peach-ice-tea", "Sunrise Peach Ice Tea", "Sunrise Peach Ice Tea", "Mocktails", 179, true, 5),
    M("pink-lady", "Pink Lady", "Pink Lady", "Mocktails", 179, true, 5),
  ];
}
/* ---- loyalty helpers ---- */
const DAY = 86400000;
const mmdd = (d: Date) => `${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
function birthdayInDays(birthday: string, from = new Date()): number | null {
  if (!/^\d{2}-\d{2}$/.test(birthday)) return null;
  const [m = 1, d = 1] = birthday.split("-").map(Number);
  const thisYear = new Date(from.getFullYear(), m - 1, d);
  const start = new Date(from.getFullYear(), from.getMonth(), from.getDate());
  let diff = Math.round((thisYear.getTime() - start.getTime()) / DAY);
  if (diff < 0) diff += 365;
  return diff;
}
const isLapsed = (c: Contact, now = Date.now()) => c.lastVisit !== null && now - c.lastVisit > 30 * DAY;
const isBirthdayWeek = (c: Contact) => { const d = birthdayInDays(c.birthday); return d !== null && d <= 7; };
const isHighSpender = (c: Contact) => c.spend >= 8000 || (c.visits >= 6 && c.spend / Math.max(1, c.visits) >= 900);
function segmentMembers(contacts: Contact[], seg: Segment): Contact[] {
  const opted = contacts.filter((c) => c.consent);
  switch (seg) {
    case "lapsed": return opted.filter((c) => isLapsed(c));
    case "birthday": return opted.filter(isBirthdayWeek);
    case "banquet": return opted.filter((c) => c.tags.some((t) => t.toLowerCase().includes("banquet")));
    case "high": return opted.filter(isHighSpender);
    default: return opted;
  }
}
const SEGMENT_LABELS: Record<Segment, string> = {
  all: "All guests who want offers", lapsed: "Not visited in 30+ days", birthday: "Birthdays this week",
  banquet: "Banquet enquiries", high: "High spenders",
};
function couponCodeFor(prefix: string, seedText: string) {
  let h = 0;
  for (let i = 0; i < seedText.length; i++) h = (h * 33 + seedText.charCodeAt(i)) >>> 0;
  const chars = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
  let code = "";
  for (let i = 0; i < 5; i++) { code += chars[h % chars.length]; h = Math.floor(h / chars.length) + i * 17 + 7; }
  return `${prefix}-${code}`;
}

const uid = () => Math.random().toString(36).slice(2, 9);
const newQrToken = () =>
  (globalThis.crypto?.randomUUID?.() ?? `${uid()}${uid()}${uid()}${uid()}`).replace(/-/g, "");
const money = (n: number) => "₹" + Math.round(n).toLocaleString("en-IN");
const money2 = (n: number) => "₹" + n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const timeFmt = (ts: number) => new Date(ts).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" });
/* Kitchen timer: whole minutes since the order was placed. Guards bad
   timestamps (missing, seconds-based, future) so it can never show a
   nonsense count, and formats long waits as h/d instead of raw minutes
   (a forgotten order must read "4d 16h", never "6731m"). */
const elapsed = (ts: number, now: number) => {
  if (!Number.isFinite(ts) || ts <= 0) return 0;
  const ms = ts < 1e11 ? ts * 1000 : ts; // seconds-based timestamp
  return Math.max(0, Math.floor((now - ms) / 60000));
};
const elapsedLabel = (mins: number) => {
  if (mins < 60) return `${mins}m`;
  if (mins < 1440) return `${Math.floor(mins / 60)}h ${String(mins % 60).padStart(2, "0")}m`;
  return `${Math.floor(mins / 1440)}d ${Math.floor((mins % 1440) / 60)}h`;
};
/* An order still open a full day later is a forgotten ticket (e.g. a demo
   order nobody billed), not a live kitchen job. Close it out as a past
   bill so Kitchen/Tables/Home stop counting it and its timer stops.
   Historical = excluded from sales, so no payment is invented. */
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
    const t = ws.tables.find((x) => x.id === o.tableId);
    if (t && !ws.orders.some((x) => x.tableId === t.id && x.status !== "completed" && !x.historical)) {
      t.billing = false;
    }
  }
  if (closed > 0 && Array.isArray(ws.activity)) {
    ws.activity = [
      { id: uid(), label: `Closed ${closed} stale order${closed === 1 ? "" : "s"} left open from a previous day`, at: now },
      ...ws.activity,
    ].slice(0, 30);
  }
  return closed;
}

function totals(lines: OrderLine[], discountPct: number, gstRate: number, couponValue = 0) {
  const sub = lines.reduce((s, l) => s + l.price * l.qty, 0);
  const disc = (sub * discountPct) / 100;
  const coupon = Math.min(Math.max(0, couponValue), Math.max(0, sub - disc));
  const taxable = sub - disc - coupon;
  const gstAmt = (taxable * gstRate) / 100;
  return { sub, disc, coupon, taxable, gstAmt, total: taxable + gstAmt };
}
const orderTotals = (ws: Ws, o: Order) => totals(o.items, o.discountPct, ws.settings.gst, o.couponValue ?? 0);
const isOpen = (o: Order) => o.status !== "completed";
/* "Sales today" must mean today — seed bills from earlier days are not
   today's takings. */
const paidToday = (o: Order) => {
  const d = new Date(o.paidAt ?? o.createdAt);
  const n = new Date();
  return d.getFullYear() === n.getFullYear() && d.getMonth() === n.getMonth() && d.getDate() === n.getDate();
};
const tableOrder = (ws: Ws, tableId: string) =>
  [...ws.orders].reverse().find((o) => o.tableId === tableId && isOpen(o) && !o.historical);
/* The open order POS should bill: a table's order, or the latest open
   takeaway. Without the takeaway branch a served takeaway could never
   be billed or completed and sat in Kitchen forever. */
const openOrderFor = (ws: Ws, tableId: string | null) =>
  tableId
    ? tableOrder(ws, tableId)
    : [...ws.orders].reverse().find((o) => !o.tableId && isOpen(o) && !o.historical);
function tableState(ws: Ws, t: TableT): "free" | "occupied" | "billing" {
  if (!tableOrder(ws, t.id)) return "free";
  return t.billing ? "billing" : "occupied";
}

/* ---------------- seed (labelled demo data) ---------------- */

/* Fictional demo guests so the CRM, segments and campaigns can be tried
   immediately. Labelled as demo contacts in the UI; delete or edit freely. */
function seedContacts(now: number): Contact[] {
  const bday = (offsetDays: number) => mmdd(new Date(now + offsetDays * DAY));
  const C = (
    name: string, phone: string, email: string, birthday: string, consent: boolean,
    tags: string[], visits: number, spend: number, lastVisitDaysAgo: number,
    _points: number, source: string, couponStatus: CouponStatus, couponValue = 199,
  ): Contact => ({
    id: uid(), name, phone, email, birthday, consent, tags, visits, spend,
    lastVisit: now - lastVisitDaysAgo * DAY,
    joinedAt: now - Math.max(lastVisitDaysAgo, visits * 9) * DAY,
    source,
    couponCode: couponStatus === "none" ? "" : couponCodeFor("DINER", phone + name),
    couponOffer: "Free starter on your next visit",
    couponValue, couponStatus, lastCampaignAt: null,
  });
  return [
    C("Demo guest — Simran Kaur", "+91 98140 10001", "simran.demo@example.com", bday(3), true, ["regular", "family"], 9, 8420, 4, 96, "Table QR", "redeemed"),
    C("Demo guest — Rohit Sharma", "+91 98140 10002", "rohit.demo@example.com", bday(120), true, ["regular"], 7, 6910, 9, 80, "Table QR", "active"),
    C("Demo guest — Priya Verma", "+91 98140 10003", "priya.demo@example.com", bday(6), true, ["birthday-club"], 3, 2140, 21, 45, "Table QR", "active"),
    C("Demo guest — Arjun Mehta", "+91 98140 10004", "arjun.demo@example.com", bday(200), true, ["regular"], 6, 5230, 12, 60, "Counter", "active"),
    C("Demo guest — Neha Gupta", "+91 98140 10005", "neha.demo@example.com", bday(45), true, ["lapsed-risk"], 5, 3980, 47, 140, "Table QR", "expired"),
    C("Demo guest — Kabir Singh", "+91 98140 10006", "kabir.demo@example.com", bday(90), true, ["family"], 4, 3610, 16, 40, "Counter", "active"),
    C("Demo guest — Kavita Rani", "+91 98140 10007", "kavita.demo@example.com", bday(1), true, ["regular", "desserts"], 11, 10260, 2, 150, "Dessert counter", "redeemed"),
    C("Demo guest — Manish Kumar", "+91 98140 10008", "", "", false, ["no offers"], 1, 640, 80, 80, "Table QR", "none"),
    C("Demo guest — Ishita Rao", "+91 98140 10009", "ishita.demo@example.com", bday(30), true, ["new"], 2, 1280, 6, 20, "Counter", "active"),
    C("Demo guest — Vikram Sethi", "+91 98140 10010", "", bday(75), true, ["high-spender"], 8, 11840, 6, 110, "Table QR", "redeemed"),
    C("Demo guest — Anjali Kapoor", "+91 98140 10011", "anjali.demo@example.com", bday(5), true, ["new"], 1, 720, 1, 1, "Table QR", "active"),
    C("Demo guest — Deepak Yadav", "+91 98140 10012", "", bday(240), true, [], 2, 1310, 38, 70, "Table QR", "none"),
  ];
}

function seedCampaigns(now: number): Campaign[] {
  return [
    {
      id: uid(), name: "Weekend family dinner push (demo)", segment: "all", channel: "WhatsApp",
      template: "slow-hour", offer: "Free starter on your next visit", code: "DINER-WKND",
      couponValue: 199, status: "sent", scheduledAt: "", createdAt: now - 12 * DAY,
      sentAt: now - 12 * DAY, audience: 10, delivered: 10, opened: 7, redeemed: 3, revenue: 2140,
    },
  ];
}

function seed(): Ws {
  const now = Date.now();
  const inv: InvItem[] = [
    { id: "paneer", name: "Paneer", unit: "kg", stock: 6, par: 4 },
    { id: "chicken", name: "Chicken", unit: "kg", stock: 9, par: 5 },
    { id: "atta", name: "Atta / flour", unit: "kg", stock: 18, par: 8 },
    { id: "rice", name: "Basmati rice", unit: "kg", stock: 14, par: 7 },
    { id: "onion", name: "Onion", unit: "kg", stock: 11, par: 6 },
    { id: "tomato", name: "Tomato", unit: "kg", stock: 3, par: 5 },
    { id: "cream", name: "Fresh cream", unit: "L", stock: 1.5, par: 3 },
    { id: "butter", name: "Butter", unit: "kg", stock: 4, par: 2.5 },
    { id: "dal", name: "Black dal", unit: "kg", stock: 7, par: 4 },
    { id: "potato", name: "Potato", unit: "kg", stock: 10, par: 6 },
    { id: "milk", name: "Milk", unit: "L", stock: 14, par: 8 },
    { id: "oil", name: "Cooking oil", unit: "L", stock: 11, par: 6 },
    { id: "spices", name: "Spice mix", unit: "kg", stock: 1.8, par: 2 },
    { id: "sugar", name: "Sugar", unit: "kg", stock: 5, par: 3 },
    { id: "khoya", name: "Khoya", unit: "kg", stock: 8, par: 4 },
    { id: "ghee", name: "Desi ghee", unit: "kg", stock: 6, par: 3 },
    { id: "besan", name: "Besan", unit: "kg", stock: 9, par: 4 },
    { id: "cashew", name: "Cashew", unit: "kg", stock: 3.5, par: 2 },
  ];
  const menu: MenuItem[] = dinerMenu();
  const tables: TableT[] = [
    ...[2, 2, 4, 4, 4, 6].map((seats, i): TableT => ({ id: `T${i + 1}`, name: `T${i + 1}`, seats, zone: "Booths", billing: false, qrToken: newQrToken() })),
    ...[4, 4, 6, 8].map((seats, i): TableT => ({ id: `T${i + 7}`, name: `T${i + 7}`, seats, zone: "Family Booths", billing: false, qrToken: newQrToken() })),
    ...[2, 4].map((seats, i): TableT => ({ id: `T${i + 11}`, name: `T${i + 11}`, seats, zone: "Outdoor", billing: false, qrToken: newQrToken() })),
  ];
  const byId = new Map(menu.map((m) => [m.id, m]));
  let seq = 100;
  const mk = (
    minsAgo: number, tableId: string | null, source: Source, status: OrderStatus,
    items: [string, number][], payment?: Payment, discountPct = 0,
  ): Order => {
    seq += 1;
    const t = tables.find((x) => x.id === tableId);
    return {
      id: uid() + seq, code: `#${seq}`, tableId,
      tableName: t ? t.name : "Takeaway",
      type: tableId ? "Dine-in" : "Takeaway", source, status,
      items: items.map(([id, qty]) => {
        const m = byId.get(id);
        return { menuId: id, name: m?.name ?? id, price: m?.price ?? 0, qty };
      }),
      createdAt: now - minsAgo * 60000,
      updatedAt: now - Math.max(0, minsAgo - 12) * 60000,
      discountPct, payment,
      paidAt: status === "completed" ? now - Math.max(0, minsAgo - 35) * 60000 : undefined,
      deducted: status === "completed",
    };
  };
  const orders: Order[] = [
    mk(470, "T2", "POS", "completed", [["veg-thaali", 1], ["butter-naan", 3], ["minty-mojito", 2]], "UPI"),
    mk(430, "T5", "QR", "completed", [["paneer-tikka", 1], ["garlic-naan", 2], ["veg-biryani-with-raita", 1]], "Cash"),
    mk(395, null, "POS", "completed", [["veg-biryani-with-raita", 2], ["fresh-lime-soda", 2]], "UPI"),
    mk(355, "T8", "Waiter", "completed", [["veg-deluxe-thaali", 1], ["rajma-rice", 1], ["butter-naan", 4], ["masala-tea", 2]], "Card", 10),
    mk(320, "T1", "QR", "completed", [["cappuccino", 2], ["classic-salted-fries", 1]], "UPI"),
    mk(285, "T9", "POS", "completed", [["paneer-tikka", 1], ["veg-alfredo", 1], ["garlic-naan", 3], ["minty-mojito", 3]], "Cash"),
    mk(250, null, "POS", "completed", [["veg-arrabbiata", 2], ["peri-peri-fries", 1], ["iced-tea", 2]], "UPI"),
    mk(215, "T4", "Waiter", "completed", [["hara-bhara-kebab-8-pcs", 1], ["veg-thaali", 1], ["garlic-naan", 3]], "UPI"),
    mk(180, "T11", "QR", "completed", [["paneer-tikka-wrap", 1], ["garlic-naan", 2], ["blueberry-lagoon", 1]], "Cash"),
    mk(150, "T6", "POS", "completed", [["veg-biryani-with-raita", 2], ["paneer-tikka", 1], ["loaded-nachos", 2]], "Card"),
    mk(118, "T3", "QR", "completed", [["kadhi-rice", 1], ["butter-naan", 4], ["cappuccino", 2]], "UPI"),
    mk(92, "T10", "Waiter", "completed", [["veg-deluxe-thaali", 2], ["butter-naan", 6], ["minty-mojito", 4], ["indian-tea", 2]], "UPI", 5),
    mk(64, null, "POS", "completed", [["paneer-tikka", 1], ["veg-arrabbiata", 1]], "Cash"),
    mk(41, "T7", "QR", "completed", [["cheese-naan-with-gravy", 1], ["butter-naan", 2], ["iced-tea", 1]], "UPI"),
    mk(19, "T5", "Waiter", "ready", [["veg-thaali", 1], ["garlic-naan", 2], ["minty-mojito", 2]]),
    mk(12, "T3", "QR", "preparing", [["paneer-tikka", 1], ["rajma-rice", 1], ["butter-naan", 3]]),
    mk(5, "T8", "QR", "new", [["classic-coney", 2], ["fresh-lime-soda", 2]]),
    mk(3, null, "POS", "new", [["veg-alfredo", 1], ["cappuccino", 1]]),
  ];
  // Past 4 weeks of demo bills (flagged historical) so slow-hour
  // intelligence has a real weekday x hour pattern to learn from.
  // Lunch/dinner peaks; Tue-Thu afternoons are quiet.
  const historical: Order[] = [];
  {
    let rngState = 42;
    const rnd = () => { rngState = (rngState * 1103515245 + 12345) % 2147483648; return rngState / 2147483648; };
    const dishIds = ["veg-thaali", "rajma-rice", "butter-naan", "classic-coney", "paneer-tikka", "minty-mojito", "veg-biryani-with-raita", "cappuccino"];
    for (let d = 28; d >= 1; d--) {
      const day = new Date(now - d * DAY);
      const dow = day.getDay(); // 0 Sun .. 6 Sat
      const weekendBoost = dow === 0 || dow === 6 ? 1.7 : dow === 5 ? 1.35 : 1;
      for (let hour = 9; hour <= 21; hour++) {
        const peak = (hour >= 12 && hour <= 14) || (hour >= 19 && hour <= 21) ? 3.2
          : hour >= 15 && hour <= 17 ? 0.35 : hour === 11 || hour === 18 ? 1.2 : 0.7;
        const expected = peak * weekendBoost * (dow >= 2 && dow <= 4 && hour >= 15 && hour <= 17 ? 0.5 : 1);
        let count = Math.floor(expected + rnd() * 1.6);
        if (rnd() < expected % 1) count += 1;
        for (let i = 0; i < count; i++) {
          const at = new Date(day.getFullYear(), day.getMonth(), day.getDate(), hour, Math.floor(rnd() * 55)).getTime();
          const a = byId.get(dishIds[Math.floor(rnd() * dishIds.length)] ?? "veg-thaali");
          const b = byId.get(dishIds[Math.floor(rnd() * dishIds.length)] ?? "butter-naan");
          historical.push({
            id: uid() + "h" + historical.length, code: `#H${historical.length + 1}`,
            tableId: null, tableName: "Past demo bill", type: "Dine-in",
            source: rnd() < 0.4 ? "QR" : "POS", status: "completed",
            items: [
              { menuId: a?.id ?? "veg-thaali", name: a?.name ?? "Veg Thaali", price: a?.price ?? 299, qty: 1 },
              { menuId: b?.id ?? "butter-naan", name: b?.name ?? "Butter Naan", price: b?.price ?? 89, qty: 1 + Math.floor(rnd() * 2) },
            ],
            createdAt: at, updatedAt: at, discountPct: 0,
            payment: rnd() < 0.55 ? "UPI" : rnd() < 0.7 ? "Cash" : "Card",
            paidAt: at + 35 * 60000, deducted: true, historical: true,
          });
        }
      }
    }
  }
  return {
    settings: {
      name: DINER.name, tagline: DINER.tagline,
      gst: 5, upi: "indoamericandiner@upi",
      mode: "generic", address: "", phone: "",
      instagram: "", hours: "", genericName: "Your Restaurant", banquetCapacity: 125,
      phone2: "", snackRate: 350, vegRate: 850, nonvegRate: 1000, djRate: 5000,
      welcomeOffer: "Free starter on your next visit", welcomeValue: 199,
      freqCapDays: 7, orderBaseUrl: "",
    },
    mehakV2: true, dinerV1: true, menuV2: true, loyaltyPriceV2: true,
    banquets: [],
    contacts: seedContacts(now), campaigns: seedCampaigns(now), loyaltyV1: true,
    msgLog: [
      { id: uid(), at: now - 12 * DAY, channel: "WhatsApp", to: "10 guests who want offers", body: "Weekend family dinner push (demo send)", kind: "campaign" },
    ],
    menu, inventory: inv, tables, orders: [...historical, ...orders],
    queue: [], online: true, orderSeq: seq,
    activity: [
      { id: uid(), label: "Demo data loaded — 14 bills, 4 live orders", at: now - 2 * 60000 },
      { id: uid(), label: "QR order #117 received from Table T8", at: now - 5 * 60000 },
      { id: uid(), label: "KOT #115 marked ready for Table T5", at: now - 7 * 60000 },
    ],
  };
}

/* Saved workspaces migrate to the Indo American Diner identity + diner
   menu once (dinerV1). The Mehak's project is separate and untouched. */
function migrate(ws: Ws): Ws {
  const st = ws.settings as Partial<Settings>;
  ws.settings = {
    name: st.name ?? DINER.name,
    tagline: st.tagline ?? DINER.tagline,
    gst: st.gst ?? 5, upi: st.upi ?? "indoamericandiner@upi",
    mode: st.mode ?? "generic",
    address: st.address ?? "", phone: st.phone ?? "",
    instagram: st.instagram ?? "", hours: st.hours ?? "",
    genericName: st.genericName ?? "Your Restaurant", banquetCapacity: st.banquetCapacity ?? 125,
    phone2: st.phone2 ?? "",
    snackRate: st.snackRate ?? 350, vegRate: st.vegRate ?? 850,
    nonvegRate: st.nonvegRate ?? 1000, djRate: st.djRate ?? 5000,
    welcomeOffer: st.welcomeOffer ?? "Free starter on your next visit",
    welcomeValue: st.welcomeValue ?? 199,
    freqCapDays: st.freqCapDays ?? 7,
    orderBaseUrl: st.orderBaseUrl ?? "",
  };
  if (!Array.isArray(ws.contacts)) ws.contacts = [];
  if (!Array.isArray(ws.campaigns)) ws.campaigns = [];
  if (!Array.isArray(ws.msgLog)) ws.msgLog = [];
  if (!ws.loyaltyV1) {
    const fresh = seed();
    if (ws.contacts.length === 0) ws.contacts = fresh.contacts;
    if (ws.campaigns.length === 0) ws.campaigns = fresh.campaigns;
    if (ws.msgLog.length === 0) ws.msgLog = fresh.msgLog;
    if (!ws.orders.some((o) => o.historical)) {
      ws.orders = [...fresh.orders.filter((o) => o.historical), ...ws.orders];
    }
    ws.loyaltyV1 = true;
  }
  if (!Array.isArray(ws.banquets)) ws.banquets = [];
  ws.banquets = [];
  ws.campaigns = ws.campaigns.filter((c) => c.segment !== "banquet");
  ws.msgLog = ws.msgLog.filter((m) => !m.body.toLowerCase().includes("banquet"));
  ws.contacts.forEach((c) => {
    c.tags = c.tags.filter((t) => t.toLowerCase() !== "banquet").map((t) => t.toLowerCase() === "opted-out" ? "no offers" : t);
    if (c.source === "Banquet enquiry") c.source = "Counter";
  });
  if (!ws.mehakV2) {
    const fresh = seed();
    const have = new Set(ws.menu.map((m) => m.id));
    fresh.menu.forEach((m) => { if (!have.has(m.id)) ws.menu.push(m); });
    ws.menu.forEach((m) => { m.onlyGeneric = false; });
    const haveInv = new Set(ws.inventory.map((i) => i.id));
    fresh.inventory.forEach((i) => { if (!haveInv.has(i.id)) ws.inventory.push(i); });
    ws.tables.forEach((t) => {
      if (t.zone === "Indoor") t.zone = "Restaurant";
      if (t.zone === "AC Hall") t.zone = "AC Family Hall";
    });
    ws.mehakV2 = true;
  }
  if (!ws.dinerV1) {
    ws.settings.name = DINER.name;
    ws.settings.tagline = DINER.tagline;
    ws.settings.mode = "generic";
    // Mehak's contact details belong to that separate project — clear them.
    ws.settings.address = "";
    ws.settings.phone = "";
    ws.settings.phone2 = "";
    ws.settings.instagram = "";
    ws.settings.hours = "";
    if (ws.settings.upi.includes("mehak")) ws.settings.upi = "indoamericandiner@upi";
    ws.menu = dinerMenu();
    ws.tables.forEach((t) => {
      if (t.zone === "Restaurant" || t.zone === "Indoor") t.zone = "Booths";
      if (t.zone === "AC Family Hall" || t.zone === "AC Hall") t.zone = "Family Booths";
    });
    ws.dinerV1 = true;
  }
  if (!ws.menuV2) {
    // Real menu-board items/prices replace the earlier demo menu.
    ws.menu = dinerMenu();
    ws.menuV2 = true;
  }
  // Secure table QR tokens: generated on the staff view and saved; the
  // public view never receives them, so it must not invent its own.
  if (!ws.publicView && Array.isArray(ws.tables)) {
    ws.tables.forEach((t) => { if (!t.qrToken) t.qrToken = newQrToken(); });
  }
  if (!Array.isArray(ws.audit)) ws.audit = (ws.activity ?? []).map((a) => ({ ...a, kind: "activity" }));
  if (!Array.isArray(ws.notifications)) ws.notifications = [];
  if (Array.isArray(ws.orders)) closeStaleOrders(ws);
  return ws;
}

/* ---------------- shared UI ---------------- */

type Act = (fn: (s: Ws) => void, label?: string) => void;
type LoyaltySection = "overview" | "qr" | "crm" | "slow" | "campaigns";
interface Shared {
  ws: Ws; act: Act; toast: (m: string) => void; go: (t: Tab) => void;
  goLoyalty: (sec: LoyaltySection) => void;
  openReceipt: (orderId: string) => void; openKot: (orderId: string) => void;
  focusTable: string; setFocusTable: (id: string) => void;
  refresh: () => Promise<void>; guideOpen?: boolean;
}

const card =
  "rounded-lg border border-[var(--border)] bg-[var(--surface)] p-4 shadow-[var(--shadow-panel)]";
const btnPrimary =
  "inline-flex items-center justify-center gap-2 rounded-md border-b-2 border-[var(--brass)] bg-[var(--accent)] px-4 py-2.5 font-bold text-[var(--on-accent)] disabled:opacity-40 active:scale-[0.98]";
const btnGhost =
  "inline-flex items-center justify-center gap-2 rounded-md border border-[var(--border)] bg-[var(--surface)] px-3 py-2 font-semibold text-[var(--text)] hover:border-[var(--brass)] disabled:opacity-40 active:scale-[0.98]";
const inputCls =
  "w-full rounded-md border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-[var(--text)]";
const chip = (active: boolean) =>
  `rounded-full px-4 py-2 text-base font-semibold border active:scale-[0.97] ${
    active
      ? "bg-[var(--ink)] text-[var(--on-ink)] border-[var(--ink)] shadow-[inset_0_-2px_0_var(--brass)]"
      : "bg-[var(--surface)] text-[var(--text)] border-[var(--border)] hover:border-[var(--brass)]"
  }`;

function VegDot({ veg }: { veg: boolean }) {
  return (
    <span
      aria-label={veg ? "Vegetarian" : "Non-vegetarian"}
      className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-[4px] border-2"
      style={{ borderColor: veg ? "var(--green)" : "var(--red)" }}
    >
      <span className="h-1.5 w-1.5 rounded-full" style={{ background: veg ? "var(--green)" : "var(--red)" }} />
    </span>
  );
}

const STATUS_STYLE: Record<OrderStatus, { label: string; bg: string }> = {
  new: { label: "New", bg: "var(--st-new)" },
  preparing: { label: "Preparing", bg: "var(--st-preparing)" },
  ready: { label: "Ready", bg: "var(--st-ready)" },
  served: { label: "Served", bg: "var(--st-served)" },
  completed: { label: "Paid", bg: "var(--st-completed)" },
};
function StatusPill({ status }: { status: OrderStatus }) {
  const s = STATUS_STYLE[status];
  return (
    <span
      className="stamp"
      style={{
        color: s.bg,
        background: `color-mix(in srgb, ${s.bg} 13%, var(--surface))`,
      }}
    >
      {s.label}
    </span>
  );
}

function Stepper({ qty, onChange, label }: { qty: number; onChange: (q: number) => void; label: string }) {
  return (
    <span className="inline-flex items-center gap-1">
      <button type="button" aria-label={`Remove one ${label}`} className="flex h-11 w-11 items-center justify-center rounded-md border border-[var(--border)] bg-[var(--surface)] font-bold hover:border-[var(--brass)]" onClick={() => onChange(qty - 1)}>
        <Minus size={16} />
      </button>
      <span className="mono w-7 text-center font-bold">{qty}</span>
      <button type="button" aria-label={`Add one ${label}`} className="flex h-11 w-11 items-center justify-center rounded-md bg-[var(--accent)] font-bold text-[var(--on-accent)]" onClick={() => onChange(qty + 1)}>
        <Plus size={16} />
      </button>
    </span>
  );
}

function useCart() {
  const [lines, setLines] = useState<OrderLine[]>([]);
  const setQty = (item: MenuItem, qty: number) =>
    setLines((prev) => {
      const rest = prev.filter((l) => l.menuId !== item.id);
      if (qty <= 0) return rest;
      const existing = prev.find((l) => l.menuId === item.id);
      return [...rest, { menuId: item.id, name: item.name, price: item.price, qty, note: existing?.note }];
    });
  const qtyOf = (id: string) => lines.find((l) => l.menuId === id)?.qty ?? 0;
  return { lines, setLines, setQty, qtyOf, clear: () => setLines([]) };
}
type Cart = ReturnType<typeof useCart>;

function mergeLines(order: Order, lines: OrderLine[]) {
  for (const l of lines) {
    const ex = order.items.find((i) => i.menuId === l.menuId && !i.note);
    if (ex) ex.qty += l.qty;
    else order.items.push({ ...l });
  }
  order.updatedAt = Date.now();
  if (order.status === "ready" || order.status === "served") order.status = "new";
}

function deductInventory(ws: Ws, order: Order) {
  if (order.deducted) return;
  for (const line of order.items) {
    const item = ws.menu.find((m) => m.id === line.menuId);
    if (!item) continue;
    for (const r of item.recipe) {
      const inv = ws.inventory.find((i) => i.id === r.inv);
      if (inv) inv.stock = Math.max(0, Math.round((inv.stock - r.qty * line.qty * (line.weightKg ?? 1)) * 100) / 100);
    }
  }
  order.deducted = true;
}

function newOrder(ws: Ws, tableId: string | null, source: Source, lines: OrderLine[], customer?: string): Order {
  ws.orderSeq += 1;
  const t = ws.tables.find((x) => x.id === tableId);
  const order: Order = {
    id: uid(), code: `#${ws.orderSeq}`, tableId,
    tableName: t ? t.name : "Takeaway",
    type: tableId ? "Dine-in" : "Takeaway", source, status: "new",
    items: lines.map((l) => ({ ...l })),
    createdAt: Date.now(), updatedAt: Date.now(), discountPct: 0, customer,
  };
  ws.orders.push(order);
  if (t) t.billing = false;
  return order;
}

function MenuPicker({ ws, cart, lang = "en" }: { ws: Ws; cart: Cart; lang?: "en" | "hi" }) {
  const [cat, setCat] = useState("All");
  const [q, setQ] = useState("");
  const cats = ["All", ...CATEGORIES.filter((c) => c !== "Dessert Counter" && ws.menu.some((m) => m.cat === c && !m.byWeight))];
  const items = ws.menu.filter(
    (m) => !m.byWeight && !(ws.settings.mode === "mehak" && m.onlyGeneric)
      && (cat === "All" || m.cat === cat) && (m.name + m.hi).toLowerCase().includes(q.toLowerCase()),
  );
  return (
    <div>
      <label className="relative mb-3 block">
        <Search size={18} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--dim)]" />
        <input aria-label="Search menu" className={`${inputCls} py-3 pl-10 text-base`} placeholder={lang === "hi" ? "खाना खोजें…" : "Search paratha, pasta, mojito…"} value={q} onChange={(e) => setQ(e.target.value)} />
      </label>
      <div className="mb-3 flex flex-wrap gap-2">
        {cats.map((c) => (
          <button key={c} type="button" className={chip(cat === c)} onClick={() => setCat(c)}>{c}</button>
        ))}
      </div>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {items.map((m) => {
          const qty = cart.qtyOf(m.id);
          return (
            <div key={m.id} className={`flex items-center gap-2 rounded-lg border p-3.5 ${qty ? "border-[var(--accent)] bg-[var(--surface2)]" : "border-[var(--border)] bg-[var(--surface)]"} ${m.available ? "" : "opacity-45"}`}>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5">
                  <VegDot veg={m.veg} />
                  <span className="truncate text-[17px] font-bold">{lang === "hi" ? m.hi : dishName(ws, m.name)}</span>
                </div>
                <div className="mt-0.5 text-xs text-[var(--dim)]">
                  {m.cat} · {m.prep} min{m.available ? "" : " · Sold out"}
                </div>
                <div className="mono mt-1 text-lg font-bold text-[var(--accent)]">{money(m.price)}</div>
              </div>
              {qty === 0 ? (
                <button type="button" disabled={!m.available} title={m.available ? undefined : `${m.name} is sold out — mark it available in Setup to order it`} aria-label={m.available ? `Add ${dishName(ws, m.name)} (${m.cat})` : `${dishName(ws, m.name)} (${m.cat}) sold out, cannot add`} className="min-h-11 rounded-md border-b-2 border-[var(--brass)] bg-[var(--accent)] px-5 py-2.5 text-base font-bold text-[var(--on-accent)] disabled:opacity-40" onClick={() => cart.setQty(m, 1)}>
                  ADD
                </button>
              ) : (
                <Stepper qty={qty} label={`${m.name} (${m.cat})`} onChange={(n) => cart.setQty(m, n)} />
              )}
            </div>
          );
        })}
        {items.length === 0 && <p className="py-6 text-center text-[var(--dim)]">No items match. Try another search.</p>}
      </div>
    </div>
  );
}

function CartSummary({ lines, discountPct, gst, couponValue = 0 }: { lines: OrderLine[]; discountPct: number; gst: number; couponValue?: number }) {
  const t = totals(lines, discountPct, gst, couponValue);
  return (
    <div className="mono space-y-1 text-sm">
      <div className="flex justify-between"><span>Subtotal</span><span>{money2(t.sub)}</span></div>
      {t.disc > 0 && <div className="flex justify-between text-[var(--green)]"><span>Discount {discountPct}%</span><span>−{money2(t.disc)}</span></div>}
      {t.coupon > 0 && <div className="flex justify-between text-[var(--green)]"><span>Loyalty coupon</span><span>−{money2(t.coupon)}</span></div>}
      <div className="flex justify-between text-[var(--dim)]"><span>GST {gst}% (CGST+SGST)</span><span>{money2(t.gstAmt)}</span></div>
      <div className="flex justify-between border-t border-dashed border-[var(--border)] pt-2 text-lg font-bold">
        <span>Total</span><span>{money2(t.total)}</span>
      </div>
    </div>
  );
}

function PaymentPicker({ value, onChange }: { value: Payment; onChange: (p: Payment) => void }) {
  const opts: { p: Payment; icon: typeof Banknote }[] = [
    { p: "Cash", icon: Banknote }, { p: "UPI", icon: Smartphone }, { p: "Card", icon: CreditCard },
  ];
  return (
    <div className="grid grid-cols-3 gap-2" role="group" aria-label="Payment mode">
      {opts.map(({ p, icon: Icon }) => (
        <button key={p} type="button" aria-pressed={value === p} onClick={() => onChange(p)}
          className={`flex flex-col items-center gap-1 rounded-md border py-2.5 font-bold ${value === p ? "border-[var(--accent)] bg-[var(--surface2)] text-[var(--accent)]" : "border-[var(--border)] bg-[var(--surface)]"}`}>
          <Icon size={20} />{p}
        </button>
      ))}
    </div>
  );
}


/* ---------------- simple home dashboard ---------------- */

function HomeScreen(p: Shared) {
  const { ws } = p;
  const done = ws.orders.filter((o) => o.status === "completed" && !o.historical && paidToday(o));
  const sales = done.reduce((sum, o) => sum + orderTotals(ws, o).total, 0);
  const live = ws.orders.filter(isOpen);
  const ready = live.filter((o) => o.status === "ready");
  const freeTables = ws.tables.filter((t) => tableState(ws, t) === "free").length;
  const low = ws.inventory.filter((i) => i.stock <= i.par);
  const stats: [string, string, string, Tab][] = [
    ["Sales today", money(sales), `${done.length} paid bills`, "reports"],
    ["Live orders", String(live.length), ready.length ? `${ready.length} ready to serve` : "in kitchen / on tables", "kds"],
    ["Free tables", `${freeTables} / ${ws.tables.length}`, "ready for guests", "tables"],
    ["Low stock", String(low.length), low.length ? low.map((i) => i.name).join(", ") : "all well stocked", "inventory"],
  ];
  const actions: [string, string, Tab, typeof Receipt][] = [
    ["New order", "Table or takeaway bill", "pos", Receipt],
    ["Kitchen", "See what to cook next", "kds", ChefHat],
    ["Tables", "Free, occupied, billing", "tables", LayoutGrid],
    ["Table QR codes", "Print one QR for every table", "qr", QrCode],
  ];
  return (
    <div className="mx-auto max-w-4xl">
      <h2 className="text-2xl font-extrabold sm:text-3xl">Today at a glance</h2>
      <p className="mb-4 mt-1 text-base text-[var(--dim)]">Tap a number to open it. Everything else is under <strong>More</strong>.</p>
      <div className="mb-5 grid grid-cols-2 gap-3">
        {stats.map(([label, value, sub, dest]) => (
          <button key={label} type="button" onClick={() => p.go(dest)}
            className="rounded-lg border border-[var(--border)] bg-[var(--surface)] p-4 text-left shadow-[var(--shadow-panel)] active:scale-[0.98]">
            <span className="block text-sm font-bold text-[var(--dim)]">{label}</span>
            <span className="display block text-3xl font-extrabold text-[var(--accent)] sm:text-4xl">{value}</span>
            <span className="block text-sm text-[var(--dim)]">{sub}</span>
          </button>
        ))}
      </div>
      <h3 className="mb-2 text-lg font-extrabold">Quick actions</h3>
      <div className="mb-5 grid grid-cols-1 gap-2 min-[480px]:grid-cols-2">
        {actions.map(([label, sub, dest, Icon], i) => (
          <button key={label} type="button" onClick={() => p.go(dest)}
            className={`flex min-h-16 items-center gap-3 rounded-lg px-4 py-3 text-left active:scale-[0.98] ${i === 0 ? "border-b-2 border-[var(--brass)] bg-[var(--accent)] text-[var(--on-accent)]" : "border border-[var(--border)] bg-[var(--surface)]"}`}>
            <Icon size={26} className="shrink-0" />
            <span className="min-w-0 flex-1">
              <span className="block text-lg font-extrabold leading-tight">{label}</span>
              <span className={`block text-sm ${i === 0 ? "opacity-85" : "text-[var(--dim)]"}`}>{sub}</span>
            </span>
            <ChevronRight size={20} className="shrink-0" />
          </button>
        ))}
      </div>
      {(ready.length > 0 || low.length > 0) && (
        <section className={`${card} mb-5`} aria-label="Needs attention">
          <h3 className="mb-2 text-lg font-extrabold">Needs attention</h3>
          <ul className="divide-y divide-[var(--border)]">
            {ready.map((o) => (
              <li key={o.id}><button type="button" className="flex w-full items-center gap-2 py-2.5 text-left text-base" onClick={() => p.go("kds")}>
                <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: "var(--green)" }} />
                <span className="flex-1"><strong>{o.tableName}</strong> order {o.code} is ready to serve</span><ChevronRight size={18} />
              </button></li>
            ))}
            {low.length > 0 && (
              <li><button type="button" className="flex w-full items-center gap-2 py-2.5 text-left text-base" onClick={() => p.go("inventory")}>
                <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: "var(--red)" }} />
                <span className="flex-1">Low stock: <strong>{low.map((i) => i.name).join(", ")}</strong></span><ChevronRight size={18} />
              </button></li>
            )}
          </ul>
        </section>
      )}
      <section aria-label="Recent activity">
        <h3 className="mb-2 text-lg font-extrabold">Recent activity</h3>
        <ul className="space-y-1.5">
          {ws.activity.slice(0, 4).map((a) => (
            <li key={a.id} className="rounded-md border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-base">
              {a.label} <span className="text-sm text-[var(--dim)]">· {timeFmt(a.at)}</span>
            </li>
          ))}
        </ul>
      </section>
      <section aria-label="History" className="mt-5">
        <h3 className="mb-2 text-lg font-extrabold">History</h3>
        <p className="mb-2 text-sm text-[var(--dim)]">Every order, payment, QR event and setup change, newest first (keeps the last 200).</p>
        {(ws.audit ?? []).length === 0 ? (
          <p className="text-sm text-[var(--dim)]">Nothing yet — actions you take will be recorded here.</p>
        ) : (
          <ul className="space-y-1.5">
            {(ws.audit ?? []).slice(0, 12).map((a) => (
              <li key={a.id} className="flex flex-wrap items-baseline gap-x-2 rounded-md border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm">
                <span className="stamp text-[var(--dim)]">{a.kind}</span>
                <span className="min-w-0 flex-1">{a.label}</span>
                <span className="text-[var(--dim)]">{timeFmt(a.at)}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

/* ---------------- POS billing ---------------- */

function PosScreen(p: Shared) {
  const { ws } = p;
  const [tableId, setTableId] = useState<string | null>(p.focusTable === "takeaway" ? null : p.focusTable || "T1");
  const [discount, setDiscount] = useState(0);
  const [payment, setPayment] = useState<Payment>("UPI");
  const [couponInput, setCouponInput] = useState("");
  const [couponMsg, setCouponMsg] = useState("");
  const [applied, setApplied] = useState<{ code: string; contactId: string; value: number; offer: string; name: string } | null>(null);
  const cart = useCart();
  useEffect(() => { if (p.focusTable === "takeaway") setTableId(null); else if (p.focusTable) setTableId(p.focusTable); }, [p.focusTable]);

  const existing = openOrderFor(ws, tableId);
  const billLines = existing ? [...existing.items, ...cart.lines] : cart.lines;
  const canAct = cart.lines.length > 0 || !!existing;
  const couponValue = applied?.value ?? existing?.couponValue ?? 0;

  const applyCoupon = () => {
    const code = couponInput.trim().toUpperCase();
    if (!code) { setCouponMsg("Type the guest's coupon code first."); return; }
    const contact = ws.contacts.find((c) => c.couponCode.toUpperCase() === code);
    if (!contact) { setCouponMsg(`No guest found with code ${code}. Check the code or sign them up in Loyalty → QR Rewards.`); return; }
    if (contact.couponStatus !== "active") { setCouponMsg(`Coupon ${code} is already ${contact.couponStatus} — it can't be used again.`); return; }
    setApplied({ code: contact.couponCode, contactId: contact.id, value: contact.couponValue, offer: contact.couponOffer, name: contact.name });
    setCouponMsg("");
    p.toast(`Coupon applied · ${contact.name.replace("Demo guest — ", "")} · ${money(contact.couponValue)} off`);
  };

  const sendKot = () => {
    if (!cart.lines.length) return;
    let orderId = "";
    p.act((s) => {
      const ex = openOrderFor(s, tableId);
      if (ex) { mergeLines(ex, cart.lines); orderId = ex.id; }
      else orderId = newOrder(s, tableId, "POS", cart.lines).id;
      const tb = s.tables.find((x) => x.id === tableId);
      if (tb) tb.billing = false;
    }, `KOT sent to kitchen · ${tableId ?? "Takeaway"}`);
    cart.clear();
    if (orderId) p.openKot(orderId);
  };

  const generateBill = () => {
    if (!canAct) return;
    let orderId = existing?.id ?? "";
    p.act((s) => {
      const ex = openOrderFor(s, tableId);
      if (ex) {
        if (cart.lines.length) mergeLines(ex, cart.lines);
        ex.discountPct = discount; orderId = ex.id;
        if (applied) { ex.couponCode = applied.code; ex.couponValue = applied.value; }
      } else {
        const o = newOrder(s, tableId, "POS", cart.lines);
        o.discountPct = discount; orderId = o.id;
        if (applied) { o.couponCode = applied.code; o.couponValue = applied.value; }
      }
      const t = s.tables.find((x) => x.id === tableId);
      if (t) t.billing = true;
    }, `Bill generated · ${tableId ?? "Takeaway"}`);
    cart.clear();
    if (orderId) p.openReceipt(orderId);
  };

  const payNow = () => {
    if (!canAct) return;
    let orderId = existing?.id ?? "";
    p.act((s) => {
      const ex = openOrderFor(s, tableId);
      const o = ex ?? newOrder(s, tableId, "POS", cart.lines);
      if (ex && cart.lines.length) mergeLines(ex, cart.lines);
      o.discountPct = discount;
      if (applied) { o.couponCode = applied.code; o.couponValue = applied.value; }
      o.payment = payment;
      o.status = "completed";
      o.paidAt = Date.now();
      o.updatedAt = Date.now();
      deductInventory(s, o);
      if (applied) {
        const contact = s.contacts.find((c) => c.id === applied.contactId);
        if (contact && contact.couponStatus === "active") {
          contact.couponStatus = "redeemed";
          contact.visits += 1;
          contact.spend += Math.round(totals(o.items, o.discountPct, s.settings.gst, o.couponValue ?? 0).total);
          contact.lastVisit = Date.now();
        }
      }
      const t = s.tables.find((x) => x.id === tableId);
      if (t) t.billing = false;
      orderId = o.id;
    }, `Paid by ${payment} · ${tableId ?? "Takeaway"} table freed${applied ? ` · coupon ${applied.code} redeemed` : ""}`);
    cart.clear(); setDiscount(0); setApplied(null); setCouponInput("");
    if (orderId) p.openReceipt(orderId);
  };

  const billTotal = totals(billLines, discount, ws.settings.gst, couponValue).total;
  const itemCount = billLines.reduce((sum, l) => sum + l.qty, 0);
  return (
    <>
    <div className="grid gap-4 lg:grid-cols-[1fr_380px]">
      <div>
        <h2 className="mb-2 text-xl font-extrabold">1 · Choose table</h2>
        <div className="mb-2 grid grid-cols-4 gap-2 sm:grid-cols-7">
          {ws.tables.map((t) => {
            const st = tableState(ws, t);
            return (
              <button key={t.id} type="button" aria-pressed={tableId === t.id}
                onClick={() => { setTableId(t.id); p.setFocusTable(t.id); }}
                className={`relative min-h-12 rounded-md border px-2 py-2.5 text-base font-bold ${tableId === t.id ? "border-[var(--accent)] bg-[var(--surface2)]" : "border-[var(--border)] bg-[var(--surface)]"}`}>
                {t.name}
                <span className="absolute right-0.5 top-0.5 h-2.5 w-2.5 rounded-full border border-[var(--bg)]"
                  style={{ background: st === "free" ? "var(--green)" : st === "billing" ? "var(--amber)" : "var(--red)" }} />
              </button>
            );
          })}
          <button type="button" aria-pressed={tableId === null} onClick={() => setTableId(null)}
            className={`col-span-2 min-h-12 rounded-md border px-3 py-2.5 text-base font-bold sm:col-span-1 ${tableId === null ? "border-[var(--accent)] bg-[var(--surface2)]" : "border-[var(--border)] bg-[var(--surface)]"}`}>
            Takeaway
          </button>
        </div>
        <p className="mb-4 text-sm text-[var(--dim)]">
          <span className="mr-3"><span className="mr-1 inline-block h-2.5 w-2.5 rounded-full" style={{ background: "var(--green)" }} />Free</span>
          <span className="mr-3"><span className="mr-1 inline-block h-2.5 w-2.5 rounded-full" style={{ background: "var(--red)" }} />Occupied</span>
          <span><span className="mr-1 inline-block h-2.5 w-2.5 rounded-full" style={{ background: "var(--amber)" }} />Billing</span>
        </p>
        <h2 className="mb-2 text-xl font-extrabold">2 · Add dishes</h2>
        <MenuPicker ws={ws} cart={cart} />
      </div>

      <aside id="pos-bill" className={`${card} h-fit scroll-mt-24 lg:sticky lg:top-24`} aria-label="Current bill">
        <div className="mb-1 flex items-center justify-between">
          <h2 className="text-xl font-extrabold">3 · {tableId ? `Table ${tableId}` : "Takeaway"} bill</h2>
          {existing && <StatusPill status={existing.status} />}
        </div>
        <p className="mb-3 text-sm text-[var(--dim)]">
          {existing
            ? `Order ${existing.code} via ${existing.source} · ${timeFmt(existing.createdAt)}${cart.lines.length ? " · new items below will be added" : ""}`
            : "New order — add items from the menu."}
        </p>
        {billLines.length === 0 ? (
          <p className="py-8 text-center text-[var(--dim)]">Bill is empty.<br />Tap ADD on any dish to start.</p>
        ) : (
          <>
            <ul className="mb-3 divide-y divide-[var(--border)]">
              {existing?.items.map((l) => (
                <li key={l.menuId} className="flex justify-between py-2 text-sm">
                  <span>{l.qty} × {dishName(ws, l.name)}</span><span className="mono font-semibold">{money(l.price * l.qty)}</span>
                </li>
              ))}
              {cart.lines.map((l) => {
                const item = ws.menu.find((m) => m.id === l.menuId);
                return (
                  <li key={l.menuId} className="flex items-center justify-between gap-2 py-2 text-sm">
                    <span className="min-w-0 flex-1 truncate font-semibold text-[var(--accent)]">{dishName(ws, l.name)}</span>
                    {item && <Stepper qty={l.qty} label={l.name} onChange={(n) => cart.setQty(item, n)} />}
                    <span className="mono w-16 text-right font-semibold">{money(l.price * l.qty)}</span>
                  </li>
                );
              })}
            </ul>
            <details className="mb-3 rounded-md border border-[var(--border)] p-3">
              <summary className="cursor-pointer text-base font-bold">Discount / coupon <span className="font-normal text-[var(--dim)]">(optional)</span></summary>
              <div className="mt-3">
              <span className="mb-1 block text-sm font-bold">Discount</span>
              <div className="flex flex-wrap items-center gap-2">
                {[0, 5, 10, 15].map((d) => (
                  <button key={d} type="button" className={chip(discount === d)} onClick={() => setDiscount(d)}>{d}%</button>
                ))}
                <label className="flex items-center gap-1 text-sm">
                  <input aria-label="Custom discount percent" type="number" min={0} max={50} className="w-20 rounded-md border border-[var(--border)] bg-[var(--surface)] px-2 py-1.5"
                    value={discount} onChange={(e) => setDiscount(Math.min(50, Math.max(0, Number(e.target.value) || 0)))} />%
                </label>
              </div>
            </div>
            <div className="mt-3 rounded-md border border-dashed border-[var(--accent)] bg-[var(--surface2)] p-3">
              <span className="mb-1 flex items-center gap-1.5 text-sm font-extrabold"><Ticket size={16} className="text-[var(--accent)]" /> Loyalty coupon</span>
              {applied || existing?.couponCode ? (
                <p className="text-sm font-semibold text-[var(--green)]">
                  {applied ? `${applied.code} · ${applied.offer} · ${money(applied.value)} off for ${applied.name.replace("Demo guest — ", "")}` : `${existing?.couponCode} · ${money(existing?.couponValue ?? 0)} off`}
                  {applied && (
                    <button type="button" className="ml-2 font-bold text-[var(--red)] underline" onClick={() => setApplied(null)}>Remove</button>
                  )}
                </p>
              ) : (
                <>
                  <div className="flex gap-2">
                    <input aria-label="Loyalty coupon code" className={`${inputCls} uppercase`} placeholder="e.g. WELCOME-ABC12"
                      value={couponInput} onChange={(e) => setCouponInput(e.target.value)}
                      onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); applyCoupon(); } }} />
                    <button type="button" className={`${btnPrimary} shrink-0`} onClick={applyCoupon}>Apply coupon</button>
                  </div>
                  <p className="mt-1 text-xs text-[var(--dim)]">Guest shows the code from their WhatsApp/SMS. Try a demo code from Loyalty → Guest list.</p>
                </>
              )}
              {couponMsg && <p className="mt-1 text-sm font-bold text-[var(--red)]" role="alert">{couponMsg}</p>}
            </div>
            </details>
            <CartSummary lines={billLines} discountPct={discount} gst={ws.settings.gst} couponValue={couponValue} />
            <div className="mt-4 space-y-2">
              <button type="button" className={`${btnPrimary} w-full`} disabled={!cart.lines.length} title={cart.lines.length ? undefined : "Add at least one new item first — items already on the bill are in the kitchen"} onClick={sendKot}>
                <ChefHat size={18} /> Send KOT to kitchen
              </button>
              {!cart.lines.length && existing && <p className="text-center text-sm text-[var(--dim)]">No new items to send — add a dish to send another KOT.</p>}
              <button type="button" className={`${btnGhost} w-full`} disabled={!canAct} title={canAct ? undefined : "Add an item first — the bill is empty"} onClick={generateBill}>
                <FileText size={18} /> Generate bill
              </button>
              <PaymentPicker value={payment} onChange={setPayment} />
              {payment === "UPI" && <p className="text-center text-sm text-[var(--dim)]">{identity(ws).upi ? <>Guest pays to <span className="mono font-bold text-[var(--text)]">{identity(ws).upi}</span> (demo)</> : "Guest pays by UPI (demo)"}</p>}
              <button type="button" className="w-full rounded-md bg-[var(--green)] px-4 py-3 font-extrabold text-white disabled:opacity-40 active:scale-[0.98]" disabled={!canAct} title={canAct ? undefined : "Add an item first — there is nothing to collect"} onClick={payNow}>
                Collect {money(totals(billLines, discount, ws.settings.gst, couponValue).total)} · {payment}
              </button>
              {cart.lines.length > 0 && (
                <button type="button" className="w-full py-1 text-sm font-semibold text-[var(--red)]" onClick={cart.clear}>Clear new items</button>
              )}
            </div>
          </>
        )}
      </aside>
    </div>
    {canAct && (
      <div className={`fixed inset-x-3 z-20 flex items-center gap-2 rounded-lg bg-[var(--ink)] p-2.5 text-[var(--on-ink)] shadow-2xl lg:hidden ${p.guideOpen ? "bottom-60" : "bottom-safe-offset-3"}`}>
        <span className="min-w-0 flex-1 px-1">
          <span className="block text-sm opacity-80">{tableId ? `Table ${tableId}` : "Takeaway"} · {itemCount} item{itemCount === 1 ? "" : "s"}</span>
          <span className="mono block text-xl font-extrabold leading-tight">{money(billTotal)}</span>
        </span>
        <button type="button" className="min-h-12 rounded-md border border-white/30 px-4 font-bold"
          onClick={() => document.getElementById("pos-bill")?.scrollIntoView({ behavior: "smooth", block: "start" })}>
          View bill
        </button>
        {cart.lines.length > 0 && (
          <button type="button" className="min-h-12 rounded-md bg-[var(--brass-bright)] px-4 font-extrabold text-[var(--ink)]" onClick={sendKot}>
            Send to kitchen
          </button>
        )}
      </div>
    )}
    </>
  );
}

/* ---------------- QR table ordering (guest phone) ---------------- */

const QR_STR = {
  en: {
    scan: "You scanned the table QR — no app download needed.",
    table: "Your table", name: "Your name (optional)", place: "Place order",
    track: "Your order", call: "Call waiter", bill: "Ask for bill",
    empty: "Add something tasty to begin.", total: "Total incl. GST",
    steps: ["Order received", "Kitchen is preparing", "Ready — coming to your table", "Served. Enjoy!"],
    payNote: "Pay at the counter or by UPI when your bill arrives.",
  },
  hi: {
    scan: "आपने टेबल QR स्कैन किया — कोई ऐप डाउनलोड नहीं चाहिए।",
    table: "आपकी टेबल", name: "आपका नाम (वैकल्पिक)", place: "ऑर्डर करें",
    track: "आपका ऑर्डर", call: "वेटर बुलाएँ", bill: "बिल माँगें",
    empty: "शुरू करने के लिए कुछ स्वादिष्ट जोड़ें।", total: "GST सहित कुल",
    steps: ["ऑर्डर मिल गया", "रसोई में बन रहा है", "तैयार — आपकी टेबल पर आ रहा है", "परोस दिया गया। आनंद लें!"],
    payNote: "बिल आने पर काउंटर पर या UPI से भुगतान करें।",
  },
} as const;

/* ---- printable table QR codes ----
   Each table gets its own QR encoding "<public ordering link>?table=<id>".
   Scanning it opens this same POS in guest mode, locked to that table;
   the order is placed on the server so it lands in Kitchen/POS with the
   table number. The public link is pasted once by the owner (the shared
   or hosted link of this POS) — it is never guessed from the address bar. */
function tableQrUrl(base: string, tableId: string, token?: string): string | null {
  const raw = base.trim();
  if (!raw) return null;
  try {
    const url = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
    url.searchParams.set("table", tableId);
    if (token) url.searchParams.set("k", token);
    url.hash = "";
    return url.toString();
  } catch {
    return null;
  }
}
const escHtml = (v: string) =>
  v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function downloadBlob(filename: string, blob: Blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = filename; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

function QrCodesScreen(p: Shared & { testScan: (tableId: string) => void }) {
  const { ws } = p;
  const [base, setBase] = useState(ws.settings.orderBaseUrl);
  const [qrImgs, setQrImgs] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const baseValid = base.trim() === "" ? null : tableQrUrl(base, "T1") !== null;
  const idn = identity(ws);

  useEffect(() => { setBase(ws.settings.orderBaseUrl); }, [ws.settings.orderBaseUrl]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const out: Record<string, string> = {};
      for (const t of ws.tables) {
        const url = t.qrToken ? tableQrUrl(ws.settings.orderBaseUrl, t.id, t.qrToken) : null;
        if (!url) continue;
        try {
          out[t.id] = await QRCode.toDataURL(url, { width: 640, margin: 2, errorCorrectionLevel: "M" });
        } catch { /* leave blank; card shows the link instead */ }
      }
      if (!cancelled) setQrImgs(out);
    })();
    return () => { cancelled = true; };
  }, [ws.settings.orderBaseUrl, ws.tables]);

  const saveBase = () => {
    const value = base.trim();
    if (value && !tableQrUrl(value, "T1")) { p.toast("That link doesn't look right — paste the full public link."); return; }
    p.act((s) => { s.settings.orderBaseUrl = value; },
      value ? "Ordering link saved — every table QR updated" : "Ordering link cleared");
  };

  const downloadSheet = async () => {
    if (!tableQrUrl(ws.settings.orderBaseUrl, "T1")) {
      p.toast("Paste your public ordering link first, then download the print sheet.");
      return;
    }
    if (ws.tables.some((t) => !t.qrToken)) {
      p.toast("Open this POS with staff access first so QR codes can be created.");
      return;
    }
    setBusy(true);
    try {
      const cards: string[] = [];
      for (const t of ws.tables) {
        const url = (t.qrToken ? tableQrUrl(ws.settings.orderBaseUrl, t.id, t.qrToken) : null) ?? "";
        const img = qrImgs[t.id] ?? await QRCode.toDataURL(url, { width: 800, margin: 2, errorCorrectionLevel: "M" });
        cards.push(`<section class="card">
          <div class="stripes"></div>
          <div class="rest">${escHtml(idn.name)}</div>
          <div class="scan">★ Scan to order ★</div>
          <img src="${img}" alt="QR code for table ${escHtml(t.name)}" />
          <div class="table">Table ${escHtml(t.name)}</div>
          <div class="zone">${escHtml(t.zone)} · ${t.seats} seats</div>
          <div class="hint">No app needed · order goes straight to our kitchen</div>
          ${idn.phone ? `<div class="hint">${escHtml(idn.phone)}</div>` : ""}
          <div class="checker"></div>
        </section>`);
      }
      const html = `<!doctype html><html lang="en"><head><meta charset="utf-8">
<title>Table QR codes — ${escHtml(idn.name)}</title>
<style>
  body{font-family:Rockwell,Georgia,serif;margin:0;padding:12mm;color:#16233f;background:#fdf3e3}
  h1{font-size:18px;text-align:center;margin:0 0 4px}
  p.note{text-align:center;font-family:system-ui,sans-serif;font-size:12px;color:#555;margin:0 0 10mm}
  .grid{display:grid;grid-template-columns:1fr 1fr;gap:8mm}
  .card{border:3px solid #c8102e;outline:2px dashed #14264a;outline-offset:-9px;border-radius:6mm;padding:7mm 4mm;text-align:center;break-inside:avoid;background:#fff}
  .rest{font-size:15px;font-weight:700}
  .scan{font-family:system-ui,sans-serif;font-size:12px;font-weight:800;letter-spacing:.2em;text-transform:uppercase;color:#c8102e;margin:2mm 0 3mm}
  .card img{width:52mm;height:52mm}
  .table{font-size:30px;font-weight:800;margin-top:3mm;color:#14264a}
  .checker{height:5mm;margin-top:4mm;border-top:2px solid #16233f;border-bottom:2px solid #16233f;background:repeating-conic-gradient(#16233f 0% 25%,#fff 0% 50%) 0 0/10mm 10mm}
  .stripes{height:4mm;background:repeating-linear-gradient(90deg,#c8102e 0 8mm,#fff 8mm 16mm)}
  .zone{font-family:system-ui,sans-serif;font-size:13px;color:#444}
  .hint{font-family:system-ui,sans-serif;font-size:11px;color:#666;margin-top:2mm}
  @media print{body{padding:8mm}.note{display:none}}
</style></head><body>
<h1>${escHtml(idn.name)} — table QR codes</h1>
<p class="note">Print this page, cut along the dashed lines, and place one card on each matching table. Test-scan one card before placing them all.</p>
<div class="grid">${cards.join("\n")}</div>
</body></html>`;
      downloadBlob("table-qr-codes.html", new Blob([html], { type: "text/html" }));
      p.toast("Print sheet downloaded — open it and print");
    } catch {
      p.toast("Couldn't build the print sheet. Try again.");
    } finally {
      setBusy(false);
    }
  };

  const downloadPng = (t: TableT) => {
    const img = qrImgs[t.id];
    if (!img) { p.toast("Paste your public ordering link first."); return; }
    const a = document.createElement("a");
    a.href = img; a.download = `table-${t.name}-qr.png`; a.click();
  };

  return (
    <div className="mx-auto max-w-5xl">
      <h2 className="text-2xl font-extrabold sm:text-3xl">Table QR codes</h2>
      <p className="mb-4 mt-1 text-base text-[var(--dim)]">
        One QR for every table. Guest scans it, the menu opens locked to that table,
        and the order goes straight to Kitchen &amp; POS with the table number.
        Menu shows the diner menu-board items and prices — edit them in Setup.
      </p>

      <figure className="mb-4 overflow-hidden rounded-lg border-2 border-[var(--ink)]">
        <img src={dinerBooths} alt="Red and white diner booths, brick wall and checker floor at the restaurant"
          className="h-36 w-full object-cover object-[50%_62%] sm:h-44" />
        <figcaption className="checker-strip" aria-hidden="true" />
      </figure>

      <ol className="mb-4 grid gap-2 sm:grid-cols-3">
        {[
          ["1 · Paste your link", "The public link of this POS — share it or host it, then paste it below. Guests only see the menu and their table; staff data stays staff-only."],
          ["2 · Print the sheet", "Download the print sheet, print it, cut out one card per table."],
          ["3 · Place & test", "Put each card on its matching table and test-scan one before service."],
        ].map(([title, body]) => (
          <li key={title} className={card}>
            <strong className="block">{title}</strong>
            <span className="text-sm text-[var(--dim)]">{body}</span>
          </li>
        ))}
      </ol>

      <section className={`${card} mb-5`} aria-label="Public ordering link">
        <label className="block text-sm font-bold" htmlFor="qr-base-url">Public ordering link</label>
        <div className="mt-1 flex flex-col gap-2 sm:flex-row">
          <input id="qr-base-url" aria-label="Public ordering link" className={`${inputCls} flex-1`}
            placeholder="Paste the public link of this POS…"
            value={base} onChange={(e) => setBase(e.target.value)} inputMode="url" />
          <button type="button" className={btnPrimary} onClick={saveBase}>Save link</button>
          <button type="button" className={btnGhost} onClick={downloadSheet} disabled={busy} title={busy ? "Building the print sheet — please wait" : undefined}>
            <Printer size={16} /> {busy ? "Building…" : "Download print sheet"}
          </button>
        </div>
        {baseValid === false && (
          <p className="mt-2 text-sm font-bold text-[var(--red)]" role="alert">
            That doesn&apos;t look like a link. Paste the full link, e.g. https://…
          </p>
        )}
        {!ws.settings.orderBaseUrl && (
          <p className="mt-2 text-sm text-[var(--dim)]">
            No link saved yet, so the QR cards below are waiting. <strong>Test scan</strong> still works —
            it shows exactly what a guest sees and places a real order into Kitchen.
          </p>
        )}
        {ws.tables.some((t) => !t.qrToken) && (
          <p className="mt-2 text-sm font-semibold text-[var(--red)]" role="status">
            QR codes are created on the staff view. Open this POS with staff access, then print —
            each card carries its own private code, so nobody can order for a table they are not sitting at.
          </p>
        )}
        <div className="mt-3">
          <button type="button" className={btnGhost} onClick={async () => {
            try {
              await api.rotateTableQrTokens({ force: true });
              await p.refresh();
              p.toast("New QR codes generated — reprint every table card, old prints no longer work");
            } catch (e) {
              p.toast(e instanceof Error ? e.message : "Couldn't regenerate QR codes.");
            }
          }}>
            <QrCode size={16} /> Regenerate QR codes (old prints stop working)
          </button>
        </div>
        {ws.settings.orderBaseUrl && (
          <p className="mono mt-2 break-all text-sm text-[var(--dim)]">
            Example — Table {ws.tables[0]?.name}: {tableQrUrl(ws.settings.orderBaseUrl, ws.tables[0]?.id ?? "T1", ws.tables[0]?.qrToken)}
          </p>
        )}
      </section>

      <div className="grid grid-cols-1 gap-3 min-[520px]:grid-cols-2 lg:grid-cols-3">
        {ws.tables.map((t) => {
          const url = t.qrToken ? tableQrUrl(ws.settings.orderBaseUrl, t.id, t.qrToken) : null;
          const img = qrImgs[t.id];
          const st = tableState(ws, t);
          return (
            <article key={t.id} className="qr-card rounded-lg p-5 text-center">
              <div className="display text-base font-extrabold text-[#14264a]">{idn.name}</div>
              <div className="mb-2 text-xs font-extrabold uppercase tracking-[0.2em] text-[#c8102e]">★ Scan to order ★</div>
              {img ? (
                <img src={img} alt={`QR code for table ${t.name}`} className="mx-auto h-44 w-44" />
              ) : (
                <div className="mx-auto flex h-44 w-44 items-center justify-center rounded-md border border-[var(--border)] bg-white p-3 text-sm font-semibold text-[var(--paper-dim)]">
                  <span><QrCode size={36} className="mx-auto mb-1" />{t.qrToken ? "Paste your link above to generate this QR" : "Open with staff access to create this QR"}</span>
                </div>
              )}
              <div className="display mt-2 text-3xl font-extrabold text-[#14264a]">Table {t.name}</div>
              <div className="text-sm text-[var(--paper-dim)]">
                {t.zone} · {t.seats} seats · {st === "free" ? "Free now" : st === "billing" ? "Billing" : "Occupied"}
              </div>
              {url && <div className="mono mt-1 break-all text-[11px] text-[var(--paper-dim)]">{url}</div>}
              <div className="mt-3 grid grid-cols-2 gap-2">
                <button type="button" className={btnPrimary} disabled={!t.qrToken} title={t.qrToken ? undefined : "Open this POS with staff access first so the QR can be created"} onClick={() => p.testScan(t.id)}
                  aria-label={`Test scan table ${t.name}`}>
                  <Smartphone size={16} /> Test scan
                </button>
                <button type="button" className={btnGhost} onClick={() => downloadPng(t)}
                  aria-label={`Download QR image for table ${t.name}`}>
                  <Download size={16} /> QR image
                </button>
              </div>
            </article>
          );
        })}
      </div>
      <p className="mt-4 text-sm text-[var(--dim)]">
        Added a new table in Setup? Its QR card appears here automatically — reprint just that card with <strong>QR image</strong>.
      </p>
    </div>
  );
}

function QrScreen(p: Shared & { lockedTableId?: string; guestToken?: string; onExitGuest?: () => void; onViewKitchen?: () => void }) {
  const { ws } = p;
  const [lang, setLang] = useState<"en" | "hi">("en");
  const [pickedTableId, setPickedTableId] = useState(ws.tables.some((t) => t.id === p.focusTable) ? p.focusTable : "T4");
  const locked = Boolean(p.lockedTableId);
  const tableId = p.lockedTableId ?? pickedTableId;
  const tableObj = ws.tables.find((tb) => tb.id === tableId);
  const [name, setName] = useState("");
  const [placing, setPlacing] = useState(false);
  const [browserOnline, setBrowserOnline] = useState(() => typeof navigator === "undefined" || navigator.onLine);
  const placeKey = useRef<string | null>(null); // same key on retry = no duplicate order
  const [myOrderId, setMyOrderId] = useState<string | null>(null);
  useEffect(() => {
    const on = () => setBrowserOnline(true);
    const off = () => setBrowserOnline(false);
    window.addEventListener("online", on);
    window.addEventListener("offline", off);
    return () => { window.removeEventListener("online", on); window.removeEventListener("offline", off); };
  }, []);
  const cart = useCart();
  const t = QR_STR[lang];
  const myOrder = ws.orders.find((o) => o.id === myOrderId) ?? tableOrder(ws, tableId);
  const stepIdx = myOrder ? { new: 0, preparing: 1, ready: 2, served: 3, completed: 3 }[myOrder.status] : -1;

  const place = async () => {
    if (!cart.lines.length || placing || !browserOnline) return;
    setPlacing(true);
    if (!placeKey.current) placeKey.current = `${tableId}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    try {
      const res = await api.placeQrOrder({
        tableId, token: p.guestToken ?? tableObj?.qrToken,
        customer: name.trim() || undefined,
        idempotencyKey: placeKey.current,
        lines: cart.lines.map((l) => ({ menuId: l.menuId, qty: l.qty })),
      });
      placeKey.current = null;
      setMyOrderId(res.orderId);
      cart.clear();
      await p.refresh();
      p.toast(`Order ${res.code} sent to kitchen · Table ${res.tableName}`);
    } catch (e) {
      p.toast(e instanceof Error ? e.message : "Couldn't place the order. Please call a waiter.");
    } finally {
      setPlacing(false);
    }
  };
  const signal = async (kind: "waiter" | "bill") => {
    try {
      const res = await api.guestSignal({ tableId, token: p.guestToken ?? tableObj?.qrToken, kind });
      await p.refresh();
      p.toast(kind === "bill" ? `Bill requested at Table ${res.tableName}` : `Waiter called to Table ${res.tableName}`);
    } catch (e) {
      p.toast(e instanceof Error ? e.message : "Couldn't send that. Please wave to a waiter.");
    }
  };

  return (
    <div className="mx-auto max-w-md">
      {!locked && (
        <p className="mb-3 text-center text-sm text-[var(--dim)]">
          Guest preview — after scanning, the table is locked and cannot be changed.
        </p>
      )}
      {p.onExitGuest && (
        <div className="mb-3 flex flex-wrap gap-2">
          <button type="button" className={btnGhost} onClick={p.onExitGuest}>← Back to table QR codes</button>
          {myOrder && p.onViewKitchen && (
            <button type="button" className={btnPrimary} onClick={p.onViewKitchen}>
              <ChefHat size={16} /> See order {myOrder.code} in Kitchen
            </button>
          )}
        </div>
      )}
      <div className="rounded-[2rem] border-4 border-[var(--ink)] bg-[var(--bg)] p-4 shadow-xl">
        <img src={dinerBooths} alt="Red and white diner booths at the restaurant"
          className="mb-3 h-24 w-full rounded-xl border-2 border-[var(--ink)] object-cover object-[50%_62%]" />
        <div className="mb-3 flex items-start justify-between gap-2">
          <div>
            <div className="text-xl font-extrabold">{identity(ws).name}</div>
            <div className="text-xs text-[var(--dim)]">{t.scan}</div>
            {identity(ws).address && (
              <div className="mt-1 text-xs text-[var(--dim)]">{identity(ws).address}<br />{identity(ws).hours} · {identity(ws).phone}</div>
            )}
          </div>
          <div className="flex shrink-0 overflow-hidden rounded-full border border-[var(--border)]" role="group" aria-label="Menu language">
            {(["en", "hi"] as const).map((l) => (
              <button key={l} type="button" aria-pressed={lang === l} onClick={() => setLang(l)}
                className={`px-3 py-1.5 text-sm font-bold ${lang === l ? "bg-[var(--accent)] text-[var(--on-accent)]" : "bg-[var(--surface)]"}`}>
                {l === "en" ? "EN" : "हिंदी"}
              </button>
            ))}
          </div>
        </div>

        {locked ? (
          <div className="mb-3 flex items-center gap-3 rounded-lg bg-[var(--ink)] px-4 py-3 text-[var(--on-ink)]" role="status">
            <Lock size={20} className="shrink-0 text-[var(--brass-bright)]" />
            <span className="min-w-0">
              <span className="block text-lg font-extrabold leading-tight">{t.table} {tableObj?.name ?? tableId}</span>
              <span className="block text-sm text-[var(--on-ink-dim)]">
                {tableObj ? `${tableObj.zone} · ` : ""}{lang === "hi" ? "आपका ऑर्डर इसी टेबल पर आएगा" : "Your order will come to this table"}
              </span>
            </span>
          </div>
        ) : (
          <>
            <label className="mb-1 block text-sm font-bold" htmlFor="qr-table">{t.table}</label>
            <select id="qr-table" className={`${inputCls} mb-3`} value={tableId}
              onChange={(e) => { setPickedTableId(e.target.value); p.setFocusTable(e.target.value); setMyOrderId(null); }}>
              {ws.tables.map((tb) => <option key={tb.id} value={tb.id}>{tb.name} · {tb.zone} · {tb.seats} seats</option>)}
            </select>
          </>
        )}

        {!locked && (
        <button type="button" onClick={() => p.goLoyalty("qr")}
          className="mb-4 flex w-full items-center gap-3 rounded-lg bg-[var(--ink)] p-3 text-left text-[var(--on-ink)] active:scale-[0.99]">
          <Gift size={26} className="shrink-0 text-[var(--brass-bright)]" />
          <span className="min-w-0 flex-1">
            <span className="block font-extrabold">{lang === "hi" ? "Rewards जॉइन करें — मुफ़्त स्टार्टर पाएँ" : "Join Rewards — claim your welcome offer"}</span>
            <span className="block text-sm text-[var(--on-ink-dim)]">{ws.settings.welcomeOffer} · {money(ws.settings.welcomeValue)} value · 20 seconds, no app</span>
          </span>
          <ChevronRight size={18} className="shrink-0" />
        </button>
        )}

        {myOrder && (
          <div className="mb-4 rounded-lg border border-[var(--green)] bg-[var(--surface)] p-3" aria-label="Order tracking">
            <div className="mb-2 flex items-center justify-between">
              <span className="font-extrabold">{t.track} {myOrder.code}</span>
              <StatusPill status={myOrder.status} />
            </div>
            <ol className="space-y-1.5">
              {t.steps.map((s, i) => (
                <li key={s} className={`flex items-center gap-2 text-sm ${i <= stepIdx ? "font-bold" : "text-[var(--dim)]"}`}>
                  <span className="flex h-5 w-5 items-center justify-center rounded-full text-white" style={{ background: i <= stepIdx ? "var(--green)" : "var(--border)" }}>
                    {i < stepIdx ? <Check size={12} /> : <span className="h-1.5 w-1.5 rounded-full bg-white" />}
                  </span>{s}
                </li>
              ))}
            </ol>
            <div className="mono mt-2 text-sm text-[var(--dim)]">
              {myOrder.items.map((l) => `${l.qty}× ${dishName(ws, l.name)}`).join(" · ")}
            </div>
            <div className="mt-3 grid grid-cols-2 gap-2">
              <button type="button" className={btnGhost} onClick={() => signal("waiter")}>
                <Bell size={16} /> {t.call}
              </button>
              <button type="button" className={btnGhost} onClick={() => signal("bill")}>
                <Receipt size={16} /> {t.bill}
              </button>
            </div>
          </div>
        )}

        {!myOrder && (
          <div className="mb-4 grid grid-cols-2 gap-2">
            <button type="button" className={btnGhost} onClick={() => signal("waiter")}>
              <Bell size={16} /> {t.call}
            </button>
            <button type="button" className={btnGhost} onClick={() => signal("bill")}>
              <Receipt size={16} /> {t.bill}
            </button>
          </div>
        )}

        <MenuPicker ws={ws} cart={cart} lang={lang} />

        <div className="sticky bottom-2 mt-4 rounded-lg border border-[var(--border)] bg-[var(--surface)] p-3 shadow-lg">
          <input name="customer" maxLength={60} aria-label={t.name} className={`${inputCls} mb-2`} placeholder={t.name} value={name} onChange={(e) => setName(e.target.value)} />
          {cart.lines.length === 0 ? (
            <p className="py-1 text-center text-sm text-[var(--dim)]">{t.empty}</p>
          ) : (
            <>
              <div className="mb-2 flex justify-between font-bold">
                <span>{t.total}</span>
                <span className="mono">{money2(totals(cart.lines, 0, ws.settings.gst).total)}</span>
              </div>
              <button type="button" className={`${btnPrimary} w-full py-3 text-lg`} onClick={place} disabled={placing || !browserOnline}
                title={!browserOnline ? "You are offline — reconnect to send this order" : placing ? "Already sending — please wait" : undefined}>
                {!browserOnline ? "Offline — reconnect to order" : placing ? "Sending to kitchen…" : `${t.place} · ${cart.lines.reduce((s, l) => s + l.qty, 0)} items`}
              </button>
              {!browserOnline && <p className="mt-1 text-center text-sm font-semibold text-[var(--red)]" role="status">No connection. Your items stay here — tap again when you are back online; it will not order twice.</p>}
              <p className="mt-1 text-center text-xs text-[var(--dim)]">{t.payNote}</p>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

/* ---------------- waiter ---------------- */

function WaiterScreen(p: Shared) {
  const { ws } = p;
  const [tableId, setTableId] = useState(ws.tables.some((t) => t.id === p.focusTable) ? p.focusTable : "T5");
  const cart = useCart();
  const order = tableOrder(ws, tableId);

  const send = () => {
    if (!cart.lines.length) return;
    p.act((s) => {
      const ex = tableOrder(s, tableId);
      if (ex) mergeLines(ex, cart.lines);
      else newOrder(s, tableId, "Waiter", cart.lines);
      const tb = s.tables.find((x) => x.id === tableId);
      if (tb) tb.billing = false;
    }, `Waiter sent KOT for Table ${tableId}`);
    cart.clear();
  };

  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_340px]">
      <div>
        <p className="mb-3 text-sm text-[var(--dim)]">The waiter app runs in the phone browser — no download, no POS machine. Pick a table, tap dishes, send to kitchen.</p>
        <div className="mb-4 grid grid-cols-3 gap-2 min-[520px]:grid-cols-4">
          {ws.tables.map((t) => {
            const st = tableState(ws, t);
            const o = tableOrder(ws, t.id);
            return (
              <button key={t.id} type="button" aria-pressed={tableId === t.id}
                onClick={() => { setTableId(t.id); p.setFocusTable(t.id); }}
                className={`rounded-lg border p-3 text-left ${tableId === t.id ? "border-[var(--accent)] bg-[var(--surface2)]" : "border-[var(--border)] bg-[var(--surface)]"}`}>
                <div className="flex items-center justify-between font-extrabold">{t.name}
                  <span className="h-3 w-3 rounded-full" style={{ background: st === "free" ? "var(--green)" : st === "billing" ? "var(--amber)" : "var(--red)" }} />
                </div>
                <div className="mt-1 flex items-center gap-1 text-xs text-[var(--dim)]"><Users size={12} /> {t.seats} · {t.zone}</div>
                {o && <div className="mt-1"><StatusPill status={o.status} /></div>}
              </button>
            );
          })}
        </div>
        <MenuPicker ws={ws} cart={cart} />
      </div>
      <aside className={`${card} h-fit lg:sticky lg:top-16`}>
        <h2 className="mb-2 text-lg font-extrabold">Table {tableId}</h2>
        {order ? (
          <>
            <div className="mb-2 flex items-center gap-2 text-sm text-[var(--dim)]">
              Order {order.code} via {order.source} <StatusPill status={order.status} />
            </div>
            <ul className="mb-3 space-y-1 text-sm">
              {order.items.map((l) => (
                <li key={l.menuId} className="flex justify-between"><span>{l.qty} × {dishName(ws, l.name)}</span><span className="mono">{money(l.price * l.qty)}</span></li>
              ))}
            </ul>
            <div className="mono mb-3 flex justify-between font-bold"><span>Running total</span><span>{money2(orderTotals(ws, order).total)}</span></div>
            <div className="grid grid-cols-2 gap-2">
              <button type="button" className={btnGhost} disabled={order.status !== "ready"} title={order.status === "ready" ? undefined : `Kitchen has not marked this ready yet (now: ${order.status})`}
                onClick={() => p.act((s) => { const o = s.orders.find((x) => x.id === order.id); if (o) { o.status = "served"; o.updatedAt = Date.now(); } }, `Order ${order.code} served at Table ${tableId}`)}>
                <Check size={16} /> Mark served
              </button>
              <button type="button" className={btnGhost}
                onClick={() => { p.act((s) => { const tb = s.tables.find((x) => x.id === tableId); if (tb) tb.billing = true; }, `Bill requested at Table ${tableId}`); p.go("pos"); }}>
                <Receipt size={16} /> Bill at POS
              </button>
            </div>
            {order.status !== "ready" && <p className="mt-2 text-sm text-[var(--dim)]">Mark served unlocks when Kitchen marks the order ready (now: {order.status}).</p>}
          </>
        ) : (
          <p className="mb-3 text-sm text-[var(--dim)]">Table is free. Add dishes and send the first KOT.</p>
        )}
        {cart.lines.length > 0 && (
          <div className="mt-3 border-t border-dashed border-[var(--border)] pt-3">
            <div className="mb-2 text-sm font-bold text-[var(--accent)]">Adding: {cart.lines.map((l) => `${l.qty}× ${l.name}`).join(", ")}</div>
            <button type="button" className={`${btnPrimary} w-full`} onClick={send}><ChefHat size={18} /> Send to kitchen</button>
          </div>
        )}
      </aside>
    </div>
  );
}

/* ---------------- kitchen display ---------------- */

function KdsScreen(p: Shared) {
  const { ws } = p;
  const [now, setNow] = useState(Date.now());
  const [cancelId, setCancelId] = useState<string | null>(null);
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 15000);
    return () => clearInterval(id);
  }, []);
  const cols: { status: OrderStatus; title: string; next?: OrderStatus; cta?: string }[] = [
    { status: "new", title: "New orders", next: "preparing", cta: "Start preparing" },
    { status: "preparing", title: "Preparing", next: "ready", cta: "Mark ready" },
    { status: "ready", title: "Ready to serve", next: "served", cta: "Bump · served" },
    { status: "served", title: "Served · awaiting bill" },
  ];
  const advance = (o: Order, next: OrderStatus) =>
    p.act((s) => {
      const x = s.orders.find((y) => y.id === o.id);
      if (x) { x.status = next; x.updatedAt = Date.now(); }
    }, `${o.code} ${o.tableName} → ${STATUS_STYLE[next].label}`);

  return (
    <div>
      <p className="mb-3 flex items-center gap-2 text-sm text-[var(--dim)]">
        <span className="pulse-dot h-2.5 w-2.5 rounded-full bg-[var(--green)]" />
        Live kitchen screen — QR, waiter and POS orders land here instantly. Red timer = running late.
      </p>
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        {cols.map((col) => {
          const tickets = ws.orders.filter((o) => o.status === col.status).sort((a, b) => a.createdAt - b.createdAt);
          return (
            <section key={col.status} aria-label={col.title}>
              <h2 className="mb-2 flex items-center gap-2 font-extrabold">
                {col.title}
                <span className="mono rounded-md border border-[var(--border)] bg-[var(--surface)] px-2 py-0.5 text-sm font-bold">{tickets.length}</span>
              </h2>
              <div className="space-y-3">
                {tickets.map((o) => {
                  const mins = elapsed(o.createdAt, now);
                  const late = mins >= 15 && col.status !== "served";
                  return (
                    <article key={o.id} className={`ticket rounded-md border-2 p-3 ${late ? "border-[var(--red)]" : "border-[var(--border)]"}`}>
                      <div className="mb-1 flex items-center justify-between">
                        <span className="text-lg font-extrabold">{o.tableName} <span className="mono text-sm text-[var(--dim)]">{o.code}</span></span>
                        <span className={`mono flex items-center gap-1 rounded-full px-2 py-0.5 text-sm font-bold ${late ? "bg-[var(--red)] text-white" : "bg-[var(--surface2)]"}`}>
                          <Clock size={14} /> {elapsedLabel(mins)}
                        </span>
                      </div>
                      <div className="mb-2 text-xs font-semibold text-[var(--dim)]">
                        via {o.source} · {timeFmt(o.createdAt)}{o.customer ? ` · ${o.customer}` : ""}
                      </div>
                      <ul className="mb-3 space-y-1">
                        {o.items.map((l) => (
                          <li key={l.menuId} className="flex gap-2 font-semibold">
                            <span className="mono rounded bg-[var(--ink)] px-1.5 text-[var(--on-ink)]">{l.qty}×</span> {l.name}
                            {l.note && <span className="text-sm text-[var(--red)]">({l.note})</span>}
                          </li>
                        ))}
                      </ul>
                      {col.next && col.cta ? (
                        <button type="button" className={`${btnPrimary} w-full`} onClick={() => advance(o, col.next as OrderStatus)}>
                          {col.cta} <ChevronRight size={16} />
                        </button>
                      ) : (
                        <button type="button" className={`${btnGhost} w-full`} onClick={() => { p.setFocusTable(o.tableId ?? "takeaway"); p.go("pos"); }}>
                          <Receipt size={16} /> Bill at POS
                        </button>
                      )}
                      <button type="button" className="mt-1 w-full py-1 text-sm font-semibold text-[var(--dim)]" onClick={() => p.openKot(o.id)}>
                        View KOT ticket
                      </button>
                      <button type="button" className={`w-full py-1 text-sm font-semibold ${cancelId === o.id ? "font-extrabold text-[var(--red)]" : "text-[var(--dim)]"}`}
                        aria-label={`Cancel order ${o.code} for ${o.tableName}`}
                        onClick={() => {
                          if (cancelId !== o.id) { setCancelId(o.id); return; }
                          setCancelId(null);
                          p.act((s) => {
                            const x = s.orders.find((y) => y.id === o.id);
                            if (x) { x.status = "completed"; x.historical = true; x.updatedAt = Date.now(); }
                            const tb = s.tables.find((t) => t.id === o.tableId);
                            if (tb && !s.orders.some((y) => y.tableId === tb.id && y.status !== "completed" && !y.historical)) tb.billing = false;
                          }, `Order ${o.code} ${o.tableName} cancelled`);
                        }}>
                        {cancelId === o.id ? "Tap again to cancel this order" : "Cancel order"}
                      </button>
                    </article>
                  );
                })}
                {tickets.length === 0 && (
                  <p className="rounded-lg border border-dashed border-[var(--border)] py-8 text-center text-sm text-[var(--dim)]">Nothing here right now.</p>
                )}
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}

/* ---------------- tables / floor ---------------- */

function TablesScreen(p: Shared) {
  const { ws } = p;
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 15000);
    return () => clearInterval(id);
  }, []);
  const zones = [...new Set(ws.tables.map((t) => t.zone))];
  const counts = { free: 0, occupied: 0, billing: 0 };
  ws.tables.forEach((t) => { counts[tableState(ws, t)] += 1; });
  return (
    <div>
      <div className="mb-4 grid grid-cols-3 gap-2 text-center">
        {([["Free", counts.free, "var(--green)"], ["Occupied", counts.occupied, "var(--red)"], ["Billing", counts.billing, "var(--amber)"]] as const).map(([label, n, c]) => (
          <div key={label} className={card}>
            <div className="text-3xl font-extrabold" style={{ color: c }}>{n}</div>
            <div className="text-sm font-semibold text-[var(--dim)]">{label} tables</div>
          </div>
        ))}
      </div>
      {zones.map((zone) => (
        <section key={zone} className="mb-5" aria-label={`${zone} tables`}>
          <h2 className="mb-2 font-extrabold">{zone}</h2>
          <div className="grid grid-cols-2 gap-3 min-[560px]:grid-cols-3 lg:grid-cols-4">
            {ws.tables.filter((t) => t.zone === zone).map((t) => {
              const st = tableState(ws, t);
              const o = tableOrder(ws, t.id);
              const color = st === "free" ? "var(--green)" : st === "billing" ? "var(--amber)" : "var(--red)";
              return (
                <button key={t.id} type="button" className="rounded-lg border-2 bg-[var(--surface)] p-4 text-left active:scale-[0.98]"
                  style={{ borderColor: color }}
                  onClick={() => { p.setFocusTable(t.id); p.go(st === "free" ? "waiter" : "pos"); }}
                  aria-label={`Table ${t.name}, ${st}${o ? `, order ${o.code}` : ""}. Open ${st === "free" ? "waiter" : "POS"}.`}>
                  <div className="flex items-center justify-between">
                    <span className="text-2xl font-extrabold">{t.name}</span>
                    <span className="rounded-full px-2 py-0.5 text-xs font-bold text-white" style={{ background: color }}>
                      {st === "free" ? "Free" : st === "billing" ? "Billing" : "Occupied"}
                    </span>
                  </div>
                  <div className="mt-1 flex items-center gap-1 text-sm text-[var(--dim)]"><Users size={14} /> {t.seats} seats</div>
                  {o ? (
                    <div className="mt-2 text-sm">
                      <StatusPill status={o.status} />
                      <div className="mono mt-1 font-bold">{money2(orderTotals(ws, o).total)} · {elapsedLabel(elapsed(o.createdAt, now))}</div>
                      <div className="truncate text-[var(--dim)]">{o.items.map((l) => `${l.qty}× ${l.name}`).join(", ")}</div>
                    </div>
                  ) : (
                    <div className="mt-2 text-sm font-semibold text-[var(--green)]">Tap to seat guests →</div>
                  )}
                </button>
              );
            })}
          </div>
        </section>
      ))}
    </div>
  );
}

/* ---------------- dessert counter (weight-based) ---------------- */

const WEIGHTS = [
  { label: "250g", kg: 0.25 },
  { label: "500g", kg: 0.5 },
  { label: "1kg", kg: 1 },
] as const;

function SweetsScreen(p: Shared) {
  const { ws } = p;
  const idn = identity(ws);
  const [lines, setLines] = useState<OrderLine[]>([]);
  const [customer, setCustomer] = useState("");
  const [payment, setPayment] = useState<Payment>("Cash");
  const [discount, setDiscount] = useState(0);
  const sweets = ws.menu.filter((m) => m.byWeight);
  const packs = lines.reduce((s, l) => s + l.qty, 0);
  const totalKg = lines.reduce((s, l) => s + l.qty * (l.weightKg ?? 0), 0);

  const addPack = (item: MenuItem, kg: number, label: string) =>
    setLines((prev) => {
      const ex = prev.find((l) => l.menuId === item.id && l.weightKg === kg);
      if (ex) return prev.map((l) => (l === ex ? { ...l, qty: l.qty + 1 } : l));
      return [...prev, { menuId: item.id, name: `${item.name} ${label}`, price: Math.round(item.price * kg), qty: 1, weightKg: kg }];
    });
  const setLineQty = (line: OrderLine, qty: number) =>
    setLines((prev) => qty <= 0
      ? prev.filter((l) => l !== line)
      : prev.map((l) => (l === line ? { ...l, qty } : l)));

  const collect = () => {
    if (!lines.length) return;
    let orderId = "";
    p.act((s) => {
      s.orderSeq += 1;
      const order: Order = {
        id: uid(), code: `#${s.orderSeq}`, tableId: null,
        tableName: "Dessert Counter", type: "Counter", source: "Counter",
        status: "completed", items: lines.map((l) => ({ ...l })),
        createdAt: Date.now(), updatedAt: Date.now(), discountPct: discount,
        payment, paidAt: Date.now(), customer: customer.trim() || undefined,
      };
      s.orders.push(order);
      deductInventory(s, order);
      orderId = order.id;
    }, `Dessert counter bill paid by ${payment} · ${packs} pack${packs === 1 ? "" : "s"}`);
    setLines([]); setCustomer(""); setDiscount(0);
    if (orderId) p.openReceipt(orderId);
  };

  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_380px]">
      <div>
        <p className="mb-3 text-sm text-[var(--dim)]">
          {idn.name} desserts are <strong>price to confirm</strong> — board prices were unreadable, so nothing here is orderable until a confirmed price is added in Setup (per kg).
        </p>
        <div className="grid grid-cols-1 gap-3 min-[480px]:grid-cols-2">
          {sweets.map((m) => (
            <article key={m.id} className={`rounded-lg border border-[var(--border)] bg-[var(--surface)] p-4 ${m.available ? "" : "opacity-45"}`}>
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h2 className="flex items-center gap-1.5 font-extrabold"><VegDot veg={m.veg} /> {m.name}</h2>
                  <div className="text-sm text-[var(--dim)]">{m.hi}</div>
                </div>
                <div className="mono text-right font-extrabold text-[var(--accent)]">
                  {money(m.price)}<span className="text-xs font-semibold text-[var(--dim)]">/kg</span>
                </div>
              </div>
              <div className="mt-3 grid grid-cols-3 gap-2">
                {WEIGHTS.map((w) => (
                  <button key={w.label} type="button" disabled={!m.available} title={m.available ? undefined : `${m.name} is sold out / price to confirm — not orderable yet`}
                    aria-label={`Add ${w.label} pack of ${m.name} for ${money(Math.round(m.price * w.kg))}`}
                    className="rounded-md border border-[var(--accent)] bg-[var(--surface2)] px-2 py-2 font-bold text-[var(--accent)] disabled:opacity-40 active:scale-[0.97]"
                    onClick={() => addPack(m, w.kg, w.label)}>
                    {w.label}
                    <span className="mono block text-xs font-semibold">{money(Math.round(m.price * w.kg))}</span>
                  </button>
                ))}
              </div>
              {!m.available && <p className="mt-2 text-sm font-bold text-[var(--red)]">Sold out today</p>}
            </article>
          ))}
          {sweets.length === 0 && (
            <p className="rounded-lg border border-dashed border-[var(--border)] py-10 text-center text-[var(--dim)]">
              No dessert-counter items yet — board dessert prices are still to confirm. Add items in the “Dessert Counter” category in Setup once priced — price is per kg.
            </p>
          )}
        </div>
      </div>

      <aside className={`${card} h-fit lg:sticky lg:top-16`} aria-label="Dessert counter bill">
        <h2 className="mb-1 flex items-center gap-2 text-lg font-extrabold"><Candy size={20} className="text-[var(--accent)]" /> Counter bill</h2>
        <p className="mb-3 text-sm text-[var(--dim)]">Takeaway billing for the dessert counter — no table, no KOT wait.</p>
        {lines.length === 0 ? (
          <p className="py-8 text-center text-[var(--dim)]">Bill is empty.<br />Tap 250g / 500g / 1kg on any sweet.</p>
        ) : (
          <>
            <ul className="mb-3 divide-y divide-[var(--border)]">
              {lines.map((l) => (
                <li key={`${l.menuId}-${l.weightKg}`} className="flex items-center justify-between gap-2 py-2 text-sm">
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-semibold">{l.name}</span>
                    <span className="mono text-xs text-[var(--dim)]">{money(l.price)} / pack</span>
                  </span>
                  <Stepper qty={l.qty} label={l.name} onChange={(n) => setLineQty(l, n)} />
                  <span className="mono w-16 text-right font-semibold">{money(l.price * l.qty)}</span>
                </li>
              ))}
            </ul>
            <p className="mono mb-3 text-sm text-[var(--dim)]">{packs} pack{packs === 1 ? "" : "s"} · {totalKg.toFixed(2)} kg total</p>
            <input aria-label="Customer name (optional)" className={`${inputCls} mb-3`} placeholder="Customer name (optional)"
              value={customer} onChange={(e) => setCustomer(e.target.value)} />
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <span className="text-sm font-bold">Discount</span>
              {[0, 5, 10].map((d) => (
                <button key={d} type="button" className={chip(discount === d)} onClick={() => setDiscount(d)}>{d}%</button>
              ))}
            </div>
            <CartSummary lines={lines} discountPct={discount} gst={ws.settings.gst} />
            <div className="mt-4 space-y-2">
              <PaymentPicker value={payment} onChange={setPayment} />
              <button type="button" className="w-full rounded-md bg-[var(--green)] px-4 py-3 font-extrabold text-white active:scale-[0.98]" onClick={collect}>
                Collect {money(totals(lines, discount, ws.settings.gst).total)} · {payment}
              </button>
              <button type="button" className="w-full py-1 text-sm font-semibold text-[var(--red)]" onClick={() => setLines([])}>Clear bill</button>
            </div>
          </>
        )}
      </aside>
    </div>
  );
}

/* ---------------- inventory ---------------- */

function InventoryScreen(p: Shared) {
  const { ws } = p;
  const [name, setName] = useState("");
  const [unit, setUnit] = useState("kg");
  const [stock, setStock] = useState("5");
  const [par, setPar] = useState("3");
  const low = ws.inventory.filter((i) => i.stock <= i.par);

  const adjust = (id: string, delta: number, label: string) =>
    p.act((s) => {
      const i = s.inventory.find((x) => x.id === id);
      if (i) i.stock = Math.max(0, Math.round((i.stock + delta) * 100) / 100);
    }, label);

  const deductions = ws.orders.filter((o) => o.status === "completed" && o.deducted && !o.historical).slice(-5).reverse();

  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_340px]">
      <div>
        {low.length > 0 && (
          <div className="mb-4 flex gap-3 rounded-lg border border-[var(--red)] bg-[var(--surface)] p-4" role="alert">
            <AlertTriangle className="shrink-0 text-[var(--red)]" />
            <div>
              <div className="font-extrabold text-[var(--red)]">Low stock — order today</div>
              <div className="text-sm">{low.map((i) => `${i.name} (${i.stock} ${i.unit} left, minimum ${i.par})`).join(" · ")}</div>
            </div>
          </div>
        )}
        <p className="mb-3 text-sm text-[var(--dim)]">
          Stock deducts automatically from each dish's recipe when a bill is paid. Try it: pay a table in POS, then check paneer / chicken here.
        </p>
        <div className="space-y-2">
          {ws.inventory.map((i) => {
            const pct = i.par > 0 ? Math.min(100, (i.stock / (i.par * 2)) * 100) : 100;
            const isLow = i.stock <= i.par;
            const step = i.unit === "kg" || i.unit === "L" ? 0.5 : 1;
            return (
              <div key={i.id} className={`${card} flex flex-wrap items-center gap-3 !p-3`}>
                <div className="min-w-[130px] flex-1">
                  <div className="font-bold">{i.name} {isLow && <span className="ml-1 rounded-full bg-[var(--red)] px-2 py-0.5 text-xs font-bold text-white">LOW</span>}</div>
                  <div className="mono text-sm text-[var(--dim)]">{i.stock} {i.unit} in stock · minimum {i.par} {i.unit}</div>
                  <div className="mt-1 h-2 overflow-hidden rounded-full bg-[var(--surface2)]">
                    <div className="h-full rounded-full" style={{ width: `${pct}%`, background: isLow ? "var(--red)" : "var(--green)" }} />
                  </div>
                </div>
                <div className="flex items-center gap-1">
                  <button type="button" aria-label={`Use ${step} ${i.unit} of ${i.name}`} className="flex h-9 w-9 items-center justify-center rounded-full border border-[var(--border)]" onClick={() => adjust(i.id, -step, `${i.name} adjusted −${step} ${i.unit}`)}><Minus size={16} /></button>
                  <button type="button" aria-label={`Add ${step} ${i.unit} of ${i.name}`} className="flex h-9 w-9 items-center justify-center rounded-full bg-[var(--accent)] text-[var(--on-accent)]" onClick={() => adjust(i.id, step, `${i.name} adjusted +${step} ${i.unit}`)}><Plus size={16} /></button>
                  <button type="button" className={`${btnGhost} ml-1 !py-1.5 text-sm`} onClick={() => adjust(i.id, i.par * 2, `${i.name} restocked +${i.par * 2} ${i.unit}`)}>Restock</button>
                </div>
              </div>
            );
          })}
        </div>
      </div>
      <div className="space-y-4">
        <form className={card} onSubmit={(e) => {
          e.preventDefault();
          if (!name.trim()) { p.toast("Give the ingredient a name first."); return; }
          p.act((s) => s.inventory.push({ id: uid(), name: name.trim(), unit, stock: Number(stock) || 0, par: Number(par) || 1 }), `${name.trim()} added to inventory`);
          setName("");
        }}>
          <h2 className="mb-3 font-extrabold">Add ingredient</h2>
          <label className="mb-2 block text-sm font-bold">Name
            <input aria-label="Ingredient name" className={`${inputCls} mt-1`} value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Cheese" />
          </label>
          <div className="mb-3 grid grid-cols-3 gap-2">
            <label className="text-sm font-bold">Unit
              <select aria-label="Unit" className={`${inputCls} mt-1`} value={unit} onChange={(e) => setUnit(e.target.value)}>
                <option>kg</option><option>L</option><option>pcs</option><option>pkt</option>
              </select>
            </label>
            <label className="text-sm font-bold">Stock
              <input aria-label="Opening stock" type="number" min={0} step="0.1" className={`${inputCls} mt-1`} value={stock} onChange={(e) => setStock(e.target.value)} />
            </label>
            <label className="text-sm font-bold">Par level
              <input aria-label="Par level" type="number" min={0} step="0.1" className={`${inputCls} mt-1`} value={par} onChange={(e) => setPar(e.target.value)} />
            </label>
          </div>
          <button type="submit" className={`${btnPrimary} w-full`}><Plus size={16} /> Add to stock list</button>
        </form>
        <div className={card}>
          <h2 className="mb-2 font-extrabold">Recent auto-deductions</h2>
          {deductions.length === 0 && <p className="text-sm text-[var(--dim)]">Pay a bill and its recipe ingredients will show here.</p>}
          <ul className="space-y-2 text-sm">
            {deductions.map((o) => (
              <li key={o.id}>
                <span className="font-bold">{o.code} {o.tableName}</span>
                <span className="text-[var(--dim)]"> — {o.items.map((l) => `${l.qty}× ${l.name}`).join(", ")}</span>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  );
}

/* ---------------- reports + AI insights ---------------- */

function ReportsScreen(p: Shared) {
  const { ws } = p;
  const done = ws.orders.filter((o) => o.status === "completed" && !o.historical && paidToday(o));
  const sales = done.reduce((s, o) => s + orderTotals(ws, o).total, 0);
  const avg = done.length ? sales / done.length : 0;
  const qrShare = done.length ? Math.round((done.filter((o) => o.source === "QR").length / done.length) * 100) : 0;

  const byHour = new Map<number, number>();
  done.forEach((o) => {
    const h = new Date(o.paidAt ?? o.createdAt).getHours();
    byHour.set(h, (byHour.get(h) ?? 0) + orderTotals(ws, o).total);
  });
  const hours = [...byHour.entries()].sort((a, b) => a[0] - b[0]);
  const maxHour = Math.max(1, ...hours.map(([, v]) => v));
  const peak = hours.reduce<[number, number]>((best, cur) => (cur[1] > best[1] ? cur : best), [0, 0]);

  const itemQty = new Map<string, { name: string; qty: number; revenue: number }>();
  done.forEach((o) => o.items.forEach((l) => {
    const cur = itemQty.get(l.menuId) ?? { name: l.name, qty: 0, revenue: 0 };
    cur.qty += l.qty; cur.revenue += l.price * l.qty;
    itemQty.set(l.menuId, cur);
  }));
  const topItems = [...itemQty.values()].sort((a, b) => b.qty - a.qty).slice(0, 6);
  const maxQty = Math.max(1, ...topItems.map((i) => i.qty));

  const paySplit = (["UPI", "Cash", "Card"] as Payment[]).map((pay) => ({
    pay,
    amount: done.filter((o) => o.payment === pay).reduce((s, o) => s + orderTotals(ws, o).total, 0),
    count: done.filter((o) => o.payment === pay).length,
  }));

  // AI-style insights computed from the demo orders themselves.
  const pairCount = new Map<string, number>();
  done.forEach((o) => {
    const names = [...new Set(o.items.map((l) => l.name))].sort();
    for (let i = 0; i < names.length; i++)
      for (let j = i + 1; j < names.length; j++) {
        const k = `${names[i]} + ${names[j]}`;
        pairCount.set(k, (pairCount.get(k) ?? 0) + 1);
      }
  });
  const bestPair = [...pairCount.entries()].sort((a, b) => b[1] - a[1])[0];
  const soldIds = new Set(itemQty.keys());
  const slow = ws.menu.filter((m) => m.available && (!soldIds.has(m.id) || (itemQty.get(m.id)?.qty ?? 0) <= 1)).slice(0, 4);
  const bevOrders = done.filter((o) => o.items.some((l) => ["Tea & Coffee", "Mocktails"].includes(ws.menu.find((m) => m.id === l.menuId)?.cat ?? ""))).length;
  const bevPct = done.length ? Math.round((bevOrders / done.length) * 100) : 0;
  const lowStock = ws.inventory.filter((i) => i.stock <= i.par);
  const discountGiven = done.reduce((s, o) => s + orderTotals(ws, o).disc, 0);
  const insights: { icon: typeof Sparkles; title: string; body: string }[] = [
    {
      icon: Flame, title: "Best-selling combo",
      body: bestPair ? `${bestPair[0]} appeared together in ${bestPair[1]} bills. Put it on the QR menu as a one-tap combo at a small bundle discount.` : "Not enough bills yet to spot a combo.",
    },
    {
      icon: TrendingUp, title: "Upsell opportunity",
      body: `Only ${bevPct}% of bills include a beverage. Prompt “Add a Minty Mojito for ₹179?” on the QR menu after a main course is added — even 1 in 5 guests saying yes adds real margin.`,
    },
    {
      icon: Clock, title: "Peak hour staffing",
      body: `Your busiest hour brought ${money(peak[1])} around ${peak[0]}:00. Keep the tandoor and one extra waiter ready 30 minutes before it.`,
    },
    {
      icon: AlertTriangle, title: "Waste & stock watch",
      body: lowStock.length
        ? `${lowStock.map((i) => i.name).join(", ")} ${lowStock.length === 1 ? "is" : "are"} running low. Order before the evening rush or mark linked dishes sold out.`
        : "All ingredients are well stocked. No stock-outs expected today.",
    },
    {
      icon: IndianRupee, title: "Slow movers & discounts",
      body: `${slow.length ? `${slow.map((m) => m.name).join(", ")} barely sold — feature ${slow[0]?.name ?? "one"} as today's special or trim the menu.` : "Every dish is moving."} Discounts given today: ${money(discountGiven)}.`,
    },
  ];

  return (
    <div>
      <p className="mb-3 text-sm text-[var(--dim)]">Owner view, calculated live from the demo bills below. Place and pay an order and every number moves.</p>
      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[
          ["Demo-day sales", money(sales), `${done.length} paid bills`],
          ["Average bill", money(avg), "per paid order"],
          ["QR orders", `${qrShare}%`, "of paid bills came via table QR"],
          ["Live orders", String(ws.orders.filter(isOpen).length), "in kitchen / on tables now"],
        ].map(([label, value, sub]) => (
          <div key={label} className={card}>
            <div className="text-sm font-bold text-[var(--dim)]">{label}</div>
            <div className="mono text-3xl font-extrabold text-[var(--accent)]">{value}</div>
            <div className="text-sm text-[var(--dim)]">{sub}</div>
          </div>
        ))}
      </div>

      <div className="mb-4 grid gap-3 sm:grid-cols-2" aria-label="Sales by section">
        {(() => {
          const counter = done.filter((o) => o.source === "Counter");
          const counterSales = counter.reduce((sum, o) => sum + orderTotals(ws, o).total, 0);
          return ([
            ["Dessert counter", money(counterSales), `${counter.length} counter bills`],
            ["Restaurant", money(sales - counterSales), `${done.length - counter.length} table / takeaway bills`],
          ] as const).map(([label, value, sub]) => (
            <div key={label} className={card}>
              <div className="text-sm font-bold text-[var(--dim)]">{label}</div>
              <div className="mono text-2xl font-extrabold text-[var(--accent)]">{value}</div>
              <div className="text-sm text-[var(--dim)]">{sub}</div>
            </div>
          ));
        })()}
      </div>

      <details className="mb-4 rounded-lg border border-[var(--border)] bg-[var(--surface)] p-4">
        <summary className="cursor-pointer text-lg font-extrabold">AI menu insights <span className="text-sm font-normal text-[var(--dim)]">(tap to open)</span></summary>
        <h2 className="mb-1 mt-3 flex items-center gap-2 text-lg font-extrabold"><Sparkles className="text-[var(--accent)]" /> Suggestions from your bills</h2>
        <p className="mb-3 text-sm text-[var(--dim)]">Generated from today's demo orders, stock levels and bill patterns.</p>
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {insights.map((ins) => (
            <article key={ins.title} className="rounded-md bg-[var(--surface2)] p-3">
              <h3 className="mb-1 flex items-center gap-2 font-extrabold"><ins.icon size={18} className="text-[var(--accent)]" /> {ins.title}</h3>
              <p className="text-sm">{ins.body}</p>
            </article>
          ))}
        </div>
      </details>

      <div className="grid gap-4 lg:grid-cols-3">
        <section className={card} aria-label="Hourly sales">
          <h2 className="mb-3 font-extrabold">Sales by hour</h2>
          <div className="flex h-36 items-end gap-1.5">
            {hours.map(([h, v]) => (
              <div key={h} className="flex min-w-0 flex-1 flex-col items-center gap-1">
                <span className="mono text-[10px] font-bold">{Math.round(v / 100) / 10}k</span>
                <div className="w-full rounded-t-md bg-[var(--accent)]" style={{ height: `${Math.max(6, (v / maxHour) * 96)}px` }} title={`${h}:00 — ${money(v)}`} />
                <span className="text-[10px] text-[var(--dim)]">{h}:00</span>
              </div>
            ))}
            {hours.length === 0 && <p className="text-sm text-[var(--dim)]">No paid bills yet.</p>}
          </div>
        </section>
        <section className={card} aria-label="Top selling items">
          <h2 className="mb-3 font-extrabold">Top-selling items</h2>
          <ul className="space-y-2">
            {topItems.map((i) => (
              <li key={i.name}>
                <div className="flex justify-between text-sm"><span className="font-semibold">{i.name}</span><span className="mono">{i.qty} sold · {money(i.revenue)}</span></div>
                <div className="mt-0.5 h-2 rounded-full bg-[var(--surface2)]"><div className="h-full rounded-full bg-[var(--green)]" style={{ width: `${(i.qty / maxQty) * 100}%` }} /></div>
              </li>
            ))}
          </ul>
        </section>
        <section className={card} aria-label="Payment split">
          <h2 className="mb-3 font-extrabold">Payment split</h2>
          <ul className="space-y-3">
            {paySplit.map(({ pay, amount, count }) => (
              <li key={pay}>
                <div className="flex justify-between text-sm"><span className="font-semibold">{pay}</span><span className="mono">{money(amount)} · {count} bills</span></div>
                <div className="mt-0.5 h-2.5 rounded-full bg-[var(--surface2)]">
                  <div className="h-full rounded-full bg-[var(--amber)]" style={{ width: `${sales ? (amount / sales) * 100 : 0}%` }} />
                </div>
              </li>
            ))}
          </ul>
          <h3 className="mb-2 mt-5 font-extrabold">Recent bills</h3>
          <ul className="space-y-1 text-sm">
            {[...done].reverse().slice(0, 6).map((o) => (
              <li key={o.id}>
                <button type="button" className="flex w-full justify-between rounded-lg px-2 py-1.5 text-left hover:bg-[var(--surface2)]" onClick={() => p.openReceipt(o.id)}>
                  <span>{o.code} {o.tableName} · {o.payment}</span>
                  <span className="mono font-bold">{money(orderTotals(ws, o).total)}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </div>
  );
}


/* ---------------- loyalty & marketing automation ---------------- */

const CAMPAIGN_TEMPLATES: { name: string; offer: string; offerHi: string; code: string; value: number; segment: Segment }[] = [
  { name: "Slow-hour BOGO", offer: "Buy 1 Get 1 FREE on starters, today 3–6 PM only", offerHi: "Aaj 3–6 baje starters par Buy 1 Get 1 FREE", code: "SLOWHOUR-BOGO", value: 199, segment: "all" },
  { name: "Birthday treat", offer: "A free dessert on us for your birthday week — show this code", offerHi: "Birthday week mein dessert humari taraf se free — ye code dikhayein", code: "BIRTHDAY-TREAT", value: 149, segment: "birthday" },
  { name: "Weekly special", offer: "This week's special thali at a members-only price", offerHi: "Is hafte ki special thali sirf members ke liye khaas daam par", code: "WEEKLY-SPECIAL", value: 100, segment: "all" },
  { name: "Festival promo", offer: "Festival feast: 20% off family orders this week", offerHi: "Festival feast: is hafte family orders par 20% off", code: "FESTIVAL-20", value: 200, segment: "all" },
  { name: "We miss you (lapsed)", offer: "We miss you! ₹150 off your next visit this week", offerHi: "Hum aapko miss karte hain! Is hafte agli visit par ₹150 off", code: "MISSYOU-150", value: 150, segment: "lapsed" },
];

function LoyaltyScreen(p: Shared & { section: LoyaltySection; setSection: (s: LoyaltySection) => void }) {
  const { ws } = p;
  const mehak = ws.settings.mode === "mehak";
  const brand = identity(ws).name;
  const now = Date.now();

  /* ----- derived results ----- */
  const optedIn = ws.contacts.filter((c) => c.consent);
  const joined30 = ws.contacts.filter((c) => now - c.joinedAt <= 30 * DAY).length;
  const joinedPrev30 = ws.contacts.filter((c) => now - c.joinedAt > 30 * DAY && now - c.joinedAt <= 60 * DAY).length;
  const growthPct = joinedPrev30 ? Math.round(((joined30 - joinedPrev30) / joinedPrev30) * 100) : joined30 * 100;
  const couponsIssued = ws.contacts.filter((c) => c.couponStatus !== "none").length;
  const couponsRedeemed = ws.contacts.filter((c) => c.couponStatus === "redeemed").length
    + ws.campaigns.filter((c) => c.status === "sent").reduce((n, c) => n + c.redeemed, 0);
  const campaignRevenue = ws.campaigns.filter((c) => c.status === "sent").reduce((n, c) => n + c.revenue, 0);
  const repeatRate = ws.contacts.length
    ? Math.round((ws.contacts.filter((c) => c.visits >= 2).length / ws.contacts.length) * 100) : 0;

  /* ----- slow-hour intelligence from demo orders ----- */
  const heat = useMemo(() => {
    const grid = Array.from({ length: 7 }, () => Array.from({ length: 13 }, () => 0)); // Mon..Sun x 9..21
    ws.orders.filter((o) => o.status === "completed").forEach((o) => {
      const d = new Date(o.createdAt);
      const dow = (d.getDay() + 6) % 7;
      const h = d.getHours();
      if (h >= 9 && h <= 21) grid[dow]![h - 9]! += 1;
    });
    return grid;
  }, [ws.orders]);
  const heatMax = Math.max(1, ...heat.flat());
  const dayNames = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
  const slots = heat.flatMap((row, d) => row.map((n, hi) => ({ day: dayNames[d] ?? "", hour: hi + 9, n })));
  const openSlots = slots.filter((x) => x.hour >= 11 && x.hour <= 21);
  const slowest = [...openSlots].sort((a, b) => a.n - b.n).slice(0, 5);
  const busiest = [...slots].sort((a, b) => b.n - a.n)[0] ?? { day: "Sat", hour: 20, n: 0 };
  const slowAvg = slowest.length ? slowest.reduce((n, x) => n + x.n, 0) / slowest.length : 0;
  const occupancyBefore = Math.round((slowAvg / heatMax) * 100);
  const campaignLift = Math.min(45, 12 + couponsRedeemed * 3);
  const occupancyAfter = Math.min(95, occupancyBefore + campaignLift);
  const hourLabel = (h: number) => `${h > 12 ? h - 12 : h} ${h >= 12 ? "PM" : "AM"}`;

  /* ----- QR rewards simulator ----- */
  const [qrTable, setQrTable] = useState(ws.tables.some((t) => t.id === p.focusTable) ? p.focusTable : "T4");
  const [qrName, setQrName] = useState("");
  const [qrPhone, setQrPhone] = useState("");
  const [qrEmail, setQrEmail] = useState("");
  const [qrBday, setQrBday] = useState("");
  const [qrConsent, setQrConsent] = useState(false);
  const [qrError, setQrError] = useState("");
  const [claimed, setClaimed] = useState<{ code: string; name: string } | null>(null);

  const claimReward = () => {
    if (!qrName.trim()) { setQrError("Please add your name."); return; }
    if (qrPhone.replace(/\D/g, "").length < 10) { setQrError("Please add a valid 10-digit mobile number — your coupon arrives there."); return; }
    if (qrEmail && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(qrEmail.trim())) { setQrError("That email doesn't look right — fix it or leave it blank."); return; }
    if (!qrConsent) { setQrError("Please tick the box so we can send your coupon and offers. No spam — reply STOP anytime."); return; }
    setQrError("");
    const prefix = mehak ? "DINER" : "REWARD";
    const code = couponCodeFor(prefix, qrPhone + qrName);
    const bday = qrBday ? qrBday.slice(5) : "";
    let finalCode = code;
    p.act((s) => {
      const existingContact = s.contacts.find((c) => c.phone.replace(/\D/g, "").slice(-10) === qrPhone.replace(/\D/g, "").slice(-10));
      if (existingContact) {
        existingContact.name = qrName.trim();
        existingContact.consent = true;
        if (qrEmail.trim()) existingContact.email = qrEmail.trim();
        if (bday) existingContact.birthday = bday;
        if (existingContact.couponStatus !== "active") {
          existingContact.couponCode = code;
          existingContact.couponOffer = s.settings.welcomeOffer;
          existingContact.couponValue = s.settings.welcomeValue;
          existingContact.couponStatus = "active";
        } else finalCode = existingContact.couponCode;
      } else {
        s.contacts.unshift({
          id: uid(), name: qrName.trim(), phone: qrPhone.trim(), email: qrEmail.trim(),
          birthday: bday, consent: true, tags: ["new"], visits: 0, spend: 0,
          lastVisit: null, joinedAt: Date.now(), source: `Table QR (${qrTable})`,
          couponCode: code, couponOffer: s.settings.welcomeOffer,
          couponValue: s.settings.welcomeValue, couponStatus: "active", lastCampaignAt: null,
        });
      }
      const body = `Welcome to ${identity(s).name} Rewards, ${qrName.trim().split(" ")[0]}! ${s.settings.welcomeOffer} (${money(s.settings.welcomeValue)} value). Show code ${finalCode} at billing. Reply STOP to opt out.`;
      s.msgLog = [
        { id: uid(), at: Date.now(), channel: "WhatsApp", to: qrPhone.trim(), body, kind: "welcome" },
        { id: uid(), at: Date.now(), channel: "SMS", to: qrPhone.trim(), body: `${identity(s).name} Rewards: ${s.settings.welcomeOffer}. Code ${finalCode}. STOP to opt out.`, kind: "welcome" },
        ...(qrEmail.trim() ? [{ id: uid(), at: Date.now(), channel: "Email", to: qrEmail.trim(), body, kind: "welcome" }] : []),
        ...s.msgLog,
      ].slice(0, 60);
    }, `Rewards signup · ${qrName.trim()} · coupon ${finalCode} sent (demo)`);
    setClaimed({ code: finalCode, name: qrName.trim() });
  };

  /* ----- CRM ----- */
  const [crmQ, setCrmQ] = useState("");
  const [crmFilter, setCrmFilter] = useState<"all" | Segment | "coupon">("all");
  const [editing, setEditing] = useState<Contact | null>(null);
  const [showAdd, setShowAdd] = useState(false);
  const blankContact = (): Contact => ({
    id: uid(), name: "", phone: "", email: "", birthday: "", consent: true, tags: [],
    visits: 0, spend: 0, lastVisit: null, joinedAt: Date.now(), source: "Added manually",
    couponCode: "", couponOffer: "", couponValue: 0, couponStatus: "none", lastCampaignAt: null,
  });
  const [draft, setDraft] = useState<Contact>(blankContact);
  const crmList = ws.contacts.filter((c) => {
    const q = crmQ.trim().toLowerCase();
    const matchesQ = !q || `${c.name} ${c.phone} ${c.email} ${c.tags.join(" ")} ${c.couponCode}`.toLowerCase().includes(q);
    if (!matchesQ) return false;
    if (crmFilter === "all") return true;
    if (crmFilter === "coupon") return c.couponStatus === "active";
    return segmentMembers(ws.contacts, crmFilter).some((x) => x.id === c.id)
      || (crmFilter === "banquet" && c.tags.some((t) => t.toLowerCase().includes("banquet")));
  });

  const saveDraft = () => {
    if (!draft.name.trim()) { p.toast("Give the guest a name first."); return; }
    if (draft.phone.replace(/\D/g, "").length < 10) { p.toast("Add a valid 10-digit phone number."); return; }
    p.act((s) => {
      const idx = s.contacts.findIndex((c) => c.id === draft.id);
      if (idx >= 0) s.contacts[idx] = { ...draft, name: draft.name.trim() };
      else s.contacts.unshift({ ...draft, name: draft.name.trim() });
    }, editing ? `Guest updated · ${draft.name.trim()}` : `Guest added · ${draft.name.trim()}`);
    setEditing(null); setShowAdd(false); setDraft(blankContact());
  };

  const exportCsv = () => {
    const rows = [
      ["name", "phone", "email", "birthday", "consent", "tags", "visits", "spend", "last_visit", "coupon_code", "coupon_status", "source"],
      ...ws.contacts.map((c) => [
        c.name, c.phone, c.email, c.birthday, c.consent ? "yes" : "no", c.tags.join(";"),
        String(c.visits), String(c.spend),
        c.lastVisit ? new Date(c.lastVisit).toISOString().slice(0, 10) : "",
        c.couponCode, c.couponStatus, c.source,
      ]),
    ];
    const csv = rows.map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(",")).join("\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
    const a = document.createElement("a");
    a.href = url; a.download = "guest-list.csv"; a.click();
    URL.revokeObjectURL(url);
    p.toast(`Exported ${ws.contacts.length} guests to guest-list.csv`);
  };

  const importCsv = (file: File) => {
    file.text().then((text) => {
      const lines = text.split(/\r?\n/).filter((l) => l.trim());
      if (lines.length < 2) { p.toast("That CSV looks empty — need a header row plus guests."); return; }
      const split = (line: string) => {
        const out: string[] = [];
        let cur = ""; let quoted = false;
        for (let i = 0; i < line.length; i++) {
          const ch = line[i];
          if (quoted) {
            if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; }
            else if (ch === '"') quoted = false;
            else cur += ch;
          } else if (ch === '"') quoted = true;
          else if (ch === ",") { out.push(cur.trim()); cur = ""; }
          else cur += ch;
        }
        out.push(cur.trim());
        return out;
      };
      const header = split(lines[0] ?? "").map((h) => h.toLowerCase());
      const col = (name: string) => header.indexOf(name);
      let added = 0;
      p.act((s) => {
        lines.slice(1).forEach((line) => {
          const v = split(line);
          const name = v[col("name")] ?? "";
          const phone = v[col("phone")] ?? "";
          if (!name || phone.replace(/\D/g, "").length < 10) return;
          if (s.contacts.some((c) => c.phone.replace(/\D/g, "").slice(-10) === phone.replace(/\D/g, "").slice(-10))) return;
          s.contacts.unshift({
            id: uid(), name, phone, email: v[col("email")] ?? "",
            birthday: (v[col("birthday")] ?? "").slice(-5),
            consent: (v[col("consent")] ?? "yes").toLowerCase() !== "no",
            tags: (v[col("tags")] ?? "").split(";").map((t) => t.trim()).filter(Boolean),
            visits: Number(v[col("visits")]) || 0, spend: Number(v[col("spend")]) || 0,
            lastVisit: null, joinedAt: Date.now(), source: "CSV import",
            couponCode: "", couponOffer: "", couponValue: 0, couponStatus: "none", lastCampaignAt: null,
          });
          added += 1;
        });
      }, `CSV import done · ${added} new guest${added === 1 ? "" : "s"} added (duplicates skipped)`);
    }).catch(() => p.toast("Couldn't read that file — try a plain .csv export."));
  };

  /* ----- campaign builder ----- */
  const [segment, setSegment] = useState<Segment>("all");
  const [channel, setChannel] = useState<Channel>("WhatsApp");
  const [templateName, setTemplateName] = useState(CAMPAIGN_TEMPLATES[0]!.name);
  const [offer, setOffer] = useState(CAMPAIGN_TEMPLATES[0]!.offer);
  const [offerHi, setOfferHi] = useState(CAMPAIGN_TEMPLATES[0]!.offerHi);
  const [previewLang, setPreviewLang] = useState<"en" | "hi">("en");
  const [scheduleAt, setScheduleAt] = useState("");
  const audience = segmentMembers(ws.contacts, segment);
  const optedOutCount = ws.contacts.filter((c) => !c.consent).length;
  const recentlyMessaged = audience.filter(
    (c) => c.lastCampaignAt !== null && now - c.lastCampaignAt < ws.settings.freqCapDays * DAY,
  ).length;
  const template = CAMPAIGN_TEMPLATES.find((t) => t.name === templateName) ?? CAMPAIGN_TEMPLATES[0]!;
  const previewBody = previewLang === "en"
    ? `Namaste {name}! ${brand} has something for you: ${offer}. Show code ${template.code} at billing. Valid this week. Reply STOP to opt out.`
    : `Namaste {name}! ${brand} ki taraf se aapke liye khaas offer: ${offerHi}. Billing par code ${template.code} dikhayein. Is hafte valid hai. Band karne ke liye STOP bhejein.`;

  const sendCampaign = (scheduled: boolean) => {
    if (audience.length === 0) { p.toast("No guests in this group agreed to offers yet — get signups from the table QR first."); return; }
    if (scheduled && !scheduleAt) { p.toast("Pick a date and time to schedule, or tap Send now."); return; }
    const n = audience.length;
    const openRate = channel === "WhatsApp" ? 0.82 : channel === "SMS" ? 0.55 : 0.38;
    const delivered = Math.max(1, Math.round(n * 0.96));
    const opened = Math.round(delivered * openRate);
    const redeemed = Math.round(opened * 0.28);
    const avgBill = 720;
    const campaign: Campaign = {
      id: uid(), name: `${templateName} → ${SEGMENT_LABELS[segment]}`, segment, channel,
      template: templateName, offer, code: template.code, couponValue: template.value,
      status: scheduled ? "scheduled" : "sent",
      scheduledAt: scheduled ? scheduleAt : "", createdAt: Date.now(),
      sentAt: scheduled ? null : Date.now(),
      audience: n, delivered: scheduled ? 0 : delivered,
      opened: scheduled ? 0 : opened, redeemed: scheduled ? 0 : redeemed,
      revenue: scheduled ? 0 : redeemed * avgBill,
    };
    p.act((s) => {
      s.campaigns.unshift(campaign);
      if (!scheduled) {
        const ids = new Set(audience.map((c) => c.id));
        s.contacts.forEach((c) => {
          if (!ids.has(c.id)) return;
          c.lastCampaignAt = Date.now();
          if (c.couponStatus !== "active" && template.value > 0) {
            c.couponCode = couponCodeFor(template.code, c.phone + c.name);
            c.couponOffer = offer;
            c.couponValue = template.value;
            c.couponStatus = "active";
          }
        });
        s.msgLog = [{
          id: uid(), at: Date.now(), channel, kind: "campaign",
          to: `${n} guests · ${SEGMENT_LABELS[segment]}`,
          body: previewBody.replace("{name}", "Guest"),
        }, ...s.msgLog].slice(0, 60);
      }
    }, scheduled
      ? `Campaign scheduled for ${new Date(scheduleAt).toLocaleString("en-IN")} · ${n} guests (demo)`
      : `Campaign sent (demo) · ${delivered} delivered · ${opened} opened · ${redeemed} redeemed · ${money(redeemed * avgBill)} in sales from it`);
  };

  const sendScheduledNow = (c: Campaign) => {
    const members = segmentMembers(ws.contacts, c.segment);
    const n = members.length;
    const openRate = c.channel === "WhatsApp" ? 0.82 : c.channel === "SMS" ? 0.55 : 0.38;
    const delivered = Math.max(1, Math.round(n * 0.96));
    const opened = Math.round(delivered * openRate);
    const redeemed = Math.round(opened * 0.28);
    p.act((s) => {
      const x = s.campaigns.find((y) => y.id === c.id);
      if (x) {
        x.status = "sent"; x.sentAt = Date.now(); x.audience = n;
        x.delivered = delivered; x.opened = opened; x.redeemed = redeemed;
        x.revenue = redeemed * 720;
      }
      const ids = new Set(members.map((m) => m.id));
      s.contacts.forEach((contact) => {
        if (!ids.has(contact.id)) return;
        contact.lastCampaignAt = Date.now();
        if (contact.couponStatus !== "active" && c.couponValue > 0) {
          contact.couponCode = couponCodeFor(c.code, contact.phone + contact.name);
          contact.couponOffer = c.offer;
          contact.couponValue = c.couponValue;
          contact.couponStatus = "active";
        }
      });
      s.msgLog = [{ id: uid(), at: Date.now(), channel: c.channel, kind: "campaign", to: `${n} guests`, body: c.offer }, ...s.msgLog].slice(0, 60);
    }, `Scheduled campaign sent (demo) · ${redeemed} redeemed · ${money(redeemed * 720)} in sales from it`);
  };

  const sections: { id: LoyaltySection; label: string; icon: typeof Gift }[] = [
    { id: "overview", label: "Results", icon: BarChart3 },
    { id: "qr", label: "QR Rewards", icon: QrCode },
    { id: "crm", label: "Guest list", icon: Users },
    { id: "slow", label: "Slow Hours", icon: Clock },
    { id: "campaigns", label: "Campaigns", icon: Megaphone },
  ];

  const contactForm = (isEdit: boolean) => (
    <form className={`${card} mb-4`} aria-label={isEdit ? "Edit guest" : "Add guest"}
      onSubmit={(e) => { e.preventDefault(); saveDraft(); }}>
      <h3 className="mb-3 font-extrabold">{isEdit ? `Edit guest — ${draft.name}` : "Add a guest"}</h3>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block text-sm font-bold">Name *
          <input aria-label="Guest name" className={`${inputCls} mt-1`} value={draft.name}
            onChange={(e) => setDraft({ ...draft, name: e.target.value })} placeholder="e.g. Simran Kaur" />
        </label>
        <label className="block text-sm font-bold">Phone *
          <input aria-label="Guest phone" type="tel" className={`${inputCls} mt-1`} value={draft.phone}
            onChange={(e) => setDraft({ ...draft, phone: e.target.value })} placeholder="+91 …" />
        </label>
        <label className="block text-sm font-bold">Email
          <input aria-label="Guest email" type="email" className={`${inputCls} mt-1`} value={draft.email}
            onChange={(e) => setDraft({ ...draft, email: e.target.value })} placeholder="guest@example.com" />
        </label>
        <label className="block text-sm font-bold">Birthday (MM-DD)
          <input aria-label="Guest birthday month day" className={`${inputCls} mt-1`} value={draft.birthday}
            onChange={(e) => setDraft({ ...draft, birthday: e.target.value })} placeholder="12-25" />
        </label>
        <label className="block text-sm font-bold">Tags (comma separated)
          <input aria-label="Guest tags" className={`${inputCls} mt-1`} value={draft.tags.join(", ")}
            onChange={(e) => setDraft({ ...draft, tags: e.target.value.split(",").map((t) => t.trim()).filter(Boolean) })}
            placeholder="regular, family" />
        </label>
        <div className="grid grid-cols-2 gap-3">
          <label className="block text-sm font-bold">Visits
            <input aria-label="Guest visits" type="number" min={0} className={`${inputCls} mt-1`} value={draft.visits}
              onChange={(e) => setDraft({ ...draft, visits: Math.max(0, Number(e.target.value) || 0) })} />
          </label>
          <label className="block text-sm font-bold">Total spend ₹
            <input aria-label="Guest total spend" type="number" min={0} step={10} className={`${inputCls} mt-1`} value={draft.spend}
              onChange={(e) => setDraft({ ...draft, spend: Math.max(0, Number(e.target.value) || 0) })} />
          </label>
        </div>
      </div>
      <label className="mt-3 flex cursor-pointer items-center gap-2 text-sm font-semibold">
        <input aria-label="Guest agreed to offers" type="checkbox" className="h-5 w-5 accent-[var(--accent)]"
          checked={draft.consent} onChange={(e) => setDraft({ ...draft, consent: e.target.checked })} />
        Agreed to WhatsApp/SMS/email offers (untick = never message them)
      </label>
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="submit" className={btnPrimary}><Check size={16} /> {isEdit ? "Save guest" : "Add guest"}</button>
        <button type="button" className={btnGhost} onClick={() => { setEditing(null); setShowAdd(false); setDraft(blankContact()); }}>Cancel</button>
      </div>
    </form>
  );

  return (
    <div>
      <div className="mb-4 ink-band rounded-lg p-5 text-[var(--on-ink)]">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="flex items-center gap-2 text-2xl font-extrabold"><Gift className="text-[var(--brass-bright)]" /> Loyalty & Marketing Automation</h2>
            <p className="mt-1 max-w-2xl text-[var(--on-ink-dim)]">
              Guests scan the table QR, join Rewards and get a welcome coupon. You build a guest list you own,
              see your slowest hours, and send offers that fill empty tables — all shown as a demo here — no real messages are sent.
            </p>
          </div>
          <div className="rounded-lg bg-white/10 px-4 py-3 text-center">
            <div className="mono text-3xl font-extrabold">{ws.contacts.length}</div>
            <div className="text-sm font-bold text-[var(--on-ink-dim)]">Guests captured</div>
            <div className="text-sm font-semibold text-[var(--brass-bright)]">{optedIn.length} want offers</div>
          </div>
        </div>
        <nav className="mt-4 flex flex-wrap gap-2" aria-label="Loyalty sections">
          {sections.map(({ id, label, icon: Icon }) => (
            <button key={id} type="button" aria-pressed={p.section === id} onClick={() => p.setSection(id)}
              className={`inline-flex items-center gap-2 rounded-md px-4 py-2 font-bold active:scale-[0.97] ${p.section === id ? "bg-[var(--accent)] text-white" : "bg-white/10 text-[var(--on-ink)]"}`}>
              <Icon size={16} /> {label}
            </button>
          ))}
        </nav>
      </div>

      {p.section === "overview" && (
        <div>
          <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
            {([
              ["Contacts captured", String(ws.contacts.length), `${joined30} joined in last 30 days (${growthPct >= 0 ? "+" : ""}${growthPct}% vs prior month)`],
              ["Coupon redemptions", String(couponsRedeemed), `${couponsIssued} welcome coupons issued · redeemable at POS`],
              ["Campaign revenue (demo)", money(campaignRevenue), `${ws.campaigns.filter((c) => c.status === "sent").length} demo campaigns sent`],
              ["Repeat-visit rate", `${repeatRate}%`, "guests with 2+ visits"],
            ] as const).map(([label, value, sub]) => (
              <div key={label} className={card}>
                <div className="text-sm font-bold text-[var(--dim)]">{label}</div>
                <div className="mono text-3xl font-extrabold text-[var(--accent)]">{value}</div>
                <div className="text-sm text-[var(--dim)]">{sub}</div>
              </div>
            ))}
          </div>
          <div className="grid gap-4 lg:grid-cols-2">
            <section className={card} aria-label="Slow hour occupancy before and after">
              <h3 className="mb-1 font-extrabold">Empty-table problem, before vs after a campaign (demo estimate)</h3>
              <p className="mb-3 text-sm text-[var(--dim)]">
                Your slowest slots ({slowest.slice(0, 2).map((x) => `${x.day} ${hourLabel(x.hour)}`).join(", ")}) run at about {occupancyBefore}% of peak
                ({busiest.day} {hourLabel(busiest.hour)}). A slow-hour offer could lift them to about {occupancyAfter}%.
              </p>
              {([["Before campaign", occupancyBefore, "var(--red)"], ["After slow-hour offer", occupancyAfter, "var(--green)"]] as const).map(([label, v, color]) => (
                <div key={label} className="mb-2">
                  <div className="flex justify-between text-sm font-bold"><span>{label}</span><span className="mono">{v}% full</span></div>
                  <div className="mt-0.5 h-4 rounded-full bg-[var(--surface2)]">
                    <div className="h-full rounded-full transition-all" style={{ width: `${v}%`, background: color }} />
                  </div>
                </div>
              ))}
              <button type="button" className={`${btnPrimary} mt-2`} onClick={() => p.setSection("slow")}>
                <Clock size={16} /> See slow hours & suggested offer
              </button>
            </section>
            <section className={card} aria-label="Recent demo messages">
              <h3 className="mb-2 flex items-center gap-2 font-extrabold"><Send size={18} className="text-[var(--accent)]" /> Demo message list</h3>
              <ul className="space-y-2 text-sm">
                {ws.msgLog.slice(0, 6).map((m) => (
                  <li key={m.id} className="rounded-md bg-[var(--surface2)] p-3">
                    <div className="font-bold">{m.channel} → {m.to} <span className="font-semibold text-[var(--dim)]">· {new Date(m.at).toLocaleDateString("en-IN", { day: "numeric", month: "short" })} {timeFmt(m.at)}</span></div>
                    <div className="text-[var(--dim)]">{m.body}</div>
                  </li>
                ))}
                {ws.msgLog.length === 0 && <li className="text-[var(--dim)]">No messages yet — claim a QR reward or send a campaign.</li>}
              </ul>
              <p className="mt-3 flex items-start gap-2 text-sm text-[var(--dim)]">
                <ShieldCheck size={16} className="mt-0.5 shrink-0 text-[var(--green)]" />
                Demo only: nothing is actually sent. In the live version, offers go by WhatsApp, SMS or email — only to guests who agreed to receive them.
              </p>
            </section>
          </div>
          <div className="mt-4 grid gap-3 sm:grid-cols-3">
            {([
              ["1 · Capture", "Table QR → Join Rewards → welcome coupon on WhatsApp/SMS/email.", "qr"],
              ["2 · Understand", "Guest groups + slow hours from your own bills.", "slow"],
              ["3 · Fill tables", "Send a slow-hour or birthday offer to the right guests.", "campaigns"],
            ] as [string, string, LoyaltySection][]).map(([title, body, sec]) => (
              <button key={title} type="button" onClick={() => p.setSection(sec)}
                className="rounded-lg border border-[var(--border)] bg-[var(--surface)] p-4 text-left active:scale-[0.99]">
                <span className="block font-extrabold text-[var(--accent)]">{title}</span>
                <span className="mt-1 block text-sm text-[var(--dim)]">{body}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {p.section === "qr" && (
        <div className="grid gap-4 lg:grid-cols-[420px_1fr]">
          <div className="mx-auto w-full max-w-md">
            <p className="mb-3 text-center text-sm text-[var(--dim)]">
              Guest view: they scan the table QR, tap Join Rewards on the menu, and land here.
            </p>
            <div className="rounded-[2rem] border-4 border-[var(--ink)] bg-[var(--bg)] p-4 shadow-xl">
              <div className="mb-1 flex items-center justify-between gap-2">
                <div className="text-xl font-extrabold">{brand}</div>
                <span className="rounded-full bg-[var(--accent)] px-2.5 py-1 text-xs font-extrabold text-[var(--on-accent)]">REWARDS</span>
              </div>
              <div className="ink-band mb-3 rounded-lg p-4 text-center">
                <Gift size={30} className="mx-auto mb-1 text-[var(--brass-bright)]" />
                <div className="text-lg font-extrabold">{ws.settings.welcomeOffer}</div>
                <div className="text-sm text-[var(--on-ink-dim)]">Worth {money(ws.settings.welcomeValue)} · join in 20 seconds, no app download</div>
              </div>
              {!claimed ? (
                <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); claimReward(); }} aria-label="Join Rewards form">
                  <label className="block text-sm font-bold">Your table
                    <select aria-label="Rewards table" className={`${inputCls} mt-1`} value={qrTable}
                      onChange={(e) => { setQrTable(e.target.value); p.setFocusTable(e.target.value); }}>
                      {ws.tables.map((t) => <option key={t.id} value={t.id}>{t.name} · {t.zone}</option>)}
                    </select>
                  </label>
                  <label className="block text-sm font-bold">Your name *
                    <input aria-label="Rewards guest name" className={`${inputCls} mt-1`} value={qrName}
                      onChange={(e) => setQrName(e.target.value)} placeholder="e.g. Simran Kaur" />
                  </label>
                  <label className="block text-sm font-bold">Mobile number (WhatsApp) *
                    <input aria-label="Rewards guest phone" type="tel" className={`${inputCls} mt-1`} value={qrPhone}
                      onChange={(e) => setQrPhone(e.target.value)} placeholder="+91 …" />
                  </label>
                  <label className="block text-sm font-bold">Email (optional)
                    <input aria-label="Rewards guest email" type="email" className={`${inputCls} mt-1`} value={qrEmail}
                      onChange={(e) => setQrEmail(e.target.value)} placeholder="you@example.com" />
                  </label>
                  <label className="block text-sm font-bold">Birthday (optional — for a birthday treat)
                    <input aria-label="Rewards guest birthday" type="date" className={`${inputCls} mt-1`} value={qrBday}
                      onChange={(e) => setQrBday(e.target.value)} />
                  </label>
                  <label className="flex cursor-pointer items-start gap-2 text-sm font-semibold">
                    <input aria-label="Agree to receive offers" type="checkbox" className="mt-0.5 h-5 w-5 shrink-0 accent-[var(--accent)]"
                      checked={qrConsent} onChange={(e) => setQrConsent(e.target.checked)} />
                    <span>Yes, send my coupon and occasional offers on WhatsApp/SMS/email. I can reply STOP anytime.</span>
                  </label>
                  {qrError && <p className="text-sm font-bold text-[var(--red)]" role="alert">{qrError}</p>}
                  <button type="submit" className={`${btnPrimary} w-full py-3 text-lg`}>
                    <Gift size={20} /> Claim my welcome offer
                  </button>
                </form>
              ) : (
                <div className="text-center" aria-label="Coupon claimed">
                  <div className="mb-2 flex justify-center"><span className="flex h-14 w-14 items-center justify-center rounded-full bg-[var(--green)] text-white"><Check size={30} /></span></div>
                  <h3 className="text-xl font-extrabold">You're in, {claimed.name.split(" ")[0]}!</h3>
                  <p className="mb-3 text-sm text-[var(--dim)]">{ws.settings.welcomeOffer}. Show this code at billing:</p>
                  <div className="mono rounded-lg border-2 border-dashed border-[var(--accent)] bg-[var(--surface)] px-4 py-4 text-3xl font-extrabold tracking-wider text-[var(--accent)]">
                    {claimed.code}
                  </div>
                  <p className="mt-3 text-sm text-[var(--dim)]">
                    Confirmation sent on WhatsApp + SMS{qrEmail ? " + email" : ""} (demo — see the message list).
                  </p>
                  <div className="mt-4 grid grid-cols-2 gap-2">
                    <button type="button" className={btnGhost} onClick={async () => {
                      try { await navigator.clipboard.writeText(claimed.code); p.toast("Coupon code copied."); }
                      catch { p.toast("Copy blocked — note the code from the screen."); }
                    }}><Copy size={16} /> Copy code</button>
                    <button type="button" className={btnPrimary} onClick={() => p.go("pos")}>
                      <Receipt size={16} /> Redeem at POS
                    </button>
                  </div>
                  <button type="button" className="mt-3 text-sm font-bold text-[var(--accent)] underline"
                    onClick={() => { setClaimed(null); setQrName(""); setQrPhone(""); setQrEmail(""); setQrBday(""); setQrConsent(false); }}>
                    Try another guest signup
                  </button>
                </div>
              )}
            </div>
          </div>
          <div className="space-y-4">
            <section className={card} aria-label="Welcome offer settings">
              <h3 className="mb-1 font-extrabold">Welcome offer (editable)</h3>
              <p className="mb-3 text-sm text-[var(--dim)]">This is what every new Rewards member gets. Change it and the guest screen, coupon and POS value update instantly.</p>
              <div className="grid gap-3 sm:grid-cols-[1fr_140px]">
                <label className="block text-sm font-bold">Offer text
                  <input aria-label="Welcome offer text" className={`${inputCls} mt-1`} value={ws.settings.welcomeOffer}
                    onChange={(e) => p.act((s) => { s.settings.welcomeOffer = e.target.value; })} />
                </label>
                <label className="block text-sm font-bold">Value at POS ₹
                  <input aria-label="Welcome offer value in rupees" type="number" min={0} step={10} className={`${inputCls} mt-1`}
                    value={ws.settings.welcomeValue}
                    onChange={(e) => { if (e.target.value === "") return; p.act((s) => { s.settings.welcomeValue = Math.max(0, Number(e.target.value) || 0); }); }} />
                </label>
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                {["Free starter on your next visit", "Free dessert with your meal", "₹100 off your first bill", "Free sweet lassi on your next visit"].map((o) => (
                  <button key={o} type="button" className={chip(ws.settings.welcomeOffer === o)}
                    onClick={() => p.act((s) => { s.settings.welcomeOffer = o; }, `Welcome offer set · ${o}`)}>{o}</button>
                ))}
              </div>
            </section>
            <section className={card} aria-label="Confirmation message log">
              <h3 className="mb-2 flex items-center gap-2 font-extrabold"><MessageCircle size={18} className="text-[var(--green)]" /> Confirmation log (demo)</h3>
              <ul className="space-y-2 text-sm">
                {ws.msgLog.filter((m) => m.kind === "welcome").slice(0, 5).map((m) => (
                  <li key={m.id} className="rounded-md bg-[var(--surface2)] p-3">
                    <div className="font-bold">{m.channel} → {m.to}</div>
                    <div className="text-[var(--dim)]">{m.body}</div>
                  </li>
                ))}
                {ws.msgLog.every((m) => m.kind !== "welcome") && (
                  <li className="text-[var(--dim)]">Claim a reward on the phone and the WhatsApp/SMS/email confirmations appear here.</li>
                )}
              </ul>
              <p className="mt-3 text-sm text-[var(--dim)]">
                New signups land straight in the <button type="button" className="font-bold text-[var(--accent)] underline" onClick={() => p.setSection("crm")}>Guest list</button> with
                birthday, visits and coupon status — then redeem the code in <button type="button" className="font-bold text-[var(--accent)] underline" onClick={() => p.go("pos")}>Order</button>.
              </p>
            </section>
          </div>
        </div>
      )}

      {p.section === "crm" && (
        <div>
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <label className="relative min-w-[220px] flex-1">
              <Search size={18} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--dim)]" />
              <input aria-label="Search guests" className={`${inputCls} pl-10`} placeholder="Search name, phone, tag, coupon code…"
                value={crmQ} onChange={(e) => setCrmQ(e.target.value)} />
            </label>
            <button type="button" className={btnPrimary} onClick={() => { setDraft(blankContact()); setEditing(null); setShowAdd(!showAdd); }}>
              <Plus size={16} /> Add guest
            </button>
            <button type="button" className={btnGhost} onClick={exportCsv}><Download size={16} /> Export CSV</button>
            <label className={`${btnGhost} cursor-pointer`}>
              <Upload size={16} /> Import CSV
              <input aria-label="Import guests from CSV" type="file" accept=".csv,text/csv" className="hidden"
                onChange={(e) => { const f = e.target.files?.[0]; if (f) importCsv(f); e.target.value = ""; }} />
            </label>
          </div>
          <p className="mb-3 text-sm text-[var(--dim)]">
            These are sample guests so you can try everything at once — edit or delete them, and real QR signups join this list automatically.
            Spreadsheet columns: name, phone, email, birthday, agreed-to-offers (yes/no), tags.
          </p>
          <div className="mb-4 flex flex-wrap gap-2" role="group" aria-label="Guest filters">
            {([
              ["all", `All guests (${ws.contacts.length})`],
              ["lapsed", `Not visited in 30+ days (${segmentMembers(ws.contacts, "lapsed").length})`],
              ["birthday", `Birthdays this week (${segmentMembers(ws.contacts, "birthday").length})`],
              ["high", `High spenders (${segmentMembers(ws.contacts, "high").length})`],
              ["coupon", `Coupon active (${ws.contacts.filter((c) => c.couponStatus === "active").length})`],
            ] as const).map(([id, label]) => (
              <button key={id} type="button" aria-pressed={crmFilter === id} className={chip(crmFilter === id)}
                onClick={() => setCrmFilter(id)}>{label}</button>
            ))}
          </div>
          {(showAdd || editing) && contactForm(!!editing)}
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {crmList.map((c) => {
              const bdayIn = birthdayInDays(c.birthday);
              return (
                <article key={c.id} className={`${card} ${c.consent ? "" : "opacity-60"}`}>
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h3 className="truncate font-extrabold">{c.name}</h3>
                      <div className="text-sm text-[var(--dim)]">{c.phone}{c.email ? ` · ${c.email}` : ""}</div>
                    </div>
                    <span className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-bold text-white ${c.consent ? "bg-[var(--green)]" : "bg-[var(--red)]"}`}>
                      {c.consent ? "Wants offers" : "No offers"}
                    </span>
                  </div>
                  <div className="mono mt-3 grid grid-cols-3 gap-2 text-center text-sm">
                    <div className="rounded-md bg-[var(--surface2)] p-2"><div className="font-extrabold">{c.visits}</div><div className="text-xs text-[var(--dim)]">Visits</div></div>
                    <div className="rounded-md bg-[var(--surface2)] p-2"><div className="font-extrabold">{money(c.spend)}</div><div className="text-xs text-[var(--dim)]">Spend</div></div>
                    <div className="rounded-md bg-[var(--surface2)] p-2">
                      <div className="font-extrabold">{c.lastVisit ? `${Math.floor((now - c.lastVisit) / DAY)}d ago` : "—"}</div>
                      <div className="text-xs text-[var(--dim)]">Last visit</div>
                    </div>
                  </div>
                  <div className="mt-2 flex flex-wrap gap-1.5 text-xs font-semibold">
                    <span className="rounded-full bg-[var(--surface2)] px-2 py-1">Via {c.source}</span>
                    {c.birthday && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-[var(--surface2)] px-2 py-1">
                        <Cake size={12} /> {c.birthday}{bdayIn !== null && bdayIn <= 7 ? ` · in ${bdayIn}d!` : ""}
                      </span>
                    )}
                    {isLapsed(c) && <span className="rounded-full bg-[var(--amber)] px-2 py-1 text-white">Lapsed 30+ days</span>}
                    {isHighSpender(c) && <span className="rounded-full bg-[var(--accent)] px-2 py-1 text-[var(--on-accent)]">High spender</span>}
                    {c.tags.map((t) => <span key={t} className="rounded-full border border-[var(--border)] px-2 py-1">{t}</span>)}
                  </div>
                  {c.couponStatus !== "none" && (
                    <div className="mt-2 rounded-md border border-dashed border-[var(--accent)] bg-[var(--surface2)] px-3 py-2 text-sm">
                      <span className="mono font-extrabold text-[var(--accent)]">{c.couponCode}</span>
                      <span className="font-semibold"> · {c.couponOffer} · {money(c.couponValue)} off · </span>
                      <span className={`font-bold ${c.couponStatus === "active" ? "text-[var(--green)]" : "text-[var(--dim)]"}`}>{c.couponStatus}</span>
                    </div>
                  )}
                  <div className="mt-3 flex flex-wrap gap-2">
                    <button type="button" className={`${btnGhost} !py-1.5 text-sm`}
                      onClick={() => { setDraft({ ...c, tags: [...c.tags] }); setEditing(c); setShowAdd(false); }}>
                      Edit
                    </button>
                    <button type="button" className={`${btnGhost} !py-1.5 text-sm`}
                      onClick={() => p.act((s) => {
                        const x = s.contacts.find((y) => y.id === c.id);
                        if (x) x.consent = !x.consent;
                      }, c.consent ? `${c.name} will never be messaged` : `${c.name} wants offers again`)}>
                      {c.consent ? "Stop offers" : "Allow offers"}
                    </button>
                    {c.couponStatus === "active" && (
                      <button type="button" className={`${btnGhost} !py-1.5 text-sm`} onClick={() => p.go("pos")}>
                        <Ticket size={14} /> Redeem at POS
                      </button>
                    )}
                    <button type="button" aria-label={`Delete guest ${c.name}`}
                      className="ml-auto flex h-9 w-9 items-center justify-center rounded-full text-[var(--red)]"
                      onClick={() => p.act((s) => { s.contacts = s.contacts.filter((x) => x.id !== c.id); }, `Guest removed · ${c.name}`)}>
                      <Trash2 size={16} />
                    </button>
                  </div>
                </article>
              );
            })}
            {crmList.length === 0 && (
              <p className="rounded-lg border border-dashed border-[var(--border)] py-10 text-center text-[var(--dim)] md:col-span-2 xl:col-span-3">
                No guests match. Clear the search, pick another filter, or capture a signup in QR Rewards.
              </p>
            )}
          </div>
        </div>
      )}

      {p.section === "slow" && (
        <div className="grid gap-4 lg:grid-cols-[1fr_360px]">
          <section className={card} aria-label="Orders by weekday and hour">
            <h3 className="mb-1 font-extrabold">When are your tables empty?</h3>
            <p className="mb-3 text-sm text-[var(--dim)]">
              Orders by day and hour (9 AM–9 PM across the top), from {ws.orders.filter((o) => o.status === "completed").length} demo bills
              (today + past 4 weeks). Darker = busier. The pale slots are where offers earn their money.
            </p>
            <div className="pb-1">
              <div>
                <div className="mb-1 grid grid-cols-[34px_repeat(13,minmax(0,1fr))] gap-0.5 text-center text-[9px] font-bold text-[var(--dim)] sm:gap-1 sm:text-[10px]">
                  <span />
                  {Array.from({ length: 13 }, (_, i) => <span key={i} className="min-w-0">{(i + 9) > 12 ? (i + 9) - 12 : i + 9}</span>)}
                </div>
                {heat.map((row, d) => (
                  <div key={dayNames[d]} className="mb-1 grid grid-cols-[34px_repeat(13,minmax(0,1fr))] items-center gap-0.5 sm:gap-1">
                    <span className="text-sm font-extrabold">{dayNames[d]}</span>
                    {row.map((n, hi) => {
                      const isSlow = slowest.some((x) => x.day === dayNames[d] && x.hour === hi + 9);
                      return (
                        <span key={hi} title={`${dayNames[d]} ${hourLabel(hi + 9)} — ${n} orders`}
                          className={`flex h-8 min-w-0 items-center justify-center rounded-md text-[11px] font-bold sm:h-9 sm:rounded-lg sm:text-xs ${isSlow ? "ring-2 ring-[var(--red)]" : ""}`}
                          style={{
                            background: `color-mix(in srgb, var(--accent) ${Math.round((n / heatMax) * 100)}%, var(--surface2))`,
                            color: n / heatMax > 0.55 ? "var(--on-ink)" : "var(--text)",
                          }}>
                          {n}
                        </span>
                      );
                    })}
                  </div>
                ))}
              </div>
            </div>
            <p className="mt-2 text-sm text-[var(--dim)]">
              Peak: <strong className="text-[var(--text)]">{busiest.day} {hourLabel(busiest.hour)}</strong> ({busiest.n} orders in the window).
              Red-ringed boxes are your 5 slowest open hours.
            </p>
          </section>
          <div className="space-y-4">
            <section className="rounded-lg border-2 border-[var(--accent)] bg-[var(--surface)] p-4" aria-label="Slow hour suggestion">
              <h3 className="mb-2 flex items-center gap-2 font-extrabold"><Sparkles className="text-[var(--accent)]" /> Suggestion</h3>
              <p className="text-sm">
                Your quietest window is <strong>{slowest[0]?.day} around {slowest[0] ? hourLabel(slowest[0].hour) : "3 PM"}</strong> —
                roughly {occupancyBefore}% of peak. Send a <strong>Slow-hour BOGO</strong> to guests who want offers the same morning
                (or the evening before), valid {slowest[0] ? hourLabel(Math.max(11, slowest[0].hour - 1)) : "2 PM"}–{slowest[0] ? hourLabel(Math.min(21, slowest[0].hour + 2)) : "5 PM"},
                so the offer lands before guests decide where to eat. Possible lift: tables {occupancyBefore}% → {occupancyAfter}% full in that window.
              </p>
              <ul className="mt-3 space-y-1.5 text-sm">
                {slowest.map((x) => (
                  <li key={`${x.day}-${x.hour}`} className="flex justify-between rounded-lg bg-[var(--surface2)] px-3 py-1.5">
                    <span className="font-bold">{x.day} {hourLabel(x.hour)}</span>
                    <span className="mono">{x.n} orders · {Math.round((x.n / heatMax) * 100)}% of peak</span>
                  </li>
                ))}
              </ul>
              <button type="button" className={`${btnPrimary} mt-3 w-full`} onClick={() => {
                const t = CAMPAIGN_TEMPLATES[0]!;
                setTemplateName(t.name); setSegment("all"); setChannel("WhatsApp");
                setOffer(`${t.offer} (${slowest[0]?.day ?? "weekday"} ${slowest[0] ? hourLabel(Math.max(11, slowest[0].hour - 1)) : "2 PM"}–${slowest[0] ? hourLabel(Math.min(21, slowest[0].hour + 2)) : "5 PM"})`);
                setOfferHi(t.offerHi);
                p.setSection("campaigns");
                p.toast("Slow-hour campaign drafted — review and send (demo).");
              }}>
                <Megaphone size={16} /> Create slow-hour campaign
              </button>
            </section>
            <section className={card} aria-label="How slow hour detection works">
              <h3 className="mb-2 font-extrabold">How this works live</h3>
              <ul className="space-y-2 text-sm text-[var(--dim)]">
                <li className="flex gap-2"><Check size={16} className="mt-0.5 shrink-0 text-[var(--green)]" /> Every bill updates this chart automatically — no extra data entry.</li>
                <li className="flex gap-2"><Check size={16} className="mt-0.5 shrink-0 text-[var(--green)]" /> Offers only go to guests who joined Rewards and agreed to receive them.</li>
                <li className="flex gap-2"><Check size={16} className="mt-0.5 shrink-0 text-[var(--green)]" /> Redemption at POS closes the loop, so you see exactly which offer filled which hour.</li>
              </ul>
            </section>
          </div>
        </div>
      )}

      {p.section === "campaigns" && (
        <div className="grid gap-4 lg:grid-cols-[1fr_380px]">
          <section className={card} aria-label="Campaign builder">
            <h3 className="mb-1 flex items-center gap-2 text-lg font-extrabold"><Megaphone size={20} className="text-[var(--accent)]" /> Campaign builder</h3>
            <p className="mb-4 text-sm text-[var(--dim)]">
              Demo sending — no real WhatsApp, SMS or email leaves this demo. In the live version your offers go out for real, only to guests who agreed.
            </p>
            <div className="space-y-4">
              <div>
                <span className="mb-1.5 block text-sm font-extrabold">1 · Offer template</span>
                <div className="flex flex-wrap gap-2">
                  {CAMPAIGN_TEMPLATES.map((t) => (
                    <button key={t.name} type="button" aria-pressed={templateName === t.name} className={chip(templateName === t.name)}
                      onClick={() => { setTemplateName(t.name); setOffer(t.offer); setOfferHi(t.offerHi); setSegment(t.segment); }}>
                      {t.name}
                    </button>
                  ))}
                </div>
              </div>
              <label className="block text-sm font-bold">Offer text (English)
                <input aria-label="Campaign offer text" className={`${inputCls} mt-1`} value={offer} onChange={(e) => setOffer(e.target.value)} />
              </label>
              <label className="block text-sm font-bold">Offer text (Roman Hindi)
                <input aria-label="Campaign offer text Roman Hindi" className={`${inputCls} mt-1`} value={offerHi} onChange={(e) => setOfferHi(e.target.value)} />
              </label>
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="block text-sm font-bold">2 · Which guests
                  <select aria-label="Which guests get this offer" className={`${inputCls} mt-1`} value={segment}
                    onChange={(e) => setSegment(e.target.value as Segment)}>
                    {(Object.keys(SEGMENT_LABELS) as Segment[]).filter((k) => k !== "banquet").map((k) => (
                      <option key={k} value={k}>{SEGMENT_LABELS[k]} ({segmentMembers(ws.contacts, k).length})</option>
                    ))}
                  </select>
                </label>
                <label className="block text-sm font-bold">3 · Channel
                  <select aria-label="Campaign channel" className={`${inputCls} mt-1`} value={channel}
                    onChange={(e) => setChannel(e.target.value as Channel)}>
                    <option>WhatsApp</option><option>SMS</option><option>Email</option>
                  </select>
                </label>
              </div>
              <div className="rounded-md bg-[var(--surface2)] p-3 text-sm">
                <div className="flex flex-wrap gap-x-4 gap-y-1 font-semibold">
                  <span><Users size={14} className="mr-1 inline" /> Guests: {audience.length} who want offers</span>
                  <span className="text-[var(--dim)]">{optedOutCount} guest{optedOutCount === 1 ? "" : "s"} who said no to offers {optedOutCount === 1 ? "is" : "are"} left out automatically</span>
                  <span className="text-[var(--dim)]">Coupon: <span className="mono font-bold text-[var(--accent)]">{template.code}</span>{template.value ? ` · ${money(template.value)} off at POS` : ""}</span>
                </div>
                {recentlyMessaged > 0 && (
                  <p className="mt-2 flex items-start gap-2 font-semibold text-[var(--amber)]" role="alert">
                    <AlertTriangle size={16} className="mt-0.5 shrink-0" />
                    Careful: {recentlyMessaged} of these guests already got an offer in the last {ws.settings.freqCapDays} days.
                    Sending again risks opt-outs — consider a smaller segment or waiting.
                  </p>
                )}
                {audience.length === 0 && (
                  <p className="mt-2 font-semibold text-[var(--red)]">Nobody in this group agreed to offers yet. Get signups from the table QR, or pick another group.</p>
                )}
              </div>
              <div>
                <span className="mb-1.5 block text-sm font-extrabold">4 · Message preview</span>
                <div className="mb-2 flex overflow-hidden rounded-full border border-[var(--border)] w-fit" role="group" aria-label="Preview language">
                  {([["en", "English"], ["hi", "Roman Hindi"]] as const).map(([l, label]) => (
                    <button key={l} type="button" aria-pressed={previewLang === l} onClick={() => setPreviewLang(l)}
                      className={`px-3 py-1.5 text-sm font-bold ${previewLang === l ? "bg-[var(--accent)] text-[var(--on-accent)]" : "bg-[var(--surface)]"}`}>
                      {label}
                    </button>
                  ))}
                </div>
                <div className="max-w-md rounded-lg rounded-tl-sm bg-[var(--chat-bubble)] p-3 text-sm text-[var(--chat-ink)] shadow-sm">
                  <div className="mb-1 flex items-center gap-1.5 text-xs font-bold text-[var(--veg-deep)]">
                    {channel === "Email" ? <Mail size={13} /> : <MessageCircle size={13} />} {brand} · {channel} (demo)
                  </div>
                  {previewBody.replace("{name}", audience[0]?.name.replace("Demo guest — ", "").split(" ")[0] ?? "Guest")}
                </div>
              </div>
              <div>
                <span className="mb-1.5 block text-sm font-extrabold">5 · Send</span>
                <div className="flex flex-wrap items-end gap-2">
                  <button type="button" className={`${btnPrimary} px-5 py-3`} disabled={audience.length === 0} title={audience.length === 0 ? "No guests in this group agreed to offers — pick another group" : undefined}
                    onClick={() => sendCampaign(false)}>
                    <Send size={18} /> Send now to {audience.length} guests (demo)
                  </button>
                  <label className="block text-sm font-bold">Or schedule for
                    <input aria-label="Schedule campaign date and time" type="datetime-local" className={`${inputCls} mt-1`}
                      value={scheduleAt} onChange={(e) => setScheduleAt(e.target.value)} />
                  </label>
                  <button type="button" className={btnGhost} disabled={audience.length === 0} title={audience.length === 0 ? "No guests in this group agreed to offers — pick another group" : undefined} onClick={() => sendCampaign(true)}>
                    <CalendarDays size={16} /> Schedule
                  </button>
                </div>
                {audience.length === 0 && <p className="mt-2 text-sm font-semibold text-[var(--red)]">No guests in this group agreed to offers, so sending is off — pick another group above.</p>}
                <p className="mt-2 flex items-start gap-2 text-sm text-[var(--dim)]">
                  <ShieldCheck size={16} className="mt-0.5 shrink-0 text-[var(--green)]" />
                  Guest-friendly rules: only guests who agreed, STOP is honoured at once, and you are warned if a guest got an offer in the last {ws.settings.freqCapDays} days,
                  and every message carries the opt-out line. Cap is editable in Setup.
                </p>
              </div>
            </div>
          </section>

          <section aria-label="Campaign history">
            <h3 className="mb-2 font-extrabold">Campaigns ({ws.campaigns.length})</h3>
            <div className="space-y-3">
              {ws.campaigns.map((c) => (
                <article key={c.id} className={card}>
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <h4 className="font-extrabold">{c.name}</h4>
                      <div className="text-sm text-[var(--dim)]">
                        {c.channel} · {SEGMENT_LABELS[c.segment]} · code <span className="mono font-bold">{c.code}</span>
                      </div>
                      <div className="text-sm text-[var(--dim)]">{c.offer}</div>
                    </div>
                    <span className={`rounded-full px-2.5 py-1 text-xs font-bold text-white ${c.status === "sent" ? "bg-[var(--green)]" : "bg-[var(--amber)]"}`}>
                      {c.status === "sent" ? "Sent (demo)" : `Scheduled ${c.scheduledAt ? new Date(c.scheduledAt).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }) : ""}`}
                    </span>
                  </div>
                  {c.status === "sent" ? (
                    <>
                      <div className="mono mt-3 grid grid-cols-4 gap-2 text-center text-sm">
                        {([["Audience", c.audience], ["Delivered", c.delivered], ["Opened", c.opened], ["Redeemed", c.redeemed]] as const).map(([label, v]) => (
                          <div key={label} className="rounded-md bg-[var(--surface2)] p-2">
                            <div className="font-extrabold">{v}</div>
                            <div className="text-[11px] text-[var(--dim)]">{label}</div>
                          </div>
                        ))}
                      </div>
                      <div className="mt-2 flex items-center justify-between text-sm font-bold">
                        <span>Revenue attributed (demo)</span>
                        <span className="mono text-[var(--green)]">{money(c.revenue)}</span>
                      </div>
                      <div className="mt-1 h-2 rounded-full bg-[var(--surface2)]">
                        <div className="h-full rounded-full bg-[var(--green)]"
                          style={{ width: `${c.audience ? Math.round((c.redeemed / c.audience) * 100) : 0}%` }} />
                      </div>
                      <div className="text-xs text-[var(--dim)]">
                        {c.audience ? Math.round((c.redeemed / c.audience) * 100) : 0}% of audience redeemed · {c.delivered ? Math.round((c.opened / c.delivered) * 100) : 0}% open rate
                      </div>
                    </>
                  ) : (
                    <button type="button" className={`${btnPrimary} mt-3 w-full`} onClick={() => sendScheduledNow(c)}>
                      <Send size={16} /> Send now instead (demo)
                    </button>
                  )}
                </article>
              ))}
              {ws.campaigns.length === 0 && (
                <p className="rounded-lg border border-dashed border-[var(--border)] py-8 text-center text-[var(--dim)]">
                  No campaigns yet — build your first one on the left.
                </p>
              )}
            </div>
          </section>
        </div>
      )}
    </div>
  );
}

/* ---------------- setup ---------------- */

function SetupScreen(p: Shared & { resetDemo: () => void }) {
  const { ws } = p;
  const [confirmReset, setConfirmReset] = useState(false);
  const [newName, setNewName] = useState("");
  const [newPrice, setNewPrice] = useState("199");
  const [newCat, setNewCat] = useState("Starters");
  const [newVeg, setNewVeg] = useState(true);
  const [tableName, setTableName] = useState("");
  const [tableSeats, setTableSeats] = useState("4");
  const [tableZone, setTableZone] = useState("Booths");

  const setSetting = <K extends keyof Settings>(key: K, value: Settings[K]) =>
    p.act((s) => { s.settings[key] = value; });
  const num = (v: string, fallback = 0) => {
    const n = Number(v);
    return Number.isFinite(n) ? n : fallback;
  };

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <section className={card} aria-label="Restaurant settings">
        <h2 className="mb-1 flex items-center gap-2 text-lg font-extrabold"><Store size={20} /> {ws.settings.mode === "mehak" ? "Indo American Diner identity" : "Generic restaurant setup"}</h2>
        <p className="mb-3 text-sm text-[var(--dim)]">Name, address and phone update on the QR menu, bills and KOT instantly, and everything saves automatically.</p>
        <div className="mb-4 flex overflow-hidden rounded-md border border-[var(--border)]" role="group" aria-label="Demo mode">
          {([["generic", "Generic setup"], ["mehak", "Indo American Diner"]] as const).map(([mode, label]) => (
            <button key={mode} type="button" aria-pressed={ws.settings.mode === mode}
              className={`flex-1 px-3 py-2.5 font-bold ${ws.settings.mode === mode ? "bg-[var(--accent)] text-[var(--on-accent)]" : "bg-[var(--surface)]"}`}
              onClick={() => p.act((st) => { st.settings.mode = mode; }, mode === "mehak" ? "Indo American Diner setup on" : "Generic setup on")}>
              {label}
            </button>
          ))}
        </div>
        <p className="mb-4 rounded-md bg-[var(--surface2)] px-3 py-2 text-sm">
          <strong>Real menu:</strong> items and prices are from the diner menu boards. Pizza, burgers, iced coffee, milkshakes, pancakes &amp; waffles, desserts and Indian mains are price-to-confirm (board prices unreadable) and not orderable until added below with a confirmed price. Edit any price below.
        </p>
        <div className="space-y-3">
          <label className="block text-sm font-bold">Restaurant name
            <input aria-label="Restaurant name" className={`${inputCls} mt-1`} value={ws.settings.name} onChange={(e) => setSetting("name", e.target.value)} />
          </label>
          <label className="block text-sm font-bold">Tagline
            <input aria-label="Tagline" className={`${inputCls} mt-1`} value={ws.settings.tagline} onChange={(e) => setSetting("tagline", e.target.value)} />
          </label>
          <label className="block text-sm font-bold">Address (on bills & QR menu)
            <input aria-label="Restaurant address" className={`${inputCls} mt-1`} value={ws.settings.address} onChange={(e) => setSetting("address", e.target.value)} />
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className="block text-sm font-bold">Phone
              <input aria-label="Restaurant phone" type="tel" className={`${inputCls} mt-1`} value={ws.settings.phone} onChange={(e) => setSetting("phone", e.target.value)} />
            </label>
            <label className="block text-sm font-bold">Opening hours
              <input aria-label="Opening hours" className={`${inputCls} mt-1`} value={ws.settings.hours} onChange={(e) => setSetting("hours", e.target.value)} />
            </label>
          </div>
          <label className="block text-sm font-bold">Second phone
            <input aria-label="Second restaurant phone" type="tel" className={`${inputCls} mt-1`} value={ws.settings.phone2} onChange={(e) => setSetting("phone2", e.target.value)} />
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className="block text-sm font-bold">Instagram
              <input aria-label="Instagram handle" className={`${inputCls} mt-1`} value={ws.settings.instagram} onChange={(e) => setSetting("instagram", e.target.value)} />
            </label>
            <label className="block text-sm font-bold">Generic-mode name
              <input aria-label="Generic mode restaurant name" className={`${inputCls} mt-1`} value={ws.settings.genericName} onChange={(e) => setSetting("genericName", e.target.value)} />
            </label>
          </div>
          <fieldset className="rounded-md border border-[var(--border)] p-3">
            <legend className="px-1 text-sm font-extrabold">Loyalty & marketing</legend>
            <div className="space-y-3">
              <label className="block text-sm font-bold">Welcome offer
                <input aria-label="Welcome offer" className={`${inputCls} mt-1`} value={ws.settings.welcomeOffer} onChange={(e) => setSetting("welcomeOffer", e.target.value)} />
              </label>
              <div className="grid grid-cols-3 gap-3">
                <label className="block text-sm font-bold">Offer value ₹
                  <input aria-label="Welcome offer value" type="number" min={0} step={10} className={`${inputCls} mt-1`} value={ws.settings.welcomeValue} onChange={(e) => { if (e.target.value !== "") setSetting("welcomeValue", Math.max(0, num(e.target.value))); }} />
                </label>
                <label className="block text-sm font-bold">Wait between offers (days)
                  <input aria-label="Days to wait between offers" type="number" min={1} max={30} className={`${inputCls} mt-1`} value={ws.settings.freqCapDays} onChange={(e) => { if (e.target.value !== "") setSetting("freqCapDays", Math.min(30, Math.max(1, num(e.target.value, 7)))); }} />
                </label>
              </div>
            </div>
          </fieldset>
          <div className="grid grid-cols-2 gap-3">
            <label className="block text-sm font-bold">GST rate %
              <input aria-label="GST rate percent" type="number" min={0} max={28} step="0.5" className={`${inputCls} mt-1`} value={ws.settings.gst} onChange={(e) => { if (e.target.value !== "") setSetting("gst", Math.min(28, Math.max(0, num(e.target.value)))); }} />
            </label>
            <label className="block text-sm font-bold">UPI ID (demo)
              <input aria-label="UPI ID" className={`${inputCls} mt-1`} value={ws.settings.upi} onChange={(e) => setSetting("upi", e.target.value)} />
            </label>
          </div>
        </div>
        <div className="mt-5 border-t border-dashed border-[var(--border)] pt-4">
          {!confirmReset ? (
            <button type="button" className={`${btnGhost} text-[var(--red)]`} onClick={() => setConfirmReset(true)}>Reset demo data</button>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-bold">Restore the original menu-board menu, demo orders and stock?</span>
              <button type="button" className="rounded-md bg-[var(--red)] px-4 py-2 font-bold text-white" onClick={() => { p.resetDemo(); setConfirmReset(false); }}>Yes, reset</button>
              <button type="button" className={btnGhost} onClick={() => setConfirmReset(false)}>Keep my changes</button>
            </div>
          )}
        </div>
      </section>

      <section className={card} aria-label="Tables setup">
        <h2 className="mb-3 text-lg font-extrabold">Tables ({ws.tables.length})</h2>
        <div className="mb-4 flex flex-wrap gap-2">
          {ws.tables.map((t) => (
            <span key={t.id} className="inline-flex items-center gap-2 rounded-full border border-[var(--border)] bg-[var(--surface2)] py-1 pl-3 pr-1 text-sm font-semibold">
              {t.name} · {t.seats} seats · {t.zone}
              <button type="button" aria-label={`Delete table ${t.name}`} className="flex h-7 w-7 items-center justify-center rounded-full text-[var(--red)]"
                onClick={() => {
                  if (tableOrder(ws, t.id)) { p.toast(`Table ${t.name} has a live order — bill or cancel it in Kitchen first.`); return; }
                  p.act((s) => { s.tables = s.tables.filter((x) => x.id !== t.id); }, `Table ${t.name} removed`);
                }}>
                <Trash2 size={14} />
              </button>
            </span>
          ))}
        </div>
        <form className="grid grid-cols-2 items-end gap-2 sm:grid-cols-[1fr_80px_1fr_auto]" onSubmit={(e) => {
          e.preventDefault();
          const name = tableName.trim() || `T${ws.tables.length + 1}`;
          if (ws.tables.some((t) => t.name.toLowerCase() === name.toLowerCase())) {
            p.toast(`Table ${name} already exists — pick another name.`); return;
          }
          p.act((s) => s.tables.push({ id: uid(), name, seats: Math.max(1, num(tableSeats, 4)), zone: tableZone, billing: false, qrToken: newQrToken() }), `Table ${name} added`);
          setTableName("");
        }}>
          <label className="text-sm font-bold">Name
            <input aria-label="New table name" className={`${inputCls} mt-1`} placeholder="T13" value={tableName} onChange={(e) => setTableName(e.target.value)} />
          </label>
          <label className="text-sm font-bold">Seats
            <input aria-label="New table seats" type="number" min={1} max={20} className={`${inputCls} mt-1`} value={tableSeats} onChange={(e) => setTableSeats(e.target.value)} />
          </label>
          <label className="text-sm font-bold">Zone
            <select aria-label="New table zone" className={`${inputCls} mt-1`} value={tableZone} onChange={(e) => setTableZone(e.target.value)}>
              <option>Booths</option><option>Family Booths</option><option>Counter</option><option>Outdoor</option>
            </select>
          </label>
          <button type="submit" className={`${btnPrimary} col-span-2 sm:col-span-1`}><Plus size={16} /> Add table</button>
        </form>
        <p className="mt-3 text-sm text-[var(--dim)]">Each table gets its own printable QR in <strong>More → Table QR Codes</strong> — guests scan, order, and the kitchen sees the table number automatically.</p>
      </section>

      <section className={card} aria-label="Safety and reliability">
        <h2 className="mb-2 flex items-center gap-2 text-lg font-extrabold"><ShieldCheck size={20} /> Safety &amp; reliability</h2>
        <p className="mb-2 text-sm text-[var(--dim)]">Built in, so service runs smoothly:</p>
        <ul className="mb-3 list-disc space-y-1 pl-5 text-sm">
          <li>Each table QR opens only that table — a guest cannot order for another table, and prices always come from your saved menu. Items still marked price-to-confirm cannot be ordered.</li>
          <li>Tapping twice never orders twice, and one screen cannot wipe out a new QR order from another screen.</li>
          <li>If the internet drops, keep billing — work saves by itself when the connection returns, and you are warned about anything unsaved.</li>
          <li>The bell (top right) shows QR orders, waiter calls and bill requests; Home keeps a simple history. Orders forgotten overnight close by themselves.</li>
        </ul>
        <p className="text-sm text-[var(--dim)]">
          Sized for one restaurant: simple, dependable, and easy for staff to learn. If you open more outlets later,
          the setup can grow with you — that is a conversation for then, not a cost for now.
        </p>
      </section>

      <section className={`${card} lg:col-span-2`} aria-label="Menu setup">
        <h2 className="mb-1 text-lg font-extrabold">Menu ({ws.menu.length} items)</h2>
        <p className="mb-4 text-sm text-[var(--dim)]">Edit prices inline, mark dishes sold out, or add the owner's speciality. Changes appear on POS, QR and waiter screens immediately.</p>
        <form className="mb-4 grid gap-2 min-[640px]:grid-cols-[1fr_110px_160px_auto_auto]" onSubmit={(e) => {
          e.preventDefault();
          if (!newName.trim()) { p.toast("Give the dish a name first."); return; }
          p.act((s) => s.menu.unshift({
            id: uid(), name: newName.trim(), hi: newName.trim(), cat: newCat,
            price: Math.max(1, num(newPrice, 199)), veg: newVeg, available: true, prep: 10, recipe: [],
            byWeight: newCat === "Dessert Counter",
          }), `${newName.trim()} added to menu${newCat === "Dessert Counter" ? " (price per kg)" : ""}`);
          setNewName("");
        }}>
          <input aria-label="New dish name" className={inputCls} placeholder="New dish, e.g. Chef Special Thali" value={newName} onChange={(e) => setNewName(e.target.value)} />
          <input aria-label="New dish price" type="number" min={1} className={inputCls} value={newPrice} onChange={(e) => setNewPrice(e.target.value)} />
          <select aria-label="New dish category" className={inputCls} value={newCat} onChange={(e) => setNewCat(e.target.value)}>
            {CATEGORIES.map((c) => <option key={c}>{c}</option>)}
          </select>
          <button type="button" aria-pressed={newVeg} className={`${btnGhost} gap-2`} onClick={() => setNewVeg(!newVeg)}>
            <VegDot veg={newVeg} /> {newVeg ? "Veg" : "Non-veg"}
          </button>
          <button type="submit" className={btnPrimary}><Plus size={16} /> Add dish</button>
        </form>
        <ul className="divide-y divide-[var(--border)]">
          {ws.menu.map((m) => (
            <li key={m.id} className="flex flex-wrap items-center gap-2 py-2">
              <VegDot veg={m.veg} />
              <span className="min-w-[150px] flex-1">
                <span className="font-bold">{m.name}</span>
                <span className="block text-xs text-[var(--dim)]">{m.cat}{m.byWeight ? " · price per kg" : ""}{m.onlyGeneric ? " · generic demo only" : ""} · {m.hi}</span>
              </span>
              <label className="flex items-center gap-1 text-sm font-bold">₹
                <input aria-label={`Price of ${m.name}`} type="number" min={1} className="w-24 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2 py-1.5"
                  value={m.price}
                  onChange={(e) => { if (e.target.value === "") return; p.act((s) => { const x = s.menu.find((y) => y.id === m.id); if (x) x.price = Math.max(1, num(e.target.value, x.price)); }); }} />
              </label>
              <button type="button" aria-pressed={m.available}
                className={`rounded-full px-3 py-1.5 text-sm font-bold ${m.available ? "bg-[var(--green)] text-white" : "bg-[var(--red)] text-white"}`}
                onClick={() => p.act((s) => { const x = s.menu.find((y) => y.id === m.id); if (x) x.available = !x.available; }, `${m.name} ${m.available ? "marked sold out" : "back on menu"}`)}>
                {m.available ? "Available" : "Sold out"}
              </button>
              <button type="button" aria-label={`Delete ${m.name}`} className="flex h-9 w-9 items-center justify-center rounded-full text-[var(--red)]"
                onClick={() => p.act((s) => { s.menu = s.menu.filter((x) => x.id !== m.id); }, `${m.name} removed from menu`)}>
                <Trash2 size={16} />
              </button>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

/* ---------------- receipt & KOT modals ---------------- */

function FakeQr({ seedText }: { seedText: string }) {
  const cells = useMemo(() => {
    let h = 0;
    return Array.from({ length: 121 }, (_, i) => {
      h = (h * 31 + seedText.charCodeAt(i % seedText.length) + i * 7) % 997;
      return h % 2 === 0;
    });
  }, [seedText]);
  return (
    <div className="mx-auto grid w-28 grid-cols-11 gap-0 border-4 border-white bg-white p-1" aria-hidden="true" style={{ gridTemplateColumns: "repeat(11, 1fr)" }}>
      {cells.map((on, i) => <span key={i} className="aspect-square" style={{ background: on ? "var(--paper-ink)" : "#fff" }} />)}
    </div>
  );
}

function downloadText(filename: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
  const a = document.createElement("a");
  a.href = url; a.download = filename; a.click();
  URL.revokeObjectURL(url);
}

/* Popup open = page behind it cannot scroll (phone or desktop).
   Restores the previous scroll setting on close; Escape also closes. */
function usePopupLock(onClose: () => void) {
  useEffect(() => {
    const html = document.documentElement;
    const body = document.body;
    const prevHtml = html.style.overflow;
    const prevBody = body.style.overflow;
    html.style.overflow = "hidden";
    body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => {
      html.style.overflow = prevHtml;
      body.style.overflow = prevBody;
      window.removeEventListener("keydown", onKey);
    };
  }, [onClose]);
}

function ReceiptModal({ ws, order, onClose }: { ws: Ws; order: Order; onClose: () => void }) {
  usePopupLock(onClose);
  const t = orderTotals(ws, order);
  const paid = order.status === "completed";
  const idn = identity(ws);
  const text = [
    idn.name, idn.tagline, idn.address, idn.phone ? `Phone ${idn.phone}` : "", idn.hours,
    `Bill ${order.code} · ${order.tableName} · ${timeFmt(order.paidAt ?? order.createdAt)}`,
    ...order.items.map((l) => `${l.qty} x ${dishName(ws, l.name)}  ${money2(l.price * l.qty)}`),
    `Subtotal ${money2(t.sub)}`, t.disc ? `Discount ${order.discountPct}%  -${money2(t.disc)}` : "",
    t.coupon ? `Loyalty coupon ${order.couponCode ?? ""}  -${money2(t.coupon)}` : "",
    `GST ${ws.settings.gst}%  ${money2(t.gstAmt)}`, `TOTAL ${money2(t.total)}`,
    paid ? `Paid by ${order.payment}` : "UNPAID — demo bill", "Thank you! Visit again.",
  ].filter(Boolean).join("\n");
  return (
    <div className="fixed inset-0 z-40 flex items-end justify-center overscroll-contain bg-black/60 p-3 pb-safe sm:items-center" role="dialog" aria-modal="true" aria-label={`Bill ${order.code}`}
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="slide-up flex max-h-[calc(100dvh-5rem)] w-full max-w-sm flex-col">
        <div className="receipt-paper mono min-h-0 overflow-y-auto overscroll-contain rounded-t-lg p-5 text-sm">
          <div className="text-center">
            <div className="text-xl font-extrabold uppercase">{idn.name}</div>
            <div className="text-xs">{idn.tagline}</div>
            {idn.address && <div className="text-xs">{idn.address}</div>}
            {idn.phone && <div className="text-xs">Phone {idn.phone} · {idn.hours}</div>}
            {idn.instagram && <div className="text-xs">Instagram {idn.instagram}</div>}
            <div className="mt-2 border-y border-dashed border-neutral-400 py-1">
              {paid ? "TAX INVOICE" : "BILL — PAYMENT DUE"} · {order.code}
            </div>
          </div>
          <div className="mt-2 flex justify-between text-xs">
            <span>{order.tableName} · {order.type}</span>
            <span>{timeFmt(order.paidAt ?? order.createdAt)}</span>
          </div>
          <div className="text-xs">Order via {order.source}{order.customer ? ` · ${order.customer}` : ""}</div>
          <ul className="mt-3 space-y-1 border-t border-dashed border-neutral-400 pt-2">
            {order.items.map((l) => (
              <li key={l.menuId} className="flex justify-between">
                <span>{l.qty} × {dishName(ws, l.name)}</span><span>{money2(l.price * l.qty)}</span>
              </li>
            ))}
          </ul>
          <div className="mt-3 space-y-1 border-t border-dashed border-neutral-400 pt-2">
            <div className="flex justify-between"><span>Subtotal</span><span>{money2(t.sub)}</span></div>
            {t.disc > 0 && <div className="flex justify-between"><span>Discount {order.discountPct}%</span><span>−{money2(t.disc)}</span></div>}
            {t.coupon > 0 && <div className="flex justify-between"><span>Coupon {order.couponCode}</span><span>−{money2(t.coupon)}</span></div>}
            <div className="flex justify-between text-xs"><span>CGST {ws.settings.gst / 2}%</span><span>{money2(t.gstAmt / 2)}</span></div>
            <div className="flex justify-between text-xs"><span>SGST {ws.settings.gst / 2}%</span><span>{money2(t.gstAmt / 2)}</span></div>
            <div className="flex justify-between border-t border-dashed border-neutral-400 pt-2 text-lg font-extrabold">
              <span>TOTAL</span><span>{money2(t.total)}</span>
            </div>
          </div>
          <div className="mt-3 text-center">
            {paid ? (
              <div className="inline-block -rotate-3 rounded border-2 border-green-700 px-3 py-1 font-extrabold text-green-700">PAID · {order.payment}</div>
            ) : (
              <>
                <FakeQr seedText={order.code + idn.upi} />
                <div className="mt-1 text-xs">Scan to pay (demo) · {idn.upi}</div>
              </>
            )}
            <div className="mt-3 text-xs">Thank you! Visit again 🙏{idn.instagram ? ` · Follow ${idn.instagram}` : ""}</div>
            <div className="text-[10px] text-neutral-500">Demo bill — no real payment taken</div>
          </div>
        </div>
        <div className="flex shrink-0 gap-2 rounded-b-lg bg-[var(--surface)] p-3">
          <button type="button" className={`${btnGhost} flex-1`} onClick={() => downloadText(`bill-${order.code}.txt`, text)}>
            <FileText size={16} /> Download bill
          </button>
          <button type="button" className={`${btnPrimary} flex-1`} onClick={onClose}>Done</button>
        </div>
      </div>
    </div>
  );
}

function KotModal({ ws, order, onClose }: { ws: Ws; order: Order; onClose: () => void }) {
  usePopupLock(onClose);
  return (
    <div className="fixed inset-0 z-40 flex items-end justify-center overscroll-contain bg-black/60 p-3 pb-safe sm:items-center" role="dialog" aria-modal="true" aria-label={`KOT ${order.code}`}
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="slide-up flex max-h-[calc(100dvh-5rem)] w-full max-w-sm flex-col">
        <div className="receipt-paper mono min-h-0 overflow-y-auto overscroll-contain rounded-t-lg p-5">
          <div className="text-center">
            <div className="text-2xl font-extrabold">KOT {order.code}</div>
            <div className="text-sm">{identity(ws).name} · Kitchen Order Ticket</div>
            <div className="mt-2 border-y-2 border-dashed border-neutral-400 py-1 text-lg font-extrabold">
              {order.tableName} · {order.type} · via {order.source}
            </div>
            <div className="text-xs">{timeFmt(order.createdAt)}{order.customer ? ` · ${order.customer}` : ""}</div>
          </div>
          <ul className="mt-3 space-y-2">
            {order.items.map((l) => (
              <li key={l.menuId} className="flex items-baseline gap-2 text-lg font-bold">
                <span className="rounded bg-neutral-900 px-2 text-white">{l.qty}×</span> {dishName(ws, l.name)}
                {l.note && <span className="text-sm text-red-700">({l.note})</span>}
              </li>
            ))}
          </ul>
          <div className="mt-4 border-t border-dashed border-neutral-400 pt-2 text-center text-xs">
            Status: {STATUS_STYLE[order.status].label} · Demo KOT
          </div>
        </div>
        <div className="shrink-0 rounded-b-lg bg-[var(--surface)] p-3">
          <button type="button" className={`${btnPrimary} w-full`} onClick={onClose}>Back to work</button>
        </div>
      </div>
    </div>
  );
}


/* Guest phone after scanning a table QR: menu locked to that table.
   Data comes from getGuestState only — no staff workspace on this device. */
function GuestApp({ tableParam, token }: { tableParam: string; token?: string }) {
  const [toastMsg, setToastMsg] = useState("");
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const guestQuery = useQuery({
    queryKey: ["guest-state", tableParam],
    queryFn: () => api.getGuestState({ tableId: tableParam, token }),
    refetchInterval: () => (typeof navigator === "undefined" || navigator.onLine ? 4000 : false),
  });
  const toast = (m: string) => {
    setToastMsg(m);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToastMsg(""), 3400);
  };
  const g = guestQuery.data;
  const ws: Ws | null = g && g.found && g.table
    ? ({
        settings: {
          name: g.name, tagline: g.tagline, gst: g.gst, upi: "",
          mode: g.mode === "generic" ? "generic" : "mehak",
          address: g.address, phone: g.phone, phone2: "", instagram: "", hours: g.hours,
          genericName: g.name, welcomeOffer: "", welcomeValue: 0, orderBaseUrl: "",
        },
        menu: g.menu.map((m) => ({ ...m, recipe: [] })),
        inventory: [],
        tables: [{ ...g.table, billing: false }],
        orders: g.order
          ? [{
              id: g.order.id, code: g.order.code, tableId: g.table.id, tableName: g.table.name,
              type: "Dine-in", source: "QR", status: g.order.status as OrderStatus,
              items: g.order.items, createdAt: Date.now(), updatedAt: Date.now(), discountPct: 0,
            }]
          : [],
        queue: [], activity: [], online: true, orderSeq: 0,
        banquets: [], contacts: [], campaigns: [], msgLog: [],
      } as unknown as Ws)
    : null;
  const shared: Shared | null = ws
    ? {
        ws,
        act: () => undefined,
        toast,
        go: () => undefined,
        goLoyalty: () => undefined,
        openReceipt: () => undefined,
        openKot: () => undefined,
        focusTable: g?.table?.id ?? "",
        setFocusTable: () => undefined,
        refresh: async () => { await guestQuery.refetch(); },
      }
    : null;
  return (
    <div className="min-h-screen bg-[var(--bg)] text-[var(--text)]">
      <SafeAreaTopScrim backgroundColor="var(--bg)" />
      <main className="mx-auto max-w-7xl px-3 pb-36 pt-4 sm:px-4">
        {shared && g?.table ? (
          <QrScreen {...shared} lockedTableId={g.table.id} guestToken={token} />
        ) : (
          <div className="mx-auto max-w-md py-16 text-center">
            <QrCode className="mx-auto mb-3 text-[var(--accent)]" size={40} />
            {guestQuery.isLoading ? (
              <p className="font-bold">Opening your table menu…</p>
            ) : (
              <>
                <h2 className="text-2xl font-extrabold">This table QR isn&apos;t recognised</h2>
                <p className="mt-2 text-[var(--dim)]">
                  The code may be an old print, for a table that was removed, or the POS isn&apos;t set up yet.
                  Please ask a waiter — they will take your order.
                </p>
              </>
            )}
          </div>
        )}
      </main>
      {toastMsg && (
        <div className="pointer-events-none fixed inset-x-0 bottom-safe-offset-24 z-30 flex justify-center px-3" role="status">
          <p className="slide-up mb-3 max-w-md rounded-md border-b-2 border-[var(--brass)] bg-[var(--ink)] px-4 py-2.5 text-center font-semibold text-[var(--on-ink)] shadow-xl">{toastMsg}</p>
        </div>
      )}
    </div>
  );
}

/* ---------------- app shell ---------------- */

const PRIMARY_TABS: { id: Tab; label: string; icon: typeof Receipt }[] = [
  { id: "home", label: "Home", icon: Home },
  { id: "pos", label: "Order", icon: Receipt },
  { id: "kds", label: "Kitchen", icon: ChefHat },
  { id: "tables", label: "Tables", icon: LayoutGrid },
];
const MORE_TABS: { id: Tab; label: string; sub: string; icon: typeof Receipt }[] = [
  { id: "sweets", label: "Desserts", sub: "Price to confirm — not orderable yet", icon: Candy },
  { id: "qr", label: "Table QR Codes", sub: "Print QRs · guest ordering", icon: QrCode },
  { id: "waiter", label: "Waiter", sub: "Take table orders", icon: ClipboardList },
  { id: "loyalty", label: "Loyalty", sub: "Guests, coupons, offers", icon: Gift },
  { id: "inventory", label: "Stock", sub: "Inventory & low-stock alerts", icon: Boxes },
  { id: "reports", label: "Reports", sub: "Sales & top dishes", icon: BarChart3 },
  { id: "setup", label: "Setup", sub: "Menu, prices, restaurant details", icon: Settings },
];

export function App() {
  const [ws, setWs] = useState<Ws | null>(null);
  const [tab, setTab] = useState<Tab>("home");
  const [moreOpen, setMoreOpen] = useState(false);
  const [toastMsg, setToastMsg] = useState("");
  const [receiptId, setReceiptId] = useState<string | null>(null);
  const [kotId, setKotId] = useState<string | null>(null);
  const [focusTable, setFocusTable] = useState("T4");
  const [loyaltySection, setLoyaltySection] = useState<LoyaltySection>("overview");
  const [saveNote, setSaveNote] = useState("");
  const [dirty, setDirty] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [inboxOpen, setInboxOpen] = useState(false);
  const [browserOnline, setBrowserOnline] = useState(() => typeof navigator === "undefined" || navigator.onLine);
  const [testTable, setTestTable] = useState<string | null>(null);
  // A scanned table QR opens this POS with ?table=<id> (hash form also
  // accepted): guest mode, menu locked to that table, no staff screens.
  const [guestTableParam] = useState<string | null>(() => {
    try {
      const fromSearch = new URLSearchParams(window.location.search).get("table");
      if (fromSearch) return fromSearch;
      const m = window.location.hash.match(/table=([^&]+)/);
      return m?.[1] ? decodeURIComponent(m[1]) : null;
    } catch { return null; }
  });
  const [guestToken] = useState<string | undefined>(() => {
    try {
      const fromSearch = new URLSearchParams(window.location.search).get("k");
      if (fromSearch) return fromSearch;
      const m = window.location.hash.match(/[?&#]k=([^&]+)/);
      return m?.[1] ? decodeURIComponent(m[1]) : undefined;
    } catch { return undefined; }
  });
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const loaded = useRef(false);
  const syncedJson = useRef<string | null>(null); // last JSON known to match the server
  const adoptedJson = useRef<string | null>(null); // migrated form of syncedJson
  const wsRef = useRef<Ws | null>(null);
  wsRef.current = ws;

  const baseVersion = useRef<number | undefined>(undefined);
  const savingRef = useRef(false);
  const pendingJson = useRef<string | null>(null); // batched writes: only the latest queued save is sent
  const onlineRef = useRef(browserOnline);
  onlineRef.current = browserOnline;

  const stateQuery = useQuery({
    queryKey: ["pos-state"], queryFn: () => api.getState({}),
    refetchInterval: () => (onlineRef.current ? 4000 : false),
    enabled: guestTableParam === null,
  });
  const reset = useMutation({
    mutationFn: () => api.resetState({}),
    onError: () => {},
  });

  /* Batched, single-flight saves: rapid edits coalesce into one write,
     a newer edit replaces (cancels) any queued stale write, and the
     server version check stops this screen overwriting newer changes
     from another screen or a guest QR order. */
  const flushSave = (json: string) => {
    if (!onlineRef.current) {
      pendingJson.current = json;
      setSaveNote("Offline — changes kept on this screen, will save when reconnected");
      return;
    }
    if (savingRef.current) { pendingJson.current = json; return; }
    savingRef.current = true;
    api.saveState({ stateJson: json, baseVersion: baseVersion.current })
      .then((data) => {
        baseVersion.current = data.version;
        syncedJson.current = json;
        adoptedJson.current = json;
        setConflict(false);
        setSaveNote("Saved");
        const pending = pendingJson.current;
        pendingJson.current = null;
        savingRef.current = false;
        if (pending && pending !== json) flushSave(pending);
        else if (wsRef.current && JSON.stringify(wsRef.current) === json) setDirty(false);
      })
      .catch((e: unknown) => {
        savingRef.current = false;
        const msg = e instanceof Error ? e.message : "";
        if (msg.includes("CONFLICT")) {
          setConflict(true);
          setSaveNote("Changed on another screen — reload the latest to continue");
        } else {
          setSaveNote(msg.includes("View-only") ? "View-only link — changes stay on this screen" : "Save failed — changes kept on this screen");
        }
      });
  };

  useEffect(() => {
    const on = () => {
      setBrowserOnline(true);
      const pending = pendingJson.current;
      pendingJson.current = null;
      if (pending) flushSave(pending);
      else if (wsRef.current) {
        const json = JSON.stringify(wsRef.current);
        if (json !== syncedJson.current && json !== adoptedJson.current) flushSave(json);
      }
    };
    const off = () => setBrowserOnline(false);
    window.addEventListener("online", on);
    window.addEventListener("offline", off);
    return () => { window.removeEventListener("online", on); window.removeEventListener("offline", off); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Unsaved-changes warning before the tab/app is closed or reloaded.
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  useEffect(() => {
    if (loaded.current || !stateQuery.data) return;
    loaded.current = true;
    let initial: Ws;
    try {
      initial = stateQuery.data.stateJson ? migrate(JSON.parse(stateQuery.data.stateJson) as Ws) : seed();
      if (!initial.settings || !Array.isArray(initial.orders)) initial = seed();
    } catch {
      initial = seed();
    }
    syncedJson.current = stateQuery.data.stateJson;
    adoptedJson.current = JSON.stringify(initial);
    baseVersion.current = typeof initial._v === "number" ? initial._v : undefined;
    setWs(initial);
    if (!stateQuery.data.stateJson) flushSave(JSON.stringify(initial));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stateQuery.data]);

  useEffect(() => {
    if (!ws || !loaded.current) return;
    const json = JSON.stringify(ws);
    const isDirty = json !== syncedJson.current && json !== adoptedJson.current;
    setDirty(isDirty);
    if (!isDirty) return;
    setSaveNote(browserOnline ? "Saving…" : "Offline — unsaved changes on this screen");
    const id = setTimeout(() => flushSave(json), 700);
    return () => clearTimeout(id); // a newer edit cancels this stale write
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ws, browserOnline]);

  // Live sync: guest QR orders are written on the server, so poll and
  // adopt the newer workspace whenever this screen has no unsaved edits.
  // Older (stale) poll responses are ignored by version.
  const adoptServer = (stateJson: string, force = false) => {
    try {
      const parsed = JSON.parse(stateJson) as Ws;
      const version = typeof parsed._v === "number" ? parsed._v : undefined;
      if (!force && version !== undefined && baseVersion.current !== undefined && version < baseVersion.current) return;
      const next = migrate(parsed);
      syncedJson.current = stateJson;
      adoptedJson.current = JSON.stringify(next);
      baseVersion.current = version;
      pendingJson.current = null;
      setConflict(false);
      setDirty(false);
      setSaveNote("Saved");
      setWs(next);
    } catch { /* keep current screen */ }
  };
  useEffect(() => {
    const serverJson = stateQuery.data?.stateJson;
    if (!loaded.current || !serverJson || serverJson === syncedJson.current) return;
    let version: number | undefined;
    try { version = (JSON.parse(serverJson) as Ws)._v; } catch { return; }
    if (version !== undefined && baseVersion.current !== undefined && version <= baseVersion.current) return;
    const localJson = wsRef.current ? JSON.stringify(wsRef.current) : null;
    const clean = localJson === syncedJson.current || localJson === adoptedJson.current;
    if (clean) adoptServer(serverJson);
    else setConflict(true); // newer server changes + unsaved edits here
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stateQuery.data]);

  const refresh = async () => {
    const res = await stateQuery.refetch();
    if (res.data?.stateJson) adoptServer(res.data.stateJson);
  };
  const reloadLatest = async () => {
    const res = await stateQuery.refetch();
    if (res.data?.stateJson) adoptServer(res.data.stateJson, true);
  };

  const toast = (m: string) => {
    setToastMsg(m);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToastMsg(""), 3400);
  };

  const act: Act = (fn, label) => {
    setWs((prev) => {
      if (!prev) return prev;
      const next = structuredClone(prev) as Ws;
      fn(next);
      if (label) {
        next.activity = [{ id: uid(), label, at: Date.now() }, ...next.activity].slice(0, 30);
        next.audit = [{ id: uid(), label, at: Date.now(), kind: "staff" }, ...(next.audit ?? [])].slice(0, 200);
        if (!next.online) next.queue = [...next.queue, { id: uid(), label, at: Date.now() }];
      }
      return next;
    });
    if (label) toast(label);
  };

  if (guestTableParam !== null) return <GuestApp tableParam={guestTableParam} token={guestToken} />;

  if (!ws) {
    return (
      <div className="min-h-screen bg-[var(--bg)]">
        <SafeAreaTopScrim backgroundColor="var(--bg)" />
        <main className="mx-auto max-w-6xl px-4 py-16 text-center">
          <UtensilsCrossed className="mx-auto mb-3 text-[var(--accent)]" size={40} />
          <p className="font-bold text-[var(--text)]">
            {stateQuery.error
              ? "Couldn't load the POS. Check your connection and reopen."
              : "Setting up your restaurant demo…"}
          </p>
        </main>
      </div>
    );
  }

  const shared: Shared = {
    ws, act, toast, go: (t) => { setTab(t); setMoreOpen(false); },
    goLoyalty: (sec) => { setLoyaltySection(sec); setTab("loyalty"); setMoreOpen(false); },
    openReceipt: setReceiptId, openKot: setKotId,
    focusTable, setFocusTable,
    refresh,
  };
  const counts = {
    new: ws.orders.filter((o) => o.status === "new").length,
    preparing: ws.orders.filter((o) => o.status === "preparing").length,
    ready: ws.orders.filter((o) => o.status === "ready").length,
    billing: ws.tables.filter((t) => tableState(ws, t) === "billing").length,
  };
  const lowCount = ws.inventory.filter((i) => i.stock <= i.par).length;
  const unread = (ws.notifications ?? []).filter((n) => !n.read).length;
  const receiptOrder = ws.orders.find((o) => o.id === receiptId);
  const kotOrder = ws.orders.find((o) => o.id === kotId);

  const toggleOnline = () => {
    if (ws.online) {
      act((s) => { s.online = false; }, "Offline mode — billing keeps working, orders will wait and save later");
    } else {
      const n = ws.queue.length;
      act((s) => { s.online = true; s.queue = []; },
        n ? `Back online — ${n} waiting update${n === 1 ? "" : "s"} synced` : "Back online — everything saved");
    }
  };


  return (
    <div className="min-h-screen bg-[var(--bg)] text-[var(--text)]">
      <SafeAreaTopScrim backgroundColor="var(--ink)" />
      <header className="ink-band">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-2 px-3 py-3 sm:px-4">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-lg leading-tight sm:text-2xl">{identity(ws).name} POS</h1>
              <span className="neon-diner text-[11px]" aria-hidden="true">★ DINER ★</span>
            </div>
            <p className="flex flex-wrap items-center gap-y-1 text-sm text-[var(--on-ink-dim)]">
              {ws.settings.mode === "mehak" ? DINER.tagline : "Generic setup"}{saveNote ? ` · ${saveNote}` : ""}
              {dirty && <span className="ml-2 rounded-full bg-[var(--amber)] px-2 py-0.5 text-xs font-extrabold text-white">Unsaved</span>}
              {!browserOnline && <span className="ml-2 rounded-full bg-[var(--red)] px-2 py-0.5 text-xs font-extrabold text-white">No connection</span>}
            </p>
          </div>
          <button type="button" aria-expanded={inboxOpen} aria-label={`Notification inbox${unread ? `, ${unread} unread` : ""}`}
            onClick={() => setInboxOpen((v) => !v)}
            className="relative flex min-h-11 shrink-0 items-center gap-2 rounded-md border border-white/30 px-3 py-2 font-bold text-[var(--on-ink)] hover:bg-white/10">
            <Bell size={16} /> <span className="hidden sm:inline">Inbox</span>
            {unread > 0 && <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-[var(--red)] px-1 text-[11px] font-extrabold text-white">{unread}</span>}
          </button>
          <button type="button" aria-pressed={!ws.online} onClick={toggleOnline} disabled={!browserOnline}
            title={!browserOnline ? "No connection right now — reconnect to use this again" : "Try billing without internet (demo)"}
            className={`flex min-h-11 shrink-0 items-center gap-2 rounded-md border px-3 py-2 font-bold disabled:opacity-60 ${ws.online && browserOnline ? "border-[var(--green)] text-[var(--on-ink)] hover:bg-white/10" : "border-[var(--red)] bg-[var(--red)] text-white"}`}>
            {ws.online && browserOnline ? <Wifi size={16} /> : <WifiOff size={16} />}
            {!browserOnline ? "Offline" : ws.online ? "Online" : `Offline (demo)${ws.queue.length ? ` · ${ws.queue.length} queued` : ""}`}
          </button>
        </div>
        {inboxOpen && (
          <div className="mx-auto max-w-7xl px-3 pb-3 sm:px-4">
            <section aria-label="Notification inbox" className="slide-up rounded-md border border-white/25 bg-white/5 p-3">
              <div className="mb-2 flex flex-wrap items-center gap-2">
                <h2 className="flex-1 text-base font-extrabold">Notification inbox</h2>
                <button type="button" className="rounded-md border border-white/30 px-3 py-1.5 text-sm font-bold disabled:opacity-40"
                  disabled={unread === 0} title={unread === 0 ? "No unread notifications" : undefined}
                  onClick={() => act((st) => { st.notifications = (st.notifications ?? []).map((n) => ({ ...n, read: true })); })}>
                  Mark all read
                </button>
              </div>
              {(ws.notifications ?? []).length === 0 ? (
                <p className="text-sm text-[var(--on-ink-dim)]">No notifications yet. QR orders, waiter calls and bill requests will land here.</p>
              ) : (
                <ul className="max-h-64 space-y-1.5 overflow-y-auto">
                  {(ws.notifications ?? []).slice(0, 30).map((n) => (
                    <li key={n.id} className={`flex flex-wrap items-baseline gap-x-2 rounded-md px-3 py-2 text-sm ${n.read ? "bg-white/5 text-[var(--on-ink-dim)]" : "bg-white/10 font-semibold"}`}>
                      {!n.read && <span className="h-2 w-2 shrink-0 rounded-full bg-[var(--brass-bright)]" aria-label="Unread" />}
                      <span className="min-w-0 flex-1">{n.label}</span>
                      <span className="text-[var(--on-ink-dim)]">{timeFmt(n.at)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        )}
        {!browserOnline && (
          <p className="mx-auto max-w-7xl px-3 pb-3 sm:px-4" role="alert">
            <span className="block rounded-md border border-[var(--red)] bg-white/5 px-3 py-2 text-sm font-semibold">
              You are offline. Keep working — changes stay on this screen and save automatically when the connection returns. Guest QR ordering needs the guest's connection.
            </span>
          </p>
        )}
        {conflict && (
          <div className="mx-auto max-w-7xl px-3 pb-3 sm:px-4" role="alert">
            <div className="flex flex-wrap items-center gap-2 rounded-md border border-[var(--amber)] bg-white/5 px-3 py-2 text-sm font-semibold">
              <span className="min-w-0 flex-1">This POS changed on another screen (maybe a new QR order). Your unsaved edits here were not overwritten onto it.</span>
              <button type="button" className={btnPrimary} onClick={() => void reloadLatest()}>Reload latest</button>
            </div>
          </div>
        )}
        {!ws.online && (
          <p className="mx-auto max-w-7xl px-3 pb-3 sm:px-4" role="status">
            <span className="block rounded-md border border-[var(--amber)] bg-white/5 px-3 py-2 text-sm font-semibold">
              Offline billing is on: keep taking orders and payments — {ws.queue.length} update{ws.queue.length === 1 ? "" : "s"} queued, saves when you tap Online. (Demo)
            </span>
          </p>
        )}
        <div className="diner-stripes" aria-hidden="true" />
        <div className="checker-strip" aria-hidden="true" />
      </header>

      <div className="sticky top-0 z-20 border-b border-[var(--border)] bg-[var(--bg)]/95 backdrop-blur">
        <nav className="mx-auto grid max-w-7xl grid-cols-5 px-2 sm:px-4" aria-label="POS sections">
          {PRIMARY_TABS.map(({ id, label, icon: Icon }) => (
            <button key={id} type="button" aria-pressed={tab === id && !moreOpen}
              onClick={() => { setTab(id); setMoreOpen(false); }}
              className={`relative flex min-h-14 flex-col items-center justify-center gap-0.5 border-b-[3px] px-1 py-2 text-sm font-bold sm:flex-row sm:gap-2 sm:text-base ${
                tab === id && !moreOpen
                  ? "border-[var(--accent)] text-[var(--accent)]"
                  : "border-transparent text-[var(--dim)] hover:text-[var(--text)]"
              }`}>
              <Icon size={20} />
              <span className="leading-tight">{label}</span>
              {id === "kds" && counts.new > 0 && (
                <span className="absolute right-1 top-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-[var(--red)] px-1 text-[11px] font-extrabold text-white sm:static">{counts.new}</span>
              )}
            </button>
          ))}
          <button type="button" aria-expanded={moreOpen} aria-pressed={moreOpen || MORE_TABS.some((t) => t.id === tab)}
            onClick={() => setMoreOpen((v) => !v)}
            className={`flex min-h-14 flex-col items-center justify-center gap-0.5 border-b-[3px] px-1 py-2 text-sm font-bold sm:flex-row sm:gap-2 sm:text-base ${
              moreOpen || MORE_TABS.some((t) => t.id === tab)
                ? "border-[var(--accent)] text-[var(--accent)]"
                : "border-transparent text-[var(--dim)] hover:text-[var(--text)]"
            }`}>
            <MoreHorizontal size={20} />
            <span className="leading-tight">More</span>
          </button>
        </nav>
        {moreOpen && (
          <div className="slide-up mx-auto max-w-7xl px-3 pb-4 pt-2 sm:px-4">
            <div className="grid grid-cols-1 gap-2 min-[480px]:grid-cols-2 lg:grid-cols-3">
              {MORE_TABS.map(({ id, label, sub, icon: Icon }) => (
                <button key={id} type="button" aria-pressed={tab === id}
                  onClick={() => { setTab(id); setMoreOpen(false); }}
                  className={`flex min-h-14 items-center gap-3 rounded-lg border px-4 py-2.5 text-left active:scale-[0.98] ${tab === id ? "border-[var(--accent)] bg-[var(--surface2)]" : "border-[var(--border)] bg-[var(--surface)]"}`}>
                  <Icon size={24} className="shrink-0 text-[var(--accent)]" />
                  <span className="min-w-0 flex-1">
                    <span className="block text-base font-extrabold leading-tight">{label}</span>
                    <span className="block truncate text-sm text-[var(--dim)]">{sub}</span>
                  </span>
                  {id === "inventory" && lowCount > 0 && (
                    <span className="flex h-6 min-w-6 items-center justify-center rounded-full bg-[var(--red)] px-1 text-xs font-extrabold text-white">{lowCount}</span>
                  )}
                </button>
              ))}
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-3">
              <div className="flex overflow-hidden rounded-md border border-[var(--border)]" role="group" aria-label="Demo mode">
                {([["generic", "Generic"], ["mehak", "Indo American"]] as const).map(([mode, label]) => (
                  <button key={mode} type="button" aria-pressed={ws.settings.mode === mode}
                    className={`min-h-11 px-4 py-2 font-bold ${ws.settings.mode === mode ? "bg-[var(--accent)] text-[var(--on-accent)]" : "bg-[var(--surface)] text-[var(--text)]"}`}
                    onClick={() => act((st) => { st.settings.mode = mode; }, mode === "mehak" ? "Indo American Diner setup on" : "Generic setup on")}>
                    {label}
                  </button>
                ))}
              </div>
              {identity(ws).address && (
                <p className="flex flex-wrap gap-x-3 gap-y-0.5 text-sm text-[var(--dim)]">
                  <span className="inline-flex items-center gap-1"><MapPin size={14} /> {identity(ws).address}</span>
                  <a className="inline-flex items-center gap-1 font-semibold text-[var(--accent)]" href={`tel:${identity(ws).phone.replace(/\s/g, "")}`}><Phone size={14} /> {identity(ws).phone}</a>
                  {identity(ws).phone2 && (
                    <a className="inline-flex items-center gap-1 font-semibold text-[var(--accent)]" href={`tel:${identity(ws).phone2.replace(/\s/g, "")}`}>{identity(ws).phone2}</a>
                  )}
                  <span className="inline-flex items-center gap-1"><Clock3 size={14} /> {identity(ws).hours}</span>
                  <span>{identity(ws).instagram}</span>
                </p>
              )}
            </div>
          </div>
        )}
      </div>

      <main className={`mx-auto max-w-7xl px-3 pt-4 sm:px-4 pb-36`}>
        {tab === "home" && <HomeScreen {...shared} />}
        {tab === "pos" && <PosScreen {...shared} />}
        {tab === "sweets" && <SweetsScreen {...shared} />}
        {tab === "loyalty" && <LoyaltyScreen {...shared} section={loyaltySection} setSection={setLoyaltySection} />}
        {tab === "qr" && (testTable ? (
          <QrScreen {...shared} lockedTableId={testTable}
            onExitGuest={() => setTestTable(null)}
            onViewKitchen={() => { setTestTable(null); setTab("kds"); }} />
        ) : (
          <QrCodesScreen {...shared} testScan={(id) => { setFocusTable(id); setTestTable(id); }} />
        ))}
        {tab === "waiter" && <WaiterScreen {...shared} />}
        {tab === "kds" && <KdsScreen {...shared} />}
        {tab === "tables" && <TablesScreen {...shared} />}
        {tab === "inventory" && <InventoryScreen {...shared} />}
        {tab === "reports" && <ReportsScreen {...shared} />}
        {tab === "setup" && (
          <SetupScreen {...shared} resetDemo={() => {
            reset.mutate();
            baseVersion.current = undefined;
            syncedJson.current = null;
            adoptedJson.current = null;
            setConflict(false);
            setWs(seed());
            toast("Reset — menu-board menu, fresh demo orders and stock");
          }} />
        )}
        
      </main>


      {toastMsg && (
        <div className="pointer-events-none fixed inset-x-0 bottom-safe-offset-24 z-30 flex justify-center px-3" role="status">
          <p className="slide-up mb-3 max-w-md rounded-md border-b-2 border-[var(--brass)] bg-[var(--ink)] px-4 py-2.5 text-center font-semibold text-[var(--on-ink)] shadow-xl">{toastMsg}</p>
        </div>
      )}

      {receiptOrder && <ReceiptModal ws={ws} order={receiptOrder} onClose={() => setReceiptId(null)} />}
      {kotOrder && <KotModal ws={ws} order={kotOrder} onClose={() => setKotId(null)} />}
    </div>
  );
}
