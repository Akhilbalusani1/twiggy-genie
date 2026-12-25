import { existsSync } from 'node:fs';
import path from 'node:path';
import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import { env } from './config/env';
import { db } from './db/mongo';
import { llmConfigured } from './agent/providers';
import { mcpRoutes } from './mcp/routes';
import { errorHandler } from './middleware/errors';
import { authRoutes } from './modules/auth/routes';
import { chatRoutes } from './modules/chat/routes';
import { commerceRoutes } from './modules/commerce/routes';
import { evalRoutes } from './modules/eval/routes';

export const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use(helmet({
  contentSecurityPolicy: { directives: { defaultSrc: ["'self'"], scriptSrc: ["'self'"], styleSrc: ["'self'", "'unsafe-inline'"], imgSrc: ["'self'", 'data:'], fontSrc: ["'self'", 'data:'], connectSrc: ["'self'"], upgradeInsecureRequests: env.isProd ? [] : null } },
}));
app.use(express.json({ limit: '100kb' }));

app.use('/mcp', mcpRoutes);

const api = express.Router();
api.use(cors({ origin: (origin, cb) => cb(null, !origin || env.allowedOrigins.has(origin)), credentials: true }));
api.use((_req, res, next) => { res.setHeader('Cache-Control', 'no-store'); next(); });
api.get('/health', async (_req, res) => {
  const c = await db();
  const [restaurants, dishes] = await Promise.all([c.restaurants.estimatedDocumentCount(), c.dishes.estimatedDocumentCount()]);
  res.json({ status: 'ok', restaurants, dishes, genie: llmConfigured() ? 'ready' : 'not_configured' });
});
api.use('/auth', authRoutes);
api.use('/eval', evalRoutes);
api.use('/commerce', commerceRoutes);
api.use('/chat', chatRoutes);
api.use((_req, res) => { res.status(404).json({ error: { code: 'NOT_FOUND', message: 'No such endpoint.' } }); });
app.use('/api', api);

// On a long-running host this server also serves the built web app. On Vercel the CDN does.
const web = [path.resolve('apps/web/dist'), path.resolve(import.meta.dirname, '../../web/dist')].find((p) => existsSync(path.join(p, 'index.html')));
if (web) {
  app.use('/assets', express.static(path.join(web, 'assets'), { immutable: true, maxAge: '1y', fallthrough: false }));
  app.use(express.static(web));
  app.get(/.*/, (_req, res) => { res.sendFile(path.join(web, 'index.html')); });
}
app.use(errorHandler);

export default app;
