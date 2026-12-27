import {
  LngLatBounds,
  Map as MapLibreMap,
  Marker,
  NavigationControl,
  Popup,
} from 'maplibre-gl';
import { useEffect, useRef } from 'react';

interface Coord {
  lat: number;
  lng: number;
}

interface LiveMapProps {
  restaurant?: Coord;
  customer?: Coord;
  rider?: Coord | null;
}

const DEFAULT_CENTER: [number, number] = [72.9781, 19.2183];

export function LiveMap({ restaurant, customer, rider }: LiveMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const riderMarkerRef = useRef<Marker | null>(null);
  const restMarkerRef = useRef<Marker | null>(null);
  const custMarkerRef = useRef<Marker | null>(null);
  const riderPosRef = useRef<Coord | null>(null);
  const rafRef = useRef<number | null>(null);

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const initialCenter: [number, number] = restaurant
      ? [restaurant.lng, restaurant.lat]
      : customer
        ? [customer.lng, customer.lat]
        : DEFAULT_CENTER;

    const map = new MapLibreMap({
      container: containerRef.current,
      style: 'https://tiles.openfreemap.org/styles/liberty',
      center: initialCenter,
      zoom: 13,
      attributionControl: { compact: true },
    });

    map.addControl(new NavigationControl({ showCompass: false }), 'top-right');
    mapRef.current = map;

    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      map.remove();
      mapRef.current = null;
      riderMarkerRef.current = null;
      restMarkerRef.current = null;
      custMarkerRef.current = null;
    };
  }, []);

  // Restaurant & Customer pins + auto-fit bounds
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const bounds = new LngLatBounds();
    let hasPoint = false;

    if (restaurant) {
      if (!restMarkerRef.current) {
        const el = document.createElement('div');
        el.className = 'pin-marker';
        el.style.background = '#0f172a';
        el.textContent = '🍽';
        restMarkerRef.current = new Marker({ element: el })
          .setLngLat([restaurant.lng, restaurant.lat])
          .setPopup(new Popup({ offset: 18 }).setText('Restaurant'))
          .addTo(map);
      } else {
        restMarkerRef.current.setLngLat([restaurant.lng, restaurant.lat]);
      }
      bounds.extend([restaurant.lng, restaurant.lat]);
      hasPoint = true;
    }

    if (customer) {
      if (!custMarkerRef.current) {
        const el = document.createElement('div');
        el.className = 'pin-marker';
        el.style.background = '#10b981';
        el.textContent = '🏠';
        custMarkerRef.current = new Marker({ element: el })
          .setLngLat([customer.lng, customer.lat])
          .setPopup(new Popup({ offset: 18 }).setText('Delivery location'))
          .addTo(map);
      } else {
        custMarkerRef.current.setLngLat([customer.lng, customer.lat]);
      }
      bounds.extend([customer.lng, customer.lat]);
      hasPoint = true;
    }

    if (rider) {
      bounds.extend([rider.lng, rider.lat]);
      hasPoint = true;
    }

    if (hasPoint) {
      map.fitBounds(bounds, { padding: 64, maxZoom: 15, duration: 600 });
    }
  }, [restaurant?.lat, restaurant?.lng, customer?.lat, customer?.lng]);

  // Smooth rider marker interpolation (lerp via requestAnimationFrame)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !rider) return;

    if (!riderMarkerRef.current) {
      const el = document.createElement('div');
      el.className = 'rider-marker';
      el.textContent = '🛵';
      riderMarkerRef.current = new Marker({ element: el })
        .setLngLat([rider.lng, rider.lat])
        .addTo(map);
      riderPosRef.current = rider;
      return;
    }

    const from = riderPosRef.current ?? rider;
    const to = rider;
    const startTime = performance.now();
    const durationMs = 1500;

    if (rafRef.current) cancelAnimationFrame(rafRef.current);

    const step = (now: number) => {
      const t = Math.min((now - startTime) / durationMs, 1);
      const lat = from.lat + (to.lat - from.lat) * t;
      const lng = from.lng + (to.lng - from.lng) * t;
      riderMarkerRef.current?.setLngLat([lng, lat]);
      riderPosRef.current = { lat, lng };
      if (t < 1) {
        rafRef.current = requestAnimationFrame(step);
      }
    };

    rafRef.current = requestAnimationFrame(step);
  }, [rider?.lat, rider?.lng]);

  return (
    <div
      ref={containerRef}
      className="h-[360px] w-full overflow-hidden rounded-2xl border border-slate-200 bg-slate-100 shadow-inner"
    />
  );
}
