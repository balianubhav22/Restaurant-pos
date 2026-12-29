import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

// One persisted demo workspace: menu, tables, orders, inventory, settings
// and the offline sync queue, stored as a single JSON document so the whole
// demo (POS + QR + waiter + KDS + reports) stays in sync across screens.
export const demoState = sqliteTable("demo_state", {
  id: integer("id").primaryKey(),
  stateJson: text("state_json").notNull(),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});
