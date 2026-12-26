import type { FastifyInstance } from 'fastify';
import { authenticate } from '../../plugins/auth.js';
import type { TrackingPubSub } from './tracking.pubsub.js';
import type { TrackingService } from './tracking.service.js';

function formatSseFrame(event: string, id: number, data: unknown): string {
  return `event: ${event}\nid: ${id}\ndata: ${JSON.stringify(data)}\n\n`;
}

export async function registerTrackingRoutes(
  app: FastifyInstance,
  deps: {
    service: TrackingService;
    pubsub: TrackingPubSub;
    heartbeatIntervalMs?: number;
  }
): Promise<void> {
  const heartbeatMs = deps.heartbeatIntervalMs ?? 15_000;

  app.get<{ Params: { id: string } }>(
    '/api/orders/:id/track',
    {
      preHandler: [authenticate],
      schema: {
        tags: ['Tracking (SSE)'],
        summary: 'Subscribe to real-time order tracking updates (Server-Sent Events)',
        description:
          'Streams `snapshot` on connect, then `order_status`, `rider_location`, and `eta_update` events.',
        security: [{ bearerAuth: [] }],
        params: {
          type: 'object',
          required: ['id'],
          properties: {
            id: { type: 'string', format: 'uuid' },
          },
        },
      },
    },
    async (request, reply) => {
      const orderId = request.params.id;
      const snapshot = await deps.service.getSnapshot(request.user, orderId);

      reply.raw.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      });
      reply.hijack();

      let eventSeq = 1;
      let closed = false;
      let unsubscribe: (() => Promise<void>) | null = null;
      let heartbeatTimer: NodeJS.Timeout | null = null;

      const cleanup = async () => {
        if (closed) return;
        closed = true;
        if (heartbeatTimer) clearInterval(heartbeatTimer);
        if (unsubscribe) await unsubscribe();
        if (!reply.raw.writableEnded) {
          reply.raw.end();
        }
      };

      reply.raw.write(formatSseFrame('snapshot', eventSeq++, snapshot));

      if (snapshot.status === 'DELIVERED' || snapshot.status === 'CANCELLED') {
        await cleanup();
        return;
      }

      unsubscribe = await deps.pubsub.subscribe(orderId, (msg) => {
        if (closed || reply.raw.writableEnded) return;
        reply.raw.write(formatSseFrame(msg.event, eventSeq++, msg.data));

        if (
          msg.event === 'order_status' &&
          (msg.data.status === 'DELIVERED' || msg.data.status === 'CANCELLED')
        ) {
          void cleanup();
        }
      });

      heartbeatTimer = setInterval(() => {
        if (closed || reply.raw.writableEnded) return;
        reply.raw.write(': heartbeat\n\n');
      }, heartbeatMs);

      request.raw.once('close', () => {
        void cleanup();
      });
    }
  );
}
