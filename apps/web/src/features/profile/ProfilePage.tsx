import { Check, Copy } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import type { Profile } from '@twiggy/shared';
import { ErrorNote } from '../../components/ui';
import { useCart } from '../../hooks/cart';
import { useSession } from '../../hooks/session';
import { api, errorText } from '../../services/api';
import { ProfileFields } from './ProfileFields';

export function ProfilePage() {
  const { user, saveProfile, logout } = useSession();
  const cart = useCart();
  const [draft, setDraft] = useState<Profile>(user!.profile);
  const [state, setState] = useState<'idle' | 'saving' | 'saved'>('idle');
  const [error, setError] = useState('');
  const save = async (e: FormEvent) => {
    e.preventDefault(); setState('saving'); setError('');
    try { await saveProfile(draft); setState('saved'); cart.dismissPreview(); cart.reload(); } catch (err) { setError(errorText(err)); setState('idle'); }
  };
  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0"><h1 className="text-3xl font-bold">Your profile</h1><p className="truncate text-soft">{user!.email}</p></div>
        <button className="btn-quiet" onClick={() => { logout().catch((e) => setError(errorText(e))); }}>Sign out</button>
      </div>
      <form className="card space-y-6 p-5 sm:p-6" onSubmit={save}>
        <ProfileFields value={draft} onChange={(p) => { setDraft(p); setState('idle'); }} />
        {error && <ErrorNote>{error}</ErrorNote>}
        <div className="flex items-center gap-3"><button className="btn-leaf" disabled={state === 'saving'}>{state === 'saving' ? 'Saving' : 'Save profile'}</button>
          <span role="status" className="flex items-center gap-1 text-leaf-2">{state === 'saved' && <><Check className="size-4" aria-hidden /> Saved</>}</span></div>
      </form>
      <Connect />
    </div>
  );
}

function Connect() {
  const [access, setAccess] = useState<{ token: string; url: string } | null>(null);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState('');
  const copy = (name: string, text: string) => { navigator.clipboard.writeText(text).then(() => setCopied(name), () => setError('Copying was blocked. Select the text and copy it yourself.')); };
  return (
    <section className="card space-y-4 p-5 sm:p-6">
      <div><h2 className="text-xl font-bold">Use Twiggy in other AI apps</h2><p className="text-soft">Claude Desktop, Cursor and other MCP apps can order for you with the same rules. They still need your yes.</p></div>
      {error && <ErrorNote>{error}</ErrorNote>}
      {access ? <>{([['Server address', access.url], ['Bearer token, valid for 30 days', access.token]] as const).map(([name, text]) => (
        <div key={name}><p className="mb-1 font-medium">{name}</p><div className="flex gap-2"><input readOnly className="field font-mono text-sm" aria-label={name} value={text} onFocus={(e) => e.target.select()} />
          <button className="btn-quiet" onClick={() => copy(name, text)} aria-label={`Copy ${name.toLowerCase()}`}>{copied === name ? <Check className="size-4" /> : <Copy className="size-4" />}</button></div></div>))}
        <p className="text-sm text-soft">Treat the token like a password. It will not be shown again.</p></>
        : <button className="btn-quiet" onClick={() => { api.mcpToken().then(setAccess, (e) => setError(errorText(e))); }}>Create access token</button>}
    </section>
  );
}
