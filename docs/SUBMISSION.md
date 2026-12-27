# Neighbourly — Submission Notes

## Deliverables

| Item | Where |
| --- | --- |
| Live application URL | https://neighbourly-j0qr.onrender.com |
| Source code | https://github.com/Adityakitukale499/Neighbourly |
| Overview and user guide (PDF) | [Neighbourly-Guide.pdf](Neighbourly-Guide.pdf) |
| Architecture documentation | [ARCHITECTURE.md](ARCHITECTURE.md) |
| Database design | [DATABASE-DESIGN.md](DATABASE-DESIGN.md) |
| API contract | [API.md](API.md) |

The live app runs on a free hosting plan that sleeps when idle, so the first visit after a quiet period can take up to a minute to load.

## Sign in

All data is fictional. Every account uses the password `demo1234`, and the login page has a one-click button for each.

| Role | Name | Email | Society / shop |
| --- | --- | --- | --- |
| Customer | Priya Nair | `priya@example.test` | Palm Grove |
| Customer | Arjun Kapoor | `arjun@example.test` | Lakeview Residency |
| Shopkeeper | Meera Shah | `meera@example.test` | Fresh Basket (both societies) |
| Shopkeeper | Rohan Mehta | `rohan@example.test` | Daily Pantry (Palm Grove) |
| Shopkeeper | Zara Khan | `zara@example.test` | The Corner Deli (Lakeview Residency) |

## Five-minute review path

Open the app in two browser windows side by side. Each tab keeps its own session.

| Step | What to do | What it shows |
| --- | --- | --- |
| 1 | Window A: sign in as **Priya**. | Only Fresh Basket and Daily Pantry appear: the catalogue is limited to her society. |
| 2 | Window B: sign in as **Meera**. | Her desk lists only Fresh Basket orders. |
| 3 | A: add milk x3, spinach and a sourdough loaf, review the order (delivery details are prefilled for Priya; Arjun is asked on his first order), then place it. | One checkout becomes two orders, one per shop. Meera's desk shows hers instantly, without the Daily Pantry loaf. |
| 4 | A: double-click **Place order**, or reload mid-request. | Still exactly one order per shop (idempotency key). |
| 5 | B: the order card shows the flat, block, mobile number and note. Lower milk to 1 of 3 and press **Accept partially**. | The total is recalculated on the server; Priya's window updates live with the old and new totals. |
| 6 | A: cancel the Daily Pantry order while it is pending. | Customer cancellation; Rohan's desk updates live. |
| 7 | B (still Meera): open **Inventory**. Set a product's stock to 0, change a price, hide a product, add a new one. | Priya's catalogue updates live: out of stock, new price, product gone, product added. Earlier orders keep their old price and name. |
| 8 | A: order 5 of something, then as Meera set its stock to 2 before accepting. | The order card caps the quantity at 2 ("Only 2 in stock"); accepting deducts the stock. |
| 9 | B: sign out, sign in as **Rohan**. | He sees only Daily Pantry orders and products, and has never seen Meera's. |
| 10 | Sign in as **Arjun**. | A different society: Fresh Basket and The Corner Deli, no Daily Pantry. |

## Verification done

- **66 automated API tests pass** against the production Docker image (see [README, Test](../README.md#test)). They cover every requirement, including five simultaneous identical checkouts, simultaneous decisions, decision-versus-cancel races, two orders competing for the last unit of stock, cross-shop access attempts and realtime delivery to the right shop only.
- The ordering, partial-acceptance, cancellation, address and inventory steps above were run in a real browser against the same image.

## Where the thinking is

- Decisions and what was kept simple on purpose: [Architecture, section 3](ARCHITECTURE.md#3-decisions).
- Edge cases and how each is handled: [Architecture, section 6](ARCHITECTURE.md#6-order-lifecycle-and-edge-cases).
- Assumptions: [Architecture, section 7](ARCHITECTURE.md#7-assumptions).
- Rules enforced by the database itself: [Database design](DATABASE-DESIGN.md#rules-the-database-enforces-itself).
