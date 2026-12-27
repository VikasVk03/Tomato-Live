import React, { createContext, useContext, useMemo, useState } from 'react';
import type { CartItem, MenuItem, Restaurant } from '../types';

interface CartContextValue {
  restaurant: Restaurant | null;
  items: CartItem[];
  totalCount: number;
  totalPrice: number;
  addItem: (restaurant: Restaurant, menuItem: MenuItem) => void;
  updateQty: (menuItemId: string, delta: number) => void;
  clearCart: () => void;
}

const CartContext = createContext<CartContextValue | null>(null);

export function CartProvider({ children }: { children: React.ReactNode }) {
  const [restaurant, setRestaurant] = useState<Restaurant | null>(null);
  const [items, setItems] = useState<CartItem[]>([]);

  const value = useMemo<CartContextValue>(() => {
    const totalCount = items.reduce((sum, i) => sum + i.quantity, 0);
    const totalPrice = items.reduce((sum, i) => sum + i.menuItem.price * i.quantity, 0);

    return {
      restaurant,
      items,
      totalCount,
      totalPrice,
      addItem(nextRest, menuItem) {
        if (restaurant && restaurant.id !== nextRest.id) {
          // Single-restaurant cart rule (like Swiggy/Zomato)
          setRestaurant(nextRest);
          setItems([{ menuItem, quantity: 1 }]);
          return;
        }
        setRestaurant(nextRest);
        setItems((prev) => {
          const existing = prev.find((p) => p.menuItem.id === menuItem.id);
          if (existing) {
            return prev.map((p) =>
              p.menuItem.id === menuItem.id ? { ...p, quantity: p.quantity + 1 } : p
            );
          }
          return [...prev, { menuItem, quantity: 1 }];
        });
      },
      updateQty(menuItemId, delta) {
        setItems((prev) => {
          const next = prev
            .map((p) =>
              p.menuItem.id === menuItemId ? { ...p, quantity: p.quantity + delta } : p
            )
            .filter((p) => p.quantity > 0);
          if (next.length === 0) setRestaurant(null);
          return next;
        });
      },
      clearCart() {
        setRestaurant(null);
        setItems([]);
      },
    };
  }, [restaurant, items]);

  return <CartContext.Provider value={value}>{children}</CartContext.Provider>;
}

export function useCart(): CartContextValue {
  const ctx = useContext(CartContext);
  if (!ctx) throw new Error('useCart must be used inside CartProvider');
  return ctx;
}
