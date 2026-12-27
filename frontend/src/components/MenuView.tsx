import { ArrowLeft, Minus, Plus, Utensils } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useCart } from '../context/CartContext';
import type { MenuItem, Restaurant } from '../types';

interface MenuViewProps {
  restaurant: Restaurant;
  items: MenuItem[];
  loading: boolean;
  onBack: () => void;
}

export function MenuView({ restaurant, items, loading, onBack }: MenuViewProps) {
  const { items: cartItems, addItem, updateQty } = useCart();
  const [vegOnly, setVegOnly] = useState(false);
  const [activeCategory, setActiveCategory] = useState('All');

  const categories = useMemo(() => {
    const set = new Set<string>(['All']);
    for (const item of items) set.add(item.category);
    return Array.from(set);
  }, [items]);

  const filtered = useMemo(() => {
    return items.filter((item) => {
      if (vegOnly && !item.is_veg) return false;
      if (activeCategory !== 'All' && item.category !== activeCategory) return false;
      return true;
    });
  }, [items, vegOnly, activeCategory]);

  const getQty = (itemId: string) =>
    cartItems.find((ci) => ci.menuItem.id === itemId)?.quantity ?? 0;

  return (
    <div className="space-y-6">
      <button
        type="button"
        onClick={onBack}
        className="inline-flex items-center gap-1.5 text-sm font-semibold text-slate-600 transition hover:text-tomato-600"
      >
        <ArrowLeft className="h-4 w-4" />
        Back to restaurants
      </button>

      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        {restaurant.image_url && (
          <div className="relative h-44 w-full overflow-hidden bg-slate-200">
            <img
              src={restaurant.image_url}
              alt={restaurant.name}
              className="h-full w-full object-cover"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-slate-900/70 via-slate-900/15 to-transparent" />
            <div className="absolute bottom-4 left-6 right-6 text-white">
              <h1 className="text-2xl font-extrabold sm:text-3xl">{restaurant.name}</h1>
              {restaurant.cuisine && (
                <p className="mt-1 text-xs font-medium text-white/90">{restaurant.cuisine}</p>
              )}
            </div>
          </div>
        )}
        <div className="flex flex-wrap items-center justify-between gap-4 p-5">
          {!restaurant.image_url ? (
            <div>
              <h1 className="text-2xl font-extrabold text-slate-900">{restaurant.name}</h1>
              <p className="mt-1 text-sm text-slate-500">
                {restaurant.cuisine || 'Prices are verified directly by the server on checkout'}
              </p>
            </div>
          ) : (
            <p className="text-xs font-medium text-slate-500">
              Server-verified pricing on checkout • Live rider dispatch in 20–30 min
            </p>
          )}

          <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs font-semibold text-slate-700">
            <input
              type="checkbox"
              checked={vegOnly}
              onChange={(e) => setVegOnly(e.target.checked)}
              className="h-4 w-4 accent-emerald-600"
            />
            Veg only
          </label>
        </div>
      </div>

      <div className="flex flex-wrap gap-2">
        {categories.map((cat) => (
          <button
            key={cat}
            type="button"
            onClick={() => setActiveCategory(cat)}
            className={`rounded-full px-4 py-1.5 text-xs font-semibold transition ${
              activeCategory === cat
                ? 'bg-slate-900 text-white'
                : 'border border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
            }`}
          >
            {cat}
          </button>
        ))}
      </div>

      {loading ? (
        <div className="space-y-3">
          {[1, 2, 3].map((n) => (
            <div key={n} className="h-28 animate-pulse rounded-2xl border border-slate-200 bg-white" />
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center">
          <Utensils className="mx-auto h-8 w-8 text-slate-300" />
          <p className="mt-2 text-sm font-medium text-slate-600">No dishes match your filters.</p>
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {filtered.map((item) => {
            const qty = getQty(item.id);
            return (
              <div
                key={item.id}
                className="flex items-start justify-between gap-4 rounded-2xl border border-slate-200/80 bg-white p-4 shadow-sm transition hover:border-slate-300"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span
                      className={`inline-flex h-4 w-4 shrink-0 items-center justify-center rounded border ${
                        item.is_veg ? 'border-emerald-600' : 'border-red-600'
                      }`}
                      title={item.is_veg ? 'Vegetarian' : 'Non-vegetarian'}
                    >
                      <span
                        className={`h-2 w-2 rounded-full ${
                          item.is_veg ? 'bg-emerald-600' : 'bg-red-600'
                        }`}
                      />
                    </span>
                    <h3 className="truncate text-base font-bold text-slate-900">{item.name}</h3>
                  </div>
                  <p className="mt-1 text-sm font-semibold text-slate-800">₹{item.price}</p>
                  {item.description && (
                    <p className="mt-1.5 text-xs leading-relaxed text-slate-500">
                      {item.description}
                    </p>
                  )}
                  <span className="mt-2 inline-block rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600">
                    {item.category}
                  </span>
                </div>

                <div className="flex shrink-0 flex-col items-center gap-2">
                  <div className="h-24 w-24 overflow-hidden rounded-xl bg-slate-100">
                    {item.image_url ? (
                      <img
                        src={item.image_url}
                        alt={item.name}
                        loading="lazy"
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center text-slate-300">
                        <Utensils className="h-7 w-7" />
                      </div>
                    )}
                  </div>

                  {qty === 0 ? (
                    <button
                      type="button"
                      onClick={() => addItem(restaurant, item)}
                      className="inline-flex w-24 items-center justify-center gap-1 rounded-xl border border-tomato-200 bg-tomato-50 py-1.5 text-xs font-bold text-tomato-600 transition hover:bg-tomato-600 hover:text-white"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Add
                    </button>
                  ) : (
                    <div className="inline-flex w-24 items-center justify-between rounded-xl bg-tomato-600 px-2 py-1 text-white shadow-sm">
                      <button
                        type="button"
                        onClick={() => updateQty(item.id, -1)}
                        className="rounded-lg p-1 transition hover:bg-white/20"
                      >
                        <Minus className="h-3.5 w-3.5" />
                      </button>
                      <span className="text-xs font-bold">{qty}</span>
                      <button
                        type="button"
                        onClick={() => updateQty(item.id, 1)}
                        className="rounded-lg p-1 transition hover:bg-white/20"
                      >
                        <Plus className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
