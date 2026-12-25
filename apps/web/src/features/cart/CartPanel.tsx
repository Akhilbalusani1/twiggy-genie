import { LoaderCircle } from 'lucide-react';
import type { PreviewView } from '@twiggy/shared';
import { Stepper } from '../../components/DishRow';
import { ErrorNote, Link, Loading, VegMark, rupees } from '../../components/ui';
import { useCart, type OpenPreview } from '../../hooks/cart';

const Row = ({ label, value, strong }: { label: string; value: string; strong?: boolean }) => <div className={`flex justify-between gap-3 ${strong ? 'text-lg font-bold' : 'text-soft'}`}><dt>{label}</dt><dd className="text-right tabular-nums">{value}</dd></div>;

/** The live cart, drawn as a kitchen order ticket. */
export function CartPanel() {
  const c = useCart();
  return (
    <section aria-label="Your cart" className="ticket">
      <div className="mb-3 flex items-baseline justify-between gap-3 border-b-2 border-dashed border-line pb-3">
        <h2 className="text-xl font-bold">{c.preview ? 'Check your order' : c.placed ? 'Order placed' : 'Your cart'}</h2>
        {c.cart?.restaurant && <Link to={`/restaurants/${c.cart.restaurant.id}`} className="truncate text-sm font-medium text-leaf-2 hover:underline">{c.cart.restaurant.name}</Link>}
      </div>
      {c.error && <div className="mb-3"><ErrorNote onRetry={c.cart ? undefined : c.reload}>{c.error}</ErrorNote></div>}
      {c.swap && <div role="alertdialog" aria-label="Start a new cart?" className="mb-3 rounded-xl bg-mint p-4">
        <p className="mb-3">{c.swap.message}. Empty it and start a new cart?</p>
        <div className="flex flex-wrap gap-2"><button className="btn-leaf" disabled={c.busy !== null} onClick={() => c.change(c.swap!.dish_id, c.swap!.quantity, 'add', true)}>Start new cart</button><button className="btn-quiet" onClick={c.dismissSwap}>Keep this one</button></div>
      </div>}
      {c.preview ? <PreviewBody preview={c.preview} />
        : c.placed ? <div className="space-y-3"><p><strong>{c.placed.order_id}</strong> from {c.placed.restaurant.name} is in. Total {rupees(c.placed.total)}, about {c.placed.eta_minutes} minutes.</p>
            <div className="flex flex-wrap gap-2"><Link to="/orders" className="btn-leaf">Track order</Link><button className="btn-quiet" onClick={c.dismissPlaced}>Done</button></div></div>
        : !c.cart ? (!c.error && <Loading label="Getting your cart" />)
        : c.cart.items.length === 0 ? <p className="py-6 text-soft">Empty for now. Ask the Genie for something, or add a dish from a menu.</p>
        : <>
            <ul className="divide-y divide-line">{c.cart.items.map((i) => (
              <li key={i.dish_id} className="flex items-center gap-3 py-3"><VegMark type={i.veg_type} /><div className="min-w-0 flex-1"><p className="leading-snug font-medium">{i.name}</p><p className="text-sm text-soft tabular-nums">{rupees(i.line_total)}</p></div><Stepper id={i.dish_id} name={i.name} quantity={i.quantity} /></li>))}</ul>
            {c.cart.warnings.map((w) => <p key={w} className="mt-2 text-sm text-chilli">{w}</p>)}
            <dl className="mt-2 space-y-1 border-t-2 border-dashed border-line pt-3"><Row label="Items" value={rupees(c.cart.subtotal)} /><Row label="Delivery" value={c.cart.delivery_fee ? rupees(c.cart.delivery_fee) : 'Free'} /><Row strong label="Total" value={rupees(c.cart.total)} /></dl>
            <button className="btn-main mt-4 w-full" disabled={c.busy !== null} onClick={c.startPreview}>{c.busy === 'preview' ? <><LoaderCircle className="size-4 animate-spin" /> Checking</> : 'Review order'}</button>
          </>}
    </section>
  );
}

export function PreviewLines({ p }: { p: PreviewView }) {
  return <>
    <ul className="space-y-1.5">{p.items.map((i) => <li key={i.dish_id} className="flex gap-2"><VegMark type={i.veg_type} /><span className="min-w-0 flex-1">{i.quantity} × {i.name}</span><span className="tabular-nums">{rupees(i.line_total)}</span></li>)}</ul>
    <dl className="mt-3 space-y-1 border-t-2 border-dashed border-line pt-3"><Row label="From" value={p.restaurant?.name ?? ''} /><Row label="To" value={p.deliver_to} /><Row label="Arrives in" value={`about ${p.eta_minutes} min`} /><Row label="Delivery" value={p.delivery_fee ? rupees(p.delivery_fee) : 'Free'} /><Row strong label="Total" value={rupees(p.total)} /></dl>
    {p.requires_renewed_confirmation && <p className="mt-2 text-sm font-medium">This order is above ₹2,000, so we will ask you to confirm the amount twice.</p>}
    {p.warnings.map((w) => <p key={w} className="mt-2 text-sm text-chilli">{w}</p>)}
  </>;
}

function PreviewBody({ preview }: { preview: OpenPreview }) {
  return <><PreviewLines p={preview} /><ConfirmButtons preview={preview} /></>;
}

export function ConfirmButtons({ preview }: { preview: OpenPreview }) {
  const { place, busy, dismissPreview } = useCart();
  return (
    <div className="mt-4 space-y-2">
      {preview.second && <p role="alert" className="rounded-xl bg-chilli-soft px-3 py-2 font-medium text-chilli">Not placed yet. The total is above ₹2,000, so please confirm {rupees(preview.total)} once more.</p>}
      <button className="btn-main w-full" disabled={busy !== null} onClick={place}>{busy === 'place' ? <><LoaderCircle className="size-4 animate-spin" /> Placing</> : preview.second ? `Yes, order for ${rupees(preview.total)}` : 'Yes, place this order'}</button>
      <button className="btn-quiet w-full" disabled={busy !== null} onClick={dismissPreview}>Not yet</button>
    </div>
  );
}
