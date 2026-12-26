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

export interface OrderItemInput {
  menu_item_id?: string;
  name?: string;
  quantity: number;
  unit_price?: number;
}

export interface ResolvedOrderItem {
  productRef?: string;
  name: string;
  quantity: number;
  unitMinor: bigint;
}

export interface CreateOrderInput {
  restaurant_id: string;
  items: OrderItemInput[];
  delivery_location: { lat: number; lng: number };
  delivery_address?: Record<string, unknown>;
}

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

export interface OrderRecord {
  id: string;
  customerId: string;
  restaurantId: string;
  status: OrderStatus;
  paymentStatus: PaymentStatus;
  totalAmountMinor: bigint;
  currency: string;
  deliveryLatitude: number;
  deliveryLongitude: number;
  assignedRiderId: string | null;
  version: number;
  createdAt: Date;
  updatedAt: Date;
}
