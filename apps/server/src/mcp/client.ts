import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { Tool } from '@modelcontextprotocol/sdk/types.js';
import { env } from '../config/env';
import { AppError, type ErrorCode } from '../utils/errors';
import { endSession, issueToken } from '../modules/auth/service';
import type { ToolName } from './server';

export interface ToolResult { ok: boolean; data: Record<string, unknown>; error?: { code: ErrorCode; message: string } & Record<string, unknown> }
export interface Toolbox { tools: Tool[]; call(name: string, args: Record<string, unknown>): Promise<ToolResult>; close(): Promise<void> }

/** Our refusals are JSON; the SDK's own input-validation errors are plain text. */
function parseToolError(content: unknown): NonNullable<ToolResult['error']> {
  const text = (content as { type: string; text?: string }[] | undefined)?.find((c) => c.type === 'text')?.text ?? 'The tool failed.';
  try {
    const { error } = JSON.parse(text) as { error?: ToolResult['error'] };
    if (error?.code) return error;
  } catch { /* plain text, handled below */ }
  return { code: 'VALIDATION_ERROR', message: text };
}

/**
 * Connects to our own /mcp endpoint over HTTP as this user, exactly like an outside client would.
 * Both the Genie and the web app's cart buttons go through here.
 */
export async function connectToolbox(userId: string): Promise<Toolbox> {
  const token = await issueToken(userId, 'mcp', 10 * 60_000);
  const client = new Client({ name: 'twiggy-web', version: '1.0.0' });
  await client.connect(new StreamableHTTPClientTransport(new URL(env.internalMcpUrl), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }));
  const { tools } = await client.listTools();
  return {
    tools,
    async call(name, args) {
      const res = await client.callTool({ name, arguments: args }, undefined, { timeout: 30_000 });
      if (!res.isError) return { ok: true, data: (res.structuredContent ?? {}) as Record<string, unknown> };
      return { ok: false, data: {}, error: parseToolError(res.content) };
    },
    async close() {
      await client.close();
      const { decodeJwt } = await import('jose');
      await endSession(decodeJwt(token).jti!);
    },
  };
}

/** One tool call for a UI action. Tool refusals become normal API errors. */
export async function callToolOnce<T>(userId: string, name: ToolName, args: Record<string, unknown> = {}): Promise<T> {
  const box = await connectToolbox(userId);
  try {
    const res = await box.call(name, args);
    if (!res.ok) {
      const { code, message, ...details } = res.error!;
      throw new AppError(code, message, code.endsWith('NOT_FOUND') ? 404 : 409, details);
    }
    return res.data as T;
  } finally {
    await box.close();
  }
}
