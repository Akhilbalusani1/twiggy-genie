import { ArrowUp, Check, LoaderCircle, Square, X } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ErrorNote, Link, Loading, RichText, rupees } from '../../components/ui';
import { useCart } from '../../hooks/cart';
import { useSession } from '../../hooks/session';
import { useChat, type Message, type ToolLine } from '../../hooks/useChat';
import { ConfirmButtons, PreviewLines } from '../cart/CartPanel';

const IDEAS = ['Something spicy under ₹300 in 45 minutes', 'A light lunch', 'Biryani for two', 'A dessert under ₹150'];

export function ChatPage() {
  const { user } = useSession();
  const chat = useChat();
  const [draft, setDraft] = useState('');
  const end = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }); }, [chat.messages]);
  const send = (text: string) => { if (!text.trim() || chat.sending) return; setDraft(''); void chat.send(text); box.current?.focus(); };
  const submit = (e: FormEvent) => { e.preventDefault(); send(draft); };
  return (
    <div className="flex min-h-[calc(100dvh-9rem)] flex-col lg:min-h-[calc(100dvh-7rem)]">
      <div className="mb-4 flex items-center justify-between gap-3">
        <h1 className="text-3xl font-bold">Ask the Genie</h1>
        {chat.messages.length > 0 && <button className="btn-quiet" disabled={chat.sending} onClick={() => { void chat.clear(); }}>New chat</button>}
      </div>
      <div className="flex-1 space-y-5" aria-live="polite" aria-busy={chat.sending}>
        {chat.loading ? <Loading label="Opening your chat" /> : chat.messages.length === 0 && (
          <div className="card p-6 sm:p-8">
            <h2 className="text-2xl font-bold">What do you feel like?</h2>
            <p className="mt-1 max-w-prose text-soft">I'm looking in {user!.profile.city}, for {({ veg: 'vegetarian', jain: 'Jain', eggetarian: 'eggetarian', nonveg: 'any' } as const)[user!.profile.diet]} food{user!.profile.allergens.length > 0 && ` without ${user!.profile.allergens.map((a) => a.replaceAll('_', ' ')).join(' or ')}`}. English or Hinglish is fine.</p>
            <div className="mt-5 flex flex-wrap gap-2">{IDEAS.map((i) => <button key={i} className="btn-quiet text-left" onClick={() => send(i)}>{i}</button>)}</div>
          </div>)}
        {chat.messages.map((m, i) => <Bubble key={m.id} m={m} live={chat.sending && i === chat.messages.length - 1} onRetry={() => { const last = chat.messages[i - 1]; if (last) send(last.text); }} />)}
        <div ref={end} className="scroll-mb-40" />
      </div>
      <form onSubmit={submit} className="sticky bottom-16 -mx-1 mt-4 bg-page px-1 pt-2 pb-3 lg:bottom-0">
        <div className="flex items-end gap-2 rounded-2xl border border-[#8fa498] bg-card p-2 focus-within:outline-3 focus-within:outline-marigold-2">
          <label htmlFor="ask" className="sr-only">Message the Genie</label>
          <textarea id="ask" ref={box} rows={1} maxLength={2000} value={draft} placeholder="Tell me what you want to eat" className="field-sizing-content max-h-40 min-h-11 flex-1 resize-none bg-transparent px-2 py-2.5 outline-none placeholder:text-[#6b7d73]"
            onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(draft); } }} />
          {chat.sending ? <button type="button" className="btn-leaf size-11 px-0" onClick={chat.stop} aria-label="Stop"><Square className="size-4 fill-current" /></button>
            : <button className="btn-main size-11 px-0" disabled={!draft.trim()} aria-label="Send"><ArrowUp className="size-5" /></button>}
        </div>
      </form>
    </div>
  );
}

function Bubble({ m, live, onRetry }: { m: Message; live: boolean; onRetry(): void }) {
  const { preview } = useCart();
  if (m.role === 'user') return <p className="ml-auto w-fit max-w-[85%] rounded-2xl rounded-br-sm bg-leaf px-4 py-2.5 break-words whitespace-pre-wrap text-white">{m.text}</p>;
  // Only the newest preview can be confirmed. A changed cart gives it a new id or none.
  const open = m.preview && preview && preview.expires_at && (preview.confirmation_id === m.preview.confirmation_id || preview.second) ? preview : null;
  return (
    <div className="max-w-[94%] space-y-3">
      {m.tools.length > 0 && <Trace tools={m.tools} live={live} />}
      {m.text.trim() ? <div className="w-fit rounded-2xl rounded-bl-sm border border-line bg-card px-4 py-3"><RichText text={m.text} /></div>
        : live && !m.tools.some((t) => t.state === 'running') && <p className="flex items-center gap-2 text-soft"><LoaderCircle className="size-4 animate-spin" aria-hidden /> Thinking</p>}
      {m.preview && !live && (open
        ? <div className="card max-w-md p-4"><h3 className="mb-3 text-lg font-bold">Check your order</h3><PreviewLines p={m.preview} /><ConfirmButtons preview={open} /></div>
        : !m.order && <p className="text-sm text-soft">This preview is closed. The cart shows the latest.</p>)}
      {m.order && <Link to="/orders" className="card flex max-w-md items-center justify-between gap-3 p-4 hover:border-leaf-2"><span><strong className="block">{m.order.order_id}</strong><span className="text-soft">{m.order.restaurant.name}, {rupees(m.order.total)}</span></span><span className="font-semibold text-leaf-2">Track</span></Link>}
      {m.error && <ErrorNote onRetry={live ? undefined : onRetry}>{m.error}</ErrorNote>}
    </div>
  );
}

function Trace({ tools, live }: { tools: ToolLine[]; live: boolean }) {
  return (
    <details className="text-sm" open={live || undefined}>
      <summary className="w-fit py-1 font-medium text-soft hover:text-ink">{live ? 'Working on it' : `${tools.length} ${tools.length === 1 ? 'step' : 'steps'} taken`}</summary>
      <ol className="mt-1 space-y-1 border-l-2 border-line pl-3">{tools.map((t, i) => (
        <li key={`${t.id}-${i}`} className="flex items-start gap-2">
          {t.state === 'running' ? <LoaderCircle className="mt-0.5 size-4 shrink-0 animate-spin text-leaf-2" aria-label="Running" /> : t.state === 'ok' ? <Check className="mt-0.5 size-4 shrink-0 text-leaf-2" aria-label="Done" /> : <X className="mt-0.5 size-4 shrink-0 text-chilli" aria-label="Refused" />}
          <span className="min-w-0 break-words"><code className="font-mono text-[0.8rem]">{t.tool}</code> <span className="text-soft">{t.summary ?? t.label}</span></span>
        </li>))}</ol>
    </details>
  );
}
