import { fileURLToPath } from 'node:url'

const env = process.env
const isProduction = env.NODE_ENV === 'production'

function jwtSecret(): string {
  if (env.JWT_SECRET) return env.JWT_SECRET
  if (isProduction) {
    console.error('JWT_SECRET is required when NODE_ENV=production. Refusing to start.')
    process.exit(1)
  }
  console.warn('JWT_SECRET is not set: using an insecure development secret.')
  return 'neighbourly-dev-secret-do-not-use-in-production'
}

const positiveInt = (value: string | undefined, fallback: number) => {
  const parsed = Number(value)
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback
}

const databaseUrl = env.DATABASE_URL ?? 'postgres://neighbourly:neighbourly@localhost:5432/neighbourly'

export const config = {
  port: positiveInt(env.PORT, 3000),
  databaseUrl,
  databaseSsl: env.DATABASE_SSL === 'true' || /[?&]sslmode=require\b/.test(databaseUrl),
  jwtSecret: jwtSecret(),
  tokenTtlSeconds: 12 * 60 * 60,
  // Built React app. Resolved from this file so it works from src/ (tsx) and dist/ (node).
  staticDir: env.STATIC_DIR ?? fileURLToPath(new URL('../../dist', import.meta.url)),
  // Same-origin in production, so CORS stays off unless explicitly requested.
  corsOrigins: env.CORS_ORIGIN?.split(',').map((origin) => origin.trim()).filter(Boolean) ?? [],
  // Requests per minute, per IP.
  rateLimitMax: positiveInt(env.RATE_LIMIT_MAX, 300),
  loginRateLimitMax: positiveInt(env.LOGIN_RATE_LIMIT_MAX, 10),
}
