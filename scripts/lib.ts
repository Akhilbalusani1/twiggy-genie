import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

export const arg = (name: string) => { const i = process.argv.indexOf(`--${name}`); return i < 0 ? undefined : process.argv[i + 1]; };
export const baseUrl = (arg('url') ?? process.env.BASE_URL ?? 'http://localhost:3000').replace(/\/+$/, '');
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function http(path: string, init: { method?: string; token?: string; body?: unknown; headers?: Record<string, string> } = {}) {
  return fetch(baseUrl + path, {
    method: init.method ?? (init.body === undefined ? 'GET' : 'POST'),
    headers: { ...(init.body !== undefined && { 'Content-Type': 'application/json' }), ...(init.token && { Authorization: `Bearer ${init.token}` }), ...init.headers },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
}

export interface EvalProfile { diet: string; allergens: string[]; city: string; budget?: number }
export async function evalToken(profile: EvalProfile): Promise<string> {
  const res = await http('/api/eval/token', { body: profile });
  if (!res.ok) throw new Error(`eval token: HTTP ${res.status} ${await res.text()}`);
  return ((await res.json()) as { token: string }).token;
}

/* eslint-disable-next-line @typescript-eslint/no-explicit-any -- each tool has its own result shape */
export type ToolReply = { ok: boolean; data: any; code: string | null };
/** A standard MCP SDK client over Streamable HTTP. Nothing here is specific to our server. */
export async function mcpClient(token: string) {
  const client = new Client({ name: 'twiggy-scripts', version: '1.0.0' });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${baseUrl}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }));
  const { tools } = await client.listTools();
  return {
    tools,
    async call(name: string, args: Record<string, unknown> = {}): Promise<ToolReply> {
      const r = await client.callTool({ name, arguments: args });
      if (!r.isError) return { ok: true, data: r.structuredContent, code: null };
      const text = (r.content as { text?: string }[])[0]?.text ?? '';
      try { const { error } = JSON.parse(text); return { ok: false, data: error, code: error.code }; } catch { return { ok: false, data: { message: text }, code: 'VALIDATION_ERROR' }; }
    },
    close: () => client.close(),
  };
}
