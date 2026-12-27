import type pg from 'pg';
import { withTransaction } from '../../infrastructure/database/tx-manager.js';
import type { OutboxRepository } from '../../infrastructure/outbox/outbox.repository.js';
import {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
} from '../../shared/errors.js';
import { computeRequestHash } from '../../shared/hash.js';
import { toMinorUnits } from '../../shared/money.js';
import type { AuthTokenPayload } from '../auth/auth.types.js';
import type { RestaurantsRepository } from '../restaurants/restaurants.repository.js';
import { canTransitionOrder } from './order-state-machine.js';
import type { OrdersRepository } from './orders.repository.js';
import type {
  CreateOrderInput,
  OrderDTO,
  OrderStatus,
  ResolvedOrderItem,
} from './orders.types.js';

export interface OrdersServiceDeps {
  pool: pg.Pool;
  repo: OrdersRepository;
  outboxRepo: OutboxRepository;
  restaurantsRepo?: Pick<RestaurantsRepository, 'findMenuItemsByIds'>;
  onStatusChanged?: (event: {
    orderId: string;
    status: OrderStatus;
    updatedAt: string;
  }) => Promise<void>;
}

export interface CreateOrderResult {
  order: OrderDTO;
  replayed: boolean;
}

export function createOrdersService(deps: OrdersServiceDeps) {
  return {
    async createOrder(
      actor: AuthTokenPayload,
      idempotencyKey: string | undefined,
      input: CreateOrderInput
    ): Promise<CreateOrderResult> {
      if (actor.role !== 'customer' || !actor.customer_id) {
        throw new ForbiddenError('FORBIDDEN', 'Only customers can place orders.');
      }

      const trimmedKey = idempotencyKey?.trim();
      if (!trimmedKey || trimmedKey.length > 255) {
        throw new BadRequestError(
          'MISSING_IDEMPOTENCY_KEY',
          'A valid Idempotency-Key header is required.'
        );
      }

      const scope = `customer:${actor.customer_id}:POST:/api/orders`;
      const requestHash = computeRequestHash(input);

      return withTransaction(deps.pool, async (tx) => {
        const claim = await deps.repo.claimIdempotency(scope, trimmedKey, requestHash, tx);
        if (!claim.inserted) {
          const existing = await deps.repo.findIdempotency(scope, trimmedKey, tx);
          if (!existing) {
            throw new ConflictError('IDEMPOTENCY_CONFLICT', 'Could not resolve idempotency key.');
          }
          if (existing.requestHash !== requestHash) {
            throw new ConflictError(
              'IDEMPOTENCY_CONFLICT',
              'Idempotency-Key was already used with a different request payload.'
            );
          }
          if (existing.status === 'COMPLETED' && existing.responseBody) {
            return { order: existing.responseBody, replayed: true };
          }
          throw new ConflictError('IDEMPOTENCY_CONFLICT', 'Request with this key is still processing.');
        }

        const restaurantOk = await deps.repo.restaurantExists(input.restaurant_id, tx);
        if (!restaurantOk) {
          throw new NotFoundError('RESTAURANT_NOT_FOUND', 'Restaurant not found or inactive.');
        }

        const menuIds = Array.from(
          new Set(
            input.items
              .map((it) => it.menu_item_id)
              .filter((id): id is string => typeof id === 'string' && id.length > 0)
          )
        );
        const menuMap = new Map<string, { id: string; name: string; priceMinor: bigint; isAvailable: boolean }>();
        if (menuIds.length > 0) {
          if (!deps.restaurantsRepo) {
            throw new BadRequestError(
              'MENU_CATALOG_DISABLED',
              'Menu catalog lookup is not configured on this server.'
            );
          }
          const rows = await deps.restaurantsRepo.findMenuItemsByIds(input.restaurant_id, menuIds, tx);
          for (const row of rows) {
            menuMap.set(row.id, row);
          }
        }

        const resolvedItems: ResolvedOrderItem[] = input.items.map((item) => {
          if (item.menu_item_id) {
            const cat = menuMap.get(item.menu_item_id);
            if (!cat) {
              throw new NotFoundError(
                'MENU_ITEM_NOT_FOUND',
                `Menu item '${item.menu_item_id}' not found for this restaurant.`
              );
            }
            if (!cat.isAvailable) {
              throw new ConflictError(
                'ITEM_UNAVAILABLE',
                `Menu item '${cat.name}' is currently out of stock.`
              );
            }
            return {
              productRef: cat.id,
              name: cat.name,
              quantity: item.quantity,
              unitMinor: cat.priceMinor, // authoritative DB price — client cannot tamper!
            };
          }

          if (!item.name || item.unit_price === undefined) {
            throw new BadRequestError(
              'INVALID_ORDER_ITEM',
              'Each item must include either menu_item_id or both name and unit_price.'
            );
          }
          return {
            name: item.name,
            quantity: item.quantity,
            unitMinor: toMinorUnits(item.unit_price),
          };
        });

        const order = await deps.repo.insertOrderBundle(
          actor.customer_id!,
          input,
          actor.sub,
          tx,
          resolvedItems
        );
        await deps.repo.completeIdempotency(claim.id, order.id, 201, order, tx);
        return { order, replayed: false };
      });
    },

    async getOrderById(actor: AuthTokenPayload, orderId: string): Promise<OrderDTO> {
      const order = await deps.repo.findOrderDTOById(orderId);
      if (!order) {
        throw new NotFoundError('ORDER_NOT_FOUND', 'Order not found.');
      }

      const allowed =
        actor.role === 'admin' ||
        (actor.role === 'customer' && actor.customer_id === order.customer_id) ||
        (actor.role === 'restaurant' && actor.restaurant_id === order.restaurant_id) ||
        (actor.role === 'rider' && actor.rider_id === order.assigned_rider_id);

      if (!allowed) {
        throw new ForbiddenError('FORBIDDEN', 'You do not have access to this order.');
      }

      return order;
    },

    async listOrders(actor: AuthTokenPayload): Promise<{ orders: OrderDTO[] }> {
      if (actor.role === 'admin') {
        return { orders: await deps.repo.listOrdersForScope({ limit: 50 }) };
      }
      if (actor.role === 'restaurant' && actor.restaurant_id) {
        return {
          orders: await deps.repo.listOrdersForScope({
            restaurantId: actor.restaurant_id,
            limit: 50,
          }),
        };
      }
      if (actor.role === 'rider' && actor.rider_id) {
        return {
          orders: await deps.repo.listOrdersForScope({ riderId: actor.rider_id, limit: 50 }),
        };
      }
      if (actor.role === 'customer' && actor.customer_id) {
        return {
          orders: await deps.repo.listOrdersForScope({
            customerId: actor.customer_id,
            limit: 50,
          }),
        };
      }
      throw new ForbiddenError('FORBIDDEN', 'Role scope is missing.');
    },

    async transitionStatus(
      actor: AuthTokenPayload,
      orderId: string,
      toStatus: OrderStatus,
      reason: string | undefined,
      requestId: string
    ): Promise<OrderDTO> {
      const updatedOrder = await withTransaction(deps.pool, async (tx) => {
        const order = await deps.repo.findByIdForUpdate(orderId, tx);
        if (!order) {
          throw new NotFoundError('ORDER_NOT_FOUND', 'Order not found.');
        }

        // BOLA ownership enforcement
        if (actor.role === 'customer' && actor.customer_id !== order.customerId) {
          throw new ForbiddenError('FORBIDDEN', 'You do not own this order.');
        }
        if (actor.role === 'restaurant' && actor.restaurant_id !== order.restaurantId) {
          throw new ForbiddenError('FORBIDDEN', 'Order does not belong to your restaurant.');
        }
        if (actor.role === 'rider' && actor.rider_id !== order.assignedRiderId) {
          throw new ForbiddenError('FORBIDDEN', 'Order is not actively assigned to you.');
        }

        const check = canTransitionOrder({
          from: order.status,
          to: toStatus,
          role: actor.role,
          paymentStatus: order.paymentStatus,
        });

        if (!check.allowed) {
          if (check.code === 'FORBIDDEN') {
            throw new ForbiddenError('FORBIDDEN', check.message ?? 'Transition not allowed.');
          }
          throw new ConflictError(
            check.code ?? 'INVALID_STATE_TRANSITION',
            check.message ?? 'Invalid state transition.',
            { current_status: order.status, requested_status: toStatus }
          );
        }

        const ok = await deps.repo.updateStatusAndLog(
          {
            orderId,
            fromStatus: order.status,
            toStatus,
            changedByUserId: actor.sub,
            ...(reason ? { reason } : {}),
          },
          tx
        );
        if (!ok) {
          throw new ConflictError(
            'INVALID_STATE_TRANSITION',
            'Order state changed concurrently; please retry.'
          );
        }

        // Transactional Outbox (ADR-005): commit READY + DispatchRequested atomically
        if (toStatus === 'READY') {
          await deps.outboxRepo.insert(
            {
              eventType: 'DispatchRequested',
              aggregateType: 'order',
              aggregateId: orderId,
              payload: {
                order_id: orderId,
                restaurant_id: order.restaurantId,
                attempt: 1,
                excluded_rider_ids: [],
                request_id: requestId,
              },
            },
            tx
          );
        }

        if (toStatus === 'DELIVERED') {
          await deps.repo.releaseActiveAssignmentAndReservation(orderId, 'COMPLETED', tx);
        }

        if (toStatus === 'CANCELLED') {
          await deps.repo.markOpenOffersCancelled(orderId, tx);
          await deps.repo.releaseActiveAssignmentAndReservation(orderId, 'CANCELLED', tx);
          await deps.repo.markPaymentRefundPendingIfPaid(orderId, tx);
        }

        const dto = await deps.repo.findOrderDTOById(orderId, tx);
        return dto!;
      });

      // Best-effort post-commit realtime notification (never leak uncommitted state)
      await deps.onStatusChanged?.({
        orderId: updatedOrder.id,
        status: updatedOrder.status,
        updatedAt: updatedOrder.updated_at,
      }).catch(() => {});

      return updatedOrder;
    },
  };
}
