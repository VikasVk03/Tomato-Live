# 🍅 Tomato Live — Order Dispatch & Live Tracking

**Tomato Live** is a single-city food delivery backend (**50,000 orders/day design target**) built with **Node.js, TypeScript, Fastify, PostgreSQL, and Redis**, paired with a **3-role React + MapLibre GL JS** demo UI (Customer, Restaurant, Rider). It solves real distributed-systems problems: idempotent order creation, verified payment webhooks, high-frequency GPS ingestion, race-safe asynchronous rider dispatch, real-time SSE tracking with OSRM/Haversine ETA, and tool-grounded AI support.

## 🔗 Live Links & Interactive Diagrams

- **🖥️ Live Frontend (Vercel):** https://tomato-live-cyan.vercel.app
- **🌐 Backend API (Render, Singapore):** https://tomato-live-fopu.onrender.com
- **📘 Interactive API Docs (Swagger / OpenAPI):** https://tomato-live-fopu.onrender.com/docs
- **💓 Health & Readiness:** [`/health`](https://tomato-live-fopu.onrender.com/health) · [`/ready`](https://tomato-live-fopu.onrender.com/ready)
- **📈 Live Surge Metrics (Bonus):** [`/api/dispatch/surge`](https://tomato-live-fopu.onrender.com/api/dispatch/surge)
- **🏛️ Architecture, Data Model & Trade-Offs:** [ARCHITECTURE.md](./ARCHITECTURE.md)
- **🧭 Interactive C4 Architecture Explorer (IcePanel-style):** [diagrams/architecture-icepanel.html](./diagrams/architecture-icepanel.html)
- **🗄️ Interactive DB Schema Explorer (DrawDB-style) & DBML:** [diagrams/database-drawdb.html](./diagrams/database-drawdb.html) · [diagrams/tomato-live-schema.dbml](./diagrams/tomato-live-schema.dbml)

---

## 🏗️ System Architecture

```mermaid
flowchart LR
  subgraph Clients
    Cust["Customer UI / Eval"]
    Rest["Restaurant UI"]
    Rider["Rider UI / Simulator"]
  end

  subgraph Backend["Tomato Live (Fastify Modular Monolith)"]
    API["HTTP API + SSE Gateway"]
    Outbox["Outbox Publisher (200ms poll)"]
    DispatchW["BullMQ Dispatch & Expiry Workers"]
    ETA["ETA Strategy (OSRM + Haversine)"]
    AI["AI Support (Gemini 2.5 Flash + Fallback)"]
  end

  subgraph Infra["Data & External Services"]
    PG[("PostgreSQL 16 (Authoritative SoT)")]
    Redis[("Redis 7 (GEO, TTL, BullMQ, Pub/Sub)")]
    OSRM["OSRM Route API (Optional)"]
    Gemini["Gemini API (Optional)"]
  end

  Cust -->|REST / Idempotency-Key| API
  Rest -->|REST / Transitions| API
  Rider -->|5s GPS / Accept Offer| API
  API -->|SSE text/event-stream| Cust

  API -->|ACID Tx + Outbox| PG
  API -->|Lua GEO / Pub/Sub| Redis
  API --> ETA --> OSRM
  API --> AI --> Gemini

  Outbox -->|SKIP LOCKED| PG
  Outbox -->|Enqueue| Redis
  Redis --> DispatchW
  DispatchW -->|FOR UPDATE + Reserve| PG
  Redis -->|Pub/Sub → SSE| API
```

> **Deployment modes:** In production, run the API (`npm run start`) and worker (`npm run worker`) as **two separate services**. For free-tier single-instance hosting (e.g. Render), set `ENABLE_EMBEDDED_WORKER=true` to run the workers cleanly inside the API process with shared graceful shutdown (see [render.yaml](./render.yaml)).

---

## 🔄 How an Order Travels End-to-End

1. **Customer places order** — `POST /api/orders` validates JWT (`customer`), schema, and `Idempotency-Key`. Inside one ACID transaction it records the idempotency key, creates `orders` (`PLACED`), `order_items`, and `payments` (`PENDING`).
2. **Payment succeeds via signed webhook** — `POST /api/payments/webhook` preserves the raw body, verifies `X-Signature` (HMAC-SHA256 + 5-min replay window), checks amount equality, deduplicates via `UNIQUE (provider, provider_event_id)`, and marks payment `SUCCEEDED`.
3. **Restaurant accepts & prepares** — `POST /api/orders/:id/status` enforces `ACCEPTED` only **after** payment is `SUCCEEDED`.
4. **Order becomes `READY`** — In a **single PostgreSQL transaction**, `orders.status` moves to `READY` and an `outbox_events` row (`DispatchRequested`) is inserted. No dispatch runs inside the HTTP request.
5. **Outbox publisher enqueues dispatch** — Polls unpublished `outbox_events` (`FOR UPDATE SKIP LOCKED`) every `200ms` and pushes a BullMQ job (`jobId: outbox_<id>`). **At-least-once delivery:** deterministic job IDs reduce duplicate enqueueing while jobs remain retained; database state checks, partial unique indexes, and idempotent worker logic protect against repeated processing (this is **not** an exactly-once guarantee). If the worker crashes before the DB transaction starts or during the transaction, the uncommitted changes roll back and the job is retried; if it crashes _after_ committing the DB transaction but before acknowledging BullMQ, the retry safely sees the existing `PENDING` offer or `ACTIVE` assignment and skips duplicate creation.
6. **Dispatch worker matches a rider** — Searches Redis GEO (`3 → 6 → 12 → 15 km`), scores candidates with **surge awareness** and **2-order route batching**, locks `orders → riders` (`FOR UPDATE`), verifies capacity, and creates a `PENDING` offer (`expires_at = now() + 30s`) + `HELD` capacity reservation.
7. **Rider accepts (or times out)** — `acceptOfferAtomic` updates `PENDING → ACCEPTED` only if `expires_at > now()` (PostgreSQL clock), promotes `HELD → CONSUMED`, and inserts an `ACTIVE` row into `delivery_assignments`. After 30s, late accepts return `410 OFFER_EXPIRED`, and the expiry worker releases the slot and re-dispatches.
8. **Live tracking & completion** — Every 5s rider GPS ping runs an atomic Redis Lua script (`GEOADD` + `60s` `last_seen` TTL), computes ETA (OSRM with 20s cache or Haversine fallback), and streams `rider_location` + `eta_update` via Redis Pub/Sub to SSE clients until `PICKED_UP → DELIVERED`.

---

## 🧰 Technology Stack

| Layer                           | Technology                                                                          | Responsibility                                                                                       |
| ------------------------------- | ----------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| **Runtime & Language**          | Node.js `20+`, TypeScript `5.x`                                                     | Strictly typed backend & frontend                                                                    |
| **HTTP API & SSE**              | Fastify, `@fastify/swagger`, `@fastify/jwt`, `@fastify/cors`, `@fastify/rate-limit` | REST routes, OpenAPI `/docs`, HS256 JWT auth, CORS, per-JWT rate limiting, SSE streaming             |
| **Validation**                  | Ajv (Fastify JSON Schema) + Zod                                                     | Request/response contract validation & startup env parsing                                           |
| **Authoritative Database**      | PostgreSQL `16` (`pg` node-postgres, raw SQL migrations)                            | ACID transactions, `FOR UPDATE` locks, partial unique indexes, transactional outbox                  |
| **Cache, GEO, Queue & Pub/Sub** | Redis `7` (`ioredis`, TLS `rediss://`), BullMQ                                      | `GEO` rider discovery, 60s freshness TTLs, Lua out-of-order guard, async job queues, SSE fan-out     |
| **Routing & ETA**               | OSRM Route API + Haversine fallback (`EtaCalculator` strategy)                      | Road-network ETAs with 20s quantized cache, 2.5s timeout, and Haversine fallback for ETA calculation |
| **AI Support**                  | `@google/genai` (`gemini-2.5-flash`) + deterministic fallback                       | Read-only tool-calling answers & delay classification (never invents order statuses)                 |
| **Frontend Demo UI**            | React `18`, Vite, Tailwind CSS, MapLibre GL JS (OpenFreeMap), Lucide                | 3-role UI (Customer browse/track/AI chat, Restaurant dashboard, Rider app)                           |
| **Testing & CI**                | Vitest, `tsx`, GitHub Actions (Postgres 16 + Redis 7 services)                      | Unit tests, real PG+Redis race tests, parameterized load simulator                                   |
| **Hosting**                     | Docker, Render (Singapore), Neon / Prisma Postgres, Upstash Redis                   | Containerized cloud deployment                                                                       |

---

## ✅ Feature Implementation Status

| ID          | Feature                                                                                                | Status         | Evidence / Notes                                                                       |
| ----------- | ------------------------------------------------------------------------------------------------------ | -------------- | -------------------------------------------------------------------------------------- |
| **M1**      | Auth & RBAC (`customer`, `restaurant`, `rider`, `admin`), validation, error envelope                   | ✅ Implemented | `src/plugins/auth.ts`, `src/plugins/error-handler.ts`, `auth-and-eval.test.ts`         |
| **M2**      | Order state machine (`PLACED → ACCEPTED → READY → PICKED_UP → DELIVERED` + cancel) & `Idempotency-Key` | ✅ Implemented | `order-state-machine.ts`, `orders.service.ts`, `orders-and-state-machine.test.ts`      |
| **M3**      | Redis GEO rider locations (Lua out-of-order guard, 60s offline cutoff)                                 | ✅ Implemented | `geo-index.ts`, `riders.service.ts`, `riders-location.test.ts`                         |
| **M4**      | Async BullMQ dispatch, transactional outbox, 30s timeout, race-safe locking                            | ✅ Implemented | `dispatch.repository.ts`, `src/workers/`, `dispatch.test.ts`, `dispatch-races.test.ts` |
| **M5**      | Live SSE tracking (`GET /api/orders/:id/track`) + OSRM/Haversine ETA                                   | ✅ Implemented | `tracking.service.ts`, `osrm-eta-calculator.ts`, `eta-and-tracking.test.ts`            |
| **M6**      | Signed HMAC-SHA256 payment webhook (`X-Signature`), replay check & idempotency                         | ✅ Implemented | `webhook-verifier.ts`, `payments.service.ts`, `payment-webhook.test.ts`                |
| **M7**      | AI support (`POST /api/support/ask`) with tool calls & delay classification                            | ✅ Implemented | `support.llm.ts`, `support.service.ts`, `support.test.ts`                              |
| **G1**      | Real PostgreSQL + Redis dispatch race integration tests                                                | ✅ Implemented | `backend/tests/race/dispatch-races.test.ts` (run with `RUN_RACE_TESTS=true`)           |
| **G2**      | Parameterized load simulator (`N` riders/restaurants/customers/orders)                                 | ✅ Implemented | `backend/scripts/simulate.ts`                                                          |
| **Bonus 1** | Rate limiting (`@fastify/rate-limit`, per-JWT buckets, eval/webhook allowlist)                         | ✅ Implemented | `src/plugins/rate-limit.ts`, `bonus-features.test.ts`                                  |
| **Bonus 2** | Surge-aware dispatch scoring (`GET /api/dispatch/surge`)                                               | ✅ Implemented | `surge-scorer.ts`, `dispatch.routes.ts`, `bonus-features.test.ts`                      |
| **Bonus 3** | 2-order route batching (pickup ≤ 2.0 km & dropoff ≤ 2.5 km)                                            | ✅ Implemented | `batch-matcher.ts`, `dispatch.service.ts`, `bonus-features.test.ts`                    |
| **Extra**   | Restaurant/menu catalog APIs + 3-role React/MapLibre frontend                                          | ✅ Implemented | `modules/restaurants/`, `frontend/src/`                                                |

---

## ⚖️ Key Engineering Decisions

| Decision                            | Why It Was Chosen                                                                                                                                                                                                                                                 |
| ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **PostgreSQL for assignment state** | Guarantees ACID transactions, `FOR UPDATE` row locks, partial unique indexes (`uq_one_active_assignment_per_order`), and one authoritative clock for 30s offer expiry.                                                                                            |
| **Raw `pg` SQL over an ORM**        | Gives explicit control over lock ordering, partial indexes, `SKIP LOCKED` outbox polling, and batched `UNNEST(...)` inserts (`eval.service.ts`).                                                                                                                  |
| **Redis GEO + Lua scripts**         | Absorbs 5s GPS ping bursts in memory with atomic out-of-order rejection, keeping PostgreSQL free of raw location write amplification.                                                                                                                             |
| **Separate Redis TTLs**             | `rider:location:{id}` keeps a **10-minute (`600s`) TTL** for last-known coordinates/sequence, while `rider:last_seen:{id}` keeps a **60-second TTL** strictly for **online/offline dispatch eligibility**.                                                        |
| **Transactional Outbox + BullMQ**   | Committing `orders.status = 'READY'` and `outbox_events` in one transaction prevents lost dispatch events if Redis blips or the process crashes. Crash-after-enqueue duplicates are absorbed by deterministic `jobId: outbox_<id>` and DB partial unique indexes. |
| **SSE over WebSockets**             | Tracking is server-to-client; SSE runs over standard HTTP, traverses proxies cleanly, and supports simple heartbeats (`15s`).                                                                                                                                     |
| **OSRM + Haversine fallback**       | Real road-network ETA when `OSRM_BASE_URL` is configured, with 20s caching and automatic fallback to Haversine for ETA calculation when OSRM is unavailable.                                                                                                      |

For full diagrams, schema tables, and trade-offs, see [ARCHITECTURE.md](./ARCHITECTURE.md).

---

## 📡 API Reference

| Method           | Path                                                 | Auth                     | Notes                                                                                                                                                                   |
| ---------------- | ---------------------------------------------------- | ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET`            | `/` · `/health` · `/ready` · `/docs`                 | Public                   | Overview, liveness, DB+Redis readiness, Swagger UI                                                                                                                      |
| `POST`           | `/api/auth/register` · `/api/auth/login`             | Public                   | Issues HS256 JWT (`customer`, `rider`, `restaurant`; blocks `admin` self-signup)                                                                                        |
| `GET`            | `/api/auth/me`                                       | JWT                      | Inspect authenticated identity                                                                                                                                          |
| `GET`            | `/api/restaurants` · `/api/restaurants/:id/menu`     | Public                   | Browse restaurants & menus with images                                                                                                                                  |
| `POST` / `PATCH` | `/api/restaurants/:id/menu` · `/:itemId`             | JWT owner/admin          | Manage dishes & availability                                                                                                                                            |
| `POST`           | `/api/orders`                                        | JWT `customer`           | Requires `Idempotency-Key`; returns `id`, `status`, `total`                                                                                                             |
| `GET`            | `/api/orders` · `/api/orders/:id`                    | JWT scoped               | Role-scoped list or order detail                                                                                                                                        |
| `POST`           | `/api/orders/:id/status`                             | JWT role + owner         | Legal transitions; `ACCEPTED` requires verified payment                                                                                                                 |
| `POST`           | `/api/orders/:id/pay`                                | JWT `customer`           | **Demo payment simulation only** (not a real payment gateway; active only when `ENABLE_EVAL_HOOKS=true` or non-prod; signs and routes through the HMAC webhook handler) |
| `POST`           | `/api/payments/webhook`                              | `X-Signature` HMAC       | `t=<unix>,v1=<hex HMAC-SHA256(secret, "<t>.<raw_body>")>`                                                                                                               |
| `POST`           | `/api/riders/:id/location`                           | JWT owning `rider`       | GPS pings → Redis GEO (`timestamp` & `sequence` optional)                                                                                                               |
| `PATCH`          | `/api/riders/:id/availability`                       | JWT `rider`/`admin`      | Toggle online/offline                                                                                                                                                   |
| `GET`            | `/api/dispatch/surge`                                | Public                   | Live demand/supply ratio & surge multiplier                                                                                                                             |
| `GET`            | `/api/riders/:id/offers`                             | JWT `rider`/`admin`      | `{ offers: [{ offer_id, order_id, expires_at }] }`                                                                                                                      |
| `POST`           | `/api/riders/:id/offers/:offerId/accept` · `/reject` | JWT owning `rider`       | Atomic accept (`410` expired, `409` already assigned)                                                                                                                   |
| `GET`            | `/api/orders/:id/track`                              | JWT scoped               | **SSE** stream (`snapshot`, `order_status`, `rider_location`, `eta_update`, `: heartbeat`)                                                                              |
| `POST`           | `/api/support/ask`                                   | JWT `customer`/`admin`   | Tool-grounded answers & delay classification (20 req/min limit)                                                                                                         |
| `POST`           | `/api/eval/actors`                                   | `ENABLE_EVAL_HOOKS=true` | Evaluation seeding hook (`404` when disabled; **disable in real production**)                                                                                           |

> **Pricing note:** `POST /api/orders` supports **server-verified catalog items** (`{ menu_item_id, quantity }`), preventing client-side price tampering. Inline items (`{ name, quantity, unit_price }`) are retained **strictly for compatibility with the automated evaluation contract**.

---

## 🗄️ Database & Data Model Overview

**17 domain & reliability tables** defined in migrations `001`–`003` (`backend/database/migrations/`), plus **1 internal bookkeeping table** (`schema_migrations`, created by `migrate.ts`) = **18 tables total**:

- **Identity:** `users`, `customers`, `riders`, `restaurants`, `restaurant_memberships`
- **Catalog:** `menu_items` (`price_minor` in paise, `is_veg`, `is_available`, `image_url`)
- **Orders:** `orders`, `order_items`, `order_status_history`
- **Payments:** `payments`, `payment_webhook_events` (`UNIQUE(provider, provider_event_id)`)
- **Dispatch:** `rider_offers` (`uq_one_pending_offer_per_order`), `rider_capacity_reservations`, `delivery_assignments` (`uq_one_active_assignment_per_order`)
- **Reliability:** `idempotency_records` (`UNIQUE(scope, idempotency_key)`), `outbox_events`, `inbox_events`
- **Internal bookkeeping (separate from the 17 above):** `schema_migrations` (created by `backend/src/infrastructure/database/migrate.ts`)

---

## 📁 Repository Structure

```txt
└── 📁Tomato-Live
    └── 📁.github
        └── 📁workflows
            ├── ci.yml
    └── 📁backend
        └── 📁database
            └── 📁migrations
                ├── 001_initial_schema.sql
                ├── 002_menu_items.sql
                ├── 003_images.sql
        └── 📁scripts
            ├── seed-demo.ts
            ├── simulate.ts
        └── 📁src
            └── 📁config
                ├── env.ts
            └── 📁infrastructure
                └── 📁database
                    ├── migrate.ts
                    ├── pg-errors.ts
                    ├── pool.ts
                    ├── tx-manager.ts
                └── 📁logging
                    ├── logger.ts
                └── 📁outbox
                    ├── outbox.repository.ts
                └── 📁queue
                    ├── bullmq.ts
                └── 📁redis
                    ├── client.ts
                    ├── geo-index.ts
            └── 📁modules
                └── 📁auth
                    ├── auth.repository.ts
                    ├── auth.routes.ts
                    ├── auth.service.ts
                    ├── auth.types.ts
                    ├── password.ts
                └── 📁delivery
                    ├── eta-calculator.ts
                    ├── osrm-eta-calculator.ts
                └── 📁dispatch
                    ├── batch-matcher.ts
                    ├── dispatch.repository.ts
                    ├── dispatch.routes.ts
                    ├── dispatch.service.ts
                    ├── dispatch.types.ts
                    ├── surge-scorer.ts
                └── 📁evaluation
                    ├── eval.routes.ts
                    ├── eval.service.ts
                └── 📁health
                    ├── health.routes.ts
                └── 📁orders
                    ├── order-state-machine.ts
                    ├── orders.repository.ts
                    ├── orders.routes.ts
                    ├── orders.service.ts
                    ├── orders.types.ts
                └── 📁payments
                    ├── payments.repository.ts
                    ├── payments.routes.ts
                    ├── payments.service.ts
                    ├── webhook-verifier.ts
                └── 📁restaurants
                    ├── restaurants.repository.ts
                    ├── restaurants.routes.ts
                    ├── restaurants.service.ts
                    ├── restaurants.types.ts
                └── 📁riders
                    ├── riders.repository.ts
                    ├── riders.routes.ts
                    ├── riders.service.ts
                └── 📁support
                    ├── delay-classifier.ts
                    ├── support.llm.ts
                    ├── support.repository.ts
                    ├── support.routes.ts
                    ├── support.service.ts
                └── 📁tracking
                    ├── tracking.pubsub.ts
                    ├── tracking.routes.ts
                    ├── tracking.service.ts
            └── 📁plugins
                ├── auth.ts
                ├── error-handler.ts
                ├── rate-limit.ts
                ├── swagger.ts
            └── 📁shared
                ├── clock.ts
                ├── errors.ts
                ├── hash.ts
                ├── money.ts
            └── 📁workers
                ├── dispatch.worker.ts
                ├── offer-expiry.worker.ts
                ├── outbox.worker.ts
                ├── start-workers.ts
            ├── app.ts
            ├── server.ts
            ├── worker.ts
        └── 📁tests
            └── 📁race
                ├── dispatch-races.test.ts
            └── 📁unit
                ├── auth-and-eval.test.ts
                ├── bonus-features.test.ts
                ├── dispatch.test.ts
                ├── env-and-health.test.ts
                ├── eta-and-tracking.test.ts
                ├── orders-and-state-machine.test.ts
                ├── osrm-eta.test.ts
                ├── payment-webhook.test.ts
                ├── restaurants-and-menu.test.ts
                ├── riders-location.test.ts
                ├── support.test.ts
                ├── tx-and-pg-errors.test.ts
        ├── .dockerignore
        ├── .env.example
        ├── docker-compose.yml
        ├── Dockerfile
        ├── package-lock.json
        ├── package.json
        ├── tsconfig.json
    └── 📁diagrams
        ├── architecture-icepanel.html
        ├── database-drawdb.html
        ├── tomato-live-schema.dbml
    └── 📁frontend
        └── 📁src
            └── 📁components
                ├── AuthModal.tsx
                ├── CartDrawer.tsx
                ├── CustomerOrdersView.tsx
                ├── LiveMap.tsx
                ├── MenuView.tsx
                ├── Navbar.tsx
                ├── RestaurantDashboard.tsx
                ├── RestaurantList.tsx
                ├── RiderDashboard.tsx
                ├── TrackingView.tsx
            └── 📁context
                ├── AuthContext.tsx
                ├── CartContext.tsx
            └── 📁lib
                ├── api.ts
            ├── App.tsx
            ├── index.css
            ├── main.tsx
            ├── types.ts
            ├── vite-env.d.ts
        ├── .env.example
        ├── index.html
        ├── package-lock.json
        ├── package.json
        ├── postcss.config.js
        ├── tailwind.config.js
        ├── tsconfig.json
        ├── vite.config.ts
    ├── .gitignore
    ├── ARCHITECTURE.md
    ├── ProblemStatement.md
    ├── README.md
    └── render.yaml
```

---

## 💻 Local Development Setup

### Prerequisites

- **Node.js `20+`** and `npm`
- **PostgreSQL `16`** and **Redis `7`** (or **Docker Desktop** to run them via Compose)
- _(Optional)_ **Gemini API key** from Google AI Studio for live LLM answers (without it, deterministic grounded fallback runs automatically)

### 1. Backend Setup

```bash
cd backend
cp .env.example .env
```

Set your secrets in `backend/.env` (**never commit `.env`**):

```env
DATABASE_URL=postgresql://tomato:tomato_dev@localhost:5432/tomato_live
REDIS_URL=redis://localhost:6379/0
JWT_SECRET=<replace-with-32-plus-random-chars>
PAYMENT_WEBHOOK_SECRET=<your-webhook-secret>
# Local / automated evaluation only — never enable on a real production deployment
ENABLE_EVAL_HOOKS=true
# Optional:
LLM_API_KEY=
OSRM_BASE_URL=
```

Start Postgres & Redis, migrate, seed, and run:

```bash
docker compose up -d postgres redis
npm ci
npm run migrate                 # Applies 001, 002, 003 migrations
npm run seed                    # Optional: seeds 30 Mumbai/Thane/Navi Mumbai restaurants + 600 dishes

# Terminal 1 — HTTP API & SSE Gateway (http://localhost:3000)
npm run dev

# Terminal 2 — Outbox Publisher + BullMQ Dispatch Workers
npm run worker:dev
```

Verify:

```bash
curl http://localhost:3000/health   # {"status":"ok"}
curl http://localhost:3000/ready    # {"status":"ready","checks":{"database":"ok","redis":"ok"}}
```

### 2. Frontend Setup

```bash
cd frontend
cp .env.example .env            # VITE_API_BASE_URL=http://localhost:3000
npm ci
npm run dev                     # http://localhost:5173
```

### 🔑 Test Login Credentials (Created by `npm run seed`)

| Role           | Email                                                    | Password       | Portal Shown                                                                                                 |
| -------------- | -------------------------------------------------------- | -------------- | ------------------------------------------------------------------------------------------------------------ |
| **Customer**   | `customer@tomato.test`                                   | `Password#123` | Browse → Menu → Cart → Pay → Live SSE Map + AI Support                                                       |
| **Restaurant** | `andherispicehub@tomato.com` _(any `<name>@tomato.com`)_ | `password#123` | Incoming Orders (`ACCEPTED` → `READY`) + Menu Manager                                                        |
| **Rider**      | `rider@tomato.test`                                      | `Password#123` | GPS Pings (demo UI: `4s`; backend/simulator cadence: `5s`), Zone Selector, Offers, `PICKED_UP` → `DELIVERED` |

_(Use normal window + incognito window + separate browser/profile to test all 3 roles simultaneously without sharing `localStorage`.)_

---

## 🧪 Testing & Observed Benchmarks

```bash
cd backend
npm run typecheck && npm run build
npm run test:unit                                  # 12 files, 43/43 passing
RUN_RACE_TESTS=true npm run test:race              # Real PG + Redis concurrency races (G1)
SIM_ORDERS=300 SIM_RIDERS=100 npm run simulate     # Parameterized load simulator (G2)

# Custom scale (defaults: 100 riders, 10 restaurants, 50 customers, 200 orders, concurrency 20)
API_URL=https://tomato-live-fopu.onrender.com \
  SIM_RIDERS=250 SIM_RESTAURANTS=30 SIM_CUSTOMERS=150 SIM_ORDERS=500 SIM_CONCURRENCY=25 \
  npm run simulate
```

> **Note on scale claim:** **50,000 orders/day** is the **design target** (`~0.58 orders/sec` average over 24h, `~3.47 orders/sec` concentrated in a 4-hour peak), **not** a completed 24-hour soak test.

### Observed Simulator Results

_Methodology: `backend/scripts/simulate.ts` runs **true batches of `SIM_CONCURRENCY=20`** concurrent full order lifecycles (`POST /api/orders` → HMAC webhook → `ACCEPTED` → `READY`) plus `100` moving riders pinging every `5s`. Values below are **single-run measurements** (not multi-run aggregates) against warm services; Render Free runs with `ENABLE_EMBEDDED_WORKER=true`. Latencies are client-side wall-clock durations (`DB_POOL_MAX=10`, `connectionTimeoutMillis=3000`, `statement_timeout=5000`). Note: the `5xx` counter totals **`5xx` responses across ALL steps** (`POST /api/orders`, webhook, `ACCEPTED`, `READY`)._

| Environment                                                          | Orders |              Created | `5xx` |    Offers Accepted | `POST /api/orders` `p50 / p95 / p99` |
| -------------------------------------------------------------------- | -----: | -------------------: | ----: | -----------------: | ------------------------------------ |
| Render Free (`0.1 vCPU`, `512 MB`) + Upstash + Neon (SG) _(batched)_ |    300 | **`300/300` (100%)** | **0** | `16/16` (0 failed) | **`474 / 1701 / 1969 ms`**           |
| Render Free (`0.1 vCPU`, `512 MB`) + Upstash + Neon (SG) _(batched)_ |    400 | **`400/400` (100%)** | **0** | `20/20` (0 failed) | **`398 / 737 / 870 ms`**             |
| Local Postgres + Local Redis                                         |    400 | **`400/400` (100%)** | **0** |   `2/2` (0 failed) | `2590 / 4149 / 4253 ms`              |
| Local Postgres + Local Redis                                         |    500 | **`500/500` (100%)** | **0** | `14/14` (0 failed) | `1405 / 2298 / 2508 ms`              |
| Render Free + Upstash + Prisma (SG) _(unbatched bug)_                |    300 |    `212/300` (70.7%) |   107 | `44/44` (0 failed) | `7085 / 13578 / 14203 ms`            |
| Render Free + Upstash + Neon (SG) _(unbatched bug)_                  |    300 |    `271/300` (90.3%) |    36 | `24/24` (0 failed) | `5741 / 13490 / 14207 ms`            |

**What discovered & fixed:** Earlier `simulate.ts` runs used `Array.from(..., async () => ...)`, which accidentally fired **all 300–400 requests at `t = 0 ms`** instead of batching by `20`, immediately saturating `DB_POOL_MAX=10` against `connectionTimeoutMillis=3000`. Once converted to lazy thunks (true batches of `20`), **Render Free (`0.1 vCPU`, `512 MB`) + Neon + Upstash achieved `400/400` orders (`100%` created, webhook, `ACCEPTED`, and `READY`), `0` `5xx` errors, and `398 ms` `p50` latency**!

### Free-Tier Hosting Limits & Observed Ceiling

| Service (Free Tier)         | Key Resource Constraint                                                                                                      | Impact Under Heavy Simulation                                                                                                                                                                                      |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Render Free Web Service** | `0.1` shared vCPU, `512 MB` RAM, spins down on idle; single process (`ENABLE_EMBEDDED_WORKER=true`) runs API + SSE + workers | Running `SIM_RIDERS=250 SIM_CONCURRENCY=25` fires **250 background GPS pings every 5s + 25 concurrent order lifecycles** simultaneously, queueing TLS handshakes past Node's `10,000 ms` `UND_ERR_CONNECT_TIMEOUT` |
| **Upstash Redis Free**      | Per-second/daily command quotas & TLS (`rediss://`) RTT                                                                      | High-frequency GPS pings (`250 riders / 5s = 50 pings/s`), BullMQ polling, and Pub/Sub consume command quota quickly during sustained load tests                                                                   |
| **Neon PostgreSQL Free**    | Serverless compute/connection limits & auto-suspend on idle                                                                  | `DB_POOL_MAX=10` with `connectionTimeoutMillis=3000` bounds concurrency; cross-region runs (laptop → SG) saturate faster than co-located runs (Render SG → Neon SG)                                                |

> **Recommended safe Render Free simulator profile:** `SIM_RIDERS=100 SIM_ORDERS=400 SIM_CONCURRENCY=20` (verified `400/400`, `0` `5xx`, `398 ms` `p50`). Note that `simulate.ts`'s background `setInterval` loop currently fires all rider pings unbatched every `5s`; for `250+` riders on free-tier hosting, lower `SIM_CONCURRENCY` or stagger pings.

---

### Failure & Recovery Matrix

| Failure Scenario                  | Implemented Behavior                                                                                                                                                    |
| --------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Redis temporarily unavailable** | `/ready` returns `503`; GEO/queue operations fail safely while PostgreSQL assignment invariants remain authoritative                                                    |
| **PostgreSQL unavailable**        | `/ready` returns `503`; ACID transactions fail and no assignment is reported as successful                                                                              |
| **Outbox publisher crashes**      | Unpublished rows (`published_at IS NULL`) remain in `outbox_events` and are re-claimed on restart (at-least-once delivery)                                              |
| **Dispatch worker crashes**       | Pre-commit crashes roll back and retry; post-commit/pre-ack retries skip orders with an existing `PENDING` offer or `ACTIVE` assignment                                 |
| **SSE disconnect / API restart**  | Redis Pub/Sub is **not** a durable log; on reconnect, the server sends a fresh authoritative `event: snapshot` from PostgreSQL + Redis GEO before resuming live updates |
| **OSRM unavailable / times out**  | `OsrmEtaCalculator` falls back to Haversine **for ETA calculation** after `2500ms`                                                                                      |
| **Out-of-order rider GPS ping**   | Redis Lua script rejects older `sequence` or timestamp atomically before `GEOADD`                                                                                       |

---

## 🛠️ Troubleshooting

| Symptom                                              | What to Check                                                                                                                                                                                                 |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **`/ready` shows `"database": "error"`**             | Verify `DATABASE_URL`, DB firewall/SSL (`?sslmode=verify-full` for cloud DBs), and run `npm run migrate`.                                                                                                     |
| **`ECONNRESET` / Redis connection closed**           | Cloud Redis (Upstash) requires **TLS**: ensure `REDIS_URL` starts with **`rediss://`** (double `s`).                                                                                                          |
| **Orders stay `READY` with no offer**                | Ensure `npm run worker:dev` (or `ENABLE_EMBEDDED_WORKER=true`) is running. Check worker logs for `"No eligible rider found within max radius"` (rider must be online, seen within `60s`, and within `15 km`). |
| **Offer returns `410 OFFER_EXPIRED`**                | More than `30s` elapsed against PostgreSQL's `now()`; worker automatically releases capacity and re-dispatches the next rider.                                                                                |
| **Swagger spins forever on `/api/orders/:id/track`** | Expected — SSE stays open until `DELIVERED`/`CANCELLED`. Test with `curl -N -H "Authorization: Bearer <JWT>" http://localhost:3000/api/orders/<ID>/track`.                                                    |
| **OSRM rate-limits or times out**                    | `OsrmEtaCalculator` caches results for `20s` and automatically falls back to Haversine after `2500ms`. Leave `OSRM_BASE_URL` blank for zero external ETA dependencies.                                        |

---

## 🧠 Algorithms, Design Patterns & Concurrency

### Algorithms Used

| Algorithm / Technique                             | Where It Lives                                         | Purpose                                                                                                                       |
| ------------------------------------------------- | ------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------- |
| **Expanding-Radius Geospatial Search**            | `geo-index.ts`, `dispatch.service.ts`                  | Redis `GEO` (`GEOSEARCH` on sorted-set geohashes) expanding `3 → 6 → 12 → 15 km` to find nearest online riders                |
| **Haversine Great-Circle Distance**               | `eta-calculator.ts`, `batch-matcher.ts`                | Spherical lat/lng distance for ETA fallback and batching proximity checks                                                     |
| **Greedy 2-Order Route Batching**                 | `batch-matcher.ts`                                     | Matches a second order onto an active rider if pickup ≤ `2.0 km` and dropoff ≤ `2.5 km`                                       |
| **Surge-Aware Scoring**                           | `surge-scorer.ts`                                      | Ranks candidate riders using live `pending_ready_orders / online_riders` demand-supply ratio                                  |
| **Spatial Quantization + TTL Caching**            | `osrm-eta-calculator.ts`                               | Rounds coordinates (~100 m grid) and caches OSRM road-network ETAs for `20s` (2-leg before `PICKED_UP`, 1-leg after)          |
| **Canonical Lock Ordering**                       | `dispatch.repository.ts`                               | Always locks `orders → riders → rider_offers → rider_capacity_reservations → delivery_assignments` to prevent AB-BA deadlocks |
| **Cryptographic Hashing & Constant-Time Compare** | `password.ts`, `webhook-verifier.ts`, `shared/hash.ts` | `scrypt` + `timingSafeEqual` for passwords, `HMAC-SHA256` for payment webhooks, `SHA-256` request hashing for idempotency     |
| **Fixed-Window Rate Limiting**                    | `rate-limit.ts`                                        | Per-JWT `sub` (fallback IP) request counters via `@fastify/rate-limit`                                                        |
| **Integer Minor-Unit Arithmetic**                 | `shared/money.ts`                                      | Stores money in integer paise (`BIGINT`) to eliminate floating-point rounding bugs                                            |
| **Linear Interpolation (`lerp`)**                 | `frontend/src/components/LiveMap.tsx`                  | Smoothly animates rider markers via `requestAnimationFrame` between GPS pings                                                 |

### Design & Concurrency Patterns

- **Modular Monolith & Layered Architecture:** Strict feature modules (`Routes → Service → Repository`) inside one deployable repo.
- **Factory + Dependency Injection:** Functions like `createOrdersService(deps)` inject `pool`, repos, and callbacks for isolated unit testing.
- **Strategy & Graceful Degradation:** Pluggable `EtaCalculator` (OSRM → Haversine fallback) and AI support (Gemini 2.5 Flash tool calling → deterministic fallback).
- **State Machine:** Single source of truth for legal order transitions and role rules (`order-state-machine.ts`).
- **Transactional Outbox + `SKIP LOCKED`:** Commits `orders.status = 'READY'` and `outbox_events` atomically; poller uses `FOR UPDATE SKIP LOCKED` and deterministic BullMQ `jobId: outbox_<id>`.
- **Idempotency & Consumer Dedup:** `UNIQUE(scope, idempotency_key)`, `UNIQUE(provider, provider_event_id)`, and `inbox_events`.
- **Observer / Pub-Sub:** Redis Pub/Sub (`tracking:order:{id}`) broadcasts location/ETA events to SSE clients via a dedicated `redisSub` connection.
- **Two-Phase Capacity Hold (`HELD → CONSUMED / RELEASED`)** + **partial unique indexes** (`uq_one_pending_offer_per_order`, `uq_one_active_assignment_per_order`).
- **Single Authoritative Clock:** PostgreSQL `now()` enforces 30-second offer expiry (`410 OFFER_EXPIRED`).
- **Atomic Redis Lua Script:** Rejects out-of-order GPS pings while updating `GEOADD`, `rider:location:{id}` (`600s` TTL), and `rider:last_seen:{id}` (`60s` TTL).
- **Batched SQL (`UNNEST`):** Bulk actor seeding in `eval.service.ts` cuts ~330 sequential inserts down to ≤ `7` queries.

---

## 🎯 Walkthrough Answers

1. **How do you prevent double assignment?**
   Every `READY` order is dispatched asynchronously by a BullMQ worker. Acceptance runs inside a single PostgreSQL transaction: locks `orders` (`FOR UPDATE`), verifies `status = 'READY'`, conditionally updates the offer, promotes the capacity reservation `HELD → CONSUMED`, and inserts into `delivery_assignments` guarded by the partial unique index `uq_one_active_assignment_per_order (order_id) WHERE status = 'ACTIVE'`.
2. **What happens when a rider accepts after the 30-second timeout?**
   `acceptOfferAtomic()` enforces `status = 'PENDING' AND expires_at > now()` against **PostgreSQL's authoritative clock** — even before the expiry worker runs. Late accepts return `410 OFFER_EXPIRED`; when the expiry worker runs it releases the `HELD` slot and enqueues the next eligible rider.
3. **How do location writes scale?**
   5-second GPS pings run an atomic Redis Lua script that discards out-of-order pings, overwrites `rider:location:{id}` (`600s` TTL for last-known coordinates), updates `GEOADD riders:geo:active` (`lng, lat`), and refreshes `rider:last_seen:{id}` (`60s` TTL for online dispatch eligibility). PostgreSQL `last_seen_at` syncs are throttled, preventing write amplification.

---

## 🤖 AI Usage Log

This project was developed with AI pair-programming assistance (**Antigravity / Gemini**):

- **Used for:** Scaffolding modular Fastify/TypeScript slices, SQL migrations, unit/race tests, React/MapLibre frontend portals, and optimizing `eval.service.ts` with PostgreSQL `UNNEST` batching.
- **Human verification & debugging:** Diagnosed WSL→Windows Postgres networking, switched Redis client to explicit TLS (`rediss://`) for Upstash, executed real simulator/concurrency benchmarks across local Postgres, Prisma Postgres, Neon, Upstash, and Render Singapore, caught and fixed the `keyGenerator` JWT rate-limit ordering bug (`429` → `0` failed offers), caught and fixed the SSE `estimated_minutes` field-name mismatch in `TrackingView.tsx`, and verified all 43 unit tests + SQL invariants.
