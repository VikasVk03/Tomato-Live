# 🏛️ Tomato Live — Architecture

## 01. 🏗️ High-Level System Architecture

```mermaid
flowchart LR
  subgraph Clients
    Cust["Customer UI / Eval Client"]
    Rest["Restaurant Portal"]
    Rider["Rider App / Simulator"]
  end

  subgraph Backend["Tomato Live Backend (Node.js + Fastify + TypeScript)"]
    API["HTTP API + SSE Gateway"]
    Outbox["Outbox Publisher (200ms poll)"]
    DispatchW["BullMQ Dispatch Worker"]
    ExpiryW["Offer-Expiry Worker + 15s Sweep"]
    ETA["ETA Strategy (OSRM + Haversine)"]
    AI["AI Support (Gemini 2.5 Flash + Fallback)"]
  end

  subgraph Data["Data & External Services"]
    PG[("PostgreSQL 16 (Authoritative SoT)")]
    Redis[("Redis 7 (GEO, TTL, BullMQ, Pub/Sub)")]
    OSRM["OSRM Route API (Optional)"]
    Gemini["Gemini API (Optional)"]
  end

  Cust -->|REST / Idempotency-Key| API
  Rest -->|REST / Transitions| API
  Rider -->|GPS Pings / Offer Accept| API
  API -->|ACID Tx + Outbox| PG
  API -->|Lua GEO / Pub/Sub Publish| Redis
  Redis -->|Dedicated redisSub Forward| API
  API -->|SSE text/event-stream| Cust
  API --> ETA --> OSRM
  API --> AI --> Gemini

  Outbox -->|FOR UPDATE SKIP LOCKED| PG
  Outbox -->|Enqueue jobId: outbox_id| Redis
  Redis --> DispatchW
  Redis --> ExpiryW
  DispatchW -->|GEOSEARCH| Redis
  DispatchW -->|FOR UPDATE + Reserve| PG
  ExpiryW -->|Expire + Release + Re-dispatch| PG
```

---

## 02. 🚀 Deployment Architecture

```mermaid
flowchart TB
  subgraph Prod["Production Topology (Recommended)"]
    P_API["API Service (HTTP + SSE)"]
    P_WRK["Worker Service (Outbox + Dispatch + Expiry)"]
    P_DATA[("Shared PostgreSQL + Redis (Same Region)")]
    P_API --> P_DATA
    P_WRK --> P_DATA
  end

  subgraph Free["Free-Tier Topology (Render render.yaml)"]
    F_ONE["Single Node Process (HTTP + SSE + Outbox + Workers + Sweep)"]
    F_DATA[("Neon Postgres + Upstash Redis (Singapore)")]
    F_ONE --> F_DATA
  end
```

- **Production:** Separate `API` (`npm run start`) and `Worker` (`npm run worker`) services allow independent scaling and keep worker CPU spikes off the HTTP event loop.
- **Free-Tier Compromise:** `ENABLE_EMBEDDED_WORKER=true` runs both inside one container with unified `SIGTERM`/`SIGINT` graceful shutdown. It is a cost-saving deployment compromise, **not** the preferred high-scale topology.

---

## 03. 🗄️ Core Data Model

PostgreSQL holds **17 domain & reliability tables** defined across `backend/database/migrations/001`–`003`, plus **1 internal bookkeeping table** (`schema_migrations`, created by `migrate.ts`) = **18 tables total**.

| Domain                | Count | Tables                                                                  | Key Guarantees                                                                                   |
| --------------------- | :---: | ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| **Identity & Actors** |   5   | `users`, `customers`, `riders`, `restaurants`, `restaurant_memberships` | `role` CHECK, `riders.capacity > 0`, unique emails                                               |
| **Catalog**           |   1   | `menu_items`                                                            | Integer `price_minor` (paise), `is_veg`, `is_available`, `image_url`                             |
| **Orders**            |   3   | `orders`, `order_items`, `order_status_history`                         | State machine CHECK, integer `total_amount_minor`, optimistic `version`, `product_ref`           |
| **Payments**          |   2   | `payments`, `payment_webhook_events`                                    | `UNIQUE (provider, provider_event_id)` for idempotent webhook ingestion                          |
| **Dispatch**          |   3   | `rider_offers`, `rider_capacity_reservations`, `delivery_assignments`   | Partial unique indexes `uq_one_pending_offer_per_order` and `uq_one_active_assignment_per_order` |
| **Reliability**       |   3   | `idempotency_records`, `outbox_events`, `inbox_events`                  | `UNIQUE(scope, idempotency_key)`, transactional outbox, consumer dedup PK                        |
| **Bookkeeping**       |   1   | `schema_migrations` _(created by `migrate.ts`, outside `001`–`003`)_    | Tracks applied migration versions                                                                |

```mermaid
erDiagram
  users ||--o| customers : "user_id"
  users ||--o| riders : "user_id"
  users ||--o{ restaurant_memberships : "user_id"
  restaurants ||--o{ restaurant_memberships : "restaurant_id"
  restaurants ||--o{ menu_items : "restaurant_id"
  customers ||--o{ orders : "customer_id"
  restaurants ||--o{ orders : "restaurant_id"
  orders ||--|{ order_items : "order_id"
  orders ||--o{ order_status_history : "order_id"
  orders ||--o{ payments : "order_id"
  payments ||--o{ payment_webhook_events : "payment_id"
  orders ||--o{ rider_offers : "order_id"
  riders ||--o{ rider_offers : "rider_id"
  rider_offers ||--o| rider_capacity_reservations : "offer_id"
  rider_capacity_reservations ||--o| delivery_assignments : "reservation_id"
  orders ||--o{ delivery_assignments : "order_id"
  riders ||--o{ delivery_assignments : "rider_id"
```

### Redis Key Model (Derived, Ephemeral State)

- `riders:geo:active` — Redis `GEO` sorted set (`lng, lat` order). GEO members do **not** expire individually; explicit offline calls `ZREM` via `removeRider`.
- `rider:location:{riderId}` — latest coords & sequence hash (`600s` TTL for last-known position).
- `rider:last_seen:{riderId}` — freshness flag (`60s` TTL strictly for online/offline dispatch eligibility). Dispatch filters GEO hits with `MGET rider:last_seen:{id}`; a silent rider remains in the GEO set until removed, becomes ineligible after `60s`, and must send a fresh GPS ping to become eligible again.
- `bull:dispatch:*`, `bull:offer-expiry:*` — BullMQ job queues.
- `tracking:order:{orderId}` — Redis Pub/Sub channel for SSE fan-out.

---

## 04. 🔄 Order Lifecycle & State Machine

Single source of truth: `backend/src/modules/orders/order-state-machine.ts`.

```mermaid
stateDiagram-v2
  [*] --> PLACED : customer POST /api/orders
  PLACED --> ACCEPTED : restaurant/admin (payment == SUCCEEDED)
  PLACED --> CANCELLED : customer / restaurant / admin
  ACCEPTED --> READY : restaurant/admin (writes DispatchRequested outbox)
  ACCEPTED --> CANCELLED : restaurant / admin
  READY --> PICKED_UP : assigned rider / admin
  READY --> CANCELLED : admin only
  PICKED_UP --> DELIVERED : assigned rider / admin (releases slot)
  DELIVERED --> [*]
  CANCELLED --> [*]
```

- **Side effects on `READY`:** atomically inserts `DispatchRequested` into `outbox_events`.
- **Side effects on `DELIVERED`:** marks active assignment `COMPLETED` and releases capacity reservation.
- **Side effects on `CANCELLED`:** cancels pending offers, releases held/consumed reservations, and marks paid payments `REFUND_PENDING`.

---

## 05. 🔒 Concurrency & Correctness Invariants

| Invariant                               | Mechanism                                                                                                                                 | How It Is Verified                                                                          |
| --------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| **INV-01: Zero double assignment**      | `orders FOR UPDATE` + conditional `UPDATE` + partial unique index `uq_one_active_assignment_per_order (order_id) WHERE status = 'ACTIVE'` | `RACE-01` & `RACE-03` in `dispatch-races.test.ts` (5 parallel workers & 5 parallel accepts) |
| **INV-02: Zero over-capacity riders**   | `SELECT capacity ... FROM riders WHERE id = $1 FOR UPDATE` + active `HELD`/`CONSUMED` count check                                         | `RACE-02` in `dispatch-races.test.ts` (10 parallel orders vs 1 rider, capacity=2)           |
| **INV-03: Late accept (>30s) rejected** | `UPDATE rider_offers ... WHERE status = 'PENDING' AND expires_at > now()` against PostgreSQL's transaction clock (caveat below)           | `RACE-04` in `dispatch-races.test.ts` (returns `410 OFFER_EXPIRED` before sweep runs)       |
| **Atomic out-of-order GPS guard**       | Redis Lua script rejects older `sequence` or client timestamp before `GEOADD`                                                             | `riders-location.test.ts`                                                                   |
| **Idempotent orders & webhooks**        | `UNIQUE(scope, idempotency_key)` + `UNIQUE(provider, provider_event_id)` + raw-body HMAC                                                  | `RACE-06` & `RACE-07` in `dispatch-races.test.ts`                                           |

### Canonical Lock Hierarchy & Clock Caveat

`orders → riders → rider_offers → rider_capacity_reservations → delivery_assignments`

- Every dispatch/accept/reject/expire transaction locks **one `orders` row first**, then **at most one `riders` row** (`reserveCapacityAndCreateOffer`), preventing AB-BA deadlocks across concurrent workers. Any future transaction locking multiple orders or riders must lock them in deterministic ascending primary-key order.
- Statement timeout (`5000ms`) and pool wait timeout (`3000ms`) bound hung transactions (`backend/src/infrastructure/database/pool.ts`).
- **PostgreSQL clock nuance:** Current queries in `dispatch.repository.ts` use `now()` (`transaction_timestamp()`), which returns the **transaction start time** rather than continuously advancing wall-clock time (`clock_timestamp()`). If a transaction waits on a `FOR UPDATE` row lock across the 30-second expiry boundary, `now()` can still reflect the pre-wait timestamp. Using `clock_timestamp()` after acquiring the row lock is noted as a strict-expiry hardening improvement.

---

## 06. 📬 Async Processing & Transactional Outbox

```mermaid
sequenceDiagram
  participant API as Fastify API
  participant PG as PostgreSQL
  participant Outbox as Outbox Publisher
  participant Q as Redis / BullMQ
  participant W as Dispatch Worker

  API->>PG: BEGIN, UPDATE orders=READY, INSERT outbox_events, COMMIT
  loop Every 200ms
    Outbox->>PG: Claim unpublished rows (FOR UPDATE SKIP LOCKED)
    PG-->>Outbox: Claimed events (up to 50 rows)
    Outbox->>Q: dispatchQueue.add (jobId outbox_eventId)
    Outbox->>PG: UPDATE outbox_events SET published_at = now()
  end
  Q-->>W: Deliver job
  W->>PG: Reserve capacity + create offer (FOR UPDATE + partial unique index)
```

- **At-least-once delivery semantics:** The transactional outbox provides **at-least-once** event publication (not exactly-once). Deterministic BullMQ `jobId: outbox_<id>` reduces duplicate enqueueing _while jobs remain retained in Redis_. Database state checks, partial unique indexes, and idempotent worker logic remain the independent protections against repeated processing.

| Crash Point                                                       | Expected Recovery                                                                                                                    |
| ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| **Publisher crashes after enqueue, before `published_at` update** | Row remains unpublished and may be re-enqueued; `jobId` (while retained) and DB state checks/unique indexes prevent duplicate offers |
| **Worker crashes before starting transaction**                    | BullMQ retries the unprocessed job                                                                                                   |
| **Worker crashes during transaction**                             | PostgreSQL rolls back uncommitted changes; job retries cleanly                                                                       |
| **Worker crashes after DB commit, before BullMQ ack**             | Job may run again; worker sees existing `PENDING` offer / `ACTIVE` assignment and skips duplicate creation                           |

---

## 07. 📍 Real-Time Tracking & ETA

```mermaid
sequenceDiagram
  participant Rider as Rider App / Sim
  participant API as Fastify API + SSE
  participant Redis as Redis (GEO + Pub/Sub)
  participant OSRM as OSRM (20s cache)
  participant Cust as Customer UI

  Rider->>API: POST /api/riders/{id}/location (5s cadence, 4s in demo UI)
  API->>Redis: Lua UPDATE_LOCATION (out-of-order guard + GEOADD + 60s TTL)
  API->>OSRM: GET /route/v1/driving/... (2.5s timeout, Haversine fallback)
  API->>Redis: PUBLISH tracking order channel (rider_location + eta_update)
  Redis-->>API: Dedicated redisSub client receives message
  API-->>Cust: SSE rider_location / eta_update (+ 15s heartbeat)
```

- The API maintains **two separate Redis connections**: `redis` for commands/publishing and `redisSub` strictly for `SUBSCRIBE` (required by RESP protocol).
- **Snapshot vs. subscribe ordering caveat:** In `tracking.routes.ts`, the server currently fetches and sends `event: snapshot` first, then subscribes to Redis Pub/Sub. An event published in that brief window can be missed until the next GPS ping or reconnect. Subscribing first, buffering live events, and deduplicating against the snapshot version/sequence is noted as a hardening improvement.

---

## 08. 🛡️ Security Architecture

- **Authentication:** `HS256` JWT verified with explicit `algorithms: ['HS256']` (blocks `alg: none` confusion). Passwords hashed with Node `crypto.scrypt` and compared with `timingSafeEqual`.
- **RBAC & BOLA:** Every route enforces role allowlists (`customer`, `restaurant`, `rider`, `admin`) and resource ownership checks (customers own their orders, restaurants own their menu/orders, riders own their location/offers/assigned orders).
- **Webhook Integrity:** Encapsulated raw-body JSON parser preserves exact wire bytes for HMAC-SHA256 verification, 300s replay tolerance window, amount check (`422`), and idempotent dedup.
- **Rate Limiting:** Per-JWT `sub` bucket (verified inside `onRequest` `keyGenerator`, falling back to IP for unauthenticated traffic). Application-level allowlist exempts `/health`, `/ready`, `/docs`, `/api/eval/actors`, and `/api/payments/webhook`. **Hardening note:** HMAC verification blocks forged webhooks, not invalid-request flood load — add edge-level rate limiting, strict body-size limits, and invalid-signature monitoring in real production.
- **AI Support Safety:** BOLA ownership check runs **before** calling Gemini; tools are read-only and auth-scoped to the requesting customer's order ID.
- **Evaluation & Demo Gates:** `POST /api/eval/actors` returns `404` when `ENABLE_EVAL_HOOKS=false`. `POST /api/orders/:id/pay` (demo checkout) is enabled only in non-production or when `ENABLE_EVAL_HOOKS=true`, and routes through the real HMAC webhook verifier.

---

## 09. 🚨 Failure Handling & Recovery

| Component Failure                  | Actual Implemented Behavior                                                                                                                                                |
| ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **PostgreSQL unavailable**         | `/ready` returns `503 not_ready`; write/read routes return `5xx` (never silently fall back to stale cache for authoritative state).                                        |
| **Redis unavailable**              | `/ready` returns `503 not_ready`; location updates, GEO queries, and queue publishing fail safely until Redis reconnects (`ioredis` error handler prevents process crash). |
| **Outbox publisher crashes**       | Unpublished rows remain in `outbox_events` (`published_at IS NULL`) and are re-claimed on restart. Duplicate enqueue is deduplicated by `jobId`.                           |
| **Offer-expiry job missed**        | Late accepts still return `410 OFFER_EXPIRED` via PostgreSQL's `now()` check; a `15s` overdue sweep (`startOverdueOfferSweep`) re-enqueues missed expiries.                |
| **OSRM unavailable / timeout**     | `OsrmEtaCalculator` catches errors/2.5s aborts and falls back to Haversine **for ETA calculation** (does not guarantee overall tracking uptime if Redis/SSE/API is down).  |
| **Gemini unavailable / blank key** | `support.service.ts` falls back to deterministic, evidence-grounded answers from live DB/ETA tool results.                                                                 |
| **SSE connection drops**           | Client reconnects and receives a fresh `event: snapshot` from PostgreSQL + Redis GEO.                                                                                      |

---

## 10. ⚖️ Architectural Trade-Offs

| Decision                               | Trade-Off Chosen                                    | Why                                                                                                                     |
| -------------------------------------- | --------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| **Modular Monolith vs Microservices**  | Single codebase with strict module boundaries       | Fast delivery, zero internal RPC overhead, single-instance free-tier option while remaining separable into API + Worker |
| **Raw `pg` SQL vs Prisma ORM**         | Explicit SQL + migrations                           | Full control over `FOR UPDATE`, partial unique indexes, `UNNEST` batch inserts, and `SKIP LOCKED`                       |
| **Redis GEO vs PostGIS on every ping** | In-memory Redis GEO + throttled DB `last_seen_at`   | Avoids PostgreSQL write amplification from high-frequency GPS pings                                                     |
| **SSE vs WebSockets**                  | Server-Sent Events                                  | Unidirectional updates fit HTTP natively, traverse proxies cleanly, and simplify reconnect                              |
| **OSRM + Haversine Strategy**          | Pluggable `EtaCalculator` with 20s cache & fallback | Road-network ETA when configured; resilient fallback under rate limits                                                  |
| **Deterministic AI Fallback**          | Gemini 2.5 Flash tool calling + fallback            | Stays strictly grounded even without `LLM_API_KEY` or during LLM outages                                                |

---

## 11. 🧭 Interactive Diagrams & Exploration

Self-contained, zero-CDN interactive explorers and schema files live in the tracked [`diagrams/`](./diagrams/) folder:

- **IcePanel-style C4 Architecture Explorer:** [`diagrams/architecture-icepanel.html`](./diagrams/architecture-icepanel.html) — L1 Context, L2 Containers (Production vs. Render Free-Tier toggle), L3 Components, and 6 animated packet flows.
- **DrawDB-style Interactive ERD Explorer:** [`diagrams/database-drawdb.html`](./diagrams/database-drawdb.html) — all 17 domain tables (`+ schema_migrations` = 18 total), domain filters, column search, FK highlights, and partial unique / `CHECK` inspector.
- **Import-Ready DBML Schema (for drawDB / dbdiagram.io):** [`diagrams/tomato-live-schema.dbml`](./diagrams/tomato-live-schema.dbml) — import via **File → Import → DBML** on [drawdb.app/editor](https://www.drawdb.app/editor).

All evaluator-required Mermaid diagrams remain embedded directly above in this file so GitHub renders them natively.
