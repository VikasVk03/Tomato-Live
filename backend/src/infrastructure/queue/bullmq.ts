import { Queue, type ConnectionOptions } from 'bullmq';

export const DISPATCH_QUEUE_NAME = 'dispatch';
export const OFFER_EXPIRY_QUEUE_NAME = 'offer-expiry';

export interface DispatchJobPayload {
  order_id: string;
  restaurant_id?: string;
  attempt: number;
  excluded_rider_ids: string[];
  radius_km?: number;
  request_id?: string;
}

export interface OfferExpiryJobPayload {
  offer_id: string;
  order_id: string;
  rider_id: string;
  excluded_rider_ids: string[];
  attempt: number;
  request_id?: string;
}

/**
 * Parses REDIS_URL into BullMQ-compatible ConnectionOptions.
 * BullMQ workers require maxRetriesPerRequest: null.
 */
export function buildBullMqConnection(redisUrl: string): ConnectionOptions {
  const url = new URL(redisUrl);
  const dbPath = url.pathname.replace('/', '');
  const db = dbPath ? Number(dbPath) : 0;

  return {
    host: url.hostname,
    port: url.port ? Number(url.port) : 6379,
    username: url.username ? decodeURIComponent(url.username) : undefined,
    password: url.password ? decodeURIComponent(url.password) : undefined,
    db: Number.isNaN(db) ? 0 : db,
    tls: url.protocol === 'rediss:' ? {} : undefined,
    maxRetriesPerRequest: null,
  };
}

export function createDispatchQueue(connection: ConnectionOptions): Queue<DispatchJobPayload> {
  return new Queue<DispatchJobPayload>(DISPATCH_QUEUE_NAME, {
    connection,
    defaultJobOptions: {
      attempts: 5,
      backoff: { type: 'exponential', delay: 500 },
      removeOnComplete: { count: 1000 },
      removeOnFail: { count: 500 },
    },
  });
}

export function createOfferExpiryQueue(
  connection: ConnectionOptions
): Queue<OfferExpiryJobPayload> {
  return new Queue<OfferExpiryJobPayload>(OFFER_EXPIRY_QUEUE_NAME, {
    connection,
    defaultJobOptions: {
      attempts: 5,
      backoff: { type: 'exponential', delay: 500 },
      removeOnComplete: { count: 1000 },
      removeOnFail: { count: 500 },
    },
  });
}
