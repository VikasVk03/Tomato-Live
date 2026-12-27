import { CheckCircle2, ChefHat, Clock, PackageCheck, Plus, RefreshCw, UtensilsCrossed } from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useAuth } from '../context/AuthContext';
import { ApiError, api } from '../lib/api';
import type { MenuItem, OrderDTO, OrderStatus } from '../types';

export function RestaurantDashboard() {
  const { token, user } = useAuth();
  const [tab, setTab] = useState<'orders' | 'menu'>('orders');
  const [orders, setOrders] = useState<OrderDTO[]>([]);
  const [menu, setMenu] = useState<MenuItem[]>([]);
  const [restaurantName, setRestaurantName] = useState<string>('Your Restaurant');
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  // Add dish form state
  const [name, setName] = useState('');
  const [category, setCategory] = useState('Main Course');
  const [price, setPrice] = useState('');
  const [description, setDescription] = useState('');
  const [imageUrl, setImageUrl] = useState('');
  const [isVeg, setIsVeg] = useState(true);
  const [addingDish, setAddingDish] = useState(false);

  const restaurantId = user?.restaurant_id;

  const refreshOrders = useCallback(async () => {
    if (!token) return;
    try {
      const res = await api.listOrders(token);
      setOrders(res.orders);
      setError(null);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to load orders.');
    }
  }, [token]);

  const refreshMenu = useCallback(async () => {
    if (!restaurantId) return;
    try {
      const res = await api.getRestaurantMenu(restaurantId);
      setRestaurantName(res.restaurant.name);
      setMenu(res.items);
    } catch {
      // ignore initial menu error
    }
  }, [restaurantId]);

  useEffect(() => {
    void refreshOrders();
    void refreshMenu();
    const timer = setInterval(() => void refreshOrders(), 4000);
    return () => clearInterval(timer);
  }, [refreshOrders, refreshMenu]);

  const handleTransition = async (orderId: string, status: OrderStatus) => {
    if (!token) return;
    setBusyId(orderId);
    setError(null);
    try {
      await api.transitionOrderStatus(token, orderId, status);
      await refreshOrders();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Status update failed.');
    } finally {
      setBusyId(null);
    }
  };

  const handleToggleAvailable = async (item: MenuItem) => {
    if (!token || !restaurantId) return;
    setBusyId(item.id);
    try {
      await api.updateMenuItem(token, restaurantId, item.id, {
        is_available: !item.is_available,
      });
      await refreshMenu();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to update dish.');
    } finally {
      setBusyId(null);
    }
  };

  const handleAddDish = async (e: FormEvent) => {
    e.preventDefault();
    if (!token || !restaurantId) return;
    setAddingDish(true);
    setError(null);
    try {
      await api.addMenuItem(token, restaurantId, {
        name: name.trim(),
        category: category.trim() || 'General',
        price: Number(price),
        ...(description.trim() ? { description: description.trim() } : {}),
        ...(imageUrl.trim() ? { image_url: imageUrl.trim() } : {}),
        is_veg: isVeg,
      });
      setName('');
      setPrice('');
      setDescription('');
      setImageUrl('');
      await refreshMenu();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to add dish.');
    } finally {
      setAddingDish(false);
    }
  };

  const statusBadge = (status: OrderStatus) => {
    const map: Record<OrderStatus, string> = {
      PLACED: 'bg-amber-100 text-amber-800',
      ACCEPTED: 'bg-blue-100 text-blue-800',
      READY: 'bg-purple-100 text-purple-800',
      PICKED_UP: 'bg-indigo-100 text-indigo-800',
      DELIVERED: 'bg-emerald-100 text-emerald-800',
      CANCELLED: 'bg-red-100 text-red-700',
    };
    return map[status];
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
        <div className="flex items-center gap-3">
          <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-slate-900 text-white">
            <ChefHat className="h-6 w-6" />
          </span>
          <div>
            <p className="text-xs font-bold uppercase tracking-wide text-tomato-600">
              Restaurant Portal
            </p>
            <h1 className="text-2xl font-extrabold text-slate-900">{restaurantName}</h1>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void refreshOrders()}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh
          </button>
          <div className="flex rounded-xl bg-slate-100 p-1 text-xs font-semibold">
            <button
              type="button"
              onClick={() => setTab('orders')}
              className={`rounded-lg px-4 py-1.5 transition ${
                tab === 'orders' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500'
              }`}
            >
              Orders ({orders.length})
            </button>
            <button
              type="button"
              onClick={() => setTab('menu')}
              className={`rounded-lg px-4 py-1.5 transition ${
                tab === 'menu' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500'
              }`}
            >
              Menu ({menu.length})
            </button>
          </div>
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-semibold text-red-700">
          {error}
        </div>
      )}

      {tab === 'orders' ? (
        orders.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-12 text-center">
            <Clock className="mx-auto h-10 w-10 text-slate-300" />
            <p className="mt-3 text-sm font-bold text-slate-700">No incoming orders yet</p>
            <p className="mt-1 text-xs text-slate-500">
              Auto-refreshing every 4 seconds. Place & pay an order from a customer tab to see it here.
            </p>
          </div>
        ) : (
          <div className="grid gap-4 md:grid-cols-2">
            {orders.map((order) => (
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
                        className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${statusBadge(order.status)}`}
                      >
                        {order.status}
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

                <div className="mt-4 flex flex-wrap gap-2 border-t border-slate-100 pt-3">
                  {order.status === 'PLACED' && (
                    <button
                      type="button"
                      disabled={busyId === order.id || order.payment_status !== 'SUCCEEDED'}
                      onClick={() => void handleTransition(order.id, 'ACCEPTED')}
                      className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-blue-600 py-2 text-xs font-bold text-white transition hover:bg-blue-700 disabled:opacity-40"
                      title={
                        order.payment_status !== 'SUCCEEDED'
                          ? 'Waiting for verified payment'
                          : 'Accept order'
                      }
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      {order.payment_status === 'SUCCEEDED' ? 'Accept Order' : 'Awaiting Payment'}
                    </button>
                  )}

                  {order.status === 'ACCEPTED' && (
                    <button
                      type="button"
                      disabled={busyId === order.id}
                      onClick={() => void handleTransition(order.id, 'READY')}
                      className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-purple-600 py-2 text-xs font-bold text-white transition hover:bg-purple-700 disabled:opacity-50"
                    >
                      <PackageCheck className="h-3.5 w-3.5" />
                      Mark READY (Dispatch Rider)
                    </button>
                  )}

                  {(order.status === 'PLACED' || order.status === 'ACCEPTED') && (
                    <button
                      type="button"
                      disabled={busyId === order.id}
                      onClick={() => void handleTransition(order.id, 'CANCELLED')}
                      className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-bold text-red-700 hover:bg-red-100 disabled:opacity-50"
                    >
                      Cancel
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )
      ) : (
        <div className="grid gap-6 lg:grid-cols-3">
          <form
            onSubmit={handleAddDish}
            className="h-fit space-y-3 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"
          >
            <h2 className="flex items-center gap-2 text-base font-bold text-slate-900">
              <Plus className="h-4 w-4 text-tomato-600" />
              Add Menu Item
            </h2>
            <input
              type="text"
              required
              placeholder="Dish name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm outline-none focus:border-tomato-500"
            />
            <div className="grid grid-cols-2 gap-2">
              <input
                type="number"
                required
                min={0}
                placeholder="Price (₹)"
                value={price}
                onChange={(e) => setPrice(e.target.value)}
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm outline-none focus:border-tomato-500"
              />
              <input
                type="text"
                placeholder="Category"
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm outline-none focus:border-tomato-500"
              />
            </div>
            <input
              type="text"
              placeholder="Description (optional)"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm outline-none focus:border-tomato-500"
            />
            <input
              type="url"
              placeholder="Image URL (optional)"
              value={imageUrl}
              onChange={(e) => setImageUrl(e.target.value)}
              className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm outline-none focus:border-tomato-500"
            />
            <label className="flex items-center gap-2 text-xs font-semibold text-slate-700">
              <input
                type="checkbox"
                checked={isVeg}
                onChange={(e) => setIsVeg(e.target.checked)}
                className="h-4 w-4 accent-emerald-600"
              />
              Vegetarian dish
            </label>
            <button
              type="submit"
              disabled={addingDish}
              className="w-full rounded-xl bg-tomato-600 py-2.5 text-sm font-bold text-white hover:bg-tomato-700 disabled:opacity-50"
            >
              {addingDish ? 'Adding...' : 'Add Dish'}
            </button>
          </form>

          <div className="space-y-3 lg:col-span-2">
            {menu.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center">
                <UtensilsCrossed className="mx-auto h-8 w-8 text-slate-300" />
                <p className="mt-2 text-sm text-slate-500">No menu items yet.</p>
              </div>
            ) : (
              menu.map((item) => (
                <div
                  key={item.id}
                  className="flex items-center justify-between gap-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <div className="h-14 w-14 shrink-0 overflow-hidden rounded-xl bg-slate-100">
                      {item.image_url ? (
                        <img
                          src={item.image_url}
                          alt={item.name}
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        <div className="flex h-full w-full items-center justify-center text-slate-300">
                          <UtensilsCrossed className="h-5 w-5" />
                        </div>
                      )}
                    </div>
                    <div className="min-w-0">
                      <p className="truncate text-sm font-bold text-slate-900">{item.name}</p>
                      <p className="text-xs text-slate-500">
                        {item.category} • ₹{item.price} • {item.is_veg ? 'Veg' : 'Non-Veg'}
                      </p>
                    </div>
                  </div>

                  <button
                    type="button"
                    disabled={busyId === item.id}
                    onClick={() => void handleToggleAvailable(item)}
                    className={`shrink-0 rounded-xl px-3.5 py-1.5 text-xs font-bold transition ${
                      item.is_available
                        ? 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                        : 'bg-slate-100 text-slate-500 hover:bg-slate-200'
                    }`}
                  >
                    {item.is_available ? 'In Stock' : 'Out of Stock'}
                  </button>
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
