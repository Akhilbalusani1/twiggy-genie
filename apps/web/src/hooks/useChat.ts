import { useCallback, useEffect, useRef, useState } from 'react';
import type { ChatEvent, OrderView, PreviewView } from '@twiggy/shared';
import { api, errorText } from '../services/api';
import { useCart } from './cart';

export interface ToolLine { id: string; tool: string; label: string; state: 'running' | 'ok' | 'refused'; summary?: string }
export interface Message { id: number; role: 'user' | 'assistant'; text: string; tools: ToolLine[]; preview?: PreviewView; order?: OrderView; error?: string }

export function useChat() {
  const { fromGenie } = useCart();
  const [messages, setMessages] = useState<Message[]>([]);
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const abort = useRef<AbortController | null>(null);
  const nextId = useRef(1);

  useEffect(() => {
    let live = true;
    api.chatHistory().then(({ messages: old }) => {
      if (!live) return;
      setMessages(old.map((m) => ({ id: nextId.current++, role: m.role, text: m.text, tools: m.tools.map((t, i) => ({ id: String(i), tool: t.tool, label: '', state: t.ok ? 'ok' : 'refused', summary: t.summary })) })));
    }, () => undefined).finally(() => { if (live) setLoading(false); });
    return () => { live = false; abort.current?.abort(); };
  }, []);

  const send = useCallback(async (text: string) => {
    const message = text.trim();
    if (!message || abort.current) return;
    const controller = (abort.current = new AbortController());
    const id = nextId.current++;
    setSending(true);
    setMessages((m) => [...m, { id: nextId.current++, role: 'user', text: message, tools: [] }, { id, role: 'assistant', text: '', tools: [] }]);
    const edit = (change: (m: Message) => Message) => setMessages((all) => all.map((m) => (m.id === id ? change(m) : m)));
    const onEvent = (e: ChatEvent) => {
      switch (e.type) {
        case 'text': return edit((m) => ({ ...m, text: m.text + e.delta }));
        case 'tool_start': return edit((m) => ({ ...m, tools: [...m.tools, { id: e.id, tool: e.tool, label: e.label, state: 'running' }] }));
        case 'tool_end': return edit((m) => ({ ...m, tools: m.tools.map((t) => (t.id === e.id ? { ...t, state: e.ok ? 'ok' : 'refused', summary: e.summary } : t)) }));
        case 'cart': return fromGenie.cart(e.cart);
        case 'preview': fromGenie.preview(e.preview); return edit((m) => ({ ...m, preview: e.preview }));
        case 'renewed': return fromGenie.renewed(e.confirmation_id, e.expires_at);
        case 'order': fromGenie.order(e.order); return edit((m) => ({ ...m, order: e.order }));
        case 'error': return edit((m) => ({ ...m, error: e.message }));
      }
    };
    try {
      await api.chat(message, onEvent, controller.signal);
    } catch (err) {
      edit((m) => ({ ...m, error: controller.signal.aborted ? 'Stopped.' : errorText(err) }));
    } finally {
      edit((m) => ({ ...m, tools: m.tools.map((t) => (t.state === 'running' ? { ...t, state: 'refused', summary: 'Stopped' } : t)) }));
      abort.current = null;
      setSending(false);
      fromGenie.finished();
    }
  }, [fromGenie]);

  const stop = useCallback(() => abort.current?.abort(), []);
  const clear = useCallback(async () => { await api.clearChat(); setMessages([]); }, []);
  return { messages, loading, sending, send, stop, clear };
}
