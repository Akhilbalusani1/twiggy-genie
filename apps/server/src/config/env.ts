import { z } from 'zod';

const optional = z.string().trim().optional().transform((v) => v || undefined);

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().default(3000),
  MONGODB_URI: optional,
  MONGODB_DB: z.string().default('twiggy_genie'),
  JWT_SECRET: optional.refine((v) => !v || v.length >= 32, 'JWT_SECRET must be at least 32 characters'),
  FRONTEND_URL: optional,
  PUBLIC_API_BASE_URL: optional,
  RENDER_EXTERNAL_URL: optional,
  VERCEL: optional,
  VERCEL_PROJECT_PRODUCTION_URL: optional,
  LLM_PROVIDER: z.enum(['gemini', 'anthropic', 'openai']).optional(),
  GEMINI_API_KEY: optional,
  /** Tried in order. Free-tier quotas are per model, so the next one takes over when one is used up. */
  GEMINI_MODELS: z.string().default('gemini-3.5-flash-lite,gemini-3.1-flash-lite,gemini-3.8-flash'),
  ANTHROPIC_API_KEY: optional,
  ANTHROPIC_MODEL: z.string().default('claude-opus-5-6'),
  ANTHROPIC_EFFORT: z.enum(['low', 'medium', 'high']).default('low'),
  OPENAI_API_KEY: optional,
  OPENAI_MODEL: optional,
  OPENAI_BASE_URL: optional,
  /** Multiplies the simulated order clock. 1 = real demo pace. */
  SIMULATOR_SPEED: z.coerce.number().positive().default(1),
  RATE_LIMIT_DISABLED: optional,
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  throw new Error(`Invalid environment: ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
}
const e = parsed.data;
const strip = (u: string) => u.replace(/\/+$/, '');

const publicBaseUrl = strip(
  e.PUBLIC_API_BASE_URL ?? e.RENDER_EXTERNAL_URL
  ?? (e.VERCEL && e.VERCEL_PROJECT_PRODUCTION_URL ? `https://${e.VERCEL_PROJECT_PRODUCTION_URL}` : `http://localhost:${e.PORT}`),
);
const frontendOrigins = (e.FRONTEND_URL ?? '').split(',').map((s) => strip(s.trim())).filter(Boolean);

export const env = {
  ...e,
  isProd: e.NODE_ENV === 'production',
  publicBaseUrl,
  /** The Genie always reaches its tools over real HTTP. A long-running host can use loopback; serverless uses the public URL. */
  internalMcpUrl: e.VERCEL ? `${publicBaseUrl}/mcp` : `http://127.0.0.1:${e.PORT}/mcp`,
  allowedOrigins: new Set([...frontendOrigins, new URL(publicBaseUrl).origin]),
  /** Web app served from a different site than the API: the session cookie must be SameSite=None. */
  crossSite: e.NODE_ENV === 'production' && frontendOrigins.some((o) => o !== new URL(publicBaseUrl).origin),
  llmProvider: e.LLM_PROVIDER ?? (e.GEMINI_API_KEY ? 'gemini' : e.ANTHROPIC_API_KEY ? 'anthropic' : e.OPENAI_API_KEY ? 'openai' : 'gemini'),
} as const;
