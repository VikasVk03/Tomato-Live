export interface RestaurantDTO {
  id: string;
  name: string;
  cuisine: string | null;
  image_url: string | null;
  is_active: boolean;
  location: { lat: number; lng: number };
  menu_count: number;
}

export interface MenuItemDTO {
  id: string;
  restaurant_id: string;
  name: string;
  description: string | null;
  category: string;
  price: number;
  currency: string;
  image_url: string | null;
  is_veg: boolean;
  is_available: boolean;
  created_at: string;
  updated_at: string;
}

export interface MenuItemRecord {
  id: string;
  restaurantId: string;
  name: string;
  priceMinor: bigint;
  currency: string;
  isAvailable: boolean;
}

export interface CreateMenuItemInput {
  name: string;
  description?: string;
  category?: string;
  price: number;
  image_url?: string;
  is_veg?: boolean;
  is_available?: boolean;
}

export interface UpdateMenuItemInput {
  name?: string;
  description?: string | null;
  category?: string;
  price?: number;
  image_url?: string | null;
  is_veg?: boolean;
  is_available?: boolean;
}
