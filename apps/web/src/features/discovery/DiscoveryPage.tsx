import { Clock, MapPin, Search, Star } from 'lucide-react';
import { useDeferredValue, useState } from 'react';
import type { RestaurantHit } from '@twiggy/shared';
import { Empty, ErrorNote, Link, Loading, VegMark, rupees } from '../../components/ui';
import { useLoad } from '../../hooks/useLoad';
import { useSession } from '../../hooks/session';
import { api, type SearchParams } from '../../services/api';

const NONE: SearchParams = { query: '', cuisine: '', min_rating: '', max_price: '', max_eta_minutes: '', open_only: '', sort_by: 'rating' };

export function DiscoveryPage() {
  const { user } = useSession();
  const [filters, setFilters] = useState<SearchParams>(NONE);
  const applied = useDeferredValue(filters);
  const set = (patch: Partial<SearchParams>) => setFilters((f) => ({ ...f, ...patch }));
  const cuisines = useLoad(api.cuisines, 'cuisines');
  const key = JSON.stringify([applied, user!.profile]);
  const result = useLoad((signal) => api.search({ ...applied, limit: '20' }, signal), key);
  const select = (label: string, name: keyof SearchParams, options: [string, string][]) => (
    <label className="block"><span className="mb-1 block text-sm font-medium">{label}</span><select className="field" value={filters[name]} onChange={(e) => set({ [name]: e.target.value })}>{options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
  );
  return (
    <div className="space-y-5">
      <div><h1 className="text-3xl font-bold">Restaurants in {user!.profile.city}</h1><p className="text-soft">Dishes shown already fit your diet and allergies.</p></div>
      <div className="card space-y-4 p-4">
        <label className="relative block"><span className="sr-only">Search dishes or restaurants</span><Search className="pointer-events-none absolute top-1/2 left-3 size-5 -translate-y-1/2 text-soft" aria-hidden />
          <input className="field pl-10" type="search" placeholder="Search a dish or restaurant" value={filters.query} onChange={(e) => set({ query: e.target.value })} /></label>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
          {select('Cuisine', 'cuisine', [['', 'Any'], ...(cuisines.data?.cuisines ?? []).map((c): [string, string] => [c, c])])}
          {select('Dish price', 'max_price', [['', 'Any'], ['150', 'Up to ₹150'], ['300', 'Up to ₹300'], ['500', 'Up to ₹500']])}
          {select('Delivery', 'max_eta_minutes', [['', 'Any time'], ['30', 'Within 30 min'], ['45', 'Within 45 min'], ['60', 'Within 60 min']])}
          {select('Rating', 'min_rating', [['', 'Any'], ['4', '4 and up'], ['4.5', '4.5 and up']])}
          {select('Sort by', 'sort_by', [['rating', 'Rating'], ['eta', 'Fastest'], ['price', 'Price']])}
        </div>
        <label className="flex min-h-8 w-fit cursor-pointer items-center gap-2"><input type="checkbox" className="size-4 accent-leaf" checked={filters.open_only === 'true'} onChange={(e) => set({ open_only: e.target.checked ? 'true' : '' })} /> Open now only</label>
      </div>
      {result.error ? <ErrorNote onRetry={result.reload}>{result.error}</ErrorNote>
        : !result.data ? <Loading label="Finding restaurants" />
        : result.data.restaurants.length === 0 ? <Empty title="Nothing matches" action={<button className="btn-leaf" onClick={() => setFilters(NONE)}>Clear filters</button>}>
            {result.data.hidden_for_your_safety.length ? `We found matching dishes, but left them out because each one ${result.data.hidden_for_your_safety[0]!.reason.replaceAll('_', ' ')}.` : 'Try a wider price, time or cuisine.'}</Empty>
        : <div className={result.stale ? 'opacity-60' : ''} aria-busy={result.stale}>
            <p className="mb-3 text-soft" role="status">{result.data.total_restaurants} {result.data.total_restaurants === 1 ? 'place' : 'places'}</p>
            <ul className="grid gap-4 md:grid-cols-2">{result.data.restaurants.map((r) => <Place key={r.id} r={r} />)}</ul>
          </div>}
    </div>
  );
}

function Place({ r }: { r: RestaurantHit }) {
  return (
    <li><Link to={`/restaurants/${r.id}`} className="card block h-full p-5 transition-colors hover:border-leaf-2">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0"><h2 className="text-lg font-bold">{r.name}</h2><p className="text-soft">{r.cuisine}, {'₹'.repeat(r.price_band)}</p></div>
        {r.is_open ? <span className="flex items-center gap-1 rounded-lg bg-mint px-2 py-1 font-semibold text-leaf"><Star className="size-4 fill-current" aria-hidden /><span className="sr-only">Rated</span>{r.rating}</span> : <span className="rounded-lg bg-chilli-soft px-2 py-1 font-semibold text-chilli">Closed</span>}
      </div>
      <p className="mt-2 flex flex-wrap gap-x-4 text-sm text-soft"><span className="flex items-center gap-1"><MapPin className="size-4" aria-hidden />{r.distance_km} km</span><span className="flex items-center gap-1"><Clock className="size-4" aria-hidden />{r.travel_minutes} min ride plus cooking</span></p>
      {r.is_open && r.matching_dishes.length > 0 && <ul className="mt-3 space-y-1.5 border-t border-line pt-3 text-sm">{r.matching_dishes.map((d) => <li key={d.id} className="flex gap-2"><VegMark type={d.veg_type} /><span className="min-w-0 flex-1 truncate">{d.name}</span><span className="tabular-nums">{rupees(d.price)}</span></li>)}</ul>}
    </Link></li>
  );
}
