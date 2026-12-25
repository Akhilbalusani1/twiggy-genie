import { ArrowLeft } from 'lucide-react';
import { useState } from 'react';
import { DishRow } from '../../components/DishRow';
import { ErrorNote, Link, Loading } from '../../components/ui';
import { useSession } from '../../hooks/session';
import { useLoad } from '../../hooks/useLoad';
import { api } from '../../services/api';

export function RestaurantPage({ id }: { id: string }) {
  const { user } = useSession();
  const menu = useLoad((s) => api.menu(id, s), id + JSON.stringify(user!.profile));
  const [showAll, setShowAll] = useState(false);
  if (menu.error) return <ErrorNote onRetry={menu.reload}>{menu.error}</ErrorNote>;
  if (!menu.data || menu.stale) return <Loading label="Opening the menu" />;
  const { restaurant: r, dishes, warnings } = menu.data;
  const fits = dishes.filter((d) => d.orderable), rest = dishes.length - fits.length;
  const shown = showAll || !r.is_open ? dishes : fits;
  return (
    <div className="space-y-5">
      <Link to="/restaurants" className="inline-flex min-h-11 items-center gap-2 font-medium text-leaf-2 hover:underline"><ArrowLeft className="size-4" aria-hidden /> All restaurants</Link>
      <header><h1 className="text-3xl font-bold">{r.name}</h1><p className="mt-1 text-soft">{r.cuisine} in {r.city}. Rated {r.rating}. {r.distance_km} km away. Usual hours {r.open_hours}.</p></header>
      {!r.is_open && <ErrorNote>This restaurant is closed and is not taking orders.</ErrorNote>}
      {warnings.map((w) => <ErrorNote key={w}>{w}</ErrorNote>)}
      <section className="card px-4 sm:px-5">
        {r.is_open && rest > 0 && <label className="flex min-h-14 cursor-pointer items-center gap-2 border-b border-line"><input type="checkbox" className="size-4 accent-leaf" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} /> Also show {rest} {rest === 1 ? 'dish' : 'dishes'} that don't fit your profile</label>}
        {shown.length ? <ul className="divide-y divide-line">{shown.map((d) => <DishRow key={d.id} dish={d} />)}</ul> : <p className="py-10 text-center text-soft">Nothing on this menu fits your diet and allergies.</p>}
      </section>
    </div>
  );
}
