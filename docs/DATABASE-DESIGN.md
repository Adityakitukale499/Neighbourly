# Database Design

PostgreSQL 17. The executable schema is [schema.sql](../backend/db/schema.sql) and the fictional seed data is [seed.sql](../backend/db/seed.sql). The API applies both automatically the first time it starts against an empty database.

## Entity relationship diagram

```mermaid
erDiagram
  SOCIETIES ||--o{ USERS : "customers live in"
  SOCIETIES ||--o{ SHOP_SOCIETIES : "served by"
  SHOPS ||--o{ SHOP_SOCIETIES : serves
  SHOPS ||--|| SHOPKEEPERS : "run by"
  USERS ||--o| SHOPKEEPERS : "may be"
  SHOPS ||--o{ PRODUCTS : sells
  USERS ||--o{ ORDERS : places
  SOCIETIES ||--o{ ORDERS : "delivered in"
  SHOPS ||--o{ ORDERS : receives
  ORDERS ||--|{ ORDER_ITEMS : contains
  PRODUCTS ||--o{ ORDER_ITEMS : "ordered as"
  ORDERS ||--|{ ORDER_STATUS_HISTORY : records
  USERS ||--o{ ORDER_STATUS_HISTORY : "acted by"

  USERS {
    uuid id PK
    text email UK
    text password_hash
    user_role role
    uuid society_id FK "customers only"
    text flat_number "saved delivery default"
    text block
    text phone
  }
  SHOPKEEPERS {
    uuid user_id PK
    uuid shop_id UK
  }
  PRODUCTS {
    uuid id PK
    uuid shop_id FK
    int price_paise
    int stock_quantity
    bool active "listed or hidden"
  }
  ORDERS {
    uuid id PK
    bigint order_number UK
    uuid customer_id FK
    uuid society_id FK
    uuid shop_id FK
    uuid idempotency_key
    order_status status
    int total_paise
    int final_total_paise "null until decided"
    text delivery_flat_number "snapshot"
    text delivery_block
    text delivery_phone
    text delivery_note
  }
  ORDER_ITEMS {
    uuid id PK
    uuid order_id FK
    uuid product_id FK
    int quantity
    int accepted_quantity "null until decided"
    int unit_price_paise "snapshot"
    text product_name "snapshot"
    text unit "snapshot"
    text emoji "snapshot"
  }
  ORDER_STATUS_HISTORY {
    bigint id PK
    uuid order_id FK
    order_status status
    uuid actor_id FK
  }
```

## Tables

| Table | Purpose | Key constraints |
| --- | --- | --- |
| `societies` | Housing societies. | Unique name. |
| `users` | Customer and shopkeeper accounts, plus a customer's saved delivery details (flat, block, phone). | Unique lower-case email. A user has a society **exactly when** the role is `CUSTOMER`. Flat number and phone are saved together or not at all; phone is exactly 10 digits. |
| `shops` | Local shops. | Unique name. |
| `shop_societies` | Which societies a shop delivers to (many-to-many). | Composite primary key. |
| `shopkeepers` | Links a shopkeeper account to a shop. | `user_id` is the primary key and `shop_id` is unique: one shopkeeper, one shop. |
| `products` | What a shop sells, managed by its shopkeeper: price, stock count, listed or hidden. | Price > 0. Stock between 0 and 9999, so it can never go negative. Name unique within a shop, ignoring case. `active` hides a product without breaking old orders. |
| `orders` | One order from one customer to one shop. | See the rules below. |
| `order_items` | Lines of an order, with a snapshot of the product's name, unit, emoji and price at checkout. | Quantity 1–20. `accepted_quantity` between 0 and `quantity`. One line per product per order. |
| `order_status_history` | Append-only audit trail of status changes with the acting user. | Actor is mandatory. |

## Rules the database enforces itself

The API validates every request, but the rules that protect money and data boundaries are also constraints, so a bug in application code cannot store an impossible order.

1. **No duplicate orders.** `UNIQUE (customer_id, idempotency_key, shop_id)`: one checkout attempt can produce at most one order per shop, no matter how many times or how concurrently the request arrives.
2. **The payable total always agrees with the status.** A `CHECK` constraint on `orders`:

   | Status | `final_total_paise` must be |
   | --- | --- |
   | `PENDING`, `CANCELLED` | `NULL` |
   | `ACCEPTED` | equal to `total_paise` |
   | `DECLINED` | `0` |
   | `PARTIALLY_ACCEPTED` | greater than `0` and less than `total_paise` |

3. **A shop can never accept more than was ordered.** `CHECK (accepted_quantity BETWEEN 0 AND quantity)`.
4. **One order, one shop.** `orders.shop_id` is a single mandatory foreign key, which is what makes shopkeeper isolation a simple `WHERE shop_id = ...`.
5. **Stock can never be oversold or go negative.** `CHECK (stock_quantity BETWEEN 0 AND 9999)`, and the deduction happens in the same transaction as the decision with the product rows locked.
6. **Roles are consistent.** Customers must have a society, shopkeepers must not; a shop cannot be assigned to two shopkeepers.

## Design notes

- **Money is `INTEGER` paise.** Sums and comparisons are exact.
- **Order lines are snapshots.** `order_items` copies the product's price, name, unit and emoji at checkout. A shopkeeper can rename or reprice a product afterwards and every existing order still reads exactly as it was placed. `total_paise` is the requested total and never changes; `final_total_paise` is recalculated in SQL from `accepted_quantity x unit_price_paise` when the shopkeeper decides. Keeping both lets the customer see "was ₹222, now ₹148".
- **`society_id` is stored on the order** even though it can be reached through the customer, because it records where the order was to be delivered at that moment.
- **Delivery details are stored twice, on purpose.** `users.flat_number / block / phone` is the customer's *current default*, used to prefill the next checkout. `orders.delivery_*` is a *snapshot* of what was entered for that checkout, including the optional note. Editing the address later, or moving flat, never rewrites where an earlier order was sent. The society is not part of the form: it comes from the account, so a customer cannot order into a society they do not belong to.
- **Human-friendly order number.** `order_number` is an identity column starting at 1001 (shown as `NO-1001`). UUIDs stay the real keys so IDs cannot be guessed or enumerated. Numbers may have gaps after a rolled-back checkout; they are labels, not counters.
- **Concurrency.** Decisions and cancellations lock the order row with `SELECT ... FOR UPDATE`, so only one of two simultaneous changes can succeed. Checkout takes a transaction-scoped advisory lock on (customer, idempotency key) before checking for an existing order; the unique constraint is the backstop.
- **Indexes** match the two real queries: `orders (shop_id, created_at DESC)` for a shopkeeper's desk and `orders (customer_id, created_at DESC)` for a customer's history.
- **Passwords** are bcrypt hashes produced and verified by the `pgcrypto` extension.
- **Stock is a plain counter on the product**, not a ledger of movements. It is checked at checkout and deducted when the shopkeeper accepts. A movement history (restock, sale, correction) is the natural next step if stock audits are needed.
- **Products are hidden, never deleted**, because order lines reference them.

## Seed data (all fictional)

| Society | Customers | Shops serving it |
| --- | --- | --- |
| Palm Grove | Priya Nair (saved address: A-402, Tower A) | Fresh Basket, Daily Pantry |
| Lakeview Residency | Arjun Kapoor (no saved address, so the first checkout asks for it) | Fresh Basket, The Corner Deli |

| Shop | Shopkeeper | Products |
| --- | --- | --- |
| Fresh Basket (Groceries) | Meera Shah | A2 Farm Milk, Baby Spinach, Cherry Tomatoes (low stock), Robusta Bananas (out of stock), plus one hidden product (Seasonal Strawberries) |
| Daily Pantry (Essentials) | Rohan Mehta | Sourdough Loaf, Free Range Eggs, Basmati Rice, Salted Butter |
| The Corner Deli (Deli) | Zara Khan | Morning Blend, Butter Croissants, Aged Cheddar, Dark Chocolate |

Fresh Basket serves both societies on purpose: it proves that one shop can receive orders from two societies while the other two shops stay invisible to customers outside their society.
