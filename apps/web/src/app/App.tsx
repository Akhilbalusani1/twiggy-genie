import { MessageCircle, ReceiptText, ShoppingBag, Store, UserRound, WifiOff, X } from 'lucide-react';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { ErrorNote, Link, Loading, Logo, rupees } from '../components/ui';
import { Landing } from '../features/auth/Landing';
import { CartPanel } from '../features/cart/CartPanel';
import { ChatPage } from '../features/chat/ChatPage';
import { DiscoveryPage } from '../features/discovery/DiscoveryPage';
import { OrdersPage } from '../features/orders/OrdersPage';
import { ProfilePage } from '../features/profile/ProfilePage';
import { RestaurantPage } from '../features/restaurant/RestaurantPage';
import { CartProvider, useCart } from '../hooks/cart';
import { SessionProvider, useSession } from '../hooks/session';
import { usePath } from './router';

const NAV = [['/', 'Genie', MessageCircle], ['/restaurants', 'Restaurants', Store], ['/orders', 'Orders', ReceiptText], ['/profile', 'Profile', UserRound]] as const;
const online = () => navigator.onLine;
const onNetwork = (l: () => void) => { addEventListener('online', l); addEventListener('offline', l); return () => { removeEventListener('online', l); removeEventListener('offline', l); }; };

export const App = () => <SessionProvider><Gate /></SessionProvider>;

function Gate() {
  const s = useSession();
  if (s.status === 'loading') return <div className="grid min-h-dvh place-items-center"><Loading label="Opening Twiggy Genie" /></div>;
  if (s.status === 'error') return <div className="mx-auto grid min-h-dvh max-w-lg place-items-center p-5"><ErrorNote onRetry={s.retry}>{s.error}</ErrorNote></div>;
  return s.user ? <CartProvider key={s.user.id}><Shell /></CartProvider> : <Landing />;
}

function Page({ path }: { path: string }) {
  const place = /^\/restaurants\/([\w-]+)$/.exec(path);
  if (place) return <RestaurantPage key={place[1]} id={place[1]!} />;
  if (path === '/restaurants') return <DiscoveryPage />;
  if (path === '/orders') return <OrdersPage />;
  if (path === '/profile') return <ProfilePage />;
  return null;
}

function Shell() {
  const path = usePath();
  const { cart, swap } = useCart();
  const connected = useSyncExternalStore(onNetwork, online);
  const [cartOpen, setCartOpen] = useState(false);
  const known = path === '/restaurants' || path.startsWith('/restaurants/') || path === '/orders' || path === '/profile';
  useEffect(() => { document.title = `${NAV.find(([to]) => (to === '/' ? !known : path.startsWith(to)))?.[1] ?? 'Genie'} | Twiggy Genie`; }, [path, known]);
  const count = cart?.items.reduce((n, i) => n + i.quantity, 0) ?? 0;
  const showCart = cartOpen || swap !== null;
  const links = (mobile: boolean) => NAV.map(([to, label, Icon]) => {
    const on = to === '/' ? !known : path.startsWith(to);
    return <Link key={to} to={to} onClick={() => setCartOpen(false)} aria-current={on ? 'page' : undefined} className={mobile ? `flex flex-1 flex-col items-center gap-0.5 py-2 text-xs font-medium ${on ? 'text-leaf' : 'text-soft'}` : `flex min-h-11 items-center gap-2 rounded-xl px-3.5 font-medium ${on ? 'bg-mint text-leaf' : 'text-soft hover:text-ink'}`}><Icon className={mobile ? 'size-5.5' : 'size-4.5'} aria-hidden />{label}</Link>;
  });
  return (
    <div className="min-h-dvh">
      <header className="sticky top-0 z-20 border-b border-line bg-card">
        <div className="mx-auto flex h-16 max-w-[88rem] items-center justify-between gap-4 px-4 lg:px-8"><Link to="/" aria-label="Twiggy Genie home"><Logo /></Link>
          <nav aria-label="Main" className="hidden gap-1 lg:flex">{links(false)}</nav>
          <button className="btn-quiet lg:hidden" onClick={() => setCartOpen(true)} aria-label={`Cart, ${count} items`}><ShoppingBag className="size-5" aria-hidden /> {count > 0 ? rupees(cart!.total) : 'Cart'}</button></div>
      </header>
      {!connected && <p role="alert" className="flex items-center justify-center gap-2 bg-chilli px-4 py-2 text-white"><WifiOff className="size-4" aria-hidden /> You are offline. We'll carry on when you're back.</p>}
      <div className="mx-auto grid max-w-[88rem] gap-8 px-4 pt-6 pb-24 lg:grid-cols-[minmax(0,1fr)_23rem] lg:px-8 lg:pb-6">
        {/* The chat stays mounted so an answer keeps streaming while the person looks at a menu. */}
        <main className="min-w-0"><div hidden={known}><ChatPage /></div>{known && <Page path={path} />}</main>
        <aside className={showCart ? 'fixed inset-0 z-40 overflow-y-auto bg-ink/55 p-4 lg:static lg:z-auto lg:bg-transparent lg:p-0' : 'hidden lg:block'} onClick={(e) => { if (e.target === e.currentTarget) setCartOpen(false); }}>
          <div className="mx-auto max-w-md lg:sticky lg:top-22">
            <button className="btn mb-2 ml-auto flex bg-card lg:hidden" onClick={() => setCartOpen(false)}><X className="size-4" aria-hidden /> Close</button>
            <CartPanel />
          </div>
        </aside>
      </div>
      <nav aria-label="Main" className="fixed inset-x-0 bottom-0 z-30 flex border-t border-line bg-card pb-[env(safe-area-inset-bottom)] lg:hidden">{links(true)}</nav>
    </div>
  );
}
