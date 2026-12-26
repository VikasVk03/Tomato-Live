import type { GeoIndex } from '../../infrastructure/redis/geo-index.js';
import {
  ConflictError,
  ForbiddenError,
  GoneError,
  NotFoundError,
} from '../../shared/errors.js';
import type { AuthTokenPayload } from '../auth/auth.types.js';
import type { DispatchRepository } from './dispatch.repository.js';
import type { AssignmentDTO, RiderOfferDTO } from './dispatch.types.js';

export interface DispatchServiceDeps {
  repo: DispatchRepository;
  geoIndex: GeoIndex;
  offerTimeoutSec: number;
  offlineSec: number;
  initialRadiusKm: number;
  maxRadiusKm: number;
  onOfferCreated?: (params: {
    offerId: string;
    orderId: string;
    riderId: string;
    excludedRiderIds: string[];
    attempt: number;
    requestId?: string;
  }) => Promise<void>;
  onOrderAssigned?: (assignment: AssignmentDTO) => Promise<void>;
}

export interface DispatchOrderOutcome {
  status: 'OFFERED' | 'SKIPPED' | 'NO_RIDER_FOUND';
  offerId?: string;
  riderId?: string;
}

export function createDispatchService(deps: DispatchServiceDeps) {
  return {
    /**
     * Executed exclusively inside the async dispatch worker.
     */
    async dispatchOrder(params: {
      orderId: string;
      excludedRiderIds: string[];
      attempt: number;
      radiusKm?: number;
      requestId?: string;
    }): Promise<DispatchOrderOutcome> {
      const ctx = await deps.repo.findOrderForDispatch(params.orderId);
      if (!ctx || ctx.status !== 'READY' || ctx.hasActiveAssignment || ctx.hasPendingOffer) {
        return { status: 'SKIPPED' };
      }

      const excludedSet = new Set(params.excludedRiderIds);
      let radius = params.radiusKm ?? deps.initialRadiusKm;

      // Progressive radius expansion until maxRadiusKm
      while (radius <= deps.maxRadiusKm) {
        const candidates = await deps.geoIndex.findNearbyRiders({
          lat: ctx.restaurantLat,
          lng: ctx.restaurantLng,
          radiusKm: radius,
          limit: 50,
        });

        for (const candidate of candidates) {
          if (excludedSet.has(candidate.riderId)) continue;

          const reserved = await deps.repo.reserveCapacityAndCreateOffer({
            orderId: params.orderId,
            riderId: candidate.riderId,
            offerTimeoutSec: deps.offerTimeoutSec,
            offlineSec: deps.offlineSec,
          });

          if (reserved.ok) {
            await deps.onOfferCreated?.({
              offerId: reserved.offerId,
              orderId: params.orderId,
              riderId: candidate.riderId,
              excludedRiderIds: params.excludedRiderIds,
              attempt: params.attempt,
              ...(params.requestId ? { requestId: params.requestId } : {}),
            });
            return { status: 'OFFERED', offerId: reserved.offerId, riderId: candidate.riderId };
          }

          if (
            reserved.reason === 'ORDER_NOT_FOUND' ||
            reserved.reason === 'ORDER_NOT_READY' ||
            reserved.reason === 'ORDER_ALREADY_ASSIGNED' ||
            reserved.reason === 'ORDER_HAS_PENDING_OFFER'
          ) {
            return { status: 'SKIPPED' };
          }
          // Otherwise rider was ineligible or full — continue to next nearest candidate
        }

        if (radius >= deps.maxRadiusKm) break;
        radius = Math.min(radius * 2, deps.maxRadiusKm);
      }

      return { status: 'NO_RIDER_FOUND' };
    },

    async expireOffer(params: {
      offerId: string;
      excludedRiderIds: string[];
      attempt: number;
      requestId?: string;
    }) {
      return deps.repo.expireOfferAtomic(params);
    },

    async sweepOverdueOffers(limit = 50): Promise<number> {
      const overdue = await deps.repo.findOverduePendingOffers(limit);
      let expiredCount = 0;
      for (const item of overdue) {
        const res = await deps.repo.expireOfferAtomic({
          offerId: item.offerId,
          excludedRiderIds: [],
          attempt: 1,
        });
        if (res.expired) expiredCount++;
      }
      return expiredCount;
    },

    async listOffers(actor: AuthTokenPayload, riderId: string): Promise<{ offers: RiderOfferDTO[] }> {
      if (actor.role !== 'admin' && (actor.role !== 'rider' || actor.rider_id !== riderId)) {
        throw new ForbiddenError('FORBIDDEN', 'You can only view your own offers.');
      }

      const exists = await deps.repo.riderExists(riderId);
      if (!exists) {
        throw new NotFoundError('RIDER_NOT_FOUND', 'Rider not found.');
      }

      const offers = await deps.repo.listPendingOffersForRider(riderId);
      return { offers };
    },

    async acceptOffer(
      actor: AuthTokenPayload,
      riderId: string,
      offerId: string
    ): Promise<AssignmentDTO> {
      if (actor.role !== 'rider' || actor.rider_id !== riderId) {
        throw new ForbiddenError('FORBIDDEN', 'You can only accept your own offers.');
      }

      const res = await deps.repo.acceptOfferAtomic({ offerId, riderId });
      if (!res.ok) {
        if (res.code === 'OFFER_NOT_FOUND') throw new NotFoundError(res.code, res.message);
        if (res.code === 'FORBIDDEN') throw new ForbiddenError(res.code, res.message);
        if (res.code === 'OFFER_EXPIRED') throw new GoneError(res.code, res.message);
        throw new ConflictError(res.code, res.message);
      }

      await deps.onOrderAssigned?.(res.assignment).catch(() => {});
      return res.assignment;
    },

    async rejectOffer(actor: AuthTokenPayload, riderId: string, offerId: string) {
      if (actor.role !== 'rider' || actor.rider_id !== riderId) {
        throw new ForbiddenError('FORBIDDEN', 'You can only reject your own offers.');
      }

      const res = await deps.repo.rejectOfferAtomic({
        offerId,
        riderId,
        excludedRiderIds: [],
        attempt: 1,
      });
      if (!res.ok) {
        if (res.code === 'OFFER_NOT_FOUND') throw new NotFoundError(res.code, res.message);
        if (res.code === 'FORBIDDEN') throw new ForbiddenError(res.code, res.message);
        throw new ConflictError(res.code, res.message);
      }

      return { offer_id: res.offerId, status: 'REJECTED' as const };
    },
  };
}

export type DispatchService = ReturnType<typeof createDispatchService>;
