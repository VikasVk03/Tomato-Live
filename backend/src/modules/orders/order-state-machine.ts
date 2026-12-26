import type { Role } from '../auth/auth.types.js';
import type { OrderStatus, PaymentStatus } from './orders.types.js';

export interface TransitionCheckInput {
  from: OrderStatus;
  to: OrderStatus;
  role: Role;
  paymentStatus: PaymentStatus;
}

export interface TransitionCheckResult {
  allowed: boolean;
  code?: 'INVALID_STATE_TRANSITION' | 'PAYMENT_REQUIRED' | 'FORBIDDEN';
  message?: string;
}

const ALLOWED_TRANSITIONS: Record<OrderStatus, readonly OrderStatus[]> = {
  PLACED: ['ACCEPTED', 'CANCELLED'],
  ACCEPTED: ['READY', 'CANCELLED'],
  READY: ['PICKED_UP', 'CANCELLED'],
  PICKED_UP: ['DELIVERED'],
  DELIVERED: [],
  CANCELLED: [],
};

const ROLE_RULES: Record<OrderStatus, readonly Role[]> = {
  PLACED: [],
  ACCEPTED: ['restaurant', 'admin'],
  READY: ['restaurant', 'admin'],
  PICKED_UP: ['rider', 'admin'],
  DELIVERED: ['rider', 'admin'],
  CANCELLED: ['customer', 'restaurant', 'admin'],
};

/**
 * Pure single source of truth for Order lifecycle rules (INV-04, BR-09, BR-12).
 */
export function canTransitionOrder(input: TransitionCheckInput): TransitionCheckResult {
  const { from, to, role, paymentStatus } = input;

  const allowedTargets = ALLOWED_TRANSITIONS[from];
  if (!allowedTargets.includes(to)) {
    return {
      allowed: false,
      code: 'INVALID_STATE_TRANSITION',
      message: `Cannot transition order from ${from} to ${to}.`,
    };
  }

  const allowedRoles = ROLE_RULES[to];
  if (!allowedRoles.includes(role)) {
    return {
      allowed: false,
      code: 'FORBIDDEN',
      message: `Role '${role}' cannot transition order to ${to}.`,
    };
  }

  if (to === 'CANCELLED') {
    if (role === 'customer' && from !== 'PLACED') {
      return {
        allowed: false,
        code: 'FORBIDDEN',
        message: 'Customers can only cancel an order while it is PLACED.',
      };
    }
    if (role === 'restaurant' && from !== 'PLACED' && from !== 'ACCEPTED') {
      return {
        allowed: false,
        code: 'FORBIDDEN',
        message: 'Restaurants can only cancel an order before it is READY.',
      };
    }
  }

  if (from === 'PLACED' && to === 'ACCEPTED' && paymentStatus !== 'SUCCEEDED') {
    return {
      allowed: false,
      code: 'PAYMENT_REQUIRED',
      message: 'Order can only be ACCEPTED after verified payment succeeds.',
    };
  }

  return { allowed: true };
}
