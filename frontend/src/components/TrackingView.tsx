import {
  ArrowLeft,
  Bot,
  CheckCircle2,
  Clock,
  CreditCard,
  Navigation,
  Send,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { useAuth } from '../context/AuthContext';
import { ApiError, api } from '../lib/api';
import type { EtaSnapshot, OrderDTO, OrderStatus, PaymentStatus, SupportAnswer } from '../types';
import { LiveMap } from './LiveMap';

interface TrackingViewProps {
  orderId: string;
  initialOrder?: OrderDTO | null;
  onBack: () => void;
}

const STEPS: OrderStatus[] = ['PLACED', 'ACCEPTED', 'READY', 'PICKED_UP', 'DELIVERED'];

interface ChatMessage {
  role: 'user' | 'assistant';
  text: string;
  delayReason?: string;
}

export function TrackingView({ orderId, initialOrder, onBack }: TrackingViewProps) {
  const { token } = useAuth();
  const [order, setOrder] = useState<OrderDTO | null>(initialOrder ?? null);
  const [status, setStatus] = useState<OrderStatus>(initialOrder?.status ?? 'PLACED');
  const [paymentStatus, setPaymentStatus] = useState<PaymentStatus>(
    initialOrder?.payment_status ?? 'PENDING'
  );
  const [payMethod, setPayMethod] = useState<'UPI' | 'CARD' | 'NETBANKING'>('UPI');
  const [paying, setPaying] = useState(false);
  const [restLoc, setRestLoc] = useState<{ lat: number; lng: number } | undefined>({
    lat: 19.2183,
    lng: 72.9781,
  });
  const [custLoc, setCustLoc] = useState<{ lat: number; lng: number } | undefined>({
    lat: 19.245,
    lng: 72.978,
  });
  const [riderLoc, setRiderLoc] = useState<{ lat: number; lng: number } | null>(null);
  const [eta, setEta] = useState<EtaSnapshot | null>(null);
  const [connected, setConnected] = useState(false);
  const [streamError, setStreamError] = useState<string | null>(null);

  const [question, setQuestion] = useState('');
  const [asking, setAsking] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      role: 'assistant',
      text: 'Hi! Ask me about your live order status or why it might be delayed. I only answer from real order data.',
    },
  ]);

  useEffect(() => {
    if (!token) return;
    let active = true;

    api
      .getOrder(token, orderId)
      .then((data) => {
        if (!active) return;
        setOrder(data);
        setStatus(data.status);
        setPaymentStatus(data.payment_status);
      })
      .catch(() => {});

    const unsubscribe = api.subscribeOrderTracking(token, orderId, {
      onConnected: () => {
        if (!active) return;
        setConnected(true);
        setStreamError(null);
      },
      onSnapshot: (snap) => {
        if (!active) return;
        setStatus(snap.status);
        if (snap.payment_status) setPaymentStatus(snap.payment_status);
        if (snap.restaurant_location) setRestLoc(snap.restaurant_location);
        if (snap.delivery_location) setCustLoc(snap.delivery_location);
        if (snap.rider) {
          setRiderLoc({ lat: snap.rider.lat, lng: snap.rider.lng });
        }
        if (snap.eta) setEta(snap.eta);
      },
      onStatus: (ev) => {
        if (!active) return;
        setStatus(ev.status);
      },
      onRiderLocation: (loc) => {
        if (!active) return;
        setRiderLoc({ lat: loc.lat, lng: loc.lng });
      },
      onEta: (nextEta) => {
        if (!active) return;
        setEta(nextEta);
      },
      onError: (err) => {
        if (!active) return;
        setConnected(false);
        setStreamError(err.message);
      },
    });

    return () => {
      active = false;
      unsubscribe();
    };
  }, [token, orderId]);

  const ask = async (q: string) => {
    if (!token || !q.trim()) return;
    setMessages((prev) => [...prev, { role: 'user', text: q }]);
    setQuestion('');
    setAsking(true);
    try {
      const res: SupportAnswer = await api.askSupport(token, orderId, q);
      setMessages((prev) => [
        ...prev,
        { role: 'assistant', text: res.answer, delayReason: res.delay_reason },
      ]);
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        {
          role: 'assistant',
          text: err instanceof ApiError ? err.message : 'Unable to reach support right now.',
        },
      ]);
    } finally {
      setAsking(false);
    }
  };

  const handleChatSubmit = (e: FormEvent) => {
    e.preventDefault();
    void ask(question);
  };

  const handlePay = async () => {
    if (!token) return;
    setPaying(true);
    setStreamError(null);
    try {
      await api.payOrder(token, orderId, payMethod);
      setPaymentStatus('SUCCEEDED');
      setOrder((prev) => (prev ? { ...prev, payment_status: 'SUCCEEDED' } : prev));
      setMessages((prev) => [
        ...prev,
        {
          role: 'assistant',
          text: `Payment verified via ${payMethod} (HMAC-signed webhook)! The restaurant can now accept your order.`,
        },
      ]);
    } catch (err) {
      setStreamError(err instanceof ApiError ? err.message : 'Payment failed.');
    } finally {
      setPaying(false);
    }
  };

  const handleCancel = async () => {
    if (!token) return;
    try {
      const updated = await api.cancelOrder(token, orderId, 'Customer cancelled via UI');
      setOrder(updated);
      setStatus(updated.status);
    } catch (err) {
      setStreamError(err instanceof ApiError ? err.message : 'Cannot cancel this order.');
    }
  };

  const activeStepIdx = STEPS.indexOf(status);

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

        <span
          className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold ${
            connected ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-700'
          }`}
        >
          <span
            className={`h-2 w-2 rounded-full ${
              connected ? 'animate-pulse bg-emerald-500' : 'bg-amber-500'
            }`}
          />
          {connected ? 'Live SSE Connected' : 'Connecting...'}
        </span>
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        {/* Left: Map + Status */}
        <div className="space-y-5 lg:col-span-2">
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">
                  Order #{orderId.slice(0, 8)}
                </p>
                <h1 className="mt-0.5 text-2xl font-extrabold text-slate-900">
                  {status === 'CANCELLED' ? 'Order Cancelled' : `Status: ${status.replace('_', ' ')}`}
                </h1>
              </div>

              {eta && (
                <div className="flex items-center gap-3 rounded-xl bg-tomato-50 px-4 py-2.5 text-tomato-700">
                  <Clock className="h-5 w-5" />
                  <div>
                    <p className="text-lg font-extrabold leading-none">
                      {eta.estimated_minutes} min
                    </p>
                    <p className="mt-0.5 text-[11px] font-medium">
                      {eta.distance_km.toFixed(1)} km away
                    </p>
                  </div>
                </div>
              )}
            </div>

            {status !== 'CANCELLED' ? (
              <div className="mt-5 grid grid-cols-5 gap-2">
                {STEPS.map((step, i) => {
                  const done = i <= activeStepIdx;
                  return (
                    <div key={step} className="space-y-1.5">
                      <div
                        className={`h-1.5 rounded-full transition ${
                          done ? 'bg-tomato-600' : 'bg-slate-200'
                        }`}
                      />
                      <p
                        className={`flex items-center gap-1 text-[10px] font-bold sm:text-xs ${
                          done ? 'text-slate-900' : 'text-slate-400'
                        }`}
                      >
                        {done && <CheckCircle2 className="hidden h-3 w-3 text-tomato-600 sm:inline" />}
                        {step.replace('_', ' ')}
                      </p>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="mt-4 flex items-center gap-2 rounded-xl bg-red-50 px-3.5 py-2.5 text-xs font-semibold text-red-700">
                <XCircle className="h-4 w-4" />
                This order has been cancelled.
              </div>
            )}

            {streamError && (
              <p className="mt-3 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                {streamError}
              </p>
            )}
          </div>

          {status === 'PLACED' && paymentStatus !== 'SUCCEEDED' && order && (
            <div className="rounded-2xl border-2 border-amber-300 bg-amber-50 p-5 shadow-sm">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-500 text-white">
                    <CreditCard className="h-5 w-5" />
                  </span>
                  <div>
                    <h2 className="text-base font-extrabold text-slate-900">
                      Complete payment to confirm order
                    </h2>
                    <p className="text-xs text-slate-600">
                      Restaurants only accept orders after signed payment verification succeeds.
                    </p>
                  </div>
                </div>
                <span className="rounded-full bg-amber-200/80 px-2.5 py-1 text-[11px] font-bold uppercase text-amber-900">
                  Payment {paymentStatus}
                </span>
              </div>

              <div className="mt-4 flex flex-wrap items-center gap-2">
                {(['UPI', 'CARD', 'NETBANKING'] as const).map((method) => (
                  <button
                    key={method}
                    type="button"
                    onClick={() => setPayMethod(method)}
                    className={`rounded-xl px-3.5 py-2 text-xs font-bold transition ${
                      payMethod === method
                        ? 'bg-slate-900 text-white'
                        : 'border border-amber-200 bg-white text-slate-700 hover:bg-amber-100/60'
                    }`}
                  >
                    {method}
                  </button>
                ))}

                <button
                  type="button"
                  disabled={paying}
                  onClick={handlePay}
                  className="ml-auto rounded-xl bg-emerald-600 px-5 py-2.5 text-sm font-bold text-white shadow-sm transition hover:bg-emerald-700 disabled:opacity-60"
                >
                  {paying ? 'Verifying payment...' : `Pay ₹${order.total.toFixed(2)} Now`}
                </button>
              </div>
            </div>
          )}

          {paymentStatus === 'SUCCEEDED' && status === 'PLACED' && (
            <div className="flex items-center gap-2 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-semibold text-emerald-800">
              <ShieldCheck className="h-4 w-4 text-emerald-600" />
              Payment verified (HMAC-SHA256 webhook). Waiting for the restaurant to accept your order.
            </div>
          )}

          <LiveMap restaurant={restLoc} customer={custLoc} rider={riderLoc} />

          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
            <div className="flex items-center gap-2 text-xs text-slate-600">
              <Navigation className="h-4 w-4 text-tomato-600" />
              {riderLoc
                ? `Rider live GPS: ${riderLoc.lat.toFixed(4)}, ${riderLoc.lng.toFixed(4)}`
                : 'Waiting for rider assignment & GPS ping...'}
            </div>

            {order && (
              <div className="flex items-center gap-4">
                <span className="text-sm font-bold text-slate-900">
                  Total: ₹{order.total.toFixed(2)}
                </span>
                {(status === 'PLACED' || status === 'ACCEPTED') && (
                  <button
                    type="button"
                    onClick={handleCancel}
                    className="rounded-lg border border-red-200 bg-red-50 px-3 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-100"
                  >
                    Cancel Order
                  </button>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Right: AI Support Chat */}
        <div className="flex h-[560px] flex-col rounded-2xl border border-slate-200 bg-white shadow-sm">
          <div className="flex items-center gap-2 border-b border-slate-200 px-4 py-3.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-slate-900 text-white">
              <Bot className="h-4 w-4" />
            </span>
            <div>
              <h2 className="text-sm font-bold text-slate-900">Tomato AI Support</h2>
              <p className="text-[11px] text-slate-500">Grounded via live order tools</p>
            </div>
          </div>

          <div className="flex flex-wrap gap-1.5 border-b border-slate-100 px-4 py-2.5">
            {['Where is my order?', 'Why is it late?'].map((q) => (
              <button
                key={q}
                type="button"
                onClick={() => void ask(q)}
                className="rounded-full border border-slate-200 bg-slate-50 px-3 py-1 text-[11px] font-semibold text-slate-700 transition hover:bg-slate-100"
              >
                {q}
              </button>
            ))}
          </div>

          <div className="flex-1 space-y-3 overflow-y-auto p-4">
            {messages.map((m, idx) => (
              <div
                key={idx}
                className={`max-w-[88%] rounded-2xl px-3.5 py-2.5 text-xs leading-relaxed ${
                  m.role === 'user'
                    ? 'ml-auto bg-tomato-600 text-white'
                    : 'bg-slate-100 text-slate-800'
                }`}
              >
                <p>{m.text}</p>
                {m.delayReason && (
                  <span className="mt-1.5 inline-block rounded bg-white/80 px-1.5 py-0.5 text-[10px] font-bold uppercase text-slate-600">
                    Delay tag: {m.delayReason}
                  </span>
                )}
              </div>
            ))}
            {asking && (
              <div className="w-24 animate-pulse rounded-2xl bg-slate-100 px-3.5 py-2.5 text-xs text-slate-400">
                Checking...
              </div>
            )}
          </div>

          <form onSubmit={handleChatSubmit} className="flex gap-2 border-t border-slate-200 p-3">
            <input
              type="text"
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              placeholder="Ask about your order..."
              className="flex-1 rounded-xl border border-slate-200 px-3 py-2 text-xs outline-none focus:border-tomato-500 focus:ring-2 focus:ring-tomato-100"
            />
            <button
              type="submit"
              disabled={asking || !question.trim()}
              className="inline-flex h-9 w-9 items-center justify-center rounded-xl bg-tomato-600 text-white transition hover:bg-tomato-700 disabled:opacity-50"
            >
              <Send className="h-4 w-4" />
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
