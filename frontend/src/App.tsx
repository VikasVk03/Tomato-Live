import { useEffect, useState } from 'react';
import { AuthModal } from './components/AuthModal';
import { CartDrawer } from './components/CartDrawer';
import { CustomerOrdersView } from './components/CustomerOrdersView';
import { MenuView } from './components/MenuView';
import { Navbar } from './components/Navbar';
import { RestaurantDashboard } from './components/RestaurantDashboard';
import { RestaurantList } from './components/RestaurantList';
import { RiderDashboard } from './components/RiderDashboard';
import { TrackingView } from './components/TrackingView';
import { AuthProvider, useAuth } from './context/AuthContext';
import { CartProvider } from './context/CartContext';
import { ApiError, api } from './lib/api';
import type { MenuItem, OrderDTO, Restaurant } from './types';

function TomatoApp() {
  const { user, token } = useAuth();
  const [view, setView] = useState<'browse' | 'menu' | 'track' | 'orders'>('browse');
  const [search, setSearch] = useState('');
  const [restaurants, setRestaurants] = useState<Restaurant[]>([]);
  const [loadingRest, setLoadingRest] = useState(true);
  const [restError, setRestError] = useState<string | null>(null);

  const [selectedRest, setSelectedRest] = useState<Restaurant | null>(null);
  const [menuItems, setMenuItems] = useState<MenuItem[]>([]);
  const [loadingMenu, setLoadingMenu] = useState(false);

  const [cartOpen, setCartOpen] = useState(false);
  const [authOpen, setAuthOpen] = useState(false);

  const [activeOrder, setActiveOrder] = useState<OrderDTO | null>(null);

  // Restore latest active order after page refresh
  useEffect(() => {
    if (!token || user?.role !== 'customer') return;
    let active = true;
    api
      .listOrders(token)
      .then((res) => {
        if (!active) return;
        const latestLive = res.orders.find(
          (o) => o.status !== 'DELIVERED' && o.status !== 'CANCELLED'
        );
        if (latestLive) setActiveOrder(latestLive);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [token, user?.role]);

  useEffect(() => {
    let active = true;
    const timer = setTimeout(() => {
      setLoadingRest(true);
      api
        .listRestaurants(search)
        .then((res) => {
          if (!active) return;
          // Hide empty eval test restaurants when showing storefront
          setRestaurants(
            res.restaurants.filter((r) => r.menu_count > 0 || !r.name.startsWith('Eval Restaurant'))
          );
          setRestError(null);
        })
        .catch((err) => {
          if (!active) return;
          setRestError(
            err instanceof ApiError
              ? err.message
              : 'Could not reach Tomato Live API on localhost:3000.'
          );
        })
        .finally(() => {
          if (active) setLoadingRest(false);
        });
    }, 150);

    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [search]);

  const openRestaurant = (restaurant: Restaurant) => {
    setSelectedRest(restaurant);
    setView('menu');
    setLoadingMenu(true);
    api
      .getRestaurantMenu(restaurant.id)
      .then((res) => setMenuItems(res.items))
      .catch(() => setMenuItems([]))
      .finally(() => setLoadingMenu(false));
  };

  return (
    <div className="min-h-screen bg-slate-50">
      <Navbar
        search={search}
        onSearchChange={(v) => {
          setSearch(v);
          if (view !== 'browse') setView('browse');
        }}
        onOpenCart={() => setCartOpen(true)}
        onOpenAuth={() => setAuthOpen(true)}
        onGoHome={() => setView('browse')}
        activeOrderId={activeOrder?.id ?? null}
        onOpenTracking={() => activeOrder && setView('track')}
        onOpenOrders={() => setView('orders')}
      />

      <main className="mx-auto max-w-6xl px-4 py-8">
        {user?.role === 'restaurant' ? (
          <RestaurantDashboard />
        ) : user?.role === 'rider' ? (
          <RiderDashboard />
        ) : view === 'browse' ? (
          <div className="space-y-6">
            <div className="rounded-3xl bg-gradient-to-r from-tomato-600 via-rose-600 to-orange-500 p-7 text-white shadow-lg">
              <p className="text-xs font-bold uppercase tracking-widest text-white/80">
                Real-Time Dispatch • OpenFreeMap
              </p>
              <h1 className="mt-1.5 text-3xl font-extrabold tracking-tight sm:text-4xl">
                Craving something delicious?
              </h1>
              <p className="mt-2 max-w-xl text-sm text-white/90">
                Browse menus, place idempotent orders with server-verified pricing, and watch your
                rider move live with ETA updates.
              </p>
            </div>

            <div className="flex items-center justify-between">
              <h2 className="text-xl font-extrabold text-slate-900">
                {search ? `Results for "${search}"` : 'Restaurants near you'}
              </h2>
              <span className="text-xs font-semibold text-slate-500">
                {restaurants.length} available
              </span>
            </div>

            <RestaurantList
              restaurants={restaurants}
              loading={loadingRest}
              error={restError}
              onSelect={openRestaurant}
            />
          </div>
        ) : view === 'menu' && selectedRest ? (
          <MenuView
            restaurant={selectedRest}
            items={menuItems}
            loading={loadingMenu}
            onBack={() => setView('browse')}
          />
        ) : view === 'orders' ? (
          <CustomerOrdersView
            onBack={() => setView('browse')}
            onTrackOrder={(order) => {
              setActiveOrder(order);
              setView('track');
            }}
          />
        ) : view === 'track' && activeOrder ? (
          <TrackingView
            orderId={activeOrder.id}
            initialOrder={activeOrder}
            onBack={() => setView('browse')}
          />
        ) : null}
      </main>

      <CartDrawer
        open={cartOpen}
        onClose={() => setCartOpen(false)}
        onRequireAuth={() => setAuthOpen(true)}
        onOrderCreated={(order) => {
          setActiveOrder(order);
          setView('track');
        }}
      />

      <AuthModal open={authOpen} onClose={() => setAuthOpen(false)} />
    </div>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <CartProvider>
        <TomatoApp />
      </CartProvider>
    </AuthProvider>
  );
}
