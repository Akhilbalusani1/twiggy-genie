import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import cors from 'cors';
import { Router, type Request, type Response } from 'express';
import { bearer } from '../middleware/auth';
import { mcpLimit } from '../middleware/limits';
import { authenticate } from '../modules/auth/service';
import { AppError } from '../utils/errors';
import { logger } from '../utils/logger';
import { buildMcpServer } from './server';

export const mcpRoutes = Router();
// Any MCP client may connect. No cookies are read here, so an open origin is safe: the bearer token is the only credential.
mcpRoutes.use(cors({ origin: '*', exposedHeaders: ['mcp-session-id', 'www-authenticate'], maxAge: 86_400 }));

const rpcError = (res: Response, status: number, code: number, message: string) => res.status(status).json({ jsonrpc: '2.0', error: { code, message }, id: null });

/** Stateless Streamable HTTP: every request is authenticated and handled on its own, so restarts never drop a session. */
mcpRoutes.post('/', mcpLimit, async (req: Request, res: Response) => {
  const token = bearer(req);
  let user;
  try {
    if (!token) throw new AppError('UNAUTHENTICATED', 'Send an Authorization: Bearer <token> header. Get a token from POST /api/eval/token.', 401);
    ({ user } = await authenticate(token));
  } catch (err) {
    if (!(err instanceof AppError)) throw err;
    res.setHeader('WWW-Authenticate', `Bearer realm="twiggy-genie"${token ? ', error="invalid_token"' : ''}`);
    return rpcError(res, 401, -32001, err.message);
  }
  const server = buildMcpServer(user);
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  res.on('close', () => { void transport.close(); void server.close(); });
  try {
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  } catch (err) {
    logger.error({ err }, 'mcp request failed');
    if (!res.headersSent) rpcError(res, 500, -32603, 'Internal error');
  }
});

// The server never pushes messages on its own, so there is no standalone GET stream and no session to delete.
mcpRoutes.all('/', (_req, res) => { res.setHeader('Allow', 'POST'); rpcError(res, 405, -32000, 'Method not allowed. Use POST (Streamable HTTP, stateless).'); });
