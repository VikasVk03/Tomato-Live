import type { DispatchTimeline, OrderSupportStatus } from './support.repository.js';

export type DelayReasonCode =
  | 'ON_TIME'
  | 'PAYMENT_PENDING'
  | 'RESTAURANT_DELAY'
  | 'RIDER_UNAVAILABLE'
  | 'DELIVERY_IN_PROGRESS'
  | 'UNKNOWN';

export interface DelayClassification {
  reason: DelayReasonCode;
  evidence: string[];
}

export function classifyOrderDelay(params: {
  order: OrderSupportStatus;
  dispatch: DispatchTimeline;
  etaMinutes: number | null;
  now: Date;
}): DelayClassification {
  const { order, dispatch, etaMinutes, now } = params;
  const elapsedMin = Math.max(0, Math.floor((now.getTime() - order.updatedAt.getTime()) / 60_000));

  if (order.status === 'DELIVERED') {
    return {
      reason: 'ON_TIME',
      evidence: [`Order status is DELIVERED (updated at ${order.updatedAt.toISOString()}).`],
    };
  }

  if (order.status === 'CANCELLED') {
    return {
      reason: 'UNKNOWN',
      evidence: [`Order is CANCELLED (payment status: ${order.paymentStatus}).`],
    };
  }

  if (order.status === 'PLACED' && order.paymentStatus !== 'SUCCEEDED') {
    return {
      reason: 'PAYMENT_PENDING',
      evidence: [
        `Order is PLACED and payment status is ${order.paymentStatus}.`,
        'Restaurants only accept orders after verified payment succeeds.',
      ],
    };
  }

  if (order.status === 'READY' && !dispatch.hasActiveAssignment) {
    const evidence: string[] = [`Order has been READY for ${elapsedMin} minute(s) with no active rider assigned.`];
    if (dispatch.expiredOffers > 0) {
      evidence.push(`${dispatch.expiredOffers} rider offer(s) expired without acceptance.`);
    }
    if (dispatch.rejectedOffers > 0) {
      evidence.push(`${dispatch.rejectedOffers} rider offer(s) were rejected.`);
    }
    if (dispatch.pendingOffers > 0) {
      evidence.push(`${dispatch.pendingOffers} rider offer(s) are currently pending response.`);
    }
    if (
      dispatch.expiredOffers === 0 &&
      dispatch.rejectedOffers === 0 &&
      dispatch.pendingOffers === 0
    ) {
      evidence.push('No delivery offer has been issued yet (waiting for an eligible nearby rider).');
    }
    return {
      reason: dispatch.expiredOffers > 0 || dispatch.rejectedOffers > 0 || elapsedMin >= 2
        ? 'RIDER_UNAVAILABLE'
        : 'ON_TIME',
      evidence,
    };
  }

  if ((order.status === 'PLACED' || order.status === 'ACCEPTED') && elapsedMin >= 20) {
    return {
      reason: 'RESTAURANT_DELAY',
      evidence: [`Order has been in ${order.status} state for ${elapsedMin} minute(s).`],
    };
  }

  if (order.status === 'PICKED_UP') {
    const evidence = ['Order has been picked up by the assigned rider and is in transit.'];
    if (etaMinutes !== null) {
      evidence.push(`Current estimated time of arrival is ${etaMinutes} minute(s).`);
    }
    return { reason: 'DELIVERY_IN_PROGRESS', evidence };
  }

  return {
    reason: 'ON_TIME',
    evidence: [`Order is currently ${order.status} (${elapsedMin} minute(s) in current stage).`],
  };
}

export function buildGroundedFallbackAnswer(params: {
  order: OrderSupportStatus;
  classification: DelayClassification;
  etaMinutes: number | null;
}): string {
  const { order, classification, etaMinutes } = params;
  const parts = [`Your order is currently ${order.status} (payment: ${order.paymentStatus}).`];

  if (etaMinutes !== null && order.status !== 'DELIVERED' && order.status !== 'CANCELLED') {
    parts.push(`Estimated arrival time is approximately ${etaMinutes} minute(s).`);
  }

  if (classification.evidence.length > 0) {
    parts.push(`Details: ${classification.evidence.join(' ')}`);
  }

  return parts.join(' ');
}
