import { ArrowRight, Clock, UtensilsCrossed } from 'lucide-react';
import type { Restaurant } from '../types';

interface RestaurantListProps {
  restaurants: Restaurant[];
  loading: boolean;
  error: string | null;
  onSelect: (restaurant: Restaurant) => void;
}

const ACCENT_GRADIENTS = [
  'from-rose-500 to-orange-400',
  'from-amber-500 to-red-500',
  'from-emerald-500 to-teal-600',
  'from-indigo-500 to-purple-500',
];

export function RestaurantList({ restaurants, loading, error, onSelect }: RestaurantListProps) {
  if (loading) {
    return (
      <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
        {[1, 2, 3].map((n) => (
          <div key={n} className="h-64 animate-pulse rounded-2xl border border-slate-200 bg-white" />
        ))}
      </div>
    );
  }

  if (error) {
    return (
      <div className="rounded-2xl border border-red-200 bg-red-50 p-6 text-center text-sm text-red-700">
        {error}
      </div>
    );
  }

  if (restaurants.length === 0) {
    return (
      <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-12 text-center">
        <UtensilsCrossed className="mx-auto h-10 w-10 text-slate-300" />
        <h3 className="mt-3 text-base font-bold text-slate-800">No restaurants found</h3>
        <p className="mt-1 text-sm text-slate-500">
          Run{' '}
          <code className="rounded bg-slate-100 px-1.5 py-0.5 text-xs">
            cd backend && npm run migrate && npm run seed
          </code>{' '}
          to load 4 restaurants with menus and food photos.
        </p>
      </div>
    );
  }

  return (
    <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
      {restaurants.map((r, idx) => {
        const grad = ACCENT_GRADIENTS[idx % ACCENT_GRADIENTS.length];
        return (
          <button
            key={r.id}
            type="button"
            onClick={() => onSelect(r)}
            className="group overflow-hidden rounded-2xl border border-slate-200/80 bg-white text-left shadow-sm transition hover:-translate-y-0.5 hover:shadow-lg"
          >
            <div className={`relative h-44 overflow-hidden bg-gradient-to-br ${grad}`}>
              {r.image_url && (
                <img
                  src={r.image_url}
                  alt={r.name}
                  loading="lazy"
                  className="h-full w-full object-cover transition duration-300 group-hover:scale-105"
                />
              )}
              <div className="absolute inset-0 bg-gradient-to-t from-slate-900/70 via-slate-900/10 to-transparent" />
              <div className="absolute bottom-3 left-3 right-3 flex items-center justify-between">
                <span className="rounded-lg bg-white/95 px-2.5 py-1 text-xs font-bold text-slate-800 shadow-sm">
                  {r.menu_count} {r.menu_count === 1 ? 'dish' : 'dishes'}
                </span>
                <span className="inline-flex items-center gap-1 rounded-lg bg-slate-900/70 px-2 py-1 text-xs font-semibold text-white backdrop-blur">
                  <Clock className="h-3 w-3" /> 20–30 min
                </span>
              </div>
            </div>

            <div className="p-4">
              <div className="flex items-start justify-between gap-2">
                <h3 className="text-lg font-bold text-slate-900 group-hover:text-tomato-600">
                  {r.name}
                </h3>
                <ArrowRight className="mt-1 h-4 w-4 shrink-0 text-slate-300 transition group-hover:translate-x-0.5 group-hover:text-tomato-600" />
              </div>
              <p className="mt-1 text-xs font-medium text-slate-500">
                {r.cuisine || 'Multi-cuisine • Freshly prepared'}
              </p>
            </div>
          </button>
        );
      })}
    </div>
  );
}
