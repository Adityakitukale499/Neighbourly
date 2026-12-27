import { createHmac, timingSafeEqual } from 'node:crypto'
import type { FastifyRequest } from 'fastify'
import { config } from './config.js'
import { pool } from './db.js'
import { HttpError } from './errors.js'

export type User = {
  id: string
  name: string
  email: string
  role: 'CUSTOMER' | 'SHOPKEEPER'
  society: { id: string; name: string } | null
  shop: { id: string; name: string; category: string } | null
  delivery: { flatNumber: string; block: string | null; phone: string } | null
}

declare module 'fastify' {
  interface FastifyRequest {
    user: User | null
  }
}

// ---- Tokens: HS256 JWTs built with node:crypto ------------------------------------------

const JWT_HEADER = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url')

const sign = (data: string) => createHmac('sha256', config.jwtSecret).update(data).digest()

export function createToken(user: Pick<User, 'id' | 'role'>): string {
  const exp = Math.floor(Date.now() / 1000) + config.tokenTtlSeconds
  const payload = Buffer.from(JSON.stringify({ sub: user.id, role: user.role, exp })).toString('base64url')
  return `${JWT_HEADER}.${payload}.${sign(`${JWT_HEADER}.${payload}`).toString('base64url')}`
}

/** Returns the user id if the token is one of ours and has not expired, otherwise null. */
export function verifyToken(token: unknown): string | null {
  if (typeof token !== 'string') return null
  const [header, payload, signature, ...rest] = token.split('.')
  // Only tokens with exactly our header are accepted, so the algorithm can never be chosen by the client.
  if (header !== JWT_HEADER || !payload || !signature || rest.length > 0) return null

  const expected = sign(`${header}.${payload}`)
  const actual = Buffer.from(signature, 'base64url')
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return null

  try {
    const { sub, exp } = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'))
    if (typeof sub !== 'string' || typeof exp !== 'number' || exp * 1000 <= Date.now()) return null
    return sub
  } catch {
    return null
  }
}

// ---- Users --------------------------------------------------------------------------------

const USER_SQL = `
  SELECT u.id, u.name, u.email, u.role,
         CASE WHEN so.id IS NOT NULL THEN json_build_object('id', so.id, 'name', so.name) END AS society,
         CASE WHEN sh.id IS NOT NULL
              THEN json_build_object('id', sh.id, 'name', sh.name, 'category', sh.category) END AS shop,
         CASE WHEN u.flat_number IS NOT NULL
              THEN json_build_object('flatNumber', u.flat_number, 'block', u.block, 'phone', u.phone) END AS delivery
  FROM users u
  LEFT JOIN societies so ON so.id = u.society_id
  LEFT JOIN shopkeepers sk ON sk.user_id = u.id
  LEFT JOIN shops sh ON sh.id = sk.shop_id`

export async function findUserById(id: string): Promise<User | null> {
  const { rows } = await pool.query<User>(`${USER_SQL} WHERE u.id = $1`, [id])
  return rows[0] ?? null
}

/** The password is checked inside Postgres (pgcrypto), so hashes never leave the database. */
export async function findUserByCredentials(email: string, password: string): Promise<User | null> {
  const { rows } = await pool.query<User>(
    `${USER_SQL} WHERE u.email = $1 AND u.password_hash = crypt($2, u.password_hash)`,
    [email, password],
  )
  return rows[0] ?? null
}

/** Resolves a token to the current user row; role, society and shop always come from the database. */
export async function userFromToken(token: unknown): Promise<User | null> {
  const userId = verifyToken(token)
  return userId ? findUserById(userId) : null
}

// ---- Request guards -----------------------------------------------------------------------

/** onRequest hook: every route it is attached to needs a valid `Authorization: Bearer <token>`. */
export async function authenticate(request: FastifyRequest): Promise<void> {
  const [scheme, token] = (request.headers.authorization ?? '').split(' ')
  const user = scheme?.toLowerCase() === 'bearer' ? await userFromToken(token) : null
  if (!user) throw new HttpError(401, 'Please sign in again')
  request.user = user
}

export function requireCustomer(request: FastifyRequest): { id: string; societyId: string } {
  const user = request.user
  if (user?.role !== 'CUSTOMER' || !user.society) throw new HttpError(403, 'Only customers can do this')
  return { id: user.id, societyId: user.society.id }
}

export function requireShopkeeper(request: FastifyRequest): { id: string; shopId: string } {
  const user = request.user
  if (user?.role !== 'SHOPKEEPER' || !user.shop) throw new HttpError(403, 'Only shopkeepers can do this')
  return { id: user.id, shopId: user.shop.id }
}
