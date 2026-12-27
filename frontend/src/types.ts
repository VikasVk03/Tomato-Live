export type Role = 'customer' | 'rider' | 'restaurant' | 'admin';

export interface AuthUser {
  id: string;
  role: Role;
  customer_id?: string;
  restaurant_id?: string;
  rider_id?: string;
}

export interface AuthResponse {
  token: string;
  user: AuthUser;
}

export interface Restaurant {
  id: string;
  name: string;
  cuisine: string | null;
  image_url: string | null;
  is_active: boolean;
  location: { lat: number; lng: number };
  menu_count: number;
}

export interface MenuItem {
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
}

export type OrderStatus =
  | 'PLACED'
  | 'ACCEPTED'
  | 'READY'
  | 'PICKED_UP'
  | 'DELIVERED'
  | 'CANCELLED';

export type PaymentStatus =
  | 'PENDING'
  | 'SUCCEEDED'
  | 'FAILED'
  | 'EXPIRED'
  | 'REFUND_PENDING'
  | 'REFUNDED';

export interface OrderItemDTO {
  menu_item_id?: string;
  name: string;
  quantity: number;
  unit_price: number;
  line_total: number;
}

export interface OrderDTO {
  id: string;
  status: OrderStatus;
  payment_status: PaymentStatus;
  total: number;
  currency: string;
  customer_id: string;
  restaurant_id: string;
  assigned_rider_id?: string | null;
  items: OrderItemDTO[];
  created_at: string;
  updated_at: string;
}

export interface CartItem {
  menuItem: MenuItem;
  quantity: number;
}

export interface EtaSnapshot {
  eta_seconds: number;
  eta_minutes: number;
  distance_km: number;
  leg?: string;
}

export interface TrackingSnapshot {
  order_id: string;
  status: OrderStatus;
  payment_status?: PaymentStatus;
  restaurant_location?: { lat: number; lng: number };
  delivery_location?: { lat: number; lng: number };
  rider_id?: string | null;
  rider_location?: { lat: number; lng: number; received_at?: string } | null;
  eta?: EtaSnapshot | null;
  updated_at?: string;
}

export interface SupportAnswer {
  answer: string;
  delay_reason?: string;
  tools_used?: string[];
  grounded?: boolean;
}

export interface RiderOffer {
  offer_id: string;
  order_id: string;
  expires_at: string;
}
