import type { Server } from 'node:http';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { app } from '../apps/server/src/app';
import { clearCatalogueCache } from '../apps/server/src/commerce/catalogue';
import { closeDb, db } from '../apps/server/src/db/mongo';

export const BASE = 'http://127.0.0.1:3999';
let server: Server;

export async function start() {
  const c = await db();
  await Promise.all([c.users, c.sessions, c.carts, c.confirmations, c.orders, c.conversations].map((x) => x.deleteMany({})));
  server = await new Promise<Server>((resolve) => { const s = app.listen(3999, () => resolve(s)); });
}
export async function stop() {
  server.closeAllConnections();
  await new Promise((r) => server.close(r));
  await closeDb();
}

export async function evalToken(profile: Record<string, unknown>): Promise<string> {
  const res = await fetch(`${BASE}/api/eval/token`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(profile) });
  if (!res.ok) throw new Error(await res.text());
  return ((await res.json()) as { token: string }).token;
}

export interface Result { error?: { code: string; message: string; confirmation_id?: string }; [k: string]: any }
/** A real MCP SDK client over HTTP. listTools() first makes the client check outputs against their schemas. */
export async function mcp(token: string) {
  const client = new Client({ name: 'test', version: '1' });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }));
  const { tools } = await client.listTools();
  return {
    tools, client,
    async call(name: string, args: Record<string, unknown> = {}): Promise<Result> {
      const r = await client.callTool({ name, arguments: args });
      if (r.isError) {
        const { text } = (r.content as { text: string }[])[0]!;
        return text.startsWith('{') ? (JSON.parse(text) as Result) : { error: { code: 'VALIDATION_ERROR', message: text } };
      }
      return r.structuredContent as Result;
    },
  };
}
export const userOf = async (profile: Record<string, unknown>) => { const token = await evalToken(profile); return { token, ...(await mcp(token)) }; };

/** Temporarily changes a catalogue row, then restores it. */
export async function withRestaurant(id: string, patch: Record<string, unknown>, work: () => Promise<void>) {
  const c = await db();
  const before = (await c.restaurants.findOne({ _id: id }))!;
  await c.restaurants.updateOne({ _id: id }, { $set: patch });
  clearCatalogueCache();
  try { await work(); } finally { await c.restaurants.replaceOne({ _id: id }, before); clearCatalogueCache(); }
}
