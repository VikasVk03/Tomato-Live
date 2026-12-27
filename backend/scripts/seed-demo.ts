import { parseEnv } from '../src/config/env.js';
import { createDbPool } from '../src/infrastructure/database/pool.js';
import { withTransaction } from '../src/infrastructure/database/tx-manager.js';
import { hashPassword } from '../src/modules/auth/password.js';
import { toMinorUnits } from '../src/shared/money.js';

/**
 * Idempotent PostgreSQL seed script for Tomato Live.
 * Seeds 1 customer, 1 rider, 20 Mumbai / Thane / Navi Mumbai restaurants,
 * and 20 menu items per restaurant (400 dishes total) with real image URLs.
 *
 * Safe to re-run multiple times — updates existing rows instead of duplicating.
 *
 * Usage:
 *   cd backend && npm run seed
 */
const DEMO_PASSWORD = 'Password#123';
const RESTAURANT_PASSWORD = 'password#123';

function toRestaurantEmail(name: string): string {
  return `${name.toLowerCase().replace(/[^a-z0-9]/g, '')}@tomato.com`;
}

/** Random coordinate generator within real Mumbai, Navi Mumbai, or Thane bounding boxes. */
function randomCityCoord(zone: 'mumbai' | 'navimumbai' | 'thane'): { lat: number; lng: number } {
  const boxes = {
    mumbai: { latMin: 18.92, latMax: 19.24, lngMin: 72.81, lngMax: 72.93 },
    navimumbai: { latMin: 19.01, latMax: 19.16, lngMin: 72.98, lngMax: 73.11 },
    thane: { latMin: 19.18, latMax: 19.28, lngMin: 72.94, lngMax: 73.04 },
  };
  const b = boxes[zone];
  return {
    lat: Number((b.latMin + Math.random() * (b.latMax - b.latMin)).toFixed(6)),
    lng: Number((b.lngMin + Math.random() * (b.lngMax - b.lngMin)).toFixed(6)),
  };
}

interface SeedDish {
  name: string;
  category: string;
  price: number;
  isVeg: boolean;
  image: string;
  description?: string;
}

interface SeedRestaurant {
  name: string;
  cuisine: string;
  zone: 'mumbai' | 'navimumbai' | 'thane';
  image: string;
}

const RESTAURANT_SEED: SeedRestaurant[] = [
  // Mumbai (16)
  {
    name: 'Andheri Spice Hub',
    cuisine: 'North Indian',
    zone: 'mumbai',
    image:
      'https://d3h1lg3ksw6i6b.cloudfront.net/media/image/2016/10/25/d460622c56b24ee990936e157491fc3b_Veeraswamy.jpg',
  },
  {
    name: 'Bandra Bites',
    cuisine: 'Italian',
    zone: 'mumbai',
    image:
      'https://dynamic-media-cdn.tripadvisor.com/media/photo-o/15/c4/cb/7d/authentic-italian-gathering.jpg?w=900&h=500&s=1',
  },
  {
    name: 'Dadar Tadka',
    cuisine: 'Street Food',
    zone: 'mumbai',
    image: 'https://images.unsplash.com/photo-1504674900247-0877df9cc836?auto=format&fit=crop&w=900&q=80',
  },
  {
    name: 'Colaba Coast',
    cuisine: 'Seafood',
    zone: 'mumbai',
    image: 'https://images.unsplash.com/photo-1555992336-03a23c7b20ee?auto=format&fit=crop&w=900&q=80',
  },
  {
    name: 'Powai Delight',
    cuisine: 'Chinese',
    zone: 'mumbai',
    image: 'https://www.pagodared.com/blog/wp-content/uploads/2018/02/WonFun-InteriorPR-copy.jpg',
  },
  {
    name: 'Borivali Treat',
    cuisine: 'Fast Food',
    zone: 'mumbai',
    image:
      'https://assets.architecturaldigest.in/photos/671f4498bab720c3b573ea2e/16:9/w_2560%2Cc_limit/feature%2520image.jpg',
  },
  {
    name: 'Kurla Kitchen',
    cuisine: 'Mughlai',
    zone: 'mumbai',
    image: 'https://images.unsplash.com/photo-1604908176997-125f25cc6f3d?auto=format&fit=crop&w=900&q=80',
  },
  {
    name: 'Chembur Curry',
    cuisine: 'North Indian',
    zone: 'mumbai',
    image:
      'https://stores.thedasaprakash.com/wp-content/uploads/2024/06/WhatsApp-Image-2024-06-24-at-3.44.19-PM.jpeg',
  },
  {
    name: 'Malad Meals',
    cuisine: 'Continental',
    zone: 'mumbai',
    image:
      'https://dynamic-media-cdn.tripadvisor.com/media/photo-o/15/73/76/d3/caption.jpg?w=900&h=500&s=1',
  },
  {
    name: 'Khar Kitchen',
    cuisine: 'Mexican',
    zone: 'mumbai',
    image: 'https://images.unsplash.com/photo-1565299624946-b28f40a0ae38?auto=format&fit=crop&w=900&q=80',
  },
  {
    name: 'Santacruz Spice',
    cuisine: 'Thai',
    zone: 'mumbai',
    image:
      'https://img-cdn.publive.online/fit-in/1280x720/filters:format(webp)/elle-india/media/post_attachments/wp-content/uploads/2024/08/BANNER-IMG-2024-08-23T145018.355.png',
  },
  {
    name: 'Lower Parel Dining',
    cuisine: 'Fine Dining',
    zone: 'mumbai',
    image: 'https://images.unsplash.com/photo-1550966871-3ed3cdb5ed0c?auto=format&fit=crop&w=900&q=80',
  },
  {
    name: 'Ghatkopar Street',
    cuisine: 'Street Food',
    zone: 'mumbai',
    image: 'https://images.unsplash.com/photo-1540189549336-e6e99c3679fe?auto=format&fit=crop&w=900&q=80',
  },
  {
    name: 'Worli Bay',
    cuisine: 'Seafood',
    zone: 'mumbai',
    image: 'https://quark-studio.com/wp-content/uploads/2019/07/DijlahVillage-2-uai-1280x853.jpg',
  },
  {
    name: 'Marine Drive Cafe',
    cuisine: 'Cafe',
    zone: 'mumbai',
    image: 'https://ansainteriors.com/wp-content/uploads/2019/11/cafe-interior-design.jpg',
  },
  {
    name: 'Juhu Beach Bites',
    cuisine: 'Snacks',
    zone: 'mumbai',
    image:
      'https://assets.cntraveller.in/photos/62833755b4ee3e5281042f29/master/w_1600%2Cc_limit/Koishii%2520at%2520The%2520Penthouse%2C%2520Level%252037%2C%2520St.%2520Regis%2C%2520Mumbai%2520(3).jpg',
  },
  {
    name: 'Goregaon Grill',
    cuisine: 'North Indian',
    zone: 'mumbai',
    image: 'https://images.unsplash.com/photo-1585937421612-70a008356fbe?auto=format&fit=crop&w=900&q=80',
  },
  {
    name: 'Kandivali Curry',
    cuisine: 'Mughlai',
    zone: 'mumbai',
    image: 'https://images.unsplash.com/photo-1563379091339-03b21ab4a4f8?auto=format&fit=crop&w=900&q=80',
  },
  // Thane (6)
  {
    name: 'Thane Feast',
    cuisine: 'Indian',
    zone: 'thane',
    image:
      'https://dynamic-media-cdn.tripadvisor.com/media/photo-o/0f/60/e5/07/second-floor-dining-area.jpg?w=900&h=500&s=1',
  },
  {
    name: 'Mulund Meals',
    cuisine: 'Gujarati',
    zone: 'thane',
    image:
      'https://dynamic-media-cdn.tripadvisor.com/media/photo-o/16/e3/58/cf/india-king-r-indian-restaurant.jpg?w=900&h=500&s=1',
  },
  {
    name: 'Hiranandani Bistro',
    cuisine: 'Italian',
    zone: 'thane',
    image: 'https://images.unsplash.com/photo-1513104890138-7c749659a591?auto=format&fit=crop&w=900&q=80',
  },
  {
    name: 'Majiwada Wok',
    cuisine: 'Chinese',
    zone: 'thane',
    image: 'https://images.unsplash.com/photo-1585032226651-759b368d7246?auto=format&fit=crop&w=900&q=80',
  },
  {
    name: 'Kalyan Kitchen',
    cuisine: 'North Indian',
    zone: 'thane',
    image: 'https://images.unsplash.com/photo-1546833999-b9f581a1996d?auto=format&fit=crop&w=900&q=80',
  },
  {
    name: 'Mira Road Bites',
    cuisine: 'Fast Food',
    zone: 'thane',
    image: 'https://images.unsplash.com/photo-1550547660-d9450f859349?auto=format&fit=crop&w=900&q=80',
  },
  // Navi Mumbai (6)
  {
    name: 'Vashi Vibes',
    cuisine: 'South Indian',
    zone: 'navimumbai',
    image: 'https://blog.karlrock.com/wp-content/uploads/2017/07/p2726-14639998865742dd8ebc217.jpg',
  },
  {
    name: 'Navi Mumbai Hub',
    cuisine: 'Multi Cuisine',
    zone: 'navimumbai',
    image: 'https://www.hoteltheroyalplaza.com/images/dinebanner3.jpg',
  },
  {
    name: 'Nerul Tandoor',
    cuisine: 'Mughlai',
    zone: 'navimumbai',
    image: 'https://images.unsplash.com/photo-1603894584373-5ac82b2ae398?auto=format&fit=crop&w=900&q=80',
  },
  {
    name: 'Belapur Bistro',
    cuisine: 'Continental',
    zone: 'navimumbai',
    image: 'https://images.unsplash.com/photo-1517248135467-4c7edcad34c4?auto=format&fit=crop&w=900&q=80',
  },
  {
    name: 'Kharghar Spice',
    cuisine: 'Thai',
    zone: 'navimumbai',
    image: 'https://images.unsplash.com/photo-1559314809-0d155014e29e?auto=format&fit=crop&w=900&q=80',
  },
  {
    name: 'Airoli Wok',
    cuisine: 'Chinese',
    zone: 'navimumbai',
    image: 'https://images.unsplash.com/photo-1569718212165-3a8278d5f624?auto=format&fit=crop&w=900&q=80',
  },
];

const northIndianMenu: SeedDish[] = [
  { name: 'Paneer Butter Masala', price: 289, category: 'Main Course', isVeg: true, image: 'https://images.unsplash.com/photo-1631452180519-c014fe946bc7' },
  { name: 'Dal Makhani', price: 249, category: 'Main Course', isVeg: true, image: 'https://www.cookwithmanali.com/wp-content/uploads/2019/04/Restaurant-Style-Dal-Makhani-500x500.jpg' },
  { name: 'Butter Chicken', price: 349, category: 'Main Course', isVeg: false, image: 'https://images.unsplash.com/photo-1603894584373-5ac82b2ae398' },
  { name: 'Chole Bhature', price: 199, category: 'Breakfast', isVeg: true, image: 'https://encrypted-tbn0.gstatic.com/images?q=tbn:ANd9GcR8swU8bZ2QBXg15bygXH4_JMAFwd_cxjhyWw&s' },
  { name: 'Aloo Paratha', price: 149, category: 'Breakfast', isVeg: true, image: 'https://www.indianhealthyrecipes.com/wp-content/uploads/2020/08/aloo-paratha-recipe.jpg' },
  { name: 'Paneer Tikka', price: 259, category: 'Starter', isVeg: true, image: 'https://images.unsplash.com/photo-1567188040759-fb8a883dc6d8' },
  { name: 'Chicken Tikka', price: 299, category: 'Starter', isVeg: false, image: 'https://images.unsplash.com/photo-1604908176997-125f25cc6f3d' },
  { name: 'Veg Thali', price: 299, category: 'Lunch', isVeg: true, image: 'https://content.jdmagicbox.com/v2/comp/mumbai/k9/022pxx22.xx22.220811094333.w9k9/catalogue/the-royal-thali-pure-veg-andheri-east-mumbai-north-indian-delivery-restaurants-y6dsqh4upa.jpg' },
  { name: 'Chicken Biryani', price: 319, category: 'Lunch', isVeg: false, image: 'https://images.unsplash.com/photo-1563379091339-03b21ab4a4f8' },
  { name: 'Tandoori Roti', price: 39, category: 'Bread', isVeg: true, image: 'https://www.indianrecipeinfo.com/wp-content/uploads/2011/12/Tandoori-Roti.jpg' },
  { name: 'Naan', price: 59, category: 'Bread', isVeg: true, image: 'https://www.pachakam.com/wp-content/uploads/2009/05/new-butter-naan-500x375.jpg' },
  { name: 'Jeera Rice', price: 149, category: 'Main Course', isVeg: true, image: 'https://palatesdesire.com/wp-content/uploads/2019/02/Jeera-_rice_Restaurant@palates_desire-scaled.jpg' },
  { name: 'Rajma Chawal', price: 199, category: 'Lunch', isVeg: true, image: 'https://encrypted-tbn0.gstatic.com/images?q=tbn:ANd9GcQ9itaiPc8nM1_CprPv387wUWanz5GMzF8S4g&s' },
  { name: 'Lassi', price: 99, category: 'Beverages', isVeg: true, image: 'https://cdn.uengage.io/uploads/28289/image-2PRPYP-1767352241.jpg' },
  { name: 'Gulab Jamun', price: 109, category: 'Dessert', isVeg: true, image: 'https://www.vegrecipesofindia.com/wp-content/uploads/2022/10/gulab-jamun-recipe-01.jpg' },
  { name: 'Rasgulla', price: 99, category: 'Dessert', isVeg: true, image: 'https://exotikalhub.com/wp-content/uploads/2022/09/rasgulla.jpg' },
  { name: 'Paneer Lababdar', price: 279, category: 'Dinner', isVeg: true, image: 'https://images.unsplash.com/photo-1631452180519-c014fe946bc7' },
  { name: 'Chicken Curry', price: 299, category: 'Dinner', isVeg: false, image: 'https://images.unsplash.com/photo-1603894584373-5ac82b2ae398' },
  { name: 'Samosa', price: 49, category: 'Snacks', isVeg: true, image: 'https://images.unsplash.com/photo-1601050690597-df0568f70950' },
  { name: 'Papad', price: 29, category: 'Snacks', isVeg: true, image: 'https://chandravilas.com/wp-content/uploads/2022/09/1.jpg' },
];

const italianMenu: SeedDish[] = [
  { name: 'Margherita Pizza', price: 299, category: 'Main Course', isVeg: true, image: 'https://lilluna.com/wp-content/uploads/2025/10/margherita-pizza-resize-8-1.jpg' },
  { name: 'Farmhouse Pizza', price: 349, category: 'Main Course', isVeg: true, image: 'https://images.raasakarts.com/insecure/fit/1000/1000/ce/0/plain/https://rasakart-assets.s3.ap-south-1.amazonaws.com/3fa229/prods/BBIrfQULepacqA8jkktm7OffO7p1ph1MavlZ58TF.jpg@webp' },
  { name: 'Pepperoni Pizza', price: 399, category: 'Main Course', isVeg: false, image: 'https://images.unsplash.com/photo-1628840042765-356cda07504e' },
  { name: 'White Sauce Pasta', price: 279, category: 'Main Course', isVeg: true, image: 'https://images.unsplash.com/photo-1621996346565-e3dbc646d9a9' },
  { name: 'Red Sauce Pasta', price: 259, category: 'Main Course', isVeg: true, image: 'https://instamart-media-assets.swiggy.com/swiggy/image/upload/fl_lossy,f_auto,q_auto,h_960,w_960//InstamartAssets/1/red_sauce_pasta.webp' },
  { name: 'Lasagna', price: 349, category: 'Dinner', isVeg: false, image: 'https://images.unsplash.com/photo-1603133872878-684f208fb84b' },
  { name: 'Garlic Bread', price: 129, category: 'Starter', isVeg: true, image: 'https://images.unsplash.com/photo-1573140401552-3fab0b24306f' },
  { name: 'Bruschetta', price: 179, category: 'Starter', isVeg: true, image: 'https://images.unsplash.com/photo-1571091718767-18b5b1457add' },
  { name: 'Risotto', price: 329, category: 'Main Course', isVeg: true, image: 'https://images.unsplash.com/photo-1604908176997-125f25cc6f3d' },
  { name: 'Spaghetti Carbonara', price: 379, category: 'Dinner', isVeg: false, image: 'https://fibercreme.com/wp-content/uploads/2025/04/WhatsApp-Image-2025-04-29-at-17.04.02-2-scaled-e1746504545588.webp' },
  { name: 'Tiramisu', price: 199, category: 'Dessert', isVeg: true, image: 'https://images.unsplash.com/photo-1578985545062-69928b1d9587' },
  { name: 'Panna Cotta', price: 189, category: 'Dessert', isVeg: true, image: 'https://images.unsplash.com/photo-1604908176997-125f25cc6f3d' },
  { name: 'Cold Coffee', price: 129, category: 'Beverages', isVeg: true, image: 'https://images.unsplash.com/photo-1461023058943-07fcbe16d735' },
  { name: 'Lemonade', price: 99, category: 'Beverages', isVeg: true, image: 'https://images.unsplash.com/photo-1558642452-9d2a7deb7f62' },
  { name: 'Veg Pizza Slice', price: 149, category: 'Snacks', isVeg: true, image: 'https://images.unsplash.com/photo-1574071318508-1cdbab80d002' },
  { name: 'Chicken Pizza Slice', price: 179, category: 'Snacks', isVeg: false, image: 'https://www.alaskafromscratch.com/wp-content/uploads/2013/06/IMG_7167.jpg' },
  { name: 'Mushroom Soup', price: 149, category: 'Starter', isVeg: true, image: 'https://images.unsplash.com/photo-1547592180-85f173990554' },
  { name: 'Grilled Chicken', price: 399, category: 'Dinner', isVeg: false, image: 'https://images.unsplash.com/photo-1553621042-f6e147245754' },
  { name: 'Cheese Balls', price: 199, category: 'Starter', isVeg: true, image: 'https://images.unsplash.com/photo-1550547660-d9450f859349' },
  { name: 'French Fries', price: 129, category: 'Snacks', isVeg: true, image: 'https://images.unsplash.com/photo-1573080496219-bb080dd4f877' },
];

const chineseMenu: SeedDish[] = [
  { name: 'Veg Hakka Noodles', price: 189, category: 'Main Course', isVeg: true, image: 'https://images.unsplash.com/photo-1585032226651-759b368d7246' },
  { name: 'Chicken Hakka Noodles', price: 229, category: 'Main Course', isVeg: false, image: 'https://images.unsplash.com/photo-1604908176997-125f25cc6f3d' },
  { name: 'Veg Fried Rice', price: 179, category: 'Main Course', isVeg: true, image: 'https://iwantimages.s3.amazonaws.com/wp-content/uploads/2020/06/19001245/veg-fried-rice-recipe.jpg' },
  { name: 'Chicken Fried Rice', price: 219, category: 'Main Course', isVeg: false, image: 'https://images.unsplash.com/photo-1604908176997-125f25cc6f3d' },
  { name: 'Paneer Chilli', price: 239, category: 'Starter', isVeg: true, image: 'https://images.unsplash.com/photo-1603894584373-5ac82b2ae398' },
  { name: 'Chicken Chilli', price: 269, category: 'Starter', isVeg: false, image: 'https://images.unsplash.com/photo-1604908176997-125f25cc6f3d' },
  { name: 'Spring Rolls', price: 149, category: 'Starter', isVeg: true, image: 'https://images.unsplash.com/photo-1601050690597-df0568f70950' },
  { name: 'Chicken Spring Rolls', price: 179, category: 'Starter', isVeg: false, image: 'https://images.unsplash.com/photo-1604908176997-125f25cc6f3d' },
  { name: 'Manchurian (Veg)', price: 199, category: 'Main Course', isVeg: true, image: 'https://images.unsplash.com/photo-1604908176997-125f25cc6f3d' },
  { name: 'Manchurian (Chicken)', price: 249, category: 'Main Course', isVeg: false, image: 'https://images.unsplash.com/photo-1604908176997-125f25cc6f3d' },
  { name: 'Schezwan Noodles', price: 209, category: 'Main Course', isVeg: true, image: 'https://images.unsplash.com/photo-1585032226651-759b368d7246' },
  { name: 'Hot & Sour Soup', price: 129, category: 'Starter', isVeg: true, image: 'https://images.unsplash.com/photo-1547592180-85f173990554' },
  { name: 'Sweet Corn Soup', price: 119, category: 'Starter', isVeg: true, image: 'https://images.unsplash.com/photo-1547592180-85f173990554' },
  { name: 'Chicken Soup', price: 149, category: 'Starter', isVeg: false, image: 'https://images.unsplash.com/photo-1547592180-85f173990554' },
  { name: 'Chilli Garlic Noodles', price: 199, category: 'Main Course', isVeg: true, image: 'https://images.unsplash.com/photo-1585032226651-759b368d7246' },
  { name: 'Dragon Chicken', price: 279, category: 'Starter', isVeg: false, image: 'https://images.unsplash.com/photo-1604908176997-125f25cc6f3d' },
  { name: 'Veg Momos', price: 139, category: 'Snacks', isVeg: true, image: 'https://images.unsplash.com/photo-1601050690597-df0568f70950' },
  { name: 'Chicken Momos', price: 169, category: 'Snacks', isVeg: false, image: 'https://images.unsplash.com/photo-1601050690597-df0568f70950' },
  { name: 'Cold Drink', price: 60, category: 'Beverages', isVeg: true, image: 'https://images.unsplash.com/photo-1558642452-9d2a7deb7f62' },
  { name: 'Ice Cream', price: 120, category: 'Dessert', isVeg: true, image: 'https://www.southernliving.com/thmb/EBBY00OUG-AgOn3N1lANR0JkaFI=/1500x0/filters:no_upscale():max_bytes(150000):strip_icc()/Strawberry_Shortcake_IceCream_010-0820b2a72950463999a5ce1723c12c2c.jpg' },
];

const mexicanMenu: SeedDish[] = [
  { name: 'Veg Tacos', price: 199, category: 'Main Course', isVeg: true, image: 'https://images.unsplash.com/photo-1565299624946-b28f40a0ae38' },
  { name: 'Chicken Tacos', price: 249, category: 'Main Course', isVeg: false, image: 'https://images.unsplash.com/photo-1601924582975-7d1e8f8f3c6f' },
  { name: 'Nachos', price: 179, category: 'Snacks', isVeg: true, image: 'https://images.unsplash.com/photo-1601924638867-3ec2d1a1d67f' },
  { name: 'Loaded Nachos', price: 229, category: 'Snacks', isVeg: false, image: 'https://images.unsplash.com/photo-1601924638867-3ec2d1a1d67f' },
  { name: 'Veg Burrito', price: 239, category: 'Main Course', isVeg: true, image: 'https://images.unsplash.com/photo-1601924638867-3ec2d1a1d67f' },
  { name: 'Chicken Burrito', price: 279, category: 'Main Course', isVeg: false, image: 'https://images.unsplash.com/photo-1601924638867-3ec2d1a1d67f' },
  { name: 'Quesadilla', price: 219, category: 'Main Course', isVeg: true, image: 'https://images.unsplash.com/photo-1601924582975-7d1e8f8f3c6f' },
  { name: 'Chicken Quesadilla', price: 259, category: 'Main Course', isVeg: false, image: 'https://images.unsplash.com/photo-1601924582975-7d1e8f8f3c6f' },
  { name: 'Mexican Rice', price: 199, category: 'Main Course', isVeg: true, image: 'https://images.unsplash.com/photo-1601924638867-3ec2d1a1d67f' },
  { name: 'Churros', price: 149, category: 'Dessert', isVeg: true, image: 'https://images.unsplash.com/photo-1541592106381-b31e9677c0e5' },
  { name: 'Chocolate Churros', price: 179, category: 'Dessert', isVeg: true, image: 'https://images.unsplash.com/photo-1541592106381-b31e9677c0e5' },
  { name: 'Mexican Salad', price: 149, category: 'Starter', isVeg: true, image: 'https://images.unsplash.com/photo-1546069901-ba9599a7e63c' },
  { name: 'Chicken Salad', price: 199, category: 'Starter', isVeg: false, image: 'https://images.unsplash.com/photo-1546069901-ba9599a7e63c' },
  { name: 'Corn Chips', price: 99, category: 'Snacks', isVeg: true, image: 'https://images.unsplash.com/photo-1601924638867-3ec2d1a1d67f' },
  { name: 'Veg Wrap', price: 149, category: 'Snacks', isVeg: true, image: 'https://images.unsplash.com/photo-1628294896533-7c2f5b6a91b0' },
  { name: 'Chicken Wrap', price: 179, category: 'Snacks', isVeg: false, image: 'https://images.unsplash.com/photo-1628294896533-7c2f5b6a91b0' },
  { name: 'Cold Coffee', price: 129, category: 'Beverages', isVeg: true, image: 'https://images.unsplash.com/photo-1461023058943-07fcbe16d735' },
  { name: 'Lemon Soda', price: 99, category: 'Beverages', isVeg: true, image: 'https://images.unsplash.com/photo-1558642452-9d2a7deb7f62' },
  { name: 'Brownie', price: 149, category: 'Dessert', isVeg: true, image: 'https://images.unsplash.com/photo-1606313564200-e75d5e30476c' },
  { name: 'Ice Cream', price: 170, category: 'Dessert', isVeg: true, image: 'https://www.nestleprofessional.in/sites/default/files/2024-10/Coconut-Ice-cream-756x471_5_11zon.jpg' },
];

const thaiMenu: SeedDish[] = [
  { name: 'Pad Thai', price: 299, category: 'Main Course', isVeg: true, image: 'https://images.unsplash.com/photo-1604908176997-125f25cc6f3d' },
  { name: 'Chicken Pad Thai', price: 339, category: 'Main Course', isVeg: false, image: 'https://images.unsplash.com/photo-1604908176997-125f25cc6f3d' },
  { name: 'Green Curry', price: 289, category: 'Main Course', isVeg: true, image: 'https://images.unsplash.com/photo-1546069901-ba9599a7e63c' },
  { name: 'Chicken Green Curry', price: 329, category: 'Main Course', isVeg: false, image: 'https://images.unsplash.com/photo-1546069901-ba9599a7e63c' },
  { name: 'Red Curry', price: 289, category: 'Main Course', isVeg: true, image: 'https://images.unsplash.com/photo-1546069901-ba9599a7e63c' },
  { name: 'Thai Fried Rice', price: 219, category: 'Main Course', isVeg: true, image: 'https://images.unsplash.com/photo-1604908177225-6c9c6e0d2d0f' },
  { name: 'Chicken Thai Rice', price: 259, category: 'Main Course', isVeg: false, image: 'https://images.unsplash.com/photo-1604908177225-6c9c6e0d2d0f' },
  { name: 'Tom Yum Soup', price: 149, category: 'Starter', isVeg: false, image: 'https://images.unsplash.com/photo-1547592180-85f173990554' },
  { name: 'Veg Soup', price: 129, category: 'Starter', isVeg: true, image: 'https://images.unsplash.com/photo-1547592180-85f173990554' },
  { name: 'Spring Rolls', price: 149, category: 'Starter', isVeg: true, image: 'https://images.unsplash.com/photo-1601050690597-df0568f70950' },
  { name: 'Chicken Satay', price: 279, category: 'Starter', isVeg: false, image: 'https://images.unsplash.com/photo-1553621042-f6e147245754' },
  { name: 'Thai Noodles', price: 219, category: 'Main Course', isVeg: true, image: 'https://images.unsplash.com/photo-1585032226651-759b368d7246' },
  { name: 'Chicken Noodles', price: 259, category: 'Main Course', isVeg: false, image: 'https://images.unsplash.com/photo-1585032226651-759b368d7246' },
  { name: 'Mango Sticky Rice', price: 199, category: 'Dessert', isVeg: true, image: 'https://images.unsplash.com/photo-1598514982757-45d2b47bba3e' },
  { name: 'Thai Tea', price: 129, category: 'Beverages', isVeg: true, image: 'https://images.unsplash.com/photo-1495474472287-4d71bcdd2085' },
  { name: 'Coconut Water', price: 99, category: 'Beverages', isVeg: true, image: 'https://images.unsplash.com/photo-1502741338009-cac2772e18bc' },
  { name: 'Fried Banana', price: 149, category: 'Dessert', isVeg: true, image: 'https://images.unsplash.com/photo-1589712235278-5c91f99d2f8b' },
  { name: 'Veg Dumplings', price: 159, category: 'Snacks', isVeg: true, image: 'https://images.unsplash.com/photo-1601050690597-df0568f70950' },
  { name: 'Chicken Dumplings', price: 189, category: 'Snacks', isVeg: false, image: 'https://images.unsplash.com/photo-1601050690597-df0568f70950' },
  { name: 'Ice Cream', price: 150, category: 'Dessert', isVeg: true, image: 'https://www.keep-calm-and-eat-ice-cream.com/wp-content/uploads/2023/09/Rainbow-ice-cream-hero-10.jpg' },
];

const MENU_MAP: Record<string, SeedDish[]> = {
  'North Indian': northIndianMenu,
  Indian: northIndianMenu,
  Mughlai: northIndianMenu,
  Italian: italianMenu,
  Chinese: chineseMenu,
  Mexican: mexicanMenu,
  Thai: thaiMenu,
  'Street Food': northIndianMenu,
  Cafe: italianMenu,
  Continental: italianMenu,
  Seafood: chineseMenu,
  Gujarati: northIndianMenu,
  Snacks: northIndianMenu,
  'Fine Dining': italianMenu,
  'Fast Food': mexicanMenu,
  'South Indian': northIndianMenu,
  'Multi Cuisine': [...northIndianMenu.slice(0, 15), ...chineseMenu.slice(0, 5)],
};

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
    const restaurantPasswordHash = await hashPassword(RESTAURANT_PASSWORD);

    const summary = await withTransaction(pool, async (tx) => {
      // 1. Default demo customer (matches AuthModal "Fill seeded demo account")
      const custUserId = await upsertUser(tx, 'customer@tomato.test', passwordHash, 'customer');
      const custRes = await tx.query<{ id: string }>(
        `INSERT INTO customers (user_id)
         VALUES ($1)
         ON CONFLICT (user_id) DO UPDATE SET user_id = EXCLUDED.user_id
         RETURNING id`,
        [custUserId]
      );
      const customerId = custRes.rows[0]!.id;

      // 2. Default demo rider
      const riderUserId = await upsertUser(tx, 'rider@tomato.test', passwordHash, 'rider');
      const riderRes = await tx.query<{ id: string }>(
        `INSERT INTO riders (user_id, capacity, is_active, is_online)
         VALUES ($1, 2, TRUE, TRUE)
         ON CONFLICT (user_id) DO UPDATE SET is_active = TRUE
         RETURNING id`,
        [riderUserId]
      );
      const riderId = riderRes.rows[0]!.id;

      // 3. Seed 30 Mumbai / Thane / Navi Mumbai restaurants + 20 dishes each (all with images)
      let totalMenuItems = 0;
      const restaurantsOut: Array<{
        name: string;
        email: string;
        cuisine: string;
        id: string;
        itemCount: number;
      }> = [];

      for (const rest of RESTAURANT_SEED) {
        if (!rest.image) continue;
        const ownerEmail = toRestaurantEmail(rest.name);
        const restUserId = await upsertUser(tx, ownerEmail, restaurantPasswordHash, 'restaurant');
        const existingRest = await tx.query<{ restaurant_id: string }>(
          `SELECT restaurant_id FROM restaurant_memberships WHERE user_id = $1 LIMIT 1`,
          [restUserId]
        );

        const { lat, lng } = randomCityCoord(rest.zone);

        let restaurantId: string;
        if (existingRest.rows[0]) {
          restaurantId = existingRest.rows[0].restaurant_id;
          await tx.query(
            `UPDATE restaurants
             SET name = $2, cuisine = $3, image_url = $4, latitude = $5, longitude = $6, is_active = TRUE
             WHERE id = $1`,
            [restaurantId, rest.name, rest.cuisine, rest.image, lat, lng]
          );
        } else {
          const restRes = await tx.query<{ id: string }>(
            `INSERT INTO restaurants (name, cuisine, image_url, is_active, latitude, longitude)
             VALUES ($1, $2, $3, TRUE, $4, $5)
             RETURNING id`,
            [rest.name, rest.cuisine, rest.image, lat, lng]
          );
          restaurantId = restRes.rows[0]!.id;
          await tx.query(
            `INSERT INTO restaurant_memberships (restaurant_id, user_id, member_role)
             VALUES ($1, $2, 'OWNER')`,
            [restaurantId, restUserId]
          );
        }

        const menu = (MENU_MAP[rest.cuisine] ?? northIndianMenu)
          .filter((item) => Boolean(item.image))
          .slice(0, 20);
        for (const item of menu) {
          const desc =
            item.description ?? `Freshly prepared ${item.name} from ${rest.name} (${rest.cuisine})`;
          const existingItem = await tx.query<{ id: string }>(
            `SELECT id FROM menu_items WHERE restaurant_id = $1 AND lower(name) = lower($2) LIMIT 1`,
            [restaurantId, item.name]
          );
          if (existingItem.rows[0]) {
            await tx.query(
              `UPDATE menu_items
               SET description = $2, category = $3, price_minor = $4, image_url = $5, is_veg = $6, is_available = TRUE
               WHERE id = $1`,
              [
                existingItem.rows[0].id,
                desc,
                item.category,
                toMinorUnits(item.price).toString(),
                item.image,
                item.isVeg,
              ]
            );
          } else {
            await tx.query(
              `INSERT INTO menu_items (
                 restaurant_id, name, description, category, price_minor, currency, image_url, is_veg, is_available
               )
               VALUES ($1, $2, $3, $4, $5, 'INR', $6, $7, TRUE)`,
              [
                restaurantId,
                item.name,
                desc,
                item.category,
                toMinorUnits(item.price).toString(),
                item.image,
                item.isVeg,
              ]
            );
          }
          totalMenuItems++;
        }

        restaurantsOut.push({
          name: rest.name,
          email: ownerEmail,
          cuisine: rest.cuisine,
          id: restaurantId,
          itemCount: menu.length,
        });
      }

      return { customerId, riderId, totalMenuItems, restaurantsOut };
    });

    console.log('\n=== Demo Seed Complete ===');
    console.log(`Customer / Rider password: ${DEMO_PASSWORD}`);
    console.log(`All Restaurants password:  ${RESTAURANT_PASSWORD}`);
    console.log(`Customer:    customer@tomato.test (customer_id: ${summary.customerId})`);
    console.log(`Rider:       rider@tomato.test    (rider_id:    ${summary.riderId})`);
    console.log(`Restaurants: ${summary.restaurantsOut.length}`);
    console.log(`Menu items:  ${summary.totalMenuItems}`);
    for (const r of summary.restaurantsOut) {
      console.log(`  - ${r.name} | ${r.email} | [${r.cuisine}] (${r.itemCount} items)`);
    }
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
