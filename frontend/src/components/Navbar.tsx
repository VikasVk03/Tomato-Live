import { LogOut, MapPin, Package, Search, ShoppingBag, User } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useCart } from '../context/CartContext';

interface NavbarProps {
  search: string;
  onSearchChange: (v: string) => void;
  onOpenCart: () => void;
  onOpenAuth: () => void;
  onGoHome: () => void;
  activeOrderId: string | null;
  onOpenTracking: () => void;
  onOpenOrders: () => void;
}

export function Navbar({
  search,
  onSearchChange,
  onOpenCart,
  onOpenAuth,
  onGoHome,
  activeOrderId,
  onOpenTracking,
  onOpenOrders,
}: NavbarProps) {
  const { user, logout } = useAuth();
  const { totalCount, totalPrice } = useCart();

  return (
    <header className="sticky top-0 z-30 border-b border-slate-200/80 bg-white/95 backdrop-blur">
      <div className="mx-auto flex max-w-6xl items-center gap-4 px-4 py-3">
        <button
          type="button"
          onClick={onGoHome}
          className="flex shrink-0 items-center gap-2 text-left"
        >
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-tomato-600 text-lg font-extrabold text-white shadow-sm">
            T
          </span>
          <div className="hidden sm:block">
            <p className="text-base font-extrabold tracking-tight text-slate-900">
              Tomato <span className="text-tomato-600">Live</span>
            </p>
            <p className="flex items-center gap-1 text-[11px] font-medium text-slate-500">
              <MapPin className="h-3 w-3 text-tomato-600" />
              Mumbai • Live Tracking
            </p>
          </div>
        </button>

        <div className="relative flex-1 max-w-md">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="search"
            value={search}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="Search restaurants (e.g. Spice Hub)..."
            className="w-full rounded-xl border border-slate-200 bg-slate-50 py-2 pl-9 pr-3 text-sm outline-none transition focus:border-tomato-500 focus:bg-white focus:ring-2 focus:ring-tomato-100"
          />
        </div>

        <div className="ml-auto flex items-center gap-2">
          {user?.role === 'customer' && (
            <button
              type="button"
              onClick={onOpenOrders}
              className="hidden items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 sm:inline-flex"
            >
              <Package className="h-3.5 w-3.5" />
              Orders
            </button>
          )}

          {activeOrderId && user?.role === 'customer' && (
            <button
              type="button"
              onClick={onOpenTracking}
              className="hidden items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-700 transition hover:bg-emerald-100 md:inline-flex"
            >
              <span className="h-2 w-2 animate-pulse rounded-full bg-emerald-500" />
              Track Order
            </button>
          )}

          <button
            type="button"
            onClick={onOpenCart}
            className="inline-flex items-center gap-2 rounded-xl bg-tomato-600 px-3.5 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-tomato-700"
          >
            <ShoppingBag className="h-4 w-4" />
            <span>{totalCount}</span>
            {totalPrice > 0 && (
              <span className="hidden border-l border-white/30 pl-2 sm:inline">
                ₹{totalPrice.toFixed(0)}
              </span>
            )}
          </button>

          {user ? (
            <div className="flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-2.5 py-1.5">
              <User className="h-4 w-4 text-slate-500" />
              <span className="hidden text-xs font-semibold capitalize text-slate-700 sm:inline">
                {user.role}
              </span>
              <button
                type="button"
                onClick={logout}
                title="Sign out"
                className="ml-1 rounded-lg p-1 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
              >
                <LogOut className="h-3.5 w-3.5" />
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={onOpenAuth}
              className="rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-sm font-semibold text-slate-700 transition hover:bg-slate-50"
            >
              Sign in
            </button>
          )}
        </div>
      </div>
    </header>
  );
}
