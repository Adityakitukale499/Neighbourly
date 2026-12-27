# API Contract

All endpoints are served by the single `app` service. JSON in, JSON out. Money is always an integer number of paise.

Errors always have the shape `{ "error": "human readable message" }` (extra fields are allowed where noted).

| Status | Meaning |
| --- | --- |
| `400` | Request body, params or headers failed validation. |
| `401` | Missing, invalid or expired token; or wrong email / password on login. |
| `403` | Authenticated, but the role is not allowed to call this endpoint. |
| `404` | The resource does not exist **or is not visible to the caller** (another shop's or customer's order). |
| `409` | The request conflicts with current state (order already decided, product unavailable). |
| `429` | Too many requests. |

## Authentication

Every `/api/*` endpoint except `POST /api/auth/login` requires `Authorization: Bearer <token>`.
The token is an HS256 JWT (12 hour expiry) whose payload is `{ sub: userId, role, exp }`.
The server always loads the user's society / shop from the database; the client never supplies them.

### `POST /api/auth/login`

Body: `{ "email": string, "password": string }`

`200` → `{ "token": string, "user": User }`
`401` → `{ "error": "Invalid email or password" }`

### `GET /api/auth/me`

`200` → `{ "user": User }`

```ts
type User = {
  id: string            // uuid
  name: string
  email: string
  role: 'CUSTOMER' | 'SHOPKEEPER'
  society: { id: string; name: string } | null               // set for customers
  shop: { id: string; name: string; category: string } | null // set for shopkeepers
  delivery: DeliveryDetails | null   // customer's saved delivery details; null for shopkeepers and until first saved
}

type DeliveryDetails = {
  flatNumber: string   // flat / house number, 1-20 characters, e.g. "A-402"
  block: string | null // tower / wing / block, up to 40 characters
  phone: string        // exactly 10 digits (Indian mobile number, no country code)
}
```

## Catalog (customer only)

### `GET /api/catalog`

Returns only shops that serve the signed-in customer's society, each with its active products.

`200` →

```ts
type CatalogShop = {
  id: string
  name: string
  category: string
  ownerName: string
  products: { id: string; name: string; unit: string; pricePaise: number; emoji: string; stock: number }[]
}
// response: CatalogShop[]   (shops sorted by name, products sorted by name)
```

Only products the shopkeeper has marked as listed (`active`) appear. A listed product with `stock: 0` is still returned so the customer sees it as out of stock; it cannot be ordered.

## Orders

```ts
type OrderStatus = 'PENDING' | 'ACCEPTED' | 'PARTIALLY_ACCEPTED' | 'DECLINED' | 'CANCELLED'

type Order = {
  id: string                 // uuid
  orderNumber: number        // human friendly, starts at 1001; UI shows "NO-1001"
  status: OrderStatus
  customer: { id: string; name: string }
  society: { id: string; name: string }
  shop: { id: string; name: string }
  delivery: {                        // snapshot taken at checkout; later profile changes do not alter it
    flatNumber: string
    block: string | null
    phone: string
    note: string | null              // optional instruction for this checkout, up to 200 characters
  }
  items: {
    id: string
    productId: string
    name: string                     // name, unit and emoji are snapshots taken at checkout,
    unit: string                     // so later catalogue edits do not rewrite old orders
    emoji: string
    quantity: number                 // requested
    acceptedQuantity: number | null  // null while PENDING / CANCELLED
    unitPricePaise: number           // price snapshot taken at checkout
  }[]
  totalPaise: number                 // requested total, never changes
  finalTotalPaise: number | null     // payable total after the shopkeeper's decision; null while PENDING / CANCELLED
  createdAt: string                  // ISO timestamp
  updatedAt: string
}
```

### `GET /api/orders`

Role-scoped, no parameters, newest first.

- Customer → only that customer's orders.
- Shopkeeper → only orders for that shopkeeper's shop.

`200` → `Order[]`

### `POST /api/orders` (customer only)

One checkout for the whole cart. The server splits the cart into **one order per shop**, in a single transaction (all orders are created or none).

Header: `Idempotency-Key: <uuid>` (required)

Body:

```json
{
  "items": [ { "productId": "uuid", "quantity": 2 } ],
  "delivery": { "flatNumber": "A-402", "block": "Tower A", "phone": "9876543210", "note": "Ring the bell twice" }
}
```

Rules: 1–50 lines, `quantity` integer 1–20, each `productId` at most once.

`delivery` is required. `flatNumber` (1–20 characters) and `phone` (exactly 10 digits) are mandatory; `block` (up to 40) and `note` (up to 200) are optional and may be omitted, `null` or empty. All strings are trimmed; empty optional values are stored as `null`. The society is never sent: it always comes from the customer's account.

In the same transaction the server (1) copies the delivery details onto every order created by this checkout and (2) saves `flatNumber`, `block` and `phone` (not `note`) as the customer's default, returned later as `user.delivery`. A replayed checkout (`duplicate: true`) changes nothing.

A shopkeeper sees these details only on orders for their own shop.

- `201` → `{ "orders": Order[], "duplicate": false }`
- `200` → `{ "orders": Order[], "duplicate": true }` when this customer already used this key; the original orders are returned and nothing new is created.
- `400` → validation failure or missing / malformed key.
- `409` → `{ "error": string, "unavailableProductIds": string[], "insufficientStock": { "productId": string, "available": number }[] }`. Both arrays are always present.
  - `unavailableProductIds`: products that are missing, not listed, or sold by a shop that does not serve the customer's society.
  - `insufficientStock`: listed products whose current stock is lower than the requested quantity (`available` may be `0`).
  - Nothing is created if either array is non-empty.

Checkout does **not** reserve stock. Stock is deducted when the shopkeeper accepts (see below), so a pending order is a request, not a hold.

### `POST /api/orders/:id/decision` (shopkeeper only)

Body is one of:

```json
{ "action": "ACCEPT" }
{ "action": "DECLINE" }
{ "action": "PARTIAL", "items": [ { "itemId": "uuid", "acceptedQuantity": 1 } ] }
```

For `PARTIAL`, `items` must list **every** item of the order exactly once, with `0 <= acceptedQuantity <= quantity`.
The server derives the stored status from the quantities: everything accepted → `ACCEPTED`, nothing accepted → `DECLINED`, otherwise `PARTIALLY_ACCEPTED`.
`finalTotalPaise` is recalculated on the server as `sum(acceptedQuantity * unitPricePaise)`.

- `200` → `{ "order": Order }`
- `404` → order does not exist or belongs to another shop.
- `409` → order is no longer `PENDING`.
- `409` → `{ "error": string, "insufficientStock": { "itemId": string, "productId": string, "available": number }[] }` when an accepted quantity exceeds the product's current stock. Nothing changes; the shopkeeper lowers the quantities (or restocks) and decides again. `ACCEPT` is treated as accepting every full quantity, so it fails the same way.

On a successful decision the accepted quantities are **deducted from stock in the same transaction** (product rows are locked, so two orders can never both take the last unit). Declining or cancelling never touches stock. Whether the product is still listed does not matter at decision time; only stock does.

### `POST /api/orders/:id/cancel` (customer only)

A customer may cancel their own order while it is still `PENDING`.

- `200` → `{ "order": Order }`
- `404` → order does not exist or belongs to another customer.
- `409` → order is no longer `PENDING`.

## Inventory (shopkeeper only)

A shopkeeper manages the products of **their own shop**. The shop always comes from the token; a product of another shop is `404`. Customers get `403` on every endpoint in this section.

```ts
type ShopProduct = {
  id: string
  name: string        // 1-60 characters, unique within the shop (case-insensitive)
  unit: string        // 1-30 characters, e.g. "500 g", "Pack of 6"
  pricePaise: number  // integer, 100 to 10000000 (₹1 to ₹1,00,000)
  emoji: string       // 1-8 characters; picture shown to customers
  stock: number       // integer, 0 to 9999; units available now
  active: boolean     // listed for customers or hidden
  updatedAt: string   // ISO timestamp
}
```

### `GET /api/shop/products`

`200` → `ShopProduct[]` — every product of the shop, including hidden ones, sorted by name.

### `POST /api/shop/products`

Body: `{ name, unit, pricePaise, emoji, stock, active? }` (`active` defaults to `true`). Strings are trimmed.

- `201` → `{ "product": ShopProduct }`
- `400` → validation failure.
- `409` → the shop already has a product with this name.

### `PATCH /api/shop/products/:id`

Body: any non-empty subset of `{ name, unit, pricePaise, emoji, stock, active }`. `stock` is an absolute value (the new count), not a delta.

- `200` → `{ "product": ShopProduct }`
- `400` → validation failure or empty body.
- `404` → product does not exist or belongs to another shop.
- `409` → name already used by another product of the shop.

There is no delete: orders refer to products, so a product is hidden (`active: false`) instead. Price, name and unit changes apply to future checkouts only; existing orders keep their snapshot.

## Realtime (Socket.IO)

- Path: `/socket.io` on the same origin.
- Handshake: `io({ auth: { token } })`. An invalid token is rejected with a connection error.
- The **server** decides the rooms from the token. A customer joins `customer:<userId>` and `society:<societyId>`; a shopkeeper joins `shop:<shopId>`. Clients cannot join rooms themselves.
- Server → client event: `order:upsert` with a full `Order`. It is sent to the order's customer room and shop room after every create, decision and cancel.
- Server → client event: `product:upsert` with a full `ShopProduct`, sent to the shop's own room after every inventory change, including the stock deduction caused by a decision. Shopkeepers only.
- Server → client event: `catalog:changed` with `{ "shopId": string }`, sent to the `society:<id>` room of every society the shop serves whenever one of its products is created, edited, hidden, or its stock changes. It carries no data; customers re-fetch `GET /api/catalog`.
- Clients re-fetch their lists after every (re)connect, so events missed while offline are recovered.

## Health

### `GET /health`

`200` → `{ "ok": true }` when the database is reachable, `503` otherwise. No authentication.

## Demo accounts

Password for every account: `demo1234`

| Role | Name | Email | Society / shop |
| --- | --- | --- | --- |
| Customer | Priya Nair | `priya@example.test` | Palm Grove, flat A-402, Tower A |
| Customer | Arjun Kapoor | `arjun@example.test` | Lakeview Residency (no saved address, asked at first checkout) |
| Shopkeeper | Meera Shah | `meera@example.test` | Fresh Basket (serves both societies) |
| Shopkeeper | Rohan Mehta | `rohan@example.test` | Daily Pantry (serves Palm Grove) |
| Shopkeeper | Zara Khan | `zara@example.test` | The Corner Deli (serves Lakeview Residency) |
