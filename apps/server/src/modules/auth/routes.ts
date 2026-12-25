import { Router } from 'express';
import { loginSchema, profileSchema, signupSchema, type Profile } from '@twiggy/shared';
import { clearSessionCookie, requireUser, setSessionCookie } from '../../middleware/auth';
import { authLimit } from '../../middleware/limits';
import { env } from '../../config/env';
import { DEFAULT_PROFILE, LIFETIME, endSession, issueToken, login, signup, updateProfile, userView } from './service';

export const authRoutes = Router();
const toProfile = (p: { [K in keyof Profile]?: Profile[K] | undefined }): Profile => ({ ...DEFAULT_PROFILE, ...p, area: p.area ?? null, default_budget: p.default_budget ?? null });

authRoutes.post('/signup', authLimit, async (req, res) => {
  const body = signupSchema.parse(req.body);
  const user = await signup(body.email, body.password, toProfile(body.profile ?? {}));
  setSessionCookie(res, await issueToken(user._id, 'web'), LIFETIME.web);
  res.status(201).json({ user: userView(user) });
});
authRoutes.post('/login', authLimit, async (req, res) => {
  const body = loginSchema.parse(req.body);
  const user = await login(body.email, body.password);
  setSessionCookie(res, await issueToken(user._id, 'web'), LIFETIME.web);
  res.json({ user: userView(user) });
});
authRoutes.post('/logout', requireUser, async (req, res) => {
  await endSession(req.sessionId!);
  clearSessionCookie(res);
  res.status(204).end();
});
authRoutes.get('/me', requireUser, (req, res) => { res.json({ user: userView(req.user!) }); });
authRoutes.put('/profile', requireUser, async (req, res) => {
  res.json({ user: userView(await updateProfile(req.user!, toProfile(profileSchema.parse(req.body)))) });
});
/** Lets a signed-in person connect Claude Desktop, Cursor or MCP Inspector as themselves. */
authRoutes.post('/mcp-token', authLimit, requireUser, async (req, res) => {
  res.status(201).json({ token: await issueToken(req.user!._id, 'mcp'), url: `${env.publicBaseUrl}/mcp`, expires_in_days: 30 });
});
