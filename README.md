# Restaurant POS

A restaurant point-of-sale system built with a React + TypeScript client, typed
server actions, and SQLite via Drizzle.

## Setups

1. **Generic setup (default)** — generic restaurant identity; personalise name,
   menu, prices and tables in Setup.
2. **Indo American Diner** — switch in Setup for the Indo American Diner /
   Highway Food Expert identity with its menu-board items and prices.

## Features

- **Home dashboard** — today's sales, live orders, table status, alerts
  (QR orders, waiter calls, bill requests), recent history.
- **POS** — table, takeaway and counter ordering; cart, discounts, GST,
  billing and payment (cash / UPI / card), printable receipt and KOT.
- **Table QR ordering** — a printable QR card for every table. Scanning opens
  the menu locked to that table (per-table token, own-table only); the order
  goes straight to the kitchen and POS with the table number. Guests can also
  call a waiter or ask for the bill. Prices are always taken from the saved
  menu on the server, never from the guest's phone.
- **Kitchen display (KDS)** — new → preparing → ready → served, with wait
  timers; takeaway orders can be billed from the kitchen.
- **Tables** — free / occupied / billing at a glance, waiter ordering.
- **Menu** — 88 real menu-board items with prices (breakfast, fries & sides,
  sandwiches, wraps, hot dogs, pasta, garlic breads, starters, meals, rice,
  breads, Chinese, tea & coffee, mocktails), all editable in Setup.
  Categories whose board prices were unreadable are price-to-confirm and not
  orderable until a price is set — no invented prices.
- **Loyalty & marketing** — guest list, points/coupons, birthday and win-back
  offers, slow-hour chart. Message sends are simulated in-app; a live version
  needs WhatsApp Business API / SMS / email providers.
- **Stock** — inventory items with low-stock alerts.
- **Reports** — sales by day/source, top dishes, CSV export.
- **Setup** — restaurant identity, menu and prices, tables, taxes, QR link,
  demo reset.
- Guests only get the token-gated guest QR actions. Works offline-aware with an unsaved-changes warning.

Seed data in the code (demo guests with `example.com` addresses, sample
orders) is fictional and exists so a fresh install can be tried immediately.
Reset it in Setup before real use. No live database or customer data is in
this repository.

## Project layout

```
client/          React client (Vite; src/App.tsx is the whole UI)
server/src/      index.ts (Bun HTTP server + SQLite), actions.ts (API), schema.ts
drizzle/         SQL migrations (demo_state workspace table)
vite.config.ts   Client build/dev config (proxies /api to the server)
```

The whole workspace (menu, tables, orders, inventory, settings) is stored as
one JSON document in the `demo_state` SQLite table so POS, QR, waiter,
kitchen and reports stay in sync across screens. The table is created
automatically on first start.

## Run it (including GitHub Codespaces)

Requirements: [Bun](https://bun.sh) 1.3+. In Codespaces, install Bun once:

```bash
curl -fsSL https://bun.sh/install | bash
```

Then:

```bash
bun install
bun run build
bun run start
```

Open http://localhost:3000 (in Codespaces, forward/open port 3000 when
prompted). For development with hot reload:

```bash
bun run dev
```

That runs the API server on port 3000 and the Vite client on port 5173;
open http://localhost:5173.

Other scripts: `bun run typecheck`.

## Environment variables

Optional, see `.env.example`:

- `PORT` — server port (default `3000`)
- `DATABASE_PATH` — SQLite file (default `./data/pos.db`)

No API keys or secrets are in this repo. Table QR tokens are generated at
runtime and stored in the database.

## Security note

This standalone build has no account system: anyone who can open the staff
app is treated as the owner. Guest table-QR ordering is token-gated per
table. Before exposing the staff app on the public internet, put it behind
your own login or reverse-proxy authentication.

## QR public-link setup (important)

Printed table QRs encode **your public ordering link** plus the table id and
its token. There is no public link until the app is shared/hosted:

1. Host the app (see Run it above) so it has a public URL guests can open.
2. In the app, go to **Setup → Table QR codes** and paste that public link
   once.
3. Print the QR card for each table and test-scan one with a phone before
   putting them on tables (the in-app "Test scan" exercises the same flow
   without printing).

Until the link is pasted, QR cards show a "paste your link" placeholder and
physical scans will not reach the ordering page. If a printed card is lost or
misused, rotate table QR tokens in Setup to invalidate old prints.
