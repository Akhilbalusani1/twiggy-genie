import { useState, type FormEvent } from 'react';
import type { Profile } from '@twiggy/shared';
import { ErrorNote, Logo, VegMark } from '../../components/ui';
import { useSession } from '../../hooks/session';
import { errorText } from '../../services/api';
import { ProfileFields } from '../profile/ProfileFields';

const START: Profile = { city: 'Bengaluru', area: null, address: '', diet: 'veg', allergens: [], default_budget: null };

export function Landing() {
  const [mode, setMode] = useState<'signup' | 'login'>('signup');
  return (
    <div className="min-h-dvh lg:grid lg:grid-cols-[1.05fr_1fr]">
      <div className="bg-leaf px-5 pt-6 pb-10 text-white sm:px-10 lg:sticky lg:top-0 lg:flex lg:h-dvh lg:flex-col lg:px-14 lg:py-10">
        <Logo light />
        <div className="mt-10 max-w-xl lg:my-auto">
          <h1 className="text-[2.6rem] leading-[1.04] font-extrabold tracking-tight sm:text-6xl">Say what you feel like. Say yes. Eat.</h1>
          <p className="mt-5 max-w-lg text-lg text-mint">The Genie searches 120 restaurants in six cities for dishes that fit your diet, allergies, budget and time. Nothing is ordered until you have seen the bill and said yes.</p>
          <Example />
        </div>
      </div>
      <main className="px-5 py-8 sm:px-10 lg:px-14 lg:py-12">
        <div className="mx-auto max-w-xl">
          <div className="mb-6 grid grid-cols-2 gap-1 rounded-xl bg-mint p-1">
            {([['signup', 'Create account'], ['login', 'Sign in']] as const).map(([id, label]) => (
              <button key={id} aria-pressed={mode === id} onClick={() => setMode(id)} className={`min-h-11 rounded-lg font-semibold ${mode === id ? 'bg-card text-leaf' : 'text-soft hover:text-ink'}`}>{label}</button>))}
          </div>
          <AuthForm key={mode} mode={mode} />
        </div>
      </main>
    </div>
  );
}

/** An illustration of a request, with a real dish and price from the catalogue. */
function Example() {
  return (
    <figure className="mt-9 hidden max-w-md sm:block">
      <p className="ml-auto w-fit rounded-2xl rounded-br-sm bg-marigold px-4 py-2.5 font-medium text-ink">Something spicy under 300, no peanuts</p>
      <div className="mt-3 rounded-2xl rounded-bl-sm bg-white px-4 py-3 text-ink">
        <p className="flex items-start gap-2 font-medium"><VegMark type="veg" /> <span className="flex-1">Mysore Masala Dosa (Regular)</span> <span className="tabular-nums">₹272</span></p>
        <p className="mt-1 text-sm text-soft">Spice 4 of 5. No declared allergens.</p>
        <p className="mt-2 border-t border-dashed border-line pt-2">Shall I place it?</p>
      </div>
      <figcaption className="mt-2 text-sm text-mint">An example request</figcaption>
    </figure>
  );
}

function AuthForm({ mode }: { mode: 'signup' | 'login' }) {
  const session = useSession();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [profile, setProfile] = useState(START);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true); setError('');
    try { await (mode === 'signup' ? session.signup(email, password, profile) : session.login(email, password)); } catch (err) { setError(errorText(err)); setBusy(false); }
  };
  return (
    <form onSubmit={submit} className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="block"><span className="mb-1 block font-medium">Email</span><input className="field" type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} /></label>
        <label className="block"><span className="mb-1 block font-medium">Password</span><input className="field" type="password" required minLength={mode === 'signup' ? 8 : 1} maxLength={72} autoComplete={mode === 'signup' ? 'new-password' : 'current-password'} value={password} onChange={(e) => setPassword(e.target.value)} />
          {mode === 'signup' && <span className="mt-1 block text-sm text-soft">At least 8 characters</span>}</label>
      </div>
      {mode === 'signup' && <ProfileFields value={profile} onChange={setProfile} />}
      {error && <ErrorNote>{error}</ErrorNote>}
      <button className="btn-main w-full text-lg" disabled={busy}>{busy ? 'One moment' : mode === 'signup' ? 'Create account' : 'Sign in'}</button>
    </form>
  );
}
