# Architecture

Neighbourly is a miniature neighbourhood ordering system. Customers belong to a housing society and order from the shops that serve it. Each shopkeeper sees only their own shop's orders and accepts, declines or partially accepts them. The payable amount is recalculated automatically and both sides see changes live.

## 1. The system in one picture

```mermaid
flowchart LR
  subgraph Browser
    UI[React single-page app]
  end
  subgraph App["app container (Node.js)"]
    Static[Static file server]
    REST[REST API - Fastify]
    WS[Socket.IO]
  end
  DB[(PostgreSQL)]

  UI -->|GET /| Static
  UI -->|HTTPS /api + Bearer token| REST
  UI <-->|WebSocket /socket.io + token| WS
  REST --> DB
  REST -->|after commit| WS
```

Two moving parts: **one Node.js process** and **one PostgreSQL database**.

| Part | Technology | Responsibility |
| --- | --- | --- |
| Client | React 19, Vite | Login, shopping and cart for customers; order desk for shopkeepers. |
| API | Node.js 22, TypeScript, Fastify 5, zod | Authentication, authorisation, validation, order rules, price calculation. Also serves the built client. |
| Realtime | Socket.IO | Pushes every order change to the one customer and the one shop it concerns. |
| Database | PostgreSQL 17 | Single source of truth. Enforces the invariants with constraints. |

## 2. Requirements and how each is met

| Requirement | Where it lives |
| --- | --- |
| Two housing societies | Seed data: Palm Grove, Lakeview Residency. |
| Three shopkeepers | Seed data: one account per shop (Fresh Basket, Daily Pantry, The Corner Deli). |
| Two customer accounts | Seed data: Priya (Palm Grove), Arjun (Lakeview Residency). |
| Product ordering | `GET /api/catalog`, `POST /api/orders`. A cart may span shops; the server splits it into one order per shop. Checkout collects the delivery details (flat, block, mobile number, optional note). |
| Accept, decline, partially accept | `POST /api/orders/:id/decision`. Partial acceptance is per item **quantity** (accept 1 of 3), not just per line. |
| Automatic price recalculation | The server computes `final_total = sum(accepted_quantity x unit_price)` in SQL inside the decision transaction. |
| Real-time order updates | Socket.IO event `order:upsert`, sent after the database commit. |
| Prevention of duplicate orders | `Idempotency-Key` header + a unique database constraint. See section 5. |
| Inventory management *(added)* | `GET/POST/PATCH /api/shop/products`: a shopkeeper adds products, edits price and details, sets stock, and lists or hides items. Stock is checked at checkout and deducted on acceptance. |
| Restricted access between shopkeepers | Shop identity comes from the signed token and the database, never from the request. See section 4. |
| Public test environment, fictional data | One Docker image + `render.yaml`; schema and seed are applied by the app on first start. |

## 3. Decisions

The brief asked to keep the requirements simple, delete what is not necessary, then optimise and automate. These are the decisions that followed from it.

**Kept simple on purpose**

- **One service, one database.** The API also serves the client, so the browser talks to a single origin: no CORS and no proxy configuration.
- **Four order outcomes only.** Fulfilment tracking (ready, delivered) is outside the brief; adding states later is a small change.
- **One order belongs to one shop.** A shopkeeper can then never be shown another shop's lines, and a decision is always about a whole order.
- **One checkout call for a multi-shop cart.** The server creates all per-shop orders in one transaction, so a customer cannot end up with half a cart ordered.
- **Prices are integers in paise.** No floating point rounding anywhere.
- **The price is snapshotted on the order line.** A later catalogue change cannot alter an existing order.
- **Customers belong to exactly one society**, and shopkeepers to exactly one shop. This matches the confirmed workflow and keeps every access rule a single equality check.
- **No migration tool.** With one schema version, the app applies `schema.sql` and `seed.sql` itself when the database is empty, under an advisory lock. A fresh environment needs zero manual steps.

**Added beyond the list**, because a real launch would need them

- **Delivery details at checkout.** A shopkeeper cannot fulfil an order knowing only the society, so checkout asks for flat number, block, mobile number and an optional note. They are saved as the customer's default (asked once, prefilled afterwards) and snapshotted on each order.
- **Inventory management.** Without it the catalogue is frozen seed data and "partially accept" is the only way to say something ran out. Shopkeepers manage products, prices and stock; customers see low-stock and out-of-stock states live.
- Real authentication (email + password, signed tokens). "Restricted access" is not meaningful without it.
- **Customer cancellation** while an order is still pending. Without it a mistaken order can only be fixed by the shopkeeper.
- An append-only **status history** table, so "who changed this order and when" is answerable.
- Rate limiting (300 requests a minute per IP, 10 a minute on login).
- An automated API test suite that exercises every requirement, including the race conditions.

## 4. Access control

```mermaid
sequenceDiagram
  participant B as Browser
  participant A as API
  participant D as PostgreSQL
  B->>A: POST /api/auth/login (email, password)
  A->>D: verify bcrypt hash (pgcrypto)
  A-->>B: signed token (HS256, 12 h)
  B->>A: any request + Bearer token
  A->>D: load user -> role, society, shop
  Note over A: every query is filtered by the IDs loaded here
```

- The token carries only the user ID and role. The society or shop is looked up in the database on each request, so the client has no parameter through which it could name another shop.
- Inventory follows the same rule: the product endpoints act on "my shop" from the token, and another shop's product is `404`.
- `GET /api/orders` takes no filters. A shopkeeper's query is always `WHERE shop_id = <their shop>`; a customer's is always `WHERE customer_id = <their id>`.
- Acting on someone else's order returns **404, not 403**, so order IDs of other shops cannot even be probed for existence.
- Realtime follows the same rule: the server puts each socket into rooms chosen from its token (a shopkeeper into `shop:<id>`; a customer into `customer:<id>` and `society:<id>`, the latter only to hear that a catalogue changed). There is no "join room" message a client could abuse.
- The catalogue is scoped the same way: a customer only receives shops that serve their society, and the server rejects orders for any other shop.

## 5. Preventing duplicate orders

Duplicates come from double clicks, retries after a timeout, and page reloads while a request is in flight. They are stopped in three layers:

1. **Client:** the Place order button is disabled while a request is running.
2. **Idempotency key:** the client creates a UUID for the current cart contents and keeps it (also across reloads) until the checkout succeeds. Changing the cart creates a new key. Every retry of the same cart therefore sends the same key.
3. **Database:** `UNIQUE (customer_id, idempotency_key, shop_id)` on `orders`. Even if two identical requests arrive at the same instant, only one can insert. The other is answered with the orders the first one created (`200`, `duplicate: true`).

The key is scoped to the customer, so one customer can never read or collide with another's key.

A request that reuses a key with a different cart is treated as a replay: the original orders are returned and the new cart is ignored, which is the standard idempotency-key behaviour.

*Deliberate choice:* two separate, intentional checkouts of the same products are allowed (people do reorder milk). Only a repeat of the *same* checkout is a duplicate.

## 6. Order lifecycle and edge cases

```mermaid
stateDiagram-v2
  [*] --> PENDING: customer checks out
  PENDING --> ACCEPTED: all quantities accepted
  PENDING --> PARTIALLY_ACCEPTED: some quantities accepted
  PENDING --> DECLINED: nothing accepted
  PENDING --> CANCELLED: customer cancels
```

Every transition away from `PENDING` is final. The status is **derived by the server** from the accepted quantities, so "partially accepted with everything accepted" cannot exist.

| Situation | Behaviour |
| --- | --- |
| Shopkeeper accepts while the customer cancels | Both transactions lock the order row (`SELECT ... FOR UPDATE`). The first to commit wins; the other receives `409` and the screen refreshes to the real state. |
| Order opened in two tabs, decided in both | Same mechanism: the second decision gets `409`. |
| Two pending orders want the last unit | Checkout does not reserve stock. Whichever order the shopkeeper accepts first gets it; product rows are locked during a decision, so the second acceptance fails with the remaining count and the shopkeeper accepts partially or declines. Stock can never go below zero. |
| Customer asks for more than is in stock | Checkout returns `409` with the available quantity per product; the client lowers the cart to match and explains. |
| Stock runs out while the product is in someone's cart | Customers receive a `catalog:changed` event and the cart is clamped to the new stock; the server check at checkout is the final authority. |
| Shopkeeper renames or reprices a product | Existing orders keep the name, unit and price they were placed with (snapshots on the order line). |
| Shopkeeper wants to remove a product | It is hidden, not deleted, so past orders stay intact. |
| Product disabled or removed after it was put in a cart | Checkout returns `409` with the product IDs; the client removes them from the cart and explains. Nothing is created. |
| Customer tampers with prices or totals | Impossible: the request contains only product IDs and quantities. Prices are read from the database. |
| Customer changes their address after ordering | Earlier orders keep the address they were placed with (snapshot on the order). Only future checkouts are prefilled with the new one. |
| Checkout fails, the customer corrects the address and retries | The address is part of the checkout, so the client issues a new idempotency key; the corrected request is not mistaken for a replay of the old one. |
| Who can see a customer's phone and flat number | Only the shopkeeper of a shop the customer actually ordered from, through that order. There is no endpoint that lists customers. |
| Customer orders from a shop outside their society | Rejected with `409`; nothing is created. |
| Partial decision that is really "all" or "none" | Stored as `ACCEPTED` or `DECLINED` respectively. |
| Accepting more than was requested, or a negative quantity | Rejected by validation, and by a database `CHECK` as a second line of defence. |
| Browser offline when an update is sent | On every reconnect the client re-fetches its orders, so missed events are recovered. Realtime is an optimisation; the database is the truth. |
| Event sent before the data is durable | Events are emitted only after `COMMIT`. |
| Token expires mid-session | The next call returns `401`; the client returns to the login screen with a message. |
| Database not ready when the app starts | The app retries the connection for about 30 seconds before exiting. |

## 7. Assumptions

- A customer lives in one society; a shop may serve several societies; a shopkeeper runs one shop.
- The delivery address is a flat inside the customer's own society; delivering to another address or society is out of scope. Mobile numbers are 10-digit Indian numbers and are not verified by OTP.
- **Stock is deducted on acceptance, not reserved at checkout.** A pending order is a request, and the shopkeeper's decision is the single point where requests meet real stock. Reserving at checkout would need expiry and release rules for orders nobody answers; for a neighbourhood shop that is complexity without benefit. Declined and cancelled orders therefore never need stock to be returned.
- Payment, delivery tracking and self-registration are out of scope.
- Accounts are seeded. All names, emails and products are fictional, and the demo password is intentionally shared and shown on the login page.
- A shopkeeper's decision is final. Changing it would need a customer re-confirmation flow, which is out of scope.

## 8. What would change at larger scale

| Need | Change |
| --- | --- |
| More than one API instance | Add a shared channel for realtime events (for example PostgreSQL `LISTEN/NOTIFY`) so they reach sockets on other instances. Nothing else in the design is instance-local. |
| Schema evolution | Introduce a migration tool once there is a second schema version. |
| Token revocation | Short-lived access tokens with refresh tokens, stored in httpOnly cookies. |
| Product images | Image upload and storage, if emoji stop being enough. |
| Stock audits | Replace the plain stock counter with a stock-movement ledger. |
| Operations | Managed PostgreSQL with backups, structured log shipping, uptime checks on `/health`. |

## 9. Testing

`backend/test/api.test.ts` (66 tests) runs against a live server and covers every requirement: logins, society-scoped catalogue, multi-shop checkout, sequential and concurrent duplicate requests, invalid orders, shop isolation, all decision variants with totals, cancellation races, delivery details, inventory management, two orders competing for the last unit of stock, and realtime delivery (including that another shop or society does *not* receive the event).

How to run it is described in the [README](../README.md#test).

See also: [API contract](API.md) and [Database design](DATABASE-DESIGN.md).
