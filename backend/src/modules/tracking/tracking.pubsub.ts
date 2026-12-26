import type { RedisClient } from '../../infrastructure/redis/client.js';

export type TrackingEventName = 'order_status' | 'rider_location' | 'eta_update';

export interface TrackingEventMessage {
  event: TrackingEventName;
  data: Record<string, unknown>;
}

export function trackingOrderChannel(orderId: string): string {
  return `tracking:order:${orderId}`;
}

export interface TrackingPubSub {
  publish(orderId: string, message: TrackingEventMessage): Promise<void>;
  subscribe(orderId: string, onMessage: (msg: TrackingEventMessage) => void): Promise<() => Promise<void>>;
}

/**
 * Multi-instance SSE fan-out backed by Redis Pub/Sub (ADR-006).
 * Uses a dedicated subscriber connection because Redis puts subscribed clients into pub/sub mode.
 */
export function createRedisTrackingPubSub(
  publisher: RedisClient,
  subscriber: RedisClient
): TrackingPubSub {
  const listeners = new Map<string, Set<(msg: TrackingEventMessage) => void>>();

  subscriber.on('message', (channel: string, raw: string) => {
    const handlers = listeners.get(channel);
    if (!handlers || handlers.size === 0) return;

    let parsed: TrackingEventMessage;
    try {
      parsed = JSON.parse(raw) as TrackingEventMessage;
    } catch {
      return;
    }
    for (const handler of handlers) {
      handler(parsed);
    }
  });

  return {
    async publish(orderId, message) {
      await publisher.publish(trackingOrderChannel(orderId), JSON.stringify(message));
    },

    async subscribe(orderId, onMessage) {
      const channel = trackingOrderChannel(orderId);
      let handlers = listeners.get(channel);
      const isFirst = !handlers || handlers.size === 0;
      if (!handlers) {
        handlers = new Set();
        listeners.set(channel, handlers);
      }
      handlers.add(onMessage);

      if (isFirst) {
        await subscriber.subscribe(channel);
      }

      return async () => {
        const current = listeners.get(channel);
        if (!current) return;
        current.delete(onMessage);
        if (current.size === 0) {
          listeners.delete(channel);
          await subscriber.unsubscribe(channel).catch(() => {});
        }
      };
    },
  };
}
