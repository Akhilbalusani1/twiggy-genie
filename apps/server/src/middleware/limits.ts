import { rateLimit } from 'express-rate-limit';
import { env } from '../config/env';

const limiter = (windowMs: number, limit: number) => rateLimit({
  windowMs, limit, standardHeaders: 'draft-8', legacyHeaders: false,
  skip: () => Boolean(env.RATE_LIMIT_DISABLED) && !env.isProd,
  message: { error: { code: 'RATE_LIMITED', message: 'Too many requests. Please wait a moment and try again.' } },
});
export const authLimit = limiter(10 * 60_000, 30);
export const evalTokenLimit = limiter(60_000, 120);
export const chatLimit = limiter(60_000, 40);
export const mcpLimit = limiter(60_000, 900);
