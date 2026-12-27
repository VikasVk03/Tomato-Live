import { createHmac, randomUUID } from 'node:crypto';

/**
 * Tomato Live Simulator (G2):
 * Creates 200 orders and 100 moving riders (pinging every 5s) against a running API + worker.
 *
 * Usage:
 *   API_URL=http://localhost:3000 PAYMENT_WEBHOOK_SECRET=whsec_aiopen_r2_test npm run simulate
 */
const API_URL = (process.env.API_URL ?? 'http://localhost:3000').replace(/\/+$/, '');
const WEBHOOK_SECRET = process.env.PAYMENT_WEBHOOK_SECRET ?? 'whsec_aiopen_r2_test';
const RIDER_COUNT = Number(process.env.SIM_RIDERS ?? 100);
const RESTAURANT_COUNT = Number(process.env.SIM_RESTAURANTS ?? 10);
const CUSTOMER_COUNT = Number(process.env.SIM_CUSTOMERS ?? 50);
const ORDER_COUNT = Number(process.env.SIM_ORDERS ?? 200);

const BATCH_SIZE = Math.max(1, Number(process.env.SIM_CONCURRENCY ?? 20));
const CENTER = { lat: 19.2183, lng: 72.9781 };

function signBody(rawBody: string): string {
  const ts = Math.floor(Date.now() / 1000);
  const sig = createHmac('sha256', WEBHOOK_SECRET).update(`${ts}.${rawBody}`).digest('hex');
  return `t=${ts},v1=${sig}`;
}

async function jsonFetch<T>(
  path: string,
  opts: RequestInit & { token?: string; extraHeaders?: Record<string, string> } = {}
): Promise<{ status: number; data: T }> {
  const headers: Record<string, string> = {
    ...(opts.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    ...(opts.token ? { Authorization: `Bearer ${opts.token}` } : {}),
    ...(opts.extraHeaders ?? {}),
  };
  const res = await fetch(`${API_URL}${path}`, { ...opts, headers });
  const data = (await res.json()) as T;
  return { status: res.status, data };
}

function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return Math.round(sorted[idx]!);
}

async function main(): Promise<void> {
  console.log(`Starting Tomato Live simulator against ${API_URL}`);
  console.log(`Actors: ${RIDER_COUNT} riders, ${RESTAURANT_COUNT} restaurants, ${CUSTOMER_COUNT} customers, ${ORDER_COUNT} orders`);

  const seed = await jsonFetch<{
    riders: Array<{ id: string; token: string; capacity: number }>;
    restaurants: Array<{ id: string; token: string }>;
    customers: Array<{ id: string; token: string }>;
  }>('/api/eval/actors', {
    method: 'POST',
    body: JSON.stringify({
      riders: RIDER_COUNT,
      restaurants: RESTAURANT_COUNT,
      customers: CUSTOMER_COUNT,
      near: CENTER,
      rider_capacity: 2,
    }),
  });

  if (seed.status !== 201) {
    throw new Error(`Failed to seed actors: HTTP ${seed.status}`);
  }

  const { riders, restaurants, customers } = seed.data;
  const riderCoords = riders.map(() => ({
    lat: CENTER.lat + (Math.random() - 0.5) * 0.02,
    lng: CENTER.lng + (Math.random() - 0.5) * 0.02,
    seq: 1,
  }));

  // Initial ping in batches so all riders are online & indexed in Redis GEO without exhausting TLS sockets
  for (let i = 0; i < riders.length; i += BATCH_SIZE) {
    await Promise.all(
      riders.slice(i, i + BATCH_SIZE).map((r, offset) => {
        const idx = i + offset;
        return jsonFetch(`/api/riders/${r.id}/location`, {
          method: 'POST',
          token: r.token,
          body: JSON.stringify({ lat: riderCoords[idx]!.lat, lng: riderCoords[idx]!.lng, sequence: riderCoords[idx]!.seq++ }),
        });
      })
    );
  }

  // Moving riders loop (every 5 seconds)
  let running = true;
  const pingTimer = setInterval(() => {
    if (!running) return;
    for (let i = 0; i < riders.length; i++) {
      const c = riderCoords[i]!;
      c.lat += (Math.random() - 0.5) * 0.001;
      c.lng += (Math.random() - 0.5) * 0.001;
      void jsonFetch(`/api/riders/${riders[i]!.id}/location`, {
        method: 'POST',
        token: riders[i]!.token,
        body: JSON.stringify({ lat: c.lat, lng: c.lng, sequence: c.seq++ }),
      }).catch(() => {});
    }
  }, 5000);

  // Create, pay, accept, and mark READY for all orders
  const orderLatencies: number[] = [];
  const readyLatencies: number[] = [];
  let createdCount = 0;
  let webhooksOk = 0;
  let acceptedStatusOk = 0;
  let readyOk = 0;
  let error5xx = 0;
  let sample5xxError: string | null = null;

  const orderJobs = Array.from({ length: ORDER_COUNT }, (_, i) => async () => {
    const cust = customers[i % customers.length]!;
    const rest = restaurants[i % restaurants.length]!;

    const t0 = performance.now();
    const ord = await jsonFetch<{ id: string; total: number }>('/api/orders', {
      method: 'POST',
      token: cust.token,
      extraHeaders: { 'Idempotency-Key': `sim-${randomUUID()}` },
      body: JSON.stringify({
        restaurant_id: rest.id,
        items: [{ name: 'Simulator Meal', quantity: 1, unit_price: 250 }],
        delivery_location: {
          lat: CENTER.lat + (Math.random() - 0.5) * 0.03,
          lng: CENTER.lng + (Math.random() - 0.5) * 0.03,
        },
      }),
    });
    orderLatencies.push(performance.now() - t0);
    if (ord.status >= 500) {
      error5xx++;
      if (!sample5xxError) sample5xxError = `POST /api/orders HTTP ${ord.status} ${JSON.stringify(ord.data)}`;
    }
    if (ord.status !== 201 && ord.status !== 200) return;
    createdCount++;

    const whBody = JSON.stringify({
      id: `sim_evt_${randomUUID()}`,
      type: 'payment.succeeded',
      data: { order_id: ord.data.id, amount: ord.data.total },
    });
    const whRes = await fetch(`${API_URL}/api/payments/webhook`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Signature': signBody(whBody),
      },
      body: whBody,
    });
    if (whRes.status >= 500) {
      error5xx++;
      if (!sample5xxError) sample5xxError = `POST /api/payments/webhook HTTP ${whRes.status}`;
    }
    if (whRes.ok) webhooksOk++;

    const accRes = await jsonFetch(`/api/orders/${ord.data.id}/status`, {
      method: 'POST',
      token: rest.token,
      body: JSON.stringify({ status: 'ACCEPTED' }),
    });
    if (accRes.status >= 500) {
      error5xx++;
      if (!sample5xxError) sample5xxError = `POST /api/orders/:id/status ACCEPTED HTTP ${accRes.status} ${JSON.stringify(accRes.data)}`;
    }
    if (accRes.status === 200) acceptedStatusOk++;

    const tr0 = performance.now();
    const readyRes = await jsonFetch(`/api/orders/${ord.data.id}/status`, {
      method: 'POST',
      token: rest.token,
      body: JSON.stringify({ status: 'READY' }),
    });
    readyLatencies.push(performance.now() - tr0);
    if (readyRes.status >= 500) {
      error5xx++;
      if (!sample5xxError) sample5xxError = `POST /api/orders/:id/status READY HTTP ${readyRes.status} ${JSON.stringify(readyRes.data)}`;
    }
    if (readyRes.status === 200) readyOk++;
  });

  // Process in true batches of SIM_CONCURRENCY (default 20)
  for (let i = 0; i < orderJobs.length; i += BATCH_SIZE) {
    await Promise.all(orderJobs.slice(i, i + BATCH_SIZE).map((run) => run()));
  }

  // Let riders poll and accept offers for up to 15 seconds
  let offersSeen = 0;
  let acceptedCount = 0;
  let acceptFailed = 0;
  let sampleAcceptError: string | null = null;
  for (let round = 0; round < 5; round++) {
    await new Promise((r) => setTimeout(r, 2000));
    await Promise.all(
      riders.map(async (r) => {
        const res = await jsonFetch<{ offers: Array<{ offer_id: string; order_id: string }> }>(
          `/api/riders/${r.id}/offers`,
          { method: 'GET', token: r.token }
        );
        if (res.status !== 200) return;
        offersSeen += res.data.offers.length;
        for (const offer of res.data.offers) {
          const acc = await jsonFetch(`/api/riders/${r.id}/offers/${offer.offer_id}/accept`, {
            method: 'POST',
            token: r.token,
          });
          if (acc.status === 200) {
            acceptedCount++;
          } else {
            acceptFailed++;
            if (!sampleAcceptError) {
              sampleAcceptError = `HTTP ${acc.status} ${JSON.stringify(acc.data)}`;
            }
          }
        }
      })
    );
  }

  running = false;
  clearInterval(pingTimer);

  console.log('\n=== Simulator Summary ===');
  console.log(`Orders created:        ${createdCount}/${ORDER_COUNT}`);
  console.log(`Webhooks succeeded:    ${webhooksOk}/${createdCount}`);
  console.log(`ACCEPTED transitions:  ${acceptedStatusOk}/${createdCount}`);
  console.log(`READY transitions:     ${readyOk}/${createdCount}`);
  console.log(`Offers seen / accept:  ${offersSeen} seen, ${acceptedCount} accepted, ${acceptFailed} failed`);
  if (sampleAcceptError) console.log(`Sample accept error:   ${sampleAcceptError}`);
  if (sample5xxError) console.log(`Sample 5xx error:      ${sample5xxError}`);
  console.log(`Unexpected 5xx errors: ${error5xx}`);
  console.log(
    `POST /api/orders ms:   p50=${percentile(orderLatencies, 50)} p95=${percentile(orderLatencies, 95)} p99=${percentile(orderLatencies, 99)}`
  );
  console.log(
    `READY transition ms:   p50=${percentile(readyLatencies, 50)} p95=${percentile(readyLatencies, 95)} p99=${percentile(readyLatencies, 99)}`
  );
  console.log('\nRun the 3 SQL invariant checks in pgAdmin (must all return 0 rows)!');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
