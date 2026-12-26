import type { Clock } from '../../shared/clock.js';
import { ForbiddenError, NotFoundError } from '../../shared/errors.js';
import type { AuthTokenPayload } from '../auth/auth.types.js';
import type { TrackingService } from '../tracking/tracking.service.js';
import {
  buildGroundedFallbackAnswer,
  classifyOrderDelay,
  type DelayClassification,
} from './delay-classifier.js';
import type { SupportLlmAdapter, SupportToolExecutors, SupportToolName } from './support.llm.js';
import type { SupportRepository } from './support.repository.js';

export interface SupportAskResponse {
  order_id: string;
  answer: string;
  grounded: true;
  used_llm: boolean;
  delay_classification: DelayClassification;
  tool_calls: SupportToolName[];
}

export interface SupportServiceDeps {
  repo: SupportRepository;
  trackingService: TrackingService;
  llmAdapter?: SupportLlmAdapter | null;
  clock: Clock;
}

export function createSupportService(deps: SupportServiceDeps) {
  return {
    async ask(
      actor: AuthTokenPayload,
      orderId: string,
      question: string
    ): Promise<SupportAskResponse> {
      // 1. Authoritative ownership check BEFORE touching the LLM (prevents prompt injection BOLA)
      const order = await deps.repo.getOrderStatus(orderId);
      if (!order) {
        throw new NotFoundError('ORDER_NOT_FOUND', 'Order not found.');
      }

      const allowed =
        actor.role === 'admin' ||
        (actor.role === 'customer' && actor.customer_id === order.customerId);

      if (!allowed) {
        throw new ForbiddenError('FORBIDDEN', 'You do not have access to ask about this order.');
      }

      // 2. Gather real dispatch + tracking facts for deterministic evidence & classification
      const [dispatch, tracking] = await Promise.all([
        deps.repo.getDispatchTimeline(orderId),
        deps.trackingService.getSnapshot(actor, orderId).catch(() => null),
      ]);

      const etaMinutes = tracking?.eta?.estimated_minutes ?? null;
      const classification = classifyOrderDelay({
        order,
        dispatch,
        etaMinutes,
        now: deps.clock.now(),
      });

      // 3. Build auth-scoped read-only tools bound to the already-verified orderId
      const tools: SupportToolExecutors = {
        get_order_status: async () => ({
          id: order.id,
          status: order.status,
          payment_status: order.paymentStatus,
          total: order.total,
          currency: order.currency,
          created_at: order.createdAt.toISOString(),
          updated_at: order.updatedAt.toISOString(),
        }),
        get_order_history: async () => {
          const items = await deps.repo.getOrderHistory(orderId);
          return {
            history: items.map((h) => ({
              from: h.fromStatus,
              to: h.toStatus,
              reason: h.reason,
              at: h.createdAt.toISOString(),
            })),
          };
        },
        get_dispatch_timeline: async () => ({
          pending_offers: dispatch.pendingOffers,
          expired_offers: dispatch.expiredOffers,
          rejected_offers: dispatch.rejectedOffers,
          accepted_offers: dispatch.acceptedOffers,
          has_active_assignment: dispatch.hasActiveAssignment,
          assigned_rider_id: dispatch.assignedRiderId,
          delay_classification: classification,
        }),
        get_live_tracking: async () => ({
          rider: tracking?.rider ?? null,
          eta: tracking?.eta ?? null,
        }),
      };

      // 4. Call LLM if configured; degrade cleanly to grounded deterministic answer on failure
      if (deps.llmAdapter) {
        try {
          const llmRes = await deps.llmAdapter.answerQuestion({ question, orderId, tools });
          if (llmRes.toolCalls.length > 0 && llmRes.answer.trim().length > 0) {
            return {
              order_id: orderId,
              answer: llmRes.answer,
              grounded: true,
              used_llm: true,
              delay_classification: classification,
              tool_calls: llmRes.toolCalls,
            };
          }
        } catch {
          // Graceful degradation: fall back to deterministic tool-grounded response
        }
      }

      return {
        order_id: orderId,
        answer: buildGroundedFallbackAnswer({ order, classification, etaMinutes }),
        grounded: true,
        used_llm: false,
        delay_classification: classification,
        tool_calls: ['get_order_status', 'get_dispatch_timeline', 'get_live_tracking'],
      };
    },
  };
}

export type SupportService = ReturnType<typeof createSupportService>;
