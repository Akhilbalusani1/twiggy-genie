import { useEffect, useState } from 'react';
import type { OrderStatus, OrderView } from '@twiggy/shared';
import { Empty, ErrorNote, Link, Loading, rupees } from '../../components/ui';
import { useLoad } from '../../hooks/useLoad';
import { api, errorText } from '../../services/api';

const STEPS: [OrderStatus, string][] = [['PLACED', 'Placed'], ['ACCEPTED', 'Accepted'], ['PREPARING', 'Preparing'], ['OUT_FOR_DELIVERY', 'On the way'], ['DELIVERED', 'Delivered']];
const time = (iso: string) => new Date(iso).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' });

export function OrdersPage() {
  const { data, error, reload, setData } = useLoad(api.orders, 'orders');
  const active = data?.orders.some((o) => o.status !== 'DELIVERED' && o.status !== 'CANCELLED') ?? false;
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => { if (!document.hidden) reload(); }, 10_000);
    return () => clearInterval(t);
  }, [active, reload]);
  return (
    <div className="space-y-5">
      <div><h1 className="text-3xl font-bold">Your orders</h1><p className="text-soft">Statuses are simulated. There is no real kitchen or rider behind them.</p></div>
      {error && <ErrorNote onRetry={reload}>{error}</ErrorNote>}
      {!data ? !error && <Loading label="Getting your orders" />
        : data.orders.length === 0 ? <Empty title="No orders yet" action={<Link to="/" className="btn-main">Ask the Genie</Link>}>Your orders will show up here, with each step as it happens.</Empty>
        : <ul className="space-y-4">{data.orders.map((o) => <Order key={o.order_id} order={o} onChange={(n) => setData({ orders: data.orders.map((x) => (x.order_id === n.order_id ? n : x)) })} />)}</ul>}
    </div>
  );
}

function Order({ order: o, onChange }: { order: OrderView; onChange(o: OrderView): void }) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const reached = STEPS.findIndex(([s]) => s === o.status);
  const cancel = async () => { setBusy(true); setError(''); try { onChange(await api.cancel(o.order_id)); } catch (e) { setError(errorText(e)); } finally { setBusy(false); setAsking(false); } };
  return (
    <li className="card p-5">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1"><div><h2 className="text-lg font-bold">{o.restaurant.name}</h2><p className="text-sm text-soft">{o.order_id}, {new Date(o.placed_at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })} at {time(o.placed_at)}</p></div><p className="text-lg font-bold tabular-nums">{rupees(o.total)}</p></div>
      <p className="mt-2">{o.items.map((i) => `${i.quantity} × ${i.name}`).join(', ')}</p>
      <p className="text-sm text-soft">To {o.deliver_to}. Estimated {o.eta_minutes} min.</p>
      {o.status === 'CANCELLED' ? <p className="mt-4 w-fit rounded-lg bg-chilli-soft px-3 py-1.5 font-semibold text-chilli">Cancelled at {time(o.history.at(-1)!.at)}</p>
        : <ol className="mt-5 grid grid-cols-5 gap-1.5">{STEPS.map(([s, label], i) => { const at = o.history.find((h) => h.status === s)?.at; return (
            <li key={s} aria-current={i === reached ? 'step' : undefined}><span className={`block h-1.5 rounded-full ${i < reached || (i === reached && i === 4) ? 'bg-leaf-2' : i === reached ? 'bg-marigold' : 'bg-line'}`} /><span className={`mt-1.5 block text-xs leading-tight sm:text-sm ${i <= reached ? 'font-semibold' : 'text-soft'}`}>{label}</span>{at && <span className="block text-xs text-soft">{time(at)}</span>}</li>); })}</ol>}
      {error && <div className="mt-3"><ErrorNote>{error}</ErrorNote></div>}
      {o.can_cancel && <div className="mt-4 flex flex-wrap items-center gap-2">{asking ? <><span className="mr-1">Cancel this order?</span><button className="btn bg-chilli text-white" disabled={busy} onClick={cancel}>{busy ? 'Cancelling' : 'Yes, cancel'}</button><button className="btn-quiet" onClick={() => setAsking(false)}>Keep it</button></> : <button className="btn-quiet" onClick={() => setAsking(true)}>Cancel order</button>}</div>}
    </li>
  );
}
