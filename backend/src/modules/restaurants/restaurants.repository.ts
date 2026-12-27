import type { DbClient } from '../../infrastructure/database/tx-manager.js';
import { fromMinorUnits, toMinorUnits } from '../../shared/money.js';
import type {
  CreateMenuItemInput,
  MenuItemDTO,
  MenuItemRecord,
  RestaurantDTO,
  UpdateMenuItemInput,
} from './restaurants.types.js';

interface RestaurantRow {
  id: string;
  name: string;
  cuisine: string | null;
  image_url: string | null;
  is_active: boolean;
  latitude: number;
  longitude: number;
  menu_count: number;
}

interface MenuItemRow {
  id: string;
  restaurant_id: string;
  name: string;
  description: string | null;
  category: string;
  price_minor: string;
  currency: string;
  image_url: string | null;
  is_veg: boolean;
  is_available: boolean;
  created_at: Date;
  updated_at: Date;
}

function mapMenuItemDto(row: MenuItemRow): MenuItemDTO {
  return {
    id: row.id,
    restaurant_id: row.restaurant_id,
    name: row.name,
    description: row.description,
    category: row.category,
    price: fromMinorUnits(BigInt(row.price_minor)),
    currency: row.currency,
    image_url: row.image_url,
    is_veg: row.is_veg,
    is_available: row.is_available,
    created_at: row.created_at.toISOString(),
    updated_at: row.updated_at.toISOString(),
  };
}

export interface RestaurantsRepository {
  listRestaurants(
    params: { q?: string; limit: number; offset: number },
    db?: DbClient
  ): Promise<RestaurantDTO[]>;
  findRestaurantById(restaurantId: string, db?: DbClient): Promise<RestaurantDTO | null>;
  listMenuItems(
    restaurantId: string,
    params: { category?: string; vegOnly?: boolean; availableOnly?: boolean },
    db?: DbClient
  ): Promise<MenuItemDTO[]>;
  findMenuItemsByIds(
    restaurantId: string,
    itemIds: string[],
    db?: DbClient
  ): Promise<MenuItemRecord[]>;
  createMenuItem(
    restaurantId: string,
    input: CreateMenuItemInput,
    db?: DbClient
  ): Promise<MenuItemDTO>;
  updateMenuItem(
    restaurantId: string,
    itemId: string,
    input: UpdateMenuItemInput,
    db?: DbClient
  ): Promise<MenuItemDTO | null>;
}

export function createRestaurantsRepository(defaultDb: DbClient): RestaurantsRepository {
  return {
    async listRestaurants({ q, limit, offset }, db = defaultDb) {
      const values: unknown[] = [];
      let whereClause = 'WHERE r.is_active = TRUE';
      if (q && q.trim().length > 0) {
        values.push(`%${q.trim()}%`);
        whereClause += ` AND r.name ILIKE $${values.length}`;
      }
      values.push(limit, offset);

      const res = await db.query<RestaurantRow>(
        `SELECT r.id,
                r.name,
                r.cuisine,
                r.image_url,
                r.is_active,
                r.latitude,
                r.longitude,
                COUNT(mi.id) FILTER (WHERE mi.is_available = TRUE)::int AS menu_count
         FROM restaurants r
         LEFT JOIN menu_items mi ON mi.restaurant_id = r.id
         ${whereClause}
         GROUP BY r.id
         ORDER BY menu_count DESC, r.name ASC
         LIMIT $${values.length - 1} OFFSET $${values.length}`,
        values
      );

      return res.rows.map((row) => ({
        id: row.id,
        name: row.name,
        cuisine: row.cuisine,
        image_url: row.image_url,
        is_active: row.is_active,
        location: { lat: row.latitude, lng: row.longitude },
        menu_count: row.menu_count,
      }));
    },

    async findRestaurantById(restaurantId, db = defaultDb) {
      const res = await db.query<RestaurantRow>(
        `SELECT r.id,
                r.name,
                r.cuisine,
                r.image_url,
                r.is_active,
                r.latitude,
                r.longitude,
                COUNT(mi.id) FILTER (WHERE mi.is_available = TRUE)::int AS menu_count
         FROM restaurants r
         LEFT JOIN menu_items mi ON mi.restaurant_id = r.id
         WHERE r.id = $1 AND r.is_active = TRUE
         GROUP BY r.id
         LIMIT 1`,
        [restaurantId]
      );
      const row = res.rows[0];
      if (!row) return null;
      return {
        id: row.id,
        name: row.name,
        cuisine: row.cuisine,
        image_url: row.image_url,
        is_active: row.is_active,
        location: { lat: row.latitude, lng: row.longitude },
        menu_count: row.menu_count,
      };
    },

    async listMenuItems(restaurantId, { category, vegOnly, availableOnly = true }, db = defaultDb) {
      const values: unknown[] = [restaurantId];
      let whereClause = 'WHERE restaurant_id = $1';

      if (availableOnly) {
        whereClause += ' AND is_available = TRUE';
      }
      if (category && category.trim().length > 0) {
        values.push(category.trim());
        whereClause += ` AND lower(category) = lower($${values.length})`;
      }
      if (vegOnly === true) {
        whereClause += ' AND is_veg = TRUE';
      }

      const res = await db.query<MenuItemRow>(
        `SELECT id, restaurant_id, name, description, category, price_minor, currency,
                image_url, is_veg, is_available, created_at, updated_at
         FROM menu_items
         ${whereClause}
         ORDER BY category ASC, name ASC`,
        values
      );
      return res.rows.map(mapMenuItemDto);
    },

    async findMenuItemsByIds(restaurantId, itemIds, db = defaultDb) {
      if (itemIds.length === 0) return [];
      const res = await db.query<{
        id: string;
        restaurant_id: string;
        name: string;
        price_minor: string;
        currency: string;
        is_available: boolean;
      }>(
        `SELECT id, restaurant_id, name, price_minor, currency, is_available
         FROM menu_items
         WHERE restaurant_id = $1 AND id = ANY($2::uuid[])`,
        [restaurantId, itemIds]
      );
      return res.rows.map((row) => ({
        id: row.id,
        restaurantId: row.restaurant_id,
        name: row.name,
        priceMinor: BigInt(row.price_minor),
        currency: row.currency,
        isAvailable: row.is_available,
      }));
    },

    async createMenuItem(restaurantId, input, db = defaultDb) {
      const priceMinor = toMinorUnits(input.price);
      const res = await db.query<MenuItemRow>(
        `INSERT INTO menu_items (
           restaurant_id, name, description, category, price_minor, currency, image_url, is_veg, is_available
         )
         VALUES ($1, $2, $3, $4, $5, 'INR', $6, $7, $8)
         RETURNING id, restaurant_id, name, description, category, price_minor, currency,
                   image_url, is_veg, is_available, created_at, updated_at`,
        [
          restaurantId,
          input.name.trim(),
          input.description?.trim() ?? null,
          input.category?.trim() || 'General',
          priceMinor.toString(),
          input.image_url?.trim() ?? null,
          input.is_veg ?? true,
          input.is_available ?? true,
        ]
      );
      return mapMenuItemDto(res.rows[0]!);
    },

    async updateMenuItem(restaurantId, itemId, input, db = defaultDb) {
      const sets: string[] = [];
      const values: unknown[] = [];

      if (input.name !== undefined) {
        values.push(input.name.trim());
        sets.push(`name = $${values.length}`);
      }
      if (input.description !== undefined) {
        values.push(input.description === null ? null : input.description.trim());
        sets.push(`description = $${values.length}`);
      }
      if (input.category !== undefined) {
        values.push(input.category.trim() || 'General');
        sets.push(`category = $${values.length}`);
      }
      if (input.price !== undefined) {
        values.push(toMinorUnits(input.price).toString());
        sets.push(`price_minor = $${values.length}`);
      }
      if (input.image_url !== undefined) {
        values.push(input.image_url === null ? null : input.image_url.trim());
        sets.push(`image_url = $${values.length}`);
      }
      if (input.is_veg !== undefined) {
        values.push(input.is_veg);
        sets.push(`is_veg = $${values.length}`);
      }
      if (input.is_available !== undefined) {
        values.push(input.is_available);
        sets.push(`is_available = $${values.length}`);
      }

      if (sets.length === 0) {
        const cur = await db.query<MenuItemRow>(
          `SELECT id, restaurant_id, name, description, category, price_minor, currency,
                  image_url, is_veg, is_available, created_at, updated_at
           FROM menu_items
           WHERE id = $1 AND restaurant_id = $2
           LIMIT 1`,
          [itemId, restaurantId]
        );
        return cur.rows[0] ? mapMenuItemDto(cur.rows[0]) : null;
      }

      sets.push('updated_at = now()');
      values.push(itemId, restaurantId);

      const res = await db.query<MenuItemRow>(
        `UPDATE menu_items
         SET ${sets.join(', ')}
         WHERE id = $${values.length - 1} AND restaurant_id = $${values.length}
         RETURNING id, restaurant_id, name, description, category, price_minor, currency,
                   image_url, is_veg, is_available, created_at, updated_at`,
        values
      );
      return res.rows[0] ? mapMenuItemDto(res.rows[0]) : null;
    },
  };
}
