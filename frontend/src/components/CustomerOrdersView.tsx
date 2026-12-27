import { ArrowLeft, CheckCircle2, Clock, MapPin, Package, RefreshCw } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { ApiError, api } from '../lib/api';
import type { OrderDTO, OrderStatus } from '../types';

interface CustomerOrdersViewProps {
  onBack: () => void;
  onTrackOrder: (order: OrderDTO) => void;
}

const BADGE_CLASSES: Record<OrderStatus, string> = {
  PLACED: 'bg-amber-100 text-amber-800',
  ACCEPTED: 'bg-blue-100 text-blue-800',
  READY: 'bg-purple-100 text-purple-800',
  PICKED_UP: 'bg-indigo-100 text-indigo-800',
  DELIVERED: 'bg-emerald-100 text-emerald-800',
  CANCELLED: 'bg-red-100 text-red-700',
};

export function CustomerOrdersView({ onBack, onTrackOrder }: CustomerOrdersViewProps) {
  const { token } = useAuth();
  const [orders, setOrders] = useState<OrderDTO[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadOrders = useCallback(async () => {
    if (!token) return;
    setLoading(true);
    try {
      const res = await api.listOrders(token);
      setOrders(res.orders);
      setError(null);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to load orders.');
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    void loadOrders();
  }, [loadOrders]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1.5 text-sm font-semibold text-slate-600 hover:text-tomato-600"
        >
          <ArrowLeft className="h-4 w-4" />
          Back to restaurants
        </button>

        <button
          type="button"
          onClick={() => void loadOrders()}
          className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          Refresh
        </button>
      </div>

      <h1 className="text-2xl font-extrabold text-slate-900">Your Orders</h1>

      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-semibold text-red-700">
          {error}
        </div>
      )}

      {loading ? (
        <div className="space-y-3">
          {[1, 2].map((n) => (
            <div key={n} className="h-28 animate-pulse rounded-2xl border border-slate-200 bg-white" />
          ))}
        </div>
      ) : orders.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-12 text-center">
          <Package className="mx-auto h-10 w-10 text-slate-300" />
          <p className="mt-3 text-sm font-bold text-slate-700">No orders yet</p>
          <p className="mt-1 text-xs text-slate-500">
            Browse a restaurant and place your first order to track it live.
          </p>
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {orders.map((order) => {
            const isTerminal = order.status === 'DELIVERED' || order.status === 'CANCELLED';
            return (
              <div
                key={order.id}
                className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="text-xs font-bold uppercase text-slate-400">
                        Order #{order.id.slice(0, 8)}
                      </p>
                      <p className="mt-0.5 text-lg font-extrabold text-slate-900">
                        ₹{order.total.toFixed(2)}
                      </p>
                    </div>
                    <div className="flex flex-col items-end gap-1">
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${BADGE_CLASSES[order.status]}`}
                      >
                        {order.status.replace('_', ' ')}
                      </span>
                      <span
                        className={`text-[11px] font-semibold ${
                          order.payment_status === 'SUCCEEDED'
                            ? 'text-emerald-600'
                            : 'text-amber-600'
                        }`}
                      >
                        Payment: {order.payment_status}
                      </span>
                    </div>
                  </div>

                  <ul className="mt-3 space-y-1 border-t border-slate-100 pt-3 text-xs text-slate-600">
                    {order.items.map((it, idx) => (
                      <li key={idx} className="flex justify-between">
                        <span>
                          {it.quantity}× {it.name}
                        </span>
                        <span className="font-semibold text-slate-800">₹{it.line_total}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                <div className="mt-4 flex items-center justify-between border-t border-slate-100 pt-3">
                  <span className="flex items-center gap-1 text-[11px] text-slate-400">
                    {isTerminal ? (
                      <CheckCircle2 className="h-3.5 w-3.5" />
                    ) : (
                      <Clock className="h-3.5 w-3.5 text-tomato-600" />
                    )}
                    {new Date(order.created_at).toLocaleString()}
                  </span>
                  <button
                    type="button"
                    onClick={() => onTrackOrder(order)}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-tomato-600 px-3.5 py-1.5 text-xs font-bold text-white transition hover:bg-tomato-700"
                  >
                    <MapPin className="h-3.5 w-3.5" />
                    {isTerminal ? 'View Details' : 'Track Live'}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
