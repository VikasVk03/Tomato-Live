export interface RiderOfferDTO {
  offer_id: string;
  order_id: string;
  expires_at: string;
}

export interface AssignmentDTO {
  assignment_id: string;
  order_id: string;
  offer_id: string;
  rider_id: string;
  status: 'ACTIVE';
  assigned_at: string;
}

export interface OrderDispatchContext {
  orderId: string;
  status: string;
  restaurantId: string;
  restaurantLat: number;
  restaurantLng: number;
  deliveryLat?: number;
  deliveryLng?: number;
  hasActiveAssignment: boolean;
  hasPendingOffer: boolean;
}

export interface RiderActiveRouteSummary {
  riderId: string;
  capacity: number;
  occupied: number;
  activeOrders: Array<{
    orderId: string;
    pickup: { lat: number; lng: number };
    dropoff: { lat: number; lng: number };
  }>;
}

export type ReserveOfferResult =
  | { ok: true; offerId: string; expiresAt: Date }
  | {
      ok: false;
      reason:
        | 'ORDER_NOT_FOUND'
        | 'ORDER_NOT_READY'
        | 'ORDER_ALREADY_ASSIGNED'
        | 'ORDER_HAS_PENDING_OFFER'
        | 'RIDER_NOT_FOUND'
        | 'RIDER_INELIGIBLE'
        | 'RIDER_CAPACITY_FULL';
    };

export type AcceptOfferResult =
  | { ok: true; assignment: AssignmentDTO }
  | {
      ok: false;
      code:
        | 'OFFER_NOT_FOUND'
        | 'FORBIDDEN'
        | 'OFFER_EXPIRED'
        | 'INVALID_STATE_TRANSITION'
        | 'ORDER_ALREADY_ASSIGNED';
      message: string;
    };

export type RejectOfferResult =
  | { ok: true; offerId: string; orderId: string }
  | {
      ok: false;
      code: 'OFFER_NOT_FOUND' | 'FORBIDDEN' | 'INVALID_STATE_TRANSITION';
      message: string;
    };

export interface ExpireOfferResult {
  expired: boolean;
  orderId?: string;
  riderId?: string;
}
