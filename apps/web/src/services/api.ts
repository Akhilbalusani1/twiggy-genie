import type { CartView, ChatEvent, ChatMessageView, DishView, OrderView, PreviewView, ProfileInput, RestaurantHit, RestaurantView, UserView } from '@twiggy/shared';

const BASE = (import.meta.env.VITE_API_BASE_URL as string | undefined)?.replace(/\/+$/, '') ?? '';

export class ApiError extends Error {
  constructor(readonly code: string, message: string, readonly status: number, readonly details: Record<string, unknown> = {}) { super(message); }
}

async function send(method: string, path: string, body?: unknown, signal?: AbortSignal): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(`${BASE}/api${path}`, {
      method, signal, credentials: 'include',
      ...(body !== undefined && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
    });
  } catch (err) {
    if (signal?.aborted) throw err;
    throw new ApiError('NETWORK', navigator.onLine ? 'We could not reach Twiggy. Please try again.' : 'You are offline. Check your connection and try again.', 0);
  }
  if (!res.ok) {
    const data = (await res.json().catch(() => null)) as { error?: { code: string; message: string; details?: Record<string, unknown> } } | null;
    throw new ApiError(data?.error?.code ?? 'INTERNAL', data?.error?.message ?? 'Something went wrong. Please try again.', res.status, data?.error?.details);
  }
  return res;
}
const json = async <T>(method: string, path: string, body?: unknown, signal?: AbortSignal) => (await send(method, path, body, signal)).json() as Promise<T>;

export interface SearchParams { query?: string; cuisine?: string; min_rating?: string; max_price?: string; max_eta_minutes?: string; veg_only?: string; open_only?: string; sort_by?: string; limit?: string }
export interface SearchResult { city: string; total_restaurants: number; restaurants: RestaurantHit[]; hidden_for_your_safety: { reason: string; dishes: number }[]; warnings: string[] }
export interface MenuResult { restaurant: RestaurantView; dishes: DishView[]; warnings: string[] }

export const api = {
  me: () => json<{ user: UserView }>('GET', '/auth/me'),
  signup: (email: string, password: string, profile: ProfileInput) => json<{ user: UserView }>('POST', '/auth/signup', { email, password, profile }),
  login: (email: string, password: string) => json<{ user: UserView }>('POST', '/auth/login', { email, password }),
  logout: () => send('POST', '/auth/logout'),
  saveProfile: (p: ProfileInput) => json<{ user: UserView }>('PUT', '/auth/profile', p),
  mcpToken: () => json<{ token: string; url: string; expires_in_days: number }>('POST', '/auth/mcp-token'),
  cuisines: () => json<{ cuisines: string[] }>('GET', '/commerce/cuisines'),
  search: (p: SearchParams, signal?: AbortSignal) => json<SearchResult>('GET', `/commerce/restaurants?${new URLSearchParams(Object.entries(p).filter(([, v]) => v) as [string, string][])}`, undefined, signal),
  menu: (id: string, signal?: AbortSignal) => json<MenuResult>('GET', `/commerce/restaurants/${encodeURIComponent(id)}/menu`, undefined, signal),
  cart: () => json<CartView>('GET', '/commerce/cart'),
  setCartItem: (dish_id: string, quantity: number, opts: { mode: 'add' | 'set'; replace_cart?: boolean }) => json<CartView>('POST', '/commerce/cart/items', { dish_id, quantity, ...opts }),
  preview: () => json<PreviewView>('POST', '/commerce/orders/preview'),
  place: (confirmation_id: string) => json<OrderView>('POST', '/commerce/orders', { confirmation_id }),
  orders: () => json<{ orders: OrderView[] }>('GET', '/commerce/orders'),
  cancel: (id: string) => json<OrderView>('POST', `/commerce/orders/${encodeURIComponent(id)}/cancel`),
  chatHistory: () => json<{ messages: ChatMessageView[] }>('GET', '/chat/history'),
  clearChat: () => send('DELETE', '/chat/history'),

  /** Reads the Genie's reply as it is written. */
  async chat(message: string, onEvent: (e: ChatEvent) => void, signal: AbortSignal) {
    const res = await send('POST', '/chat', { message }, signal);
    const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader();
    let buffer = '', ended = false;
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += value;
      const parts = buffer.split('\n\n');
      buffer = parts.pop()!;
      for (const part of parts) {
        if (!part.startsWith('data: ')) continue;
        const event = JSON.parse(part.slice(6)) as ChatEvent;
        if (event.type === 'done' || event.type === 'error') ended = true;
        onEvent(event);
      }
    }
    if (!ended) throw new ApiError('NETWORK', 'The reply was cut off. Your cart is safe. Please try again.', 0);
  },
};
export const errorText = (e: unknown) => (e instanceof ApiError ? e.message : 'Something went wrong. Please try again.');
