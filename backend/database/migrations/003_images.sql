-- Tomato Live — Migration 003: Restaurant & Menu Item Images + Cuisine
ALTER TABLE restaurants
    ADD COLUMN IF NOT EXISTS image_url TEXT,
    ADD COLUMN IF NOT EXISTS cuisine   VARCHAR(120);

ALTER TABLE menu_items
    ADD COLUMN IF NOT EXISTS image_url TEXT;
