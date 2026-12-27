import { existsSync } from 'node:fs'
import cors from '@fastify/cors'
import rateLimit from '@fastify/rate-limit'
import fastifyStatic from '@fastify/static'
import Fastify, { type FastifyError } from 'fastify'
import { z } from 'zod'
import { authenticate, createToken, findUserByCredentials, requireCustomer, requireShopkeeper } from './auth.js'
import { getCatalog } from './catalog.js'
import { config } from './config.js'
import { migrate, pool, waitForDatabase } from './db.js'
import { HttpError } from './errors.js'
import { createProduct, listShopProducts, servedSocietyIds, updateProduct, type ShopProduct } from './inventory.js'
import { cancelOrder, checkout, decideOrder, listCustomerOrders, listShopOrders } from './orders.js'
import { publishOrder, publishProducts, startRealtime } from './realtime.js'

// ---- Input schemas --------------------------------------------------------------------------

// Any 8-4-4-4-12 hex id, lower-cased so it compares equal to what Postgres returns.
const uuid = z.guid('must be a UUID').toLowerCase()
const unique = (ids: string[]) => new Set(ids).size === ids.length

const loginBody = z.object({
  email: z.string().trim().toLowerCase().min(1).max(254),
  password: z.string().min(1).max(200),
})

const idParams = z.object({ id: uuid })

// Optional free text: trimmed, and an omitted, null or empty value is stored as null.
const optionalText = (maxLength: number) =>
  z
    .string()
    .trim()
    .max(maxLength)
    .nullish()
    .transform((value) => value || null)

const deliveryBody = z.object({
  flatNumber: z.string().trim().min(1).max(20),
  block: optionalText(40),
  phone: z.string().trim().regex(/^[0-9]{10}$/, 'must be exactly 10 digits'),
  note: optionalText(200),
})

const checkoutBody = z.object({
  delivery: deliveryBody,
  items: z
    .array(z.object({ productId: uuid, quantity: z.number().int().min(1).max(20) }))
    .min(1)
    .max(50)
    .refine((items) => unique(items.map((item) => item.productId)), 'each productId may appear only once'),
})

const decisionBody = z.discriminatedUnion('action', [
  z.object({ action: z.literal('ACCEPT') }),
  z.object({ action: z.literal('DECLINE') }),
  z.object({
    action: z.literal('PARTIAL'),
    items: z
      .array(z.object({ itemId: uuid, acceptedQuantity: z.number().int().min(0).max(20) }))
      .min(1)
      .max(50)
      .refine((items) => unique(items.map((item) => item.itemId)), 'each itemId may appear only once'),
  }),
])

const productFields = {
  name: z.string().trim().min(1).max(60),
  unit: z.string().trim().min(1).max(30),
  pricePaise: z.number().int().min(100).max(10_000_000),
  // Counted in code points, because one emoji is usually several UTF-16 units.
  emoji: z
    .string()
    .trim()
    .refine((value) => value.length > 0 && [...value].length <= 8, 'must be 1 to 8 characters'),
  stock: z.number().int().min(0).max(9999),
  active: z.boolean(),
}

const newProductBody = z.object({ ...productFields, active: z.boolean().default(true) })

const productChangesBody = z
  .object(productFields)
  .partial()
  .refine((changes) => Object.values(changes).some((value) => value !== undefined), 'send at least one field to change')

/** Validates untrusted input; a failure becomes a 400 that names the offending field. */
function parse<T>(schema: z.ZodType<T>, value: unknown, what: string): T {
  const result = schema.safeParse(value)
  if (result.success) return result.data
  const issue = result.error.issues[0]
  const field = issue.path.join('.')
  throw new HttpError(400, `Invalid ${what}${field ? ` (${field})` : ''}: ${issue.message}`)
}

// ---- App ------------------------------------------------------------------------------------

const app = Fastify({
  logger: true,
  trustProxy: true, // we run behind the hosting platform's proxy; needed for per-client rate limits
  bodyLimit: 100 * 1024,
})

app.decorateRequest('user', null)

// Accept an empty JSON body (e.g. POST /cancel sent with a JSON content type and nothing else).
app.addContentTypeParser('application/json', { parseAs: 'string' }, (_request, body, done) => {
  if (body === '') return done(null, undefined)
  try {
    done(null, JSON.parse(body as string))
  } catch {
    done(new HttpError(400, 'Request body is not valid JSON'))
  }
})

// Every failure leaves as `{ error }`. Anything unexpected is logged and hidden from the client.
app.setErrorHandler((error: FastifyError | HttpError, request, reply) => {
  if (error instanceof HttpError) {
    return reply.code(error.statusCode).send({ error: error.message, ...error.extra })
  }
  const status = error.statusCode ?? 500
  if (status >= 400 && status < 500) {
    return reply.code(status).send({ error: error.message })
  }
  request.log.error(error)
  return reply.code(500).send({ error: 'Something went wrong. Please try again.' })
})

if (config.corsOrigins.length > 0) {
  await app.register(cors, { origin: config.corsOrigins, methods: ['GET', 'POST', 'PATCH'] })
}

await app.register(rateLimit, { max: config.rateLimitMax, timeWindow: '1 minute' })

app.get('/health', { config: { rateLimit: false } }, async (_request, reply) => {
  try {
    await pool.query('SELECT 1')
    return { ok: true }
  } catch {
    return reply.code(503).send({ ok: false, error: 'Database is unreachable' })
  }
})

await app.register(
  async (api) => {
    api.post(
      '/auth/login',
      { config: { rateLimit: { max: config.loginRateLimitMax, timeWindow: '1 minute' } } },
      async (request) => {
        const { email, password } = parse(loginBody, request.body, 'login')
        const user = await findUserByCredentials(email, password)
        if (!user) throw new HttpError(401, 'Invalid email or password')
        return { token: createToken(user), user }
      },
    )

    // Everything below requires a signed-in user.
    await api.register(async (secured) => {
      secured.addHook('onRequest', authenticate)

      secured.get('/auth/me', async (request) => ({ user: request.user }))

      secured.get('/catalog', async (request) => getCatalog(requireCustomer(request).societyId))

      secured.get('/orders', async (request) => {
        if (request.user!.role === 'CUSTOMER') return listCustomerOrders(requireCustomer(request).id)
        return listShopOrders(requireShopkeeper(request).shopId)
      })

      secured.post('/orders', async (request, reply) => {
        const customer = requireCustomer(request)
        const idempotencyKey = parse(uuid, request.headers['idempotency-key'], 'Idempotency-Key header')
        const { items, delivery } = parse(checkoutBody, request.body, 'order')

        const result = await checkout(customer, idempotencyKey, items, delivery)
        if (!result.duplicate) result.orders.forEach(publishOrder)
        return reply.code(result.duplicate ? 200 : 201).send(result)
      })

      secured.post('/orders/:id/decision', async (request) => {
        const shopkeeper = requireShopkeeper(request)
        const { id } = parse(idParams, request.params, 'order id')
        const decision = parse(decisionBody, request.body, 'decision')

        const { order, products } = await decideOrder(shopkeeper, id, decision)
        publishOrder(order)
        await publishInventory(shopkeeper.shopId, products)
        return { order }
      })

      secured.post('/orders/:id/cancel', async (request) => {
        const customer = requireCustomer(request)
        const { id } = parse(idParams, request.params, 'order id')

        const order = await cancelOrder(customer, id)
        publishOrder(order)
        return { order }
      })

      // Inventory: the shop always comes from the signed-in shopkeeper, never from the request.
      secured.get('/shop/products', async (request) => listShopProducts(requireShopkeeper(request).shopId))

      secured.post('/shop/products', async (request, reply) => {
        const { shopId } = requireShopkeeper(request)
        const product = await createProduct(shopId, parse(newProductBody, request.body, 'product'))
        await publishInventory(shopId, [product])
        return reply.code(201).send({ product })
      })

      secured.patch('/shop/products/:id', async (request) => {
        const { shopId } = requireShopkeeper(request)
        const { id } = parse(idParams, request.params, 'product id')
        const product = await updateProduct(shopId, id, parse(productChangesBody, request.body, 'product'))
        await publishInventory(shopId, [product])
        return { product }
      })
    })
  },
  { prefix: '/api' },
)

/**
 * Announces committed product changes. The change itself is already saved, so a failure here
 * must not fail the request: clients re-fetch on reconnect anyway.
 */
async function publishInventory(shopId: string, products: ShopProduct[]): Promise<void> {
  if (products.length === 0) return
  try {
    publishProducts(shopId, products, await servedSocietyIds(shopId))
  } catch (error) {
    app.log.error(error, 'Could not announce an inventory change')
  }
}

// ---- Web app --------------------------------------------------------------------------------

// In production the same service serves the built React app. In development Vite serves it.
const servesWebApp = existsSync(config.staticDir)
if (servesWebApp) {
  await app.register(fastifyStatic, { root: config.staticDir })
} else {
  app.log.info(`No web build at ${config.staticDir}: serving the API only`)
}

app.setNotFoundHandler((request, reply) => {
  const isApiPath = /^\/(api|socket\.io|health)(\/|$|\?)/.test(request.url)
  // Client-side routes (e.g. a refresh on /orders) get the app shell; unknown API paths get JSON.
  if (servesWebApp && request.method === 'GET' && !isApiPath) {
    return reply.sendFile('index.html')
  }
  return reply.code(404).send({ error: 'Not found' })
})

// ---- Lifecycle ------------------------------------------------------------------------------

const io = startRealtime(app.server)
// Open websockets would otherwise keep the HTTP server from closing.
app.addHook('preClose', async () => {
  io.disconnectSockets(true)
})
app.addHook('onClose', async () => {
  await pool.end()
})

let shuttingDown = false
for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.on(signal, async () => {
    if (shuttingDown) return
    shuttingDown = true
    app.log.info(`${signal} received: shutting down`)
    // Do not hang forever on a stuck connection.
    setTimeout(() => process.exit(1), 10_000).unref()
    await app.close()
    process.exit(0)
  })
}

try {
  await waitForDatabase()
  if (await migrate()) app.log.info('Empty database: created schema and demo data')
  await app.listen({ port: config.port, host: '0.0.0.0' })
} catch (error) {
  app.log.fatal(error, 'Could not start')
  process.exit(1)
}
