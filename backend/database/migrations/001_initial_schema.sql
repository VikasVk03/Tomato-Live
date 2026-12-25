-- Tomato Live — Migration 001: Initial Core Schema & Indexes
-- Matches docs/03-database/03-postgresql-schema.md & 04-indexes-and-performance.md

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 1. Identity & Actor Tables
CREATE TABLE users (
    id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    email         VARCHAR(255) UNIQUE,
    phone         VARCHAR(20)  UNIQUE,
    password_hash TEXT         NOT NULL,
    role          VARCHAR(20)  NOT NULL
                  CHECK (role IN ('customer', 'restaurant', 'rider', 'admin')),
    status        VARCHAR(20)  NOT NULL DEFAULT 'ACTIVE'
                  CHECK (status IN ('ACTIVE', 'SUSPENDED', 'DISABLED')),
    created_at    TIMESTAMPTZ  NOT NULL DEFAULT now(),
    updated_at    TIMESTAMPTZ  NOT NULL DEFAULT now(),
    CHECK (email IS NOT NULL OR phone IS NOT NULL)
);

CREATE TABLE customers (
    id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id    UUID        NOT NULL UNIQUE REFERENCES users(id) ON DELETE RESTRICT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE riders (
    id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id      UUID        NOT NULL UNIQUE REFERENCES users(id) ON DELETE RESTRICT,
    capacity     INTEGER     NOT NULL DEFAULT 2 CHECK (capacity > 0),
    is_active    BOOLEAN     NOT NULL DEFAULT TRUE,
    is_online    BOOLEAN     NOT NULL DEFAULT TRUE,
    last_seen_at TIMESTAMPTZ,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE restaurants (
    id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name       VARCHAR(150)     NOT NULL,
    is_active  BOOLEAN          NOT NULL DEFAULT TRUE,
    latitude   DOUBLE PRECISION NOT NULL CHECK (latitude  BETWEEN -90  AND 90),
    longitude  DOUBLE PRECISION NOT NULL CHECK (longitude BETWEEN -180 AND 180),
    created_at TIMESTAMPTZ      NOT NULL DEFAULT now()
);

CREATE TABLE restaurant_memberships (
    restaurant_id UUID        NOT NULL REFERENCES restaurants(id) ON DELETE RESTRICT,
    user_id       UUID        NOT NULL REFERENCES users(id)       ON DELETE RESTRICT,
    member_role   VARCHAR(30) NOT NULL CHECK (member_role IN ('OWNER', 'MANAGER', 'STAFF')),
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (restaurant_id, user_id)
);

-- 2. Order & Audit History Tables
CREATE TABLE orders (
    id                        UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    customer_id               UUID             NOT NULL REFERENCES customers(id)   ON DELETE RESTRICT,
    restaurant_id             UUID             NOT NULL REFERENCES restaurants(id) ON DELETE RESTRICT,
    status                    VARCHAR(30)      NOT NULL DEFAULT 'PLACED'
                              CHECK (status IN (
                                  'PLACED', 'ACCEPTED', 'READY',
                                  'PICKED_UP', 'DELIVERED', 'CANCELLED'
                              )),
    total_amount_minor        BIGINT           NOT NULL CHECK (total_amount_minor >= 0),
    currency                  CHAR(3)          NOT NULL DEFAULT 'INR',
    delivery_latitude         DOUBLE PRECISION NOT NULL CHECK (delivery_latitude  BETWEEN -90  AND 90),
    delivery_longitude        DOUBLE PRECISION NOT NULL CHECK (delivery_longitude BETWEEN -180 AND 180),
    delivery_address_snapshot JSONB            NOT NULL DEFAULT '{}'::jsonb,
    version                   INTEGER          NOT NULL DEFAULT 1 CHECK (version > 0),
    created_at                TIMESTAMPTZ      NOT NULL DEFAULT now(),
    updated_at                TIMESTAMPTZ      NOT NULL DEFAULT now()
);

CREATE TABLE order_items (
    id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    order_id         UUID         NOT NULL REFERENCES orders(id) ON DELETE RESTRICT,
    product_ref      UUID,
    product_name     VARCHAR(200) NOT NULL,
    quantity         INTEGER      NOT NULL CHECK (quantity > 0),
    unit_price_minor BIGINT       NOT NULL CHECK (unit_price_minor >= 0),
    line_total_minor BIGINT       NOT NULL CHECK (line_total_minor >= 0),
    created_at       TIMESTAMPTZ  NOT NULL DEFAULT now(),
    CHECK (line_total_minor = quantity::bigint * unit_price_minor)
);

CREATE TABLE order_status_history (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    order_id    UUID        NOT NULL REFERENCES orders(id) ON DELETE RESTRICT,
    from_status VARCHAR(30),
    to_status   VARCHAR(30) NOT NULL,
    changed_by  UUID        REFERENCES users(id) ON DELETE RESTRICT,
    reason      TEXT,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 3. Payment & Webhook Tables
CREATE TABLE payments (
    id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    order_id           UUID        NOT NULL REFERENCES orders(id) ON DELETE RESTRICT,
    provider           VARCHAR(50) NOT NULL DEFAULT 'mock',
    provider_reference VARCHAR(255),
    status             VARCHAR(30) NOT NULL DEFAULT 'PENDING'
                       CHECK (status IN (
                           'PENDING', 'SUCCEEDED', 'FAILED',
                           'EXPIRED', 'REFUND_PENDING', 'REFUNDED'
                       )),
    amount_minor       BIGINT      NOT NULL CHECK (amount_minor >= 0),
    currency           CHAR(3)     NOT NULL DEFAULT 'INR',
    created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE payment_webhook_events (
    id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    payment_id        UUID         REFERENCES payments(id) ON DELETE RESTRICT,
    provider          VARCHAR(50)  NOT NULL DEFAULT 'mock',
    provider_event_id VARCHAR(255) NOT NULL,
    event_type        VARCHAR(100) NOT NULL,
    payload           JSONB        NOT NULL,
    processing_status VARCHAR(20)  NOT NULL DEFAULT 'RECEIVED'
                      CHECK (processing_status IN ('RECEIVED', 'PROCESSED', 'FAILED')),
    received_at       TIMESTAMPTZ  NOT NULL DEFAULT now(),
    processed_at      TIMESTAMPTZ,
    UNIQUE (provider, provider_event_id)
);

-- 4. Dispatch, Capacity & Assignment Tables
CREATE TABLE rider_offers (
    id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    order_id     UUID        NOT NULL REFERENCES orders(id) ON DELETE RESTRICT,
    rider_id     UUID        NOT NULL REFERENCES riders(id) ON DELETE RESTRICT,
    status       VARCHAR(20) NOT NULL DEFAULT 'PENDING'
                 CHECK (status IN ('PENDING', 'ACCEPTED', 'REJECTED', 'EXPIRED', 'CANCELLED')),
    expires_at   TIMESTAMPTZ NOT NULL,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    responded_at TIMESTAMPTZ,
    CHECK (expires_at > created_at)
);

-- Sequential dispatch invariant (ADR-008): max 1 PENDING offer per order
CREATE UNIQUE INDEX uq_one_pending_offer_per_order
    ON rider_offers(order_id)
    WHERE status = 'PENDING';

CREATE TABLE rider_capacity_reservations (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    rider_id    UUID        NOT NULL REFERENCES riders(id)       ON DELETE RESTRICT,
    order_id    UUID        NOT NULL REFERENCES orders(id)       ON DELETE RESTRICT,
    offer_id    UUID        NOT NULL UNIQUE REFERENCES rider_offers(id) ON DELETE RESTRICT,
    status      VARCHAR(20) NOT NULL DEFAULT 'HELD'
                CHECK (status IN ('HELD', 'CONSUMED', 'RELEASED')),
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    released_at TIMESTAMPTZ
);

CREATE TABLE delivery_assignments (
    id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    order_id          UUID             NOT NULL REFERENCES orders(id) ON DELETE RESTRICT,
    rider_id          UUID             NOT NULL REFERENCES riders(id) ON DELETE RESTRICT,
    reservation_id    UUID             NOT NULL UNIQUE REFERENCES rider_capacity_reservations(id) ON DELETE RESTRICT,
    status            VARCHAR(20)      NOT NULL DEFAULT 'ACTIVE'
                      CHECK (status IN ('ACTIVE', 'COMPLETED', 'CANCELLED')),
    pickup_latitude   DOUBLE PRECISION CHECK (pickup_latitude   IS NULL OR pickup_latitude   BETWEEN -90  AND 90),
    pickup_longitude  DOUBLE PRECISION CHECK (pickup_longitude  IS NULL OR pickup_longitude  BETWEEN -180 AND 180),
    dropoff_latitude  DOUBLE PRECISION CHECK (dropoff_latitude  IS NULL OR dropoff_latitude  BETWEEN -90  AND 90),
    dropoff_longitude DOUBLE PRECISION CHECK (dropoff_longitude IS NULL OR dropoff_longitude BETWEEN -180 AND 180),
    assigned_at       TIMESTAMPTZ      NOT NULL DEFAULT now(),
    picked_up_at      TIMESTAMPTZ,
    completed_at      TIMESTAMPTZ
);

-- Core invariant INV-01: at most 1 ACTIVE assignment per order
CREATE UNIQUE INDEX uq_one_active_assignment_per_order
    ON delivery_assignments(order_id)
    WHERE status = 'ACTIVE';

-- 5. Reliability Tables (Idempotency, Outbox, Inbox)
CREATE TABLE idempotency_records (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    scope           VARCHAR(120) NOT NULL,
    idempotency_key VARCHAR(255) NOT NULL,
    request_hash    TEXT         NOT NULL,
    response_status INTEGER,
    response_body   JSONB,
    resource_id     UUID,
    status          VARCHAR(20)  NOT NULL DEFAULT 'PROCESSING'
                    CHECK (status IN ('PROCESSING', 'COMPLETED')),
    created_at      TIMESTAMPTZ  NOT NULL DEFAULT now(),
    expires_at      TIMESTAMPTZ  NOT NULL,
    UNIQUE (scope, idempotency_key)
);

CREATE TABLE outbox_events (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    event_type      VARCHAR(150) NOT NULL,
    aggregate_type  VARCHAR(100) NOT NULL,
    aggregate_id    UUID         NOT NULL,
    payload         JSONB        NOT NULL,
    occurred_at     TIMESTAMPTZ  NOT NULL DEFAULT now(),
    published_at    TIMESTAMPTZ,
    attempts        INTEGER      NOT NULL DEFAULT 0 CHECK (attempts >= 0),
    next_attempt_at TIMESTAMPTZ  NOT NULL DEFAULT now(),
    last_error      TEXT
);

CREATE TABLE inbox_events (
    consumer_name VARCHAR(100) NOT NULL,
    message_id    UUID         NOT NULL,
    processed_at  TIMESTAMPTZ  NOT NULL DEFAULT now(),
    PRIMARY KEY (consumer_name, message_id)
);

-- 6. Performance Indexes (docs/03-database/04-indexes-and-performance.md)
CREATE INDEX idx_orders_customer_cursor
    ON orders(customer_id, created_at DESC, id DESC)
    INCLUDE (status, total_amount_minor);

CREATE INDEX idx_orders_restaurant_status_created
    ON orders(restaurant_id, status, created_at);

CREATE INDEX idx_order_items_order_id
    ON order_items(order_id);

CREATE INDEX idx_order_status_history_order_time
    ON order_status_history(order_id, created_at);

CREATE INDEX idx_payments_order_created
    ON payments(order_id, created_at DESC);

CREATE INDEX idx_rider_offers_rider_pending
    ON rider_offers(rider_id, expires_at)
    WHERE status = 'PENDING';

CREATE INDEX idx_rider_offers_pending_expiry
    ON rider_offers(expires_at)
    WHERE status = 'PENDING';

CREATE INDEX idx_capacity_res_rider_active
    ON rider_capacity_reservations(rider_id)
    WHERE status IN ('HELD', 'CONSUMED');

CREATE INDEX idx_outbox_unpublished
    ON outbox_events(next_attempt_at, occurred_at)
    WHERE published_at IS NULL;

CREATE INDEX idx_idempotency_expires_at
    ON idempotency_records(expires_at);
