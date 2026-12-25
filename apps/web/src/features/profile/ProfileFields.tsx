import { CITIES, CITY_AREAS, KNOWN_ALLERGENS, type City, type Diet, type Profile } from '@twiggy/shared';
import { allergenName } from '../../components/ui';

const DIETS: [Diet, string, string][] = [
  ['veg', 'Vegetarian', 'No egg, no meat'], ['jain', 'Jain', 'Only dishes marked Jain-friendly'],
  ['eggetarian', 'Eggetarian', 'Vegetarian and egg'], ['nonveg', 'Non-veg', 'Everything'],
];

export function ProfileFields({ value, onChange }: { value: Profile; onChange(p: Profile): void }) {
  const set = (patch: Partial<Profile>) => onChange({ ...value, ...patch });
  const other = value.allergens.filter((a) => !(KNOWN_ALLERGENS as readonly string[]).includes(a));
  return (
    <div className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="block"><span className="mb-1 block font-medium">City</span>
          <select className="field" value={value.city} onChange={(e) => set({ city: e.target.value as City, area: null })}>{CITIES.map((c) => <option key={c}>{c}</option>)}</select>
        </label>
        <label className="block"><span className="mb-1 block font-medium">Area</span>
          <select className="field" value={value.area ?? ''} onChange={(e) => set({ area: e.target.value || null })}>
            <option value="">City centre</option>{Object.keys(CITY_AREAS[value.city].areas).map((a) => <option key={a}>{a}</option>)}
          </select>
        </label>
        <label className="block sm:col-span-2"><span className="mb-1 block font-medium">Address</span>
          <input className="field" value={value.address} maxLength={200} placeholder="Flat, building, street" autoComplete="street-address" onChange={(e) => set({ address: e.target.value })} />
          <span className="mt-1 block text-sm text-soft">Delivery times are worked out from the area you pick.</span>
        </label>
      </div>
      <fieldset><legend className="mb-2 font-medium">What do you eat?</legend>
        <div className="grid gap-2 sm:grid-cols-2">{DIETS.map(([id, name, note]) => (
          <label key={id} className="flex min-h-11 cursor-pointer items-center gap-3 rounded-xl border border-line px-3 py-2 has-checked:border-leaf has-checked:bg-mint">
            <input type="radio" name="diet" className="size-4 accent-leaf" checked={value.diet === id} onChange={() => set({ diet: id })} />
            <span><span className="block font-medium">{name}</span><span className="block text-sm text-soft">{note}</span></span>
          </label>))}</div>
      </fieldset>
      <fieldset><legend className="mb-2 font-medium">Any allergies?</legend>
        <div className="flex flex-wrap gap-2">{KNOWN_ALLERGENS.map((a) => (
          <label key={a} className="flex min-h-11 cursor-pointer items-center gap-2 rounded-xl border border-line px-3 capitalize has-checked:border-chilli has-checked:bg-chilli-soft">
            <input type="checkbox" className="size-4 accent-chilli" checked={value.allergens.includes(a)} onChange={(e) => set({ allergens: e.target.checked ? [...value.allergens, a] : value.allergens.filter((x) => x !== a) })} />{allergenName(a)}
          </label>))}</div>
        <p className="mt-2 text-sm text-soft">Dishes that list these can never be added to your cart. We only know what restaurants declare, so check with them if your allergy is serious.{other.length > 0 && ` We have no data on: ${other.map(allergenName).join(', ')}.`}</p>
      </fieldset>
      <label className="block max-w-60"><span className="mb-1 block font-medium">Usual budget per order (₹)</span>
        <input className="field" type="number" inputMode="numeric" min={1} max={100000} placeholder="Optional" value={value.default_budget ?? ''} onChange={(e) => set({ default_budget: e.target.value ? Number(e.target.value) : null })} />
      </label>
    </div>
  );
}
