import { AlertTriangle, LoaderCircle, RotateCw } from 'lucide-react';
import type { AnchorHTMLAttributes, ReactNode } from 'react';
import type { VegType } from '@twiggy/shared';
import { go } from '../app/router';

export const rupees = (n: number) => `₹${n.toLocaleString('en-IN')}`;
export const allergenName = (a: string) => a.replaceAll('_', ' ');

export function Link({ to, onClick, ...rest }: { to: string } & AnchorHTMLAttributes<HTMLAnchorElement>) {
  return <a {...rest} href={to} onClick={(e) => { onClick?.(e); if (e.metaKey || e.ctrlKey || e.shiftKey || e.button) return; e.preventDefault(); go(to); }} />;
}

export function Logo({ light = false }: { light?: boolean }) {
  return (
    <span className="flex items-center gap-2.5">
      <img src="/icon.svg" alt="" className="size-8" />
      <span className={`font-display text-xl font-bold tracking-tight whitespace-nowrap ${light ? 'text-white' : 'text-leaf'}`}>Twiggy Genie</span>
    </span>
  );
}

const VEG: Record<VegType, [string, string]> = { veg: ['#17803d', 'Vegetarian'], egg: ['#c98a00', 'Contains egg'], nonveg: ['#9b2c1c', 'Non-vegetarian'] };
/** The square-and-dot food mark used on packaging and menus across India. */
export function VegMark({ type }: { type: VegType }) {
  const [color, label] = VEG[type];
  return (
    <svg viewBox="0 0 16 16" className="mt-0.5 size-4 shrink-0" role="img" aria-label={label}>
      <rect x="1" y="1" width="14" height="14" rx="2" fill="#fff" stroke={color} strokeWidth="1.8" />
      {type === 'nonveg' ? <path d="M8 4.2 12 11.5H4Z" fill={color} /> : <circle cx="8" cy="8" r="3.4" fill={color} />}
    </svg>
  );
}

export function Loading({ label }: { label: string }) {
  return <p role="status" className="flex items-center justify-center gap-2 py-14 text-soft"><LoaderCircle className="size-5 animate-spin" aria-hidden /> {label}</p>;
}
export function ErrorNote({ children, onRetry }: { children: ReactNode; onRetry?: () => void }) {
  return (
    <div role="alert" className="flex flex-wrap items-center gap-3 rounded-xl bg-chilli-soft px-4 py-3 text-chilli">
      <AlertTriangle className="size-5 shrink-0" aria-hidden />
      <span className="min-w-0 flex-1 basis-40">{children}</span>
      {onRetry && <button className="btn -my-1 border border-chilli/40 bg-card text-chilli" onClick={onRetry}><RotateCw className="size-4" aria-hidden /> Try again</button>}
    </div>
  );
}
export function Empty({ title, children, action }: { title: string; children: ReactNode; action?: ReactNode }) {
  return <div className="card px-6 py-12 text-center"><h2 className="text-xl font-bold">{title}</h2><p className="mx-auto mt-1 mb-5 max-w-md text-soft">{children}</p>{action}</div>;
}

/** Only bold text and lists, built as elements so model output can never inject markup. */
export function RichText({ text }: { text: string }) {
  const blocks: { list: boolean; lines: string[] }[] = [];
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (!line) { blocks.push({ list: false, lines: [] }); continue; }
    const list = /^([-*•]|\d+[.)])\s+/.test(line);
    const last = blocks.at(-1);
    const clean = line.replace(/^([-*•]|\d+[.)])\s+/, '').replace(/^#+\s+/, '');
    if (last && last.list === list && last.lines.length) last.lines.push(clean); else blocks.push({ list, lines: [clean] });
  }
  const inline = (s: string) => s.split(/(\*\*[^*]+\*\*)/).map((p, i) => (p.startsWith('**') && p.endsWith('**') && p.length > 4 ? <strong key={i}>{p.slice(2, -2)}</strong> : p));
  return <div className="space-y-2 break-words">{blocks.filter((b) => b.lines.length).map((b, i) => (b.list
    ? <ul key={i} className="list-disc space-y-1 pl-5">{b.lines.map((l, j) => <li key={j}>{inline(l)}</li>)}</ul>
    : <p key={i}>{b.lines.map((l, j) => <span key={j}>{j > 0 && <br />}{inline(l)}</span>)}</p>))}</div>;
}
