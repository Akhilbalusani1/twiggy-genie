import { Flame, LoaderCircle, Minus, Plus, Star } from 'lucide-react';
import type { DishView } from '@twiggy/shared';
import { useCart } from '../hooks/cart';
import { VegMark, allergenName, rupees } from './ui';

export function Spice({ level }: { level: number }) {
  return <span className="inline-flex items-center gap-1"><Flame className={`size-4 ${level >= 3 ? 'text-chilli' : 'text-soft'}`} aria-hidden /> {level === 0 ? 'Not spicy' : `Spice ${level}/5`}</span>;
}

export function Stepper({ id, name, quantity }: { id: string; name: string; quantity: number }) {
  const { change, busy } = useCart();
  return (
    <div className="flex h-11 items-center rounded-xl border border-leaf bg-card text-leaf" role="group" aria-label={`Quantity of ${name}`}>
      <button className="grid size-11 place-items-center rounded-l-xl hover:bg-mint" disabled={busy !== null} onClick={() => change(id, quantity - 1, 'set')} aria-label={quantity === 1 ? `Remove ${name}` : `One less ${name}`}><Minus className="size-4" /></button>
      <span className="min-w-6 text-center font-bold tabular-nums" aria-live="polite">{busy === id ? <LoaderCircle className="mx-auto size-4 animate-spin" aria-label="Updating" /> : quantity}</span>
      <button className="grid size-11 place-items-center rounded-r-xl hover:bg-mint" disabled={busy !== null || quantity >= 50} onClick={() => change(id, quantity + 1, 'set')} aria-label={`One more ${name}`}><Plus className="size-4" /></button>
    </div>
  );
}

export function DishRow({ dish }: { dish: DishView }) {
  const { cart, change, busy } = useCart();
  const quantity = cart?.items.find((i) => i.dish_id === dish.id)?.quantity ?? 0;
  return (
    <li className="flex items-start gap-3 py-4">
      <VegMark type={dish.veg_type} />
      <div className="min-w-0 flex-1">
        <p className="font-semibold">{dish.name}</p>
        <p className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-sm text-soft">
          <span className="font-semibold text-ink tabular-nums">{rupees(dish.price)}</span>
          <span className="inline-flex items-center gap-1"><Star className="size-3.5 fill-marigold text-marigold-2" aria-hidden /><span className="sr-only">Rated</span>{dish.rating}</span>
          <Spice level={dish.spice_level} /><span>{dish.eta_minutes} min</span>{dish.jain_friendly && <span>Jain-friendly</span>}
        </p>
        <p className="mt-0.5 text-sm text-soft">{dish.allergens.length ? `Contains ${dish.allergens.map(allergenName).join(', ')}` : 'No declared allergens'}</p>
        {!dish.orderable && <p className="mt-1 text-sm font-medium text-chilli">Not for you: {dish.blocked_reasons.map(allergenName).join('; ')}</p>}
      </div>
      {quantity > 0 ? <Stepper id={dish.id} name={dish.name} quantity={quantity} />
        : dish.orderable && <button className="btn-quiet border-leaf text-leaf" disabled={busy !== null} onClick={() => change(dish.id, 1, 'add')} aria-label={`Add ${dish.name}`}>{busy === dish.id ? <LoaderCircle className="size-4 animate-spin" /> : 'Add'}</button>}
    </li>
  );
}
