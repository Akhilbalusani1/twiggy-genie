import { randomBytes, randomUUID } from 'node:crypto';
import bcrypt from 'bcryptjs';
import { SignJWT, errors as joseErrors, jwtVerify } from 'jose';
import type { Profile, UserView } from '@twiggy/shared';
import { env } from '../../config/env';
import { invalidateConfirmations } from '../../commerce/carts';
import { db, type SessionDoc, type UserDoc } from '../../db/mongo';
import { AppError } from '../../utils/errors';

const DAY = 86_400_000;
export const LIFETIME: Record<SessionDoc['kind'], number> = { web: 7 * DAY, mcp: 30 * DAY, eval: 45 * DAY };

let secret: Promise<Uint8Array> | null = null;
/** JWT_SECRET when set; otherwise a random secret created once and kept in the private database. */
function signingKey(): Promise<Uint8Array> {
  secret ??= (async () => {
    if (env.JWT_SECRET) return new TextEncoder().encode(env.JWT_SECRET);
    const c = await db();
    await c.meta.updateOne({ _id: 'jwt_secret' }, { $setOnInsert: { value: randomBytes(48).toString('hex') } }, { upsert: true });
    return new TextEncoder().encode((await c.meta.findOne({ _id: 'jwt_secret' }))!.value);
  })().catch((e) => { secret = null; throw e; });
  return secret;
}

export async function issueToken(userId: string, kind: SessionDoc['kind'], lifetimeMs = LIFETIME[kind]): Promise<string> {
  const c = await db();
  const now = Date.now();
  const id = randomUUID();
  await c.sessions.insertOne({ _id: id, user_id: userId, kind, created_at: new Date(now), expires_at: new Date(now + lifetimeMs) });
  return new SignJWT({}).setProtectedHeader({ alg: 'HS256' }).setSubject(userId).setJti(id).setIssuer('twiggy-genie')
    .setIssuedAt(Math.floor(now / 1000)).setExpirationTime(Math.floor((now + lifetimeMs) / 1000)).sign(await signingKey());
}

/** The only way a request gets an identity: a valid signature plus a session that still exists. */
export async function authenticate(token: string): Promise<{ user: UserDoc; sessionId: string }> {
  let payload;
  try {
    ({ payload } = await jwtVerify(token, await signingKey(), { algorithms: ['HS256'], issuer: 'twiggy-genie' }));
  } catch (err) {
    if (err instanceof joseErrors.JWTExpired) throw new AppError('UNAUTHENTICATED', 'Your token has expired.', 401);
    if (err instanceof joseErrors.JOSEError) throw new AppError('UNAUTHENTICATED', 'The token is not valid.', 401);
    throw err;
  }
  const c = await db();
  const [session, user] = await Promise.all([c.sessions.findOne({ _id: payload.jti! }), c.users.findOne({ _id: payload.sub! })]);
  if (!session || !user || session.user_id !== user._id || session.expires_at.getTime() <= Date.now()) throw new AppError('UNAUTHENTICATED', 'This session has ended.', 401);
  return { user, sessionId: session._id };
}

export async function endSession(id: string) {
  await (await db()).sessions.deleteOne({ _id: id });
}

export const DEFAULT_PROFILE: Profile = { city: 'Bengaluru', area: null, address: '', diet: 'veg', allergens: [], default_budget: null };

export async function signup(email: string, password: string, profile: Profile): Promise<UserDoc> {
  const user: UserDoc = { _id: randomUUID(), kind: 'web', email, password_hash: await bcrypt.hash(password, 11), profile, created_at: new Date() };
  try {
    await (await db()).users.insertOne(user);
  } catch (err) {
    if ((err as { code?: number }).code === 11000) throw new AppError('EMAIL_TAKEN', 'An account with this email already exists. Sign in instead.', 409);
    throw err;
  }
  return user;
}

const DUMMY_HASH = bcrypt.hashSync(randomBytes(12).toString('hex'), 11);
export async function login(email: string, password: string): Promise<UserDoc> {
  const user = await (await db()).users.findOne({ email });
  // Compare even when the user is missing, so timing does not reveal which emails exist.
  const ok = await bcrypt.compare(password, user?.password_hash ?? DUMMY_HASH);
  if (!user || !ok) throw new AppError('UNAUTHENTICATED', 'The email or password is not right.', 401);
  return user;
}

export async function createEvalUser(profile: Profile): Promise<UserDoc> {
  const user: UserDoc = { _id: randomUUID(), kind: 'eval', profile, created_at: new Date() };
  await (await db()).users.insertOne(user);
  return user;
}

export async function updateProfile(user: UserDoc, profile: Profile): Promise<UserDoc> {
  await (await db()).users.updateOne({ _id: user._id }, { $set: { profile } });
  // Diet, allergens or address may have changed, so any preview already shown is out of date.
  await invalidateConfirmations(user._id);
  return { ...user, profile };
}

export const userView = (u: UserDoc): UserView => ({ id: u._id, email: u.email ?? null, profile: u.profile });
