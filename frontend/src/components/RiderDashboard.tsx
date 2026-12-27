import { Bike, CheckCircle2, MapPin, Navigation, Power, RefreshCw, XCircle } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { ApiError, api } from '../lib/api';
import type { OrderDTO, RiderOffer } from '../types';

const ZONE_PRESETS = [
  { label: 'Andheri / Powai', lat: 19.1136, lng: 72.8697 },
  { label: 'Bandra / Khar', lat: 19.0596, lng: 72.8295 },
  { label: 'South Mumbai / Colaba', lat: 18.943, lng: 72.8238 },
  { label: 'Thane', lat: 19.2183, lng: 72.9781 },
  { label: 'Navi Mumbai / Vashi', lat: 19.0771, lng: 72.9986 },
];

export function RiderDashboard() {
  const { token, user } = useAuth();
  const riderId = user?.rider_id;

  const [isOnline, setIsOnline] = useState(true);
  const [simulateGps, setSimulateGps] = useState(true);
  const [coords, setCoords] = useState({ lat: 19.1136, lng: 72.8697 });
  const seqRef = useRef(1);

  const [offers, setOffers] = useState<RiderOffer[]>([]);
  const [activeOrders, setActiveOrders] = useState<OrderDTO[]>([]);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [lastPingAt, setLastPingAt] = useState<string | null>(null);

  const sendPing = useCallback(
    async (lat: number, lng: number) => {
      if (!token || !riderId) return;
      try {
        await api.updateRiderLocation(token, riderId, { lat, lng, sequence: seqRef.current++ });
        setLastPingAt(new Date().toLocaleTimeString());
      } catch {
        // ignore transient ping failure
      }
    },
    [token, riderId]
  );

  const refreshData = useCallback(async () => {
    if (!token || !riderId) return;
    try {
      const [offerRes, orderRes] = await Promise.all([
        api.listRiderOffers(token, riderId),
        api.listOrders(token),
      ]);
      setOffers(offerRes.offers);
      setActiveOrders(orderRes.orders);
      setError(null);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to refresh rider dashboard.');
    }
  }, [token, riderId]);

  // Initial load + 3s offer/order polling
  useEffect(() => {
    void refreshData();
    const timer = setInterval(() => void refreshData(), 3000);
    return () => clearInterval(timer);
  }, [refreshData]);

  // Live 4s GPS ping loop when Online & Simulate GPS enabled
  useEffect(() => {
    if (!isOnline || !simulateGps || !token || !riderId) return;

    void sendPing(coords.lat, coords.lng);
    const timer = setInterval(() => {
      setCoords((prev) => {
        // Gentle movement toward typical delivery coordinates
        const next = {
          lat: Number((prev.lat + (Math.random() - 0.35) * 0.0018).toFixed(6)),
          lng: Number((prev.lng + (Math.random() - 0.5) * 0.0012).toFixed(6)),
        };
        void sendPing(next.lat, next.lng);
        return next;
      });
    }, 4000);

    return () => clearInterval(timer);
  }, [isOnline, simulateGps, token, riderId, sendPing]);

  const handleToggleOnline = async () => {
    if (!token || !riderId) return;
    const next = !isOnline;
    try {
      await api.updateRiderAvailability(token, riderId, next);
      setIsOnline(next);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to update availability.');
    }
  };

  const handleAccept = async (offerId: string) => {
    if (!token || !riderId) return;
    setBusyId(offerId);
    setError(null);
    try {
      await api.acceptOffer(token, riderId, offerId);
      await refreshData();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not accept offer.');
    } finally {
      setBusyId(null);
    }
  };

  const handleReject = async (offerId: string) => {
    if (!token || !riderId) return;
    setBusyId(offerId);
    setError(null);
    try {
      await api.rejectOffer(token, riderId, offerId);
      await refreshData();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not reject offer.');
    } finally {
      setBusyId(null);
    }
  };

  const handleTransition = async (orderId: string, status: 'PICKED_UP' | 'DELIVERED') => {
    if (!token) return;
    setBusyId(orderId);
    setError(null);
    try {
      await api.transitionOrderStatus(token, orderId, status);
      await refreshData();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Status update failed.');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
        <div className="flex items-center gap-3">
          <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-tomato-600 text-white">
            <Bike className="h-6 w-6" />
          </span>
          <div>
            <p className="text-xs font-bold uppercase tracking-wide text-tomato-600">Rider App</p>
            <h1 className="text-2xl font-extrabold text-slate-900">
              {isOnline ? 'Online & Ready' : 'Offline'}
            </h1>
            <p className="flex items-center gap-1.5 text-xs text-slate-500">
              <MapPin className="h-3.5 w-3.5 text-tomato-600" />
              {coords.lat.toFixed(4)}, {coords.lng.toFixed(4)}
              {lastPingAt && ` • Last GPS ping: ${lastPingAt}`}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Rider location preset"
            value={`${coords.lat.toFixed(4)},${coords.lng.toFixed(4)}`}
            onChange={(e) => {
              const preset = ZONE_PRESETS.find(
                (p) => `${p.lat.toFixed(4)},${p.lng.toFixed(4)}` === e.target.value
              );
              if (preset) {
                const next = { lat: preset.lat, lng: preset.lng };
                setCoords(next);
                void sendPing(next.lat, next.lng);
              }
            }}
            className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 outline-none focus:border-tomato-500"
          >
            <option value={`${coords.lat.toFixed(4)},${coords.lng.toFixed(4)}`}>
              Move GPS zone...
            </option>
            {ZONE_PRESETS.map((p) => (
              <option key={p.label} value={`${p.lat.toFixed(4)},${p.lng.toFixed(4)}`}>
                {p.label}
              </option>
            ))}
          </select>

          <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-700">
            <input
              type="checkbox"
              checked={simulateGps}
              onChange={(e) => setSimulateGps(e.target.checked)}
              className="h-4 w-4 accent-tomato-600"
            />
            Auto GPS Pings (4s)
          </label>
          <button
            type="button"
            onClick={() => void sendPing(coords.lat, coords.lng)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <Navigation className="h-3.5 w-3.5" />
            Ping Now
          </button>
          <button
            type="button"
            onClick={() => void handleToggleOnline()}
            className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-bold text-white transition ${
              isOnline ? 'bg-emerald-600 hover:bg-emerald-700' : 'bg-slate-600 hover:bg-slate-700'
            }`}
          >
            <Power className="h-3.5 w-3.5" />
            {isOnline ? 'Go Offline' : 'Go Online'}
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-semibold text-red-700">
          {error}
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        {/* Incoming Offers */}
        <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-extrabold text-slate-900">
              Incoming Offers ({offers.length})
            </h2>
            <button
              type="button"
              onClick={() => void refreshData()}
              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            >
              <RefreshCw className="h-4 w-4" />
            </button>
          </div>

          {offers.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-200 p-8 text-center text-xs text-slate-500">
              No pending offers right now. Move your GPS zone near the restaurant (within 15 km) and make sure{' '}
              <code className="rounded bg-slate-100 px-1 py-0.5">npm run worker:dev</code> is running so READY orders dispatch here.
            </div>
          ) : (
            offers.map((offer) => {
              const secLeft = Math.max(
                0,
                Math.round((new Date(offer.expires_at).getTime() - Date.now()) / 1000)
              );
              return (
                <div
                  key={offer.offer_id}
                  className="rounded-xl border-2 border-amber-300 bg-amber-50 p-4"
                >
                  <div className="flex items-center justify-between">
                    <div>
                      <p className="text-xs font-bold uppercase text-amber-800">New Delivery Offer</p>
                      <p className="text-sm font-extrabold text-slate-900">
                        Order #{offer.order_id.slice(0, 8)}
                      </p>
                    </div>
                    <span className="rounded-full bg-amber-200 px-2.5 py-0.5 text-xs font-bold text-amber-900">
                      {secLeft}s left
                    </span>
                  </div>

                  <div className="mt-3 flex gap-2">
                    <button
                      type="button"
                      disabled={busyId === offer.offer_id}
                      onClick={() => void handleAccept(offer.offer_id)}
                      className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-emerald-600 py-2 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-50"
                    >
                      <CheckCircle2 className="h-4 w-4" />
                      Accept Offer
                    </button>
                    <button
                      type="button"
                      disabled={busyId === offer.offer_id}
                      onClick={() => void handleReject(offer.offer_id)}
                      className="inline-flex items-center justify-center gap-1 rounded-xl border border-red-200 bg-white px-4 py-2 text-xs font-bold text-red-600 hover:bg-red-50 disabled:opacity-50"
                    >
                      <XCircle className="h-4 w-4" />
                      Reject
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </section>

        {/* Active Deliveries */}
        <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <h2 className="text-base font-extrabold text-slate-900">
            Active Deliveries ({activeOrders.length})
          </h2>

          {activeOrders.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-200 p-8 text-center text-xs text-slate-500">
              No active deliveries assigned to you yet. Accept an offer to start delivering!
            </div>
          ) : (
            activeOrders.map((order) => (
              <div
                key={order.id}
                className="rounded-xl border border-slate-200 bg-slate-50/70 p-4"
              >
                <div className="flex items-start justify-between">
                  <div>
                    <p className="text-xs font-bold uppercase text-slate-400">
                      Order #{order.id.slice(0, 8)}
                    </p>
                    <p className="text-sm font-extrabold text-slate-900">
                      ₹{order.total.toFixed(2)} • {order.status}
                    </p>
                  </div>
                </div>

                <ul className="mt-2 space-y-1 text-xs text-slate-600">
                  {order.items.map((it, idx) => (
                    <li key={idx}>
                      {it.quantity}× {it.name}
                    </li>
                  ))}
                </ul>

                <div className="mt-3 flex gap-2">
                  {order.status === 'READY' && (
                    <button
                      type="button"
                      disabled={busyId === order.id}
                      onClick={() => void handleTransition(order.id, 'PICKED_UP')}
                      className="flex-1 rounded-xl bg-indigo-600 py-2 text-xs font-bold text-white hover:bg-indigo-700 disabled:opacity-50"
                    >
                      Mark PICKED_UP
                    </button>
                  )}
                  {order.status === 'PICKED_UP' && (
                    <button
                      type="button"
                      disabled={busyId === order.id}
                      onClick={() => void handleTransition(order.id, 'DELIVERED')}
                      className="flex-1 rounded-xl bg-emerald-600 py-2 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-50"
                    >
                      Mark DELIVERED
                    </button>
                  )}
                </div>
              </div>
            ))
          )}
        </section>
      </div>
    </div>
  );
}
