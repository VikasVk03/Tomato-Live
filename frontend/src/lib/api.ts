import type {
  AuthResponse,
  MenuItem,
  OrderDTO,
  OrderStatus,
  Restaurant,
  RiderOffer,
  SupportAnswer,
  TrackingSnapshot,
} from '../types';

const API_BASE = (import.meta.env.VITE_API_BASE_URL ?? '').trim().replace(/\/+$/, '');

export class ApiError extends Error {
  status: number;
  code: string;
  requestId?: string;

  constructor(status: number, code: string, message: string, requestId?: string) {
    super(message);
    this.status = status;
    this.code = code;
    this.requestId = requestId;
  }
}

async function request<T>(
  path: string,
  options: RequestInit & { token?: string | null; extraHeaders?: Record<string, string> } = {}
): Promise<T> {
  const headers: Record<string, string> = {
    ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
    ...(options.extraHeaders ?? {}),
  };

  const res = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers,
  });

  const data = await res.json().catch(() => null);
  if (!res.ok) {
    const err = data?.error;
    throw new ApiError(
      res.status,
      err?.code ?? 'REQUEST_FAILED',
      err?.message ?? `Request failed (${res.status})`,
      err?.request_id
    );
  }
  return data as T;
}

export const api = {
  register(payload: {
    email: string;
    password: string;
    role?: 'customer' | 'rider' | 'restaurant';
    restaurant_name?: string;
    capacity?: number;
  }) {
    return request<AuthResponse>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({ role: 'customer', ...payload }),
    });
  },

  login(payload: { email: string; password: string }) {
    return request<AuthResponse>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  me(token: string) {
    return request<{ user: AuthResponse['user'] & { sub: string } }>('/api/auth/me', { token });
  },

  listRestaurants(q?: string) {
    const params = new URLSearchParams({ limit: '50' });
    if (q && q.trim()) params.set('q', q.trim());
    return request<{ restaurants: Restaurant[] }>(`/api/restaurants?${params.toString()}`);
  },

  getRestaurantMenu(restaurantId: string, opts?: { veg?: boolean; category?: string }) {
    const params = new URLSearchParams();
    if (opts?.veg) params.set('veg', 'true');
    if (opts?.category && opts.category !== 'All') params.set('category', opts.category);
    const qs = params.toString() ? `?${params.toString()}` : '';
    return request<{ restaurant: Restaurant; items: MenuItem[] }>(
      `/api/restaurants/${restaurantId}/menu${qs}`
    );
  },

  createOrder(
    token: string,
    idempotencyKey: string,
    payload: {
      restaurant_id: string;
      items: Array<{ menu_item_id: string; quantity: number }>;
      delivery_location: { lat: number; lng: number };
      delivery_address?: Record<string, unknown>;
    }
  ) {
    return request<OrderDTO>('/api/orders', {
      method: 'POST',
      token,
      extraHeaders: { 'Idempotency-Key': idempotencyKey },
      body: JSON.stringify(payload),
    });
  },

  getOrder(token: string, orderId: string) {
    return request<OrderDTO>(`/api/orders/${orderId}`, { token });
  },

  listOrders(token: string) {
    return request<{ orders: OrderDTO[] }>('/api/orders', { token });
  },

  transitionOrderStatus(token: string, orderId: string, status: OrderStatus, reason?: string) {
    return request<OrderDTO>(`/api/orders/${orderId}/status`, {
      method: 'POST',
      token,
      body: JSON.stringify({ status, ...(reason ? { reason } : {}) }),
    });
  },

  addMenuItem(
    token: string,
    restaurantId: string,
    payload: {
      name: string;
      description?: string;
      category?: string;
      price: number;
      image_url?: string;
      is_veg?: boolean;
      is_available?: boolean;
    }
  ) {
    return request<MenuItem>(`/api/restaurants/${restaurantId}/menu`, {
      method: 'POST',
      token,
      body: JSON.stringify(payload),
    });
  },

  updateMenuItem(
    token: string,
    restaurantId: string,
    itemId: string,
    payload: Partial<{
      name: string;
      description: string | null;
      category: string;
      price: number;
      image_url: string | null;
      is_veg: boolean;
      is_available: boolean;
    }>
  ) {
    return request<MenuItem>(`/api/restaurants/${restaurantId}/menu/${itemId}`, {
      method: 'PATCH',
      token,
      body: JSON.stringify(payload),
    });
  },

  listRiderOffers(token: string, riderId: string) {
    return request<{ offers: RiderOffer[] }>(`/api/riders/${riderId}/offers`, { token });
  },

  acceptOffer(token: string, riderId: string, offerId: string) {
    return request<{
      assignment_id: string;
      order_id: string;
      offer_id: string;
      rider_id: string;
      status: string;
    }>(`/api/riders/${riderId}/offers/${offerId}/accept`, {
      method: 'POST',
      token,
    });
  },

  rejectOffer(token: string, riderId: string, offerId: string) {
    return request<{ offer_id: string; status: string }>(
      `/api/riders/${riderId}/offers/${offerId}/reject`,
      {
        method: 'POST',
        token,
      }
    );
  },

  updateRiderLocation(
    token: string,
    riderId: string,
    payload: { lat: number; lng: number; sequence?: number }
  ) {
    return request<{ rider_id: string; accepted: boolean; online: boolean }>(
      `/api/riders/${riderId}/location`,
      {
        method: 'POST',
        token,
        body: JSON.stringify(payload),
      }
    );
  },

  updateRiderAvailability(token: string, riderId: string, isOnline: boolean) {
    return request<{ rider_id: string; is_online: boolean }>(
      `/api/riders/${riderId}/availability`,
      {
        method: 'PATCH',
        token,
        body: JSON.stringify({ is_online: isOnline }),
      }
    );
  },

  cancelOrder(token: string, orderId: string, reason?: string) {
    return request<OrderDTO>(`/api/orders/${orderId}/status`, {
      method: 'POST',
      token,
      body: JSON.stringify({ status: 'CANCELLED', ...(reason ? { reason } : {}) }),
    });
  },

  payOrder(token: string, orderId: string, method: 'UPI' | 'CARD' | 'NETBANKING' = 'UPI') {
    return request<{ order_id: string; payment_status: 'SUCCEEDED'; method: string }>(`/api/orders/${orderId}/pay`, {
      method: 'POST',
      token,
      body: JSON.stringify({ method }),
    });
  },

  askSupport(token: string, orderId: string, question: string) {
    return request<SupportAnswer>('/api/support/ask', {
      method: 'POST',
      token,
      body: JSON.stringify({ order_id: orderId, question }),
    });
  },

  /**
   * Connects to authenticated SSE stream via fetch + ReadableStream
   * (native EventSource cannot send Authorization: Bearer headers).
   */
  subscribeOrderTracking(
    token: string,
    orderId: string,
    handlers: {
      onSnapshot: (data: TrackingSnapshot) => void;
      onStatus: (data: { order_id: string; status: OrderDTO['status']; updated_at?: string }) => void;
      onRiderLocation: (data: {
        order_id: string;
        rider_id: string;
        lat: number;
        lng: number;
        received_at?: string;
      }) => void;
      onEta: (data: {
        order_id: string;
        estimated_minutes: number;
        distance_km: number;
        updated_at?: string;
      }) => void;
      onError?: (err: Error) => void;
      onConnected?: () => void;
    }
  ): () => void {
    const controller = new AbortController();

    const connect = async () => {
      try {
        const res = await fetch(`${API_BASE}/api/orders/${orderId}/track`, {
          method: 'GET',
          headers: {
            Authorization: `Bearer ${token}`,
            Accept: 'text/event-stream',
          },
          signal: controller.signal,
        });

        if (!res.ok || !res.body) {
          throw new Error(`Tracking stream failed (HTTP ${res.status})`);
        }

        handlers.onConnected?.();
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';

        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });

          const blocks = buffer.split('\n\n');
          buffer = blocks.pop() ?? '';

          for (const block of blocks) {
            const lines = block.split('\n');
            let eventName = 'message';
            const dataLines: string[] = [];

            for (const line of lines) {
              if (line.startsWith(':')) continue; // heartbeat
              if (line.startsWith('event:')) {
                eventName = line.slice(6).trim();
              } else if (line.startsWith('data:')) {
                dataLines.push(line.slice(5).trim());
              }
            }

            if (dataLines.length === 0) continue;
            try {
              const payload = JSON.parse(dataLines.join('\n'));
              if (eventName === 'snapshot') handlers.onSnapshot(payload);
              else if (eventName === 'order_status') handlers.onStatus(payload);
              else if (eventName === 'rider_location') handlers.onRiderLocation(payload);
              else if (eventName === 'eta_update') handlers.onEta(payload);
            } catch {
              // Ignore malformed SSE frames
            }
          }
        }
      } catch (err) {
        if (controller.signal.aborted) return;
        handlers.onError?.(err instanceof Error ? err : new Error(String(err)));
      }
    };

    void connect();
    return () => controller.abort();
  },
};
