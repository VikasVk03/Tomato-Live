export type Role = 'customer' | 'restaurant' | 'rider' | 'admin';

export interface AuthTokenPayload {
  sub: string;
  role: Role;
  customer_id?: string;
  restaurant_id?: string;
  rider_id?: string;
}

export interface UserWithProfiles {
  id: string;
  email: string | null;
  passwordHash: string;
  role: Role;
  status: 'ACTIVE' | 'SUSPENDED' | 'DISABLED';
  customerId?: string;
  restaurantId?: string;
  riderId?: string;
}
