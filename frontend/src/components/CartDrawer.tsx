import { useState } from 'react';
import { Minus, Plus, ShieldCheck, ShoppingBag, Trash2, X } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useCart } from '../context/CartContext';
import { ApiError, api } from '../lib/api';
import type { OrderDTO } from '../types';

interface CartDrawerProps {
  open: boolean;
  onClose: () => void;
  onRequireAuth: () => void;
  onOrderCreated: (order: OrderDTO) => void;
}

export function CartDrawer({ open, onClose, onRequireAuth, onOrderCreated }: CartDrawerProps) {
  const { token, user } = useAuth();
  const { restaurant, items, totalPrice, updateQty, clearCart } = useCart();
  const [address, setAddress] = useState('Hiranandani Estate, Thane West, Mumbai');
  const [lat, setLat] = useState('19.2450');
  const [lng, setLng] = useState('72.9780');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  const handleCheckout = async () => {
    setError(null);
    if (!token || !user) {
      onClose();
      onRequireAuth();
      return;
    }
    if (user.role !== 'customer') {
      setError('Please sign in with a customer account to place orders.');
      return;
    }
    if (!restaurant || items.length === 0) return;

    setSubmitting(true);
    try {
      const idempotencyKey = `ui-${crypto.randomUUID()}`;
      const order = await api.createOrder(token, idempotencyKey, {
        restaurant_id: restaurant.id,
        items: items.map((ci) => ({
          menu_item_id: ci.menuItem.id,
          quantity: ci.quantity,
        })),
        delivery_location: {
          lat: Number(lat) || 19.245,
          lng: Number(lng) || 72.978,
        },
        delivery_address: { line1: address },
      });
      clearCart();
      onClose();
      onOrderCreated(order);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to place order.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-900/40 backdrop-blur-sm">
      <div className="flex h-full w-full max-w-md flex-col bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
          <div className="flex items-center gap-2">
            <ShoppingBag className="h-5 w-5 text-tomato-600" />
            <h2 className="text-lg font-bold text-slate-900">Your Cart</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5">
          {items.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center text-center">
              <ShoppingBag className="h-12 w-12 text-slate-200" />
              <p className="mt-3 text-sm font-semibold text-slate-700">Your cart is empty</p>
              <p className="mt-1 text-xs text-slate-500">
                Add dishes from any restaurant menu to start ordering.
              </p>
            </div>
          ) : (
            <div className="space-y-5">
              {restaurant && (
                <div className="flex items-center justify-between rounded-xl bg-slate-50 px-3.5 py-2.5">
                  <div>
                    <p className="text-xs font-medium text-slate-500">Ordering from</p>
                    <p className="text-sm font-bold text-slate-900">{restaurant.name}</p>
                  </div>
                  <button
                    type="button"
                    onClick={clearCart}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-slate-500 hover:text-red-600"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Clear
                  </button>
                </div>
              )}

              <div className="divide-y divide-slate-100 rounded-2xl border border-slate-200 px-4">
                {items.map(({ menuItem, quantity }) => (
                  <div key={menuItem.id} className="flex items-center justify-between gap-3 py-3">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold text-slate-900">
                        {menuItem.name}
                      </p>
                      <p className="text-xs text-slate-500">
                        ₹{menuItem.price} × {quantity} = ₹{(menuItem.price * quantity).toFixed(0)}
                      </p>
                    </div>
                    <div className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-1.5 py-1">
                      <button
                        type="button"
                        onClick={() => updateQty(menuItem.id, -1)}
                        className="rounded p-0.5 text-slate-600 hover:bg-white"
                      >
                        <Minus className="h-3.5 w-3.5" />
                      </button>
                      <span className="min-w-[1.25rem] text-center text-xs font-bold">
                        {quantity}
                      </span>
                      <button
                        type="button"
                        onClick={() => updateQty(menuItem.id, 1)}
                        className="rounded p-0.5 text-slate-600 hover:bg-white"
                      >
                        <Plus className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>

              <div className="space-y-2.5">
                <label className="block text-xs font-semibold text-slate-700">
                  Delivery Address
                </label>
                <input
                  type="text"
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm outline-none focus:border-tomato-500 focus:ring-2 focus:ring-tomato-100"
                />
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-slate-500">
                      Latitude
                    </label>
                    <input
                      type="text"
                      value={lat}
                      onChange={(e) => setLat(e.target.value)}
                      className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs outline-none focus:border-tomato-500"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-slate-500">
                      Longitude
                    </label>
                    <input
                      type="text"
                      value={lng}
                      onChange={(e) => setLng(e.target.value)}
                      className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs outline-none focus:border-tomato-500"
                    />
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>

        {items.length > 0 && (
          <div className="border-t border-slate-200 bg-slate-50/70 p-5">
            <div className="mb-3 flex items-center justify-between text-sm">
              <span className="font-medium text-slate-600">Estimated Total</span>
              <span className="text-lg font-extrabold text-slate-900">
                ₹{totalPrice.toFixed(2)}
              </span>
            </div>
            <p className="mb-3 flex items-center gap-1.5 text-[11px] text-slate-500">
              <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
              Protected by Idempotency-Key & server-side menu pricing
            </p>
            {error && (
              <p className="mb-3 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700">
                {error}
              </p>
            )}
            <button
              type="button"
              disabled={submitting}
              onClick={handleCheckout}
              className="w-full rounded-xl bg-tomato-600 py-3 text-sm font-bold text-white shadow-sm transition hover:bg-tomato-700 disabled:opacity-60"
            >
              {submitting ? 'Placing order...' : `Place Order • ₹${totalPrice.toFixed(0)}`}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
