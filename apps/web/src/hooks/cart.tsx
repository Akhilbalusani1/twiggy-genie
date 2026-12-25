import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { CartView, OrderView, PreviewView } from '@twiggy/shared';
import { ApiError, api, errorText } from '../services/api';

export interface OpenPreview extends PreviewView { /** True once the server has refused the first yes and asked again. */ second: boolean }
interface Swap { dish_id: string; quantity: number; message: string }
interface CartState {
  cart: CartView | null; preview: OpenPreview | null; placed: OrderView | null; error: string; busy: string | null; swap: Swap | null;
  change(dishId: string, quantity: number, mode: 'add' | 'set', replace?: boolean): Promise<void>;
  startPreview(): Promise<void>; place(): Promise<void>; dismissPreview(): void; dismissSwap(): void; dismissPlaced(): void; reload(): void;
  /** The Genie changed things on the server; show what it returned. */
  fromGenie: { cart(c: CartView): void; preview(p: PreviewView): void; renewed(confirmationId: string, expiresAt: string): void; order(o: OrderView): void; finished(): void };
}
const Ctx = createContext<CartState | null>(null);
export const useCart = () => useContext(Ctx)!;

/** Every value here is something the server returned. Nothing is assumed ahead of its answer. */
export function CartProvider({ children }: { children: ReactNode }) {
  const [cart, setCart] = useState<CartView | null>(null);
  const [preview, setPreview] = useState<OpenPreview | null>(null);
  const [placed, setPlaced] = useState<OrderView | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [swap, setSwap] = useState<Swap | null>(null);
  const working = useRef(false);

  const reload = useCallback(() => { setError(''); api.cart().then(setCart, (e) => setError(errorText(e))); }, []);
  useEffect(() => { api.cart().then(setCart, (e) => setError(errorText(e))); }, []);

  const run = useCallback(async (label: string, work: () => Promise<void>) => {
    if (working.current) return;
    working.current = true; setBusy(label); setError('');
    try { await work(); } catch (e) { setError(errorText(e)); } finally { working.current = false; setBusy(null); }
  }, []);

  const change = useCallback((dish_id: string, quantity: number, mode: 'add' | 'set', replace_cart = false) => run(dish_id, async () => {
    try {
      setCart(await api.setCartItem(dish_id, quantity, { mode, replace_cart }));
      setPreview(null); setPlaced(null); setSwap(null);
    } catch (e) {
      if (e instanceof ApiError && e.code === 'DIFFERENT_RESTAURANT') setSwap({ dish_id, quantity, message: e.message.split('. ')[0]! }); else throw e;
    }
  }), [run]);

  const startPreview = useCallback(() => run('preview', async () => { setPreview({ ...(await api.preview()), second: false }); }), [run]);

  const place = useCallback(() => run('place', async () => {
    if (!preview) return;
    try {
      setPlaced(await api.place(preview.confirmation_id));
      setPreview(null);
      setCart(await api.cart());
    } catch (e) {
      if (e instanceof ApiError && e.code === 'HIGH_VALUE_CONFIRMATION_REQUIRED') {
        setPreview({ ...preview, confirmation_id: String(e.details.confirmation_id), expires_at: String(e.details.expires_at), second: true });
        return;
      }
      if (e instanceof ApiError && e.code.startsWith('CONFIRMATION_')) setPreview(null);
      throw e;
    }
  }), [run, preview]);

  const fromGenie = useMemo<CartState['fromGenie']>(() => ({
    cart: (c) => { setCart(c); setPlaced(null); },
    preview: (p) => { setPreview({ ...p, second: false }); setPlaced(null); },
    renewed: (confirmation_id, expires_at) => setPreview((p) => p && { ...p, confirmation_id, expires_at, second: true }),
    order: (o) => { if (o.status === 'PLACED') setPlaced(o); },
    finished: () => { api.cart().then((c) => { setCart(c); if (!c.items.length) setPreview(null); }, () => undefined); },
  }), []);

  const value = useMemo<CartState>(() => ({
    cart, preview, placed, error, busy, swap, change, startPreview, place, reload, fromGenie,
    dismissPreview: () => setPreview(null), dismissSwap: () => setSwap(null), dismissPlaced: () => setPlaced(null),
  }), [cart, preview, placed, error, busy, swap, change, startPreview, place, reload, fromGenie]);
  return <Ctx value={value}>{children}</Ctx>;
}
