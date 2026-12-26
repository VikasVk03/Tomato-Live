import { parseEnv } from '../src/config/env.js';
import { createDbPool } from '../src/infrastructure/database/pool.js';
import { withTransaction } from '../src/infrastructure/database/tx-manager.js';
import { hashPassword } from '../src/modules/auth/password.js';
import { toMinorUnits } from '../src/shared/money.js';

/**
 * Idempotent local/demo seed script for manual testing & Swagger UI.
 * Safe to re-run multiple times — skips records that already exist.
 *
 * Usage:
 *   cd backend && npm run seed
 */
const DEMO_PASSWORD = 'Password#123';

const DEMO_MENU = [
  {
    name: 'Paneer Tikka',
    description: 'Char-grilled cottage cheese cubes in spiced yogurt marinade',
    category: 'Starters',
    price: 299,
    isVeg: true,
  },
  {
    name: 'Chicken Dum Biryani',
    description: 'Fragrant basmati rice slow-cooked with saffron and spiced chicken',
    category: 'Mains',
    price: 349,
    isVeg: false,
  },
  {
    name: 'Butter Chicken',
    description: 'Creamy tomato gravy with tender tandoori chicken pieces',
    category: 'Mains',
    price: 329,
    isVeg: false,
  },
  {
    name: 'Dal Makhani',
    description: 'Slow-simmered black lentils finished with butter and cream',
    category: 'Mains',
    price: 249,
    isVeg: true,
  },
  {
    name: 'Butter Naan',
    description: 'Soft tandoori flatbread brushed with melted butter',
    category: 'Breads',
    price: 60,
    isVeg: true,
  },
  {
    name: 'Gulab Jamun (2 pcs)',
    description: 'Warm khoya dumplings soaked in cardamom sugar syrup',
    category: 'Desserts',
    price: 120,
    isVeg: true,
  },
];

async function upsertUser(
  tx: import('pg').PoolClient,
  email: string,
  passwordHash: string,
  role: 'customer' | 'rider' | 'restaurant'
): Promise<string> {
  const existing = await tx.query<{ id: string }>(
    `SELECT id FROM users WHERE lower(email) = lower($1) LIMIT 1`,
    [email]
  );
  if (existing.rows[0]) return existing.rows[0].id;

  const inserted = await tx.query<{ id: string }>(
    `INSERT INTO users (email, password_hash, role, status)
     VALUES (lower($1), $2, $3, 'ACTIVE')
     RETURNING id`,
    [email, passwordHash, role]
  );
  return inserted.rows[0]!.id;
}

async function main(): Promise<void> {
  const env = parseEnv();
  const pool = createDbPool(env);

  try {
    const passwordHash = await hashPassword(DEMO_PASSWORD);

    const summary = await withTransaction(pool, async (tx) => {
      // 1. Customer
      const custUserId = await upsertUser(tx, 'customer@tomato.test', passwordHash, 'customer');
      const custRes = await tx.query<{ id: string }>(
        `INSERT INTO customers (user_id)
         VALUES ($1)
         ON CONFLICT (user_id) DO UPDATE SET user_id = EXCLUDED.user_id
         RETURNING id`,
        [custUserId]
      );
      const customerId = custRes.rows[0]!.id;

      // 2. Rider
      const riderUserId = await upsertUser(tx, 'rider@tomato.test', passwordHash, 'rider');
      const riderRes = await tx.query<{ id: string }>(
        `INSERT INTO riders (user_id, capacity, is_active, is_online)
         VALUES ($1, 2, TRUE, TRUE)
         ON CONFLICT (user_id) DO UPDATE SET is_active = TRUE
         RETURNING id`,
        [riderUserId]
      );
      const riderId = riderRes.rows[0]!.id;

      // 3. Restaurant + Owner membership
      const restUserId = await upsertUser(tx, 'restaurant@tomato.test', passwordHash, 'restaurant');
      const existingRest = await tx.query<{ restaurant_id: string }>(
        `SELECT restaurant_id FROM restaurant_memberships WHERE user_id = $1 LIMIT 1`,
        [restUserId]
      );

      let restaurantId: string;
      if (existingRest.rows[0]) {
        restaurantId = existingRest.rows[0].restaurant_id;
      } else {
        const restRes = await tx.query<{ id: string }>(
          `INSERT INTO restaurants (name, is_active, latitude, longitude)
           VALUES ('Spice Hub', TRUE, 19.2183, 72.9781)
           RETURNING id`
        );
        restaurantId = restRes.rows[0]!.id;
        await tx.query(
          `INSERT INTO restaurant_memberships (restaurant_id, user_id, member_role)
           VALUES ($1, $2, 'OWNER')`,
          [restaurantId, restUserId]
        );
      }

      // 4. Menu items (idempotent by restaurant_id + name)
      let addedItems = 0;
      const sampleItemIds: Array<{ name: string; id: string; price: number }> = [];
      for (const item of DEMO_MENU) {
        const existingItem = await tx.query<{ id: string }>(
          `SELECT id FROM menu_items WHERE restaurant_id = $1 AND lower(name) = lower($2) LIMIT 1`,
          [restaurantId, item.name]
        );
        if (existingItem.rows[0]) {
          sampleItemIds.push({ name: item.name, id: existingItem.rows[0].id, price: item.price });
          continue;
        }
        const insertedItem = await tx.query<{ id: string }>(
          `INSERT INTO menu_items (
             restaurant_id, name, description, category, price_minor, currency, is_veg, is_available
           )
           VALUES ($1, $2, $3, $4, $5, 'INR', $6, TRUE)
           RETURNING id`,
          [
            restaurantId,
            item.name,
            item.description,
            item.category,
            toMinorUnits(item.price).toString(),
            item.isVeg,
          ]
        );
        addedItems++;
        sampleItemIds.push({ name: item.name, id: insertedItem.rows[0]!.id, price: item.price });
      }

      return { customerId, riderId, restaurantId, addedItems, sampleItemIds };
    });

    console.log('\n=== Demo Seed Complete ===');
    console.log(`Shared password for all demo accounts: ${DEMO_PASSWORD}`);
    console.log(`Customer:   customer@tomato.test   (customer_id:   ${summary.customerId})`);
    console.log(`Rider:      rider@tomato.test      (rider_id:      ${summary.riderId})`);
    console.log(`Restaurant: restaurant@tomato.test (restaurant_id: ${summary.restaurantId})`);
    console.log(`Menu items added this run: ${summary.addedItems}`);
    console.log('\nSample Menu Items (use menu_item_id in POST /api/orders):');
    for (const m of summary.sampleItemIds) {
      console.log(`  - ${m.name} (₹${m.price}): ${m.id}`);
    }
    console.log(`\nTry in Swagger: GET /api/restaurants/${summary.restaurantId}/menu`);
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
