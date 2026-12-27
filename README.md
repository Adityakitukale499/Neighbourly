# Neighbourly

A miniature neighbourhood ordering system. Customers in a housing society order from nearby shops; each shopkeeper accepts, declines or partially accepts the orders for their own shop; totals are recalculated automatically and both sides see updates live.

- **Stack:** React + Vite client, Node.js + TypeScript (Fastify) API, Socket.IO, PostgreSQL.
- **Live:** https://neighbourly-j0qr.onrender.com (free hosting, the first visit after a quiet period can take up to a minute)
- **Shape:** one application container (the API also serves the client) and one database.
- **Docs:** [Architecture](docs/ARCHITECTURE.md) · [Database design](docs/DATABASE-DESIGN.md) · [API contract](docs/API.md) · [Submission notes](docs/SUBMISSION.md) · [Overview and user guide (PDF)](docs/Neighbourly-Guide.pdf)

## Run it

Requires Docker.

```bash
docker compose up --build
```

Open http://localhost:8080. The database schema and fictional seed data are created automatically on first start.

If port 8080 or 5432 is busy, copy `.env.example` to `.env` and change `APP_PORT` / `DB_PORT`. To wipe the data: `docker compose down -v`.

## Demo accounts

All data is fictional. Password for every account: `demo1234` (the login page also has one-click buttons).

| Role | Name | Email | Society / shop |
| --- | --- | --- | --- |
| Customer | Priya Nair | `priya@example.test` | Palm Grove |
| Customer | Arjun Kapoor | `arjun@example.test` | Lakeview Residency |
| Shopkeeper | Meera Shah | `meera@example.test` | Fresh Basket (serves both societies) |
| Shopkeeper | Rohan Mehta | `rohan@example.test` | Daily Pantry (serves Palm Grove) |
| Shopkeeper | Zara Khan | `zara@example.test` | The Corner Deli (serves Lakeview Residency) |

## Try the workflow

1. Open two browser windows or tabs. Each tab keeps its own session, so use **Sign out** in the second one to switch account.
2. Sign in as **Priya** in one and as **Meera** in the other.
3. As Priya, add products from Fresh Basket *and* Daily Pantry, confirm the delivery details and place the order. Two orders are created, one per shop. Meera's window shows hers immediately; she never sees the Daily Pantry one.
4. As Meera, lower a quantity and accept. Priya's order updates live with the revised total.
5. As Meera, open **Inventory**: change a price, set a stock to 0, hide a product or add one. Priya's catalogue follows live.
6. Sign in as **Rohan** to see that his desk and inventory contain only Daily Pantry.

## Develop

```bash
docker compose up -d db          # PostgreSQL on localhost:5432

cd backend
npm install
DATABASE_URL=postgres://neighbourly:neighbourly@localhost:5432/neighbourly npm run dev   # API on :3000

# in a second terminal, from the project root
npm install
npm run dev                      # client on :5173, proxies /api and /socket.io to :3000
```

## Test

The API test suite (66 tests) runs against a live server and covers every requirement, including concurrent duplicate requests, shop isolation, stock races and realtime delivery.

The suite sends more requests than the production rate limit allows, so start the app with the limits raised, then run it:

```bash
RATE_LIMIT_MAX=100000 LOGIN_RATE_LIMIT_MAX=1000 docker compose up --build -d

cd backend
npm install
BASE_URL=http://localhost:8080 npm test
```

The tests create orders and a few "ZZ Test" products. Run `docker compose down -v` afterwards for a clean demo database.

## Deploy to a public test environment

The repository contains a [Render](https://render.com) blueprint (`render.yaml`) describing one free Docker web service and one free PostgreSQL database.

1. Push this folder to a GitHub repository.
2. In Render choose **New > Blueprint** and select the repository.
3. Render builds the `Dockerfile`, generates `JWT_SECRET`, connects the database, and the app seeds itself on first start.

Any host that runs a Docker image works the same way. The app needs only these variables:

| Variable | Purpose |
| --- | --- |
| `DATABASE_URL` | PostgreSQL connection string. |
| `JWT_SECRET` | Secret used to sign login tokens. Required in production. |
| `PORT` | Port to listen on (default `3000`). |
| `RATE_LIMIT_MAX`, `LOGIN_RATE_LIMIT_MAX` | Optional. Requests per minute per IP (defaults `300` and `10`). |

## Project layout

```
src/            React client
backend/src/    API (auth, orders, inventory, realtime)
backend/db/     schema.sql and seed.sql
backend/test/   API test suite
docs/           Architecture, database design, API contract
Dockerfile      Builds client + API into one image
compose.yaml    App + PostgreSQL for local use
render.yaml     Public deployment blueprint
```
