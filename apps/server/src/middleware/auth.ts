import { parseCookie } from 'cookie';
import type { NextFunction, Request, Response } from 'express';
import { env } from '../config/env';
import type { UserDoc } from '../db/mongo';
import { authenticate } from '../modules/auth/service';
import { AppError } from '../utils/errors';

declare module 'express-serve-static-core' {
  interface Request { user?: UserDoc; sessionId?: string }
}
export const COOKIE = 'twiggy_session';

export function bearer(req: Request): string | null {
  return /^Bearer\s+(\S+)$/i.exec(req.headers.authorization ?? '')?.[1] ?? null;
}

export async function requireUser(req: Request, _res: Response, next: NextFunction) {
  const header = bearer(req);
  const cookie = parseCookie(req.headers.cookie ?? '')[COOKIE];
  const token = header ?? cookie;
  if (!token) throw new AppError('UNAUTHENTICATED', 'Please sign in.', 401);
  // Cookies are sent automatically by browsers, so state changes must also come from our own pages.
  if (!header && !['GET', 'HEAD'].includes(req.method)) {
    const origin = req.headers.origin;
    if (origin && !env.allowedOrigins.has(origin) && new URL(origin).host !== req.headers.host) throw new AppError('FORBIDDEN', 'This request came from an unknown site.', 403);
  }
  ({ user: req.user, sessionId: req.sessionId } = await authenticate(token));
  next();
}

export function setSessionCookie(res: Response, token: string, maxAge: number) {
  res.cookie(COOKIE, token, { httpOnly: true, secure: env.isProd, sameSite: env.crossSite ? 'none' : 'lax', maxAge, path: '/' });
}
export function clearSessionCookie(res: Response) {
  res.clearCookie(COOKIE, { httpOnly: true, secure: env.isProd, sameSite: env.crossSite ? 'none' : 'lax', path: '/' });
}
