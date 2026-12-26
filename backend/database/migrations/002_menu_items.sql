-- Tomato Live — Migration 002: Restaurant Menu Items
-- Enables Swiggy/Zomato-style browsing, menu management, and server-side price verification

CREATE TABLE menu_items (
    id            UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
    restaurant_id UUID         NOT NULL REFERENCES restaurants(id) ON DELETE RESTRICT,
    name          VARCHAR(200) NOT NULL,
    description   TEXT,
    category      VARCHAR(100) NOT NULL DEFAULT 'General',
    price_minor   BIGINT       NOT NULL CHECK (price_minor >= 0),
    currency      CHAR(3)      NOT NULL DEFAULT 'INR',
    is_veg        BOOLEAN      NOT NULL DEFAULT TRUE,
    is_available  BOOLEAN      NOT NULL DEFAULT TRUE,
    created_at    TIMESTAMPTZ  NOT NULL DEFAULT now(),
    updated_at    TIMESTAMPTZ  NOT NULL DEFAULT now()
);

CREATE INDEX idx_menu_items_restaurant_available
    ON menu_items(restaurant_id, is_available, category);
