/**
 * End-to-end tests: they talk HTTP and Socket.IO to a running server (BASE_URL, default
 * http://localhost:3000) that uses the seeded demo data. They never assume an empty orders
 * table, so they can be re-run against the same database.
 *
 * The suite makes several hundred requests in a few seconds, more than the production default
 * of 300 per minute per IP, so start the server under test with RATE_LIMIT_MAX=100000.
 * Each run signs in 8 times, within the default login limit of 10 per minute; to run the
 * suite back to back also set LOGIN_RATE_LIMIT_MAX=1000.
 *
 * Accepting an order consumes stock, so the suite first sets a generous stock on the seeded
 * products it orders, and uses its own "ZZ Test ..." products (hidden again at the end) for
 * everything that changes prices, names or stock on purpose.
 */
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, before, describe, test } from 'node:test'
import { io, type Socket } from 'socket.io-client'

const BASE_URL = process.env.BASE_URL ?? 'http://localhost:3000'
const PASSWORD = 'demo1234'
const INACTIVE_PRODUCT_ID = '20000000-0000-0000-0000-000000000013' // Seasonal Strawberries

type Json = any
type Line = { productId: string; quantity: number }

// Priya's details are the seeded ones, so a test run leaves her profile as it found it.
const PRIYA_DELIVERY = { flatNumber: 'A-402', block: 'Tower A', phone: '9000000001', note: null }
const ARJUN_DELIVERY = { flatNumber: 'B-17', block: null, phone: '9000000002', note: 'Leave with security' }

async function api(
  method: string,
  path: string,
  options: { token?: string; body?: unknown; headers?: Record<string, string> } = {},
): Promise<{ status: number; body: Json }> {
  const headers: Record<string, string> = { ...options.headers }
  if (options.token) headers.authorization = `Bearer ${options.token}`
  if (options.body !== undefined) headers['content-type'] = 'application/json'
  const response = await fetch(BASE_URL + path, {
    method,
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  })
  if (response.status === 429) {
    throw new Error('Rate limited (429). Start the server under test with RATE_LIMIT_MAX=100000, see the top of this file.')
  }
  const text = await response.text()
  let body: Json = text
  try {
    body = JSON.parse(text)
  } catch {}
  return { status: response.status, body }
}

const login = (email: string, password = PASSWORD) =>
  api('POST', '/api/auth/login', { body: { email, password } })

const placeOrder = (
  customer: string,
  items: Line[],
  key: string = randomUUID(),
  delivery: unknown = customer === token.arjun ? ARJUN_DELIVERY : PRIYA_DELIVERY,
) => api('POST', '/api/orders', { token: customer, body: { items, delivery }, headers: { 'idempotency-key': key } })

const decide = (token: string, orderId: string, body: unknown) =>
  api('POST', `/api/orders/${orderId}/decision`, { token, body })

const cancel = (token: string, orderId: string) => api('POST', `/api/orders/${orderId}/cancel`, { token })

const listOrders = async (token: string): Promise<Json[]> => (await api('GET', '/api/orders', { token })).body

// ---- Inventory helpers ----
const TEST_PREFIX = 'ZZ Test'
const RUN = Date.now().toString(36)
const PLENTY = 5000
const ORDERED_BY_THE_SUITE = [
  'A2 Farm Milk',
  'Baby Spinach',
  'Cherry Tomatoes',
  'Sourdough Loaf',
  'Free Range Eggs',
  'Salted Butter',
  'Morning Blend',
]
let testProducts = 0
const created: { keeper: string; id: string }[] = []

const shopProducts = async (keeper: string): Promise<Json[]> =>
  (await api('GET', '/api/shop/products', { token: keeper })).body

const patchProduct = (keeper: string, id: string, body: unknown) =>
  api('PATCH', `/api/shop/products/${id}`, { token: keeper, body })

/** Creates a product with a name unique to this run and remembers it so it can be hidden afterwards. */
async function createTestProduct(keeper: string, overrides: Record<string, unknown> = {}): Promise<Json> {
  const response = await api('POST', '/api/shop/products', {
    token: keeper,
    body: { name: `${TEST_PREFIX} ${RUN}-${++testProducts}`, unit: '1 pc', pricePaise: 1000, emoji: '🧪', stock: 10, ...overrides },
  })
  assert.equal(response.status, 201)
  created.push({ keeper, id: response.body.product.id })
  return response.body.product
}

const stockOf = async (keeper: string, id: string): Promise<number> =>
  (await shopProducts(keeper)).find((item) => item.id === id).stock

const catalogProduct = async (customer: string, id: string): Promise<Json | undefined> =>
  (await api('GET', '/api/catalog', { token: customer })).body
    .flatMap((shop: Json) => shop.products)
    .find((item: Json) => item.id === id)

after(async () => {
  for (const { keeper, id } of created) await patchProduct(keeper, id, { active: false })
})

// Signed-in demo accounts and the catalog, loaded once.
const token: Record<'priya' | 'arjun' | 'meera' | 'rohan' | 'zara', string> = {} as any
const user: Record<string, Json> = {}
const product: Record<string, { id: string; pricePaise: number }> = {}

before(async () => {
  for (const name of ['priya', 'arjun', 'meera', 'rohan', 'zara'] as const) {
    const response = await login(`${name}@example.test`)
    assert.equal(response.status, 200, `${name} can sign in`)
    token[name] = response.body.token
    user[name] = response.body.user
  }
  // Earlier runs accepted orders and so used up stock: top it up before ordering again.
  for (const keeper of [token.meera, token.rohan, token.zara]) {
    for (const item of await shopProducts(keeper)) {
      if (ORDERED_BY_THE_SUITE.includes(item.name)) {
        assert.equal((await patchProduct(keeper, item.id, { stock: PLENTY, active: true })).status, 200)
      }
    }
  }
  for (const customer of [token.priya, token.arjun]) {
    const catalog = await api('GET', '/api/catalog', { token: customer })
    for (const shop of catalog.body) for (const item of shop.products) product[item.name] = item
  }
})

/** Places a single-shop order for Priya at Fresh Basket: 3 milk + 2 spinach. */
async function freshBasketOrder(): Promise<Json> {
  const response = await placeOrder(token.priya, [
    { productId: product['A2 Farm Milk'].id, quantity: 3 },
    { productId: product['Baby Spinach'].id, quantity: 2 },
  ])
  assert.equal(response.status, 201)
  assert.equal(response.body.orders.length, 1)
  return response.body.orders[0]
}

const itemOf = (order: Json, productName: string) =>
  order.items.find((item: Json) => item.productId === product[productName].id)

describe('1. seed data and sign-in', () => {
  test('two customers in two societies, three shopkeepers with one shop each', () => {
    assert.deepEqual(
      [user.priya, user.arjun].map((u) => [u.name, u.role, u.society.name, u.shop]),
      [
        ['Priya Nair', 'CUSTOMER', 'Palm Grove', null],
        ['Arjun Kapoor', 'CUSTOMER', 'Lakeview Residency', null],
      ],
    )
    assert.deepEqual(
      [user.meera, user.rohan, user.zara].map((u) => [u.name, u.role, u.society, u.shop.name, u.shop.category]),
      [
        ['Meera Shah', 'SHOPKEEPER', null, 'Fresh Basket', 'Groceries'],
        ['Rohan Mehta', 'SHOPKEEPER', null, 'Daily Pantry', 'Essentials'],
        ['Zara Khan', 'SHOPKEEPER', null, 'The Corner Deli', 'Deli'],
      ],
    )
    assert.equal(new Set(Object.values(user).map((u) => u.id)).size, 5)
  })

  test('the user payload never exposes the password hash', () => {
    assert.deepEqual(Object.keys(user.priya).sort(), ['delivery', 'email', 'id', 'name', 'role', 'shop', 'society'])
    assert.ok([user.meera, user.rohan, user.zara].every((u) => u.delivery === null), 'shopkeepers have no delivery details')
  })

  test('wrong password and unknown email are both 401 with the same message', async () => {
    const wrongPassword = await login('priya@example.test', 'not-the-password')
    const unknownEmail = await login('nobody@example.test')
    assert.equal(wrongPassword.status, 401)
    assert.equal(unknownEmail.status, 401)
    assert.deepEqual(wrongPassword.body, { error: 'Invalid email or password' })
    assert.deepEqual(unknownEmail.body, wrongPassword.body)
  })

  test('no token, a garbage token and a tampered token are all 401', async () => {
    const [header, payload, signature] = token.priya.split('.')
    const forgedPayload = Buffer.from(
      JSON.stringify({ ...JSON.parse(Buffer.from(payload, 'base64url').toString()), sub: user.meera.id }),
    ).toString('base64url')

    for (const bad of [undefined, 'garbage', `${header}.${forgedPayload}.${signature}`]) {
      for (const path of ['/api/auth/me', '/api/orders', '/api/catalog']) {
        const response = await api('GET', path, { token: bad })
        assert.equal(response.status, 401, `${path} with token ${bad}`)
        assert.equal(typeof response.body.error, 'string')
      }
    }
  })

  test('GET /api/auth/me returns the signed-in user', async () => {
    const response = await api('GET', '/api/auth/me', { token: token.zara })
    assert.equal(response.status, 200)
    assert.deepEqual(response.body, { user: user.zara })
  })

  test('health is public; unknown API routes are JSON 404s', async () => {
    assert.deepEqual(await api('GET', '/health'), { status: 200, body: { ok: true } })
    assert.deepEqual(await api('GET', '/api/does-not-exist'), { status: 404, body: { error: 'Not found' } })
  })
})

describe('2. catalog is scoped to the customer’s society', () => {
  const shopNames = async (customer: string) =>
    (await api('GET', '/api/catalog', { token: customer })).body.map((shop: Json) => shop.name)

  test('Priya (Palm Grove) sees Fresh Basket and Daily Pantry, not the Deli', async () => {
    assert.deepEqual(await shopNames(token.priya), ['Daily Pantry', 'Fresh Basket'])
  })

  test('Arjun (Lakeview Residency) sees Fresh Basket and the Deli, not Daily Pantry', async () => {
    assert.deepEqual(await shopNames(token.arjun), ['Fresh Basket', 'The Corner Deli'])
  })

  test('each shop lists its 4 active products, sorted, and hides inactive ones', async () => {
    const { body } = await api('GET', '/api/catalog', { token: token.priya })
    const freshBasket = body.find((shop: Json) => shop.name === 'Fresh Basket')
    assert.equal(freshBasket.ownerName, 'Meera Shah')
    assert.equal(freshBasket.category, 'Groceries')
    // Ignore products left listed by an interrupted earlier run of this suite.
    const seeded = (shop: Json) => shop.products.filter((item: Json) => !item.name.startsWith(TEST_PREFIX))
    assert.deepEqual(
      seeded(freshBasket).map((item: Json) => item.name),
      ['A2 Farm Milk', 'Baby Spinach', 'Cherry Tomatoes', 'Robusta Bananas'],
    )
    assert.deepEqual(freshBasket.products[0], {
      id: product['A2 Farm Milk'].id,
      name: 'A2 Farm Milk',
      unit: '1 L',
      pricePaise: 7400,
      emoji: '🥛',
      stock: PLENTY,
    })
    for (const shop of body) {
      assert.equal(seeded(shop).length, 4)
      assert.ok(shop.products.every((item: Json) => item.id !== INACTIVE_PRODUCT_ID))
    }
  })
})

describe('3. checkout', () => {
  test('a multi-shop cart becomes one order per shop with server-computed totals', async () => {
    const response = await placeOrder(token.priya, [
      { productId: product['A2 Farm Milk'].id, quantity: 2 },
      { productId: product['Sourdough Loaf'].id, quantity: 1 },
      { productId: product['Cherry Tomatoes'].id, quantity: 3 },
      { productId: product['Free Range Eggs'].id, quantity: 2 },
    ])
    assert.equal(response.status, 201)
    assert.equal(response.body.duplicate, false)
    assert.equal(response.body.orders.length, 2)

    const byShop = Object.fromEntries(response.body.orders.map((order: Json) => [order.shop.name, order]))
    assert.equal(byShop['Fresh Basket'].totalPaise, 2 * 7400 + 3 * 6500)
    assert.equal(byShop['Daily Pantry'].totalPaise, 1 * 9500 + 2 * 10800)

    for (const order of response.body.orders) {
      assert.equal(order.status, 'PENDING')
      assert.equal(order.finalTotalPaise, null)
      assert.ok(Number.isInteger(order.orderNumber) && order.orderNumber >= 1001)
      assert.deepEqual(order.customer, { id: user.priya.id, name: 'Priya Nair' })
      assert.deepEqual(order.society, user.priya.society)
      assert.deepEqual(order.delivery, PRIYA_DELIVERY)
      assert.equal(order.items.length, 2)
      assert.ok(order.items.every((item: Json) => item.acceptedQuantity === null))
      assert.ok(!Number.isNaN(Date.parse(order.createdAt)) && !Number.isNaN(Date.parse(order.updatedAt)))
    }
    assert.deepEqual(itemOf(byShop['Fresh Basket'], 'Cherry Tomatoes'), {
      id: itemOf(byShop['Fresh Basket'], 'Cherry Tomatoes').id,
      productId: product['Cherry Tomatoes'].id,
      name: 'Cherry Tomatoes',
      unit: '250 g',
      emoji: '🍅',
      quantity: 3,
      acceptedQuantity: null,
      unitPricePaise: 6500,
    })
  })

  test('prices sent by the client are ignored', async () => {
    const response = await api('POST', '/api/orders', {
      token: token.priya,
      headers: { 'idempotency-key': randomUUID() },
      body: { items: [{ productId: product['A2 Farm Milk'].id, quantity: 1, unitPricePaise: 1, pricePaise: 1 }], totalPaise: 1, delivery: PRIYA_DELIVERY },
    })
    assert.equal(response.status, 201)
    assert.equal(response.body.orders[0].totalPaise, 7400)
    assert.equal(response.body.orders[0].items[0].unitPricePaise, 7400)
  })

  test('new orders appear first in the customer’s and the shop’s lists', async () => {
    const order = await freshBasketOrder()
    assert.deepEqual((await listOrders(token.priya))[0], order)
    assert.deepEqual((await listOrders(token.meera))[0], order)
  })
})

describe('4. duplicate order prevention', () => {
  const cart = () => [
    { productId: product['Baby Spinach'].id, quantity: 1 },
    { productId: product['Salted Butter'].id, quantity: 2 },
  ]
  const ids = (orders: Json[]) => orders.map((order) => order.id).sort()

  test('replaying a key returns the original orders and creates nothing', async () => {
    const key = randomUUID()
    const first = await placeOrder(token.priya, cart(), key)
    const countAfterFirst = (await listOrders(token.priya)).length

    const replay = await placeOrder(token.priya, cart(), key)
    // Even a different cart under the same key is a replay, not a new order.
    const changedCart = await placeOrder(token.priya, [{ productId: product['A2 Farm Milk'].id, quantity: 5 }], key)

    assert.equal(first.status, 201)
    assert.equal(first.body.duplicate, false)
    for (const response of [replay, changedCart]) {
      assert.equal(response.status, 200)
      assert.equal(response.body.duplicate, true)
      assert.deepEqual(response.body.orders, first.body.orders)
    }
    assert.equal((await listOrders(token.priya)).length, countAfterFirst)
  })

  test('five parallel requests with one key create exactly one set of orders', async () => {
    const key = randomUUID()
    const countBefore = (await listOrders(token.priya)).length

    const responses = await Promise.all(Array.from({ length: 5 }, () => placeOrder(token.priya, cart(), key)))

    assert.deepEqual(responses.map((r) => r.status).sort(), [200, 200, 200, 200, 201])
    assert.equal(responses.filter((r) => r.body.duplicate === false).length, 1)
    for (const response of responses) {
      assert.equal(response.body.orders.length, 2)
      assert.deepEqual(ids(response.body.orders), ids(responses[0].body.orders))
    }
    assert.equal((await listOrders(token.priya)).length, countBefore + 2)
  })

  test('a key is scoped to the customer who used it', async () => {
    const key = randomUUID()
    const milk = [{ productId: product['A2 Farm Milk'].id, quantity: 1 }]
    const priya = await placeOrder(token.priya, milk, key)
    const arjun = await placeOrder(token.arjun, milk, key)
    assert.equal(priya.status, 201)
    assert.equal(arjun.status, 201)
    assert.notEqual(priya.body.orders[0].id, arjun.body.orders[0].id)
    assert.equal(arjun.body.orders[0].customer.id, user.arjun.id)
  })
})

describe('5. invalid checkouts are rejected and create nothing', () => {
  let priyaBefore = 0
  let arjunBefore = 0
  before(async () => {
    priyaBefore = (await listOrders(token.priya)).length
    arjunBefore = (await listOrders(token.arjun)).length
  })
  after(async () => {
    assert.equal((await listOrders(token.priya)).length, priyaBefore, 'no order was created for Priya')
    assert.equal((await listOrders(token.arjun)).length, arjunBefore, 'no order was created for Arjun')
  })

  test('a product from a shop that does not serve the society -> 409', async () => {
    // Daily Pantry serves Palm Grove only; Arjun lives in Lakeview Residency.
    const response = await placeOrder(token.arjun, [{ productId: product['Sourdough Loaf'].id, quantity: 1 }])
    assert.equal(response.status, 409)
    assert.deepEqual(response.body.unavailableProductIds, [product['Sourdough Loaf'].id])
    assert.equal(typeof response.body.error, 'string')
  })

  test('an inactive product -> 409', async () => {
    const response = await placeOrder(token.priya, [{ productId: INACTIVE_PRODUCT_ID, quantity: 1 }])
    assert.equal(response.status, 409)
    assert.deepEqual(response.body.unavailableProductIds, [INACTIVE_PRODUCT_ID])
    assert.deepEqual(response.body.insufficientStock, [])
  })

  test('an unknown product -> 409, and the valid lines in the same cart are not ordered either', async () => {
    const unknown = randomUUID()
    const response = await placeOrder(token.priya, [
      { productId: product['A2 Farm Milk'].id, quantity: 1 },
      { productId: unknown, quantity: 1 },
    ])
    assert.equal(response.status, 409)
    assert.deepEqual(response.body.unavailableProductIds, [unknown])
  })

  test('quantity 0, 21, fractional or non-numeric -> 400', async () => {
    for (const quantity of [0, 21, -1, 1.5, '2', null]) {
      const response = await placeOrder(token.priya, [{ productId: product['A2 Farm Milk'].id, quantity } as any])
      assert.equal(response.status, 400, `quantity ${quantity}`)
      assert.equal(typeof response.body.error, 'string')
    }
  })

  test('the same productId on two lines -> 400', async () => {
    const line = { productId: product['A2 Farm Milk'].id, quantity: 1 }
    assert.equal((await placeOrder(token.priya, [line, line])).status, 400)
  })

  test('empty cart, more than 50 lines, malformed product id or body -> 400', async () => {
    const tooMany = Array.from({ length: 51 }, () => ({ productId: randomUUID(), quantity: 1 }))
    for (const items of [[], tooMany, [{ productId: 'not-a-uuid', quantity: 1 }], 'milk', undefined]) {
      assert.equal((await placeOrder(token.priya, items as any)).status, 400)
    }
    const noBody = await api('POST', '/api/orders', { token: token.priya, headers: { 'idempotency-key': randomUUID() } })
    assert.equal(noBody.status, 400)
  })

  test('missing or malformed Idempotency-Key -> 400', async () => {
    const body = { items: [{ productId: product['A2 Farm Milk'].id, quantity: 1 }], delivery: PRIYA_DELIVERY }
    const missing = await api('POST', '/api/orders', { token: token.priya, body })
    const malformed = await api('POST', '/api/orders', { token: token.priya, body, headers: { 'idempotency-key': 'abc' } })
    assert.equal(missing.status, 400)
    assert.equal(malformed.status, 400)
  })
})

describe('6. access is restricted between shops and between customers', () => {
  let order: Json // Priya's order at Fresh Basket (Meera's shop)
  before(async () => {
    order = await freshBasketOrder()
  })

  test('each shopkeeper only ever lists their own shop’s orders', async () => {
    for (const name of ['meera', 'rohan', 'zara'] as const) {
      const orders = await listOrders(token[name])
      assert.ok(orders.every((o) => o.shop.id === user[name].shop.id), `${name} sees only their shop`)
    }
    assert.ok((await listOrders(token.meera)).some((o) => o.id === order.id))
    assert.ok(!(await listOrders(token.rohan)).some((o) => o.id === order.id))
  })

  test('each customer only ever lists their own orders', async () => {
    assert.ok((await listOrders(token.priya)).every((o) => o.customer.id === user.priya.id))
    assert.ok((await listOrders(token.arjun)).every((o) => o.customer.id === user.arjun.id))
  })

  test('another shopkeeper deciding the order -> 404, and the order is untouched', async () => {
    for (const body of [
      { action: 'ACCEPT' },
      { action: 'DECLINE' },
      { action: 'PARTIAL', items: order.items.map((item: Json) => ({ itemId: item.id, acceptedQuantity: 0 })) },
    ]) {
      const response = await decide(token.rohan, order.id, body)
      assert.equal(response.status, 404)
      assert.deepEqual(response.body, { error: 'Order not found' })
    }
    const unknown = await decide(token.rohan, randomUUID(), { action: 'ACCEPT' })
    assert.deepEqual(unknown.body, { error: 'Order not found' }, 'indistinguishable from an order that does not exist')
    assert.equal((await listOrders(token.priya)).find((o) => o.id === order.id).status, 'PENDING')
  })

  test('a customer calling decision -> 403, even on their own order', async () => {
    assert.equal((await decide(token.priya, order.id, { action: 'ACCEPT' })).status, 403)
  })

  test('a shopkeeper calling checkout, catalog or cancel -> 403', async () => {
    const checkout = await placeOrder(token.meera, [{ productId: product['A2 Farm Milk'].id, quantity: 1 }])
    assert.equal(checkout.status, 403)
    assert.equal((await api('GET', '/api/catalog', { token: token.meera })).status, 403)
    assert.equal((await cancel(token.meera, order.id)).status, 403)
  })

  test('another customer cancelling the order -> 404', async () => {
    const response = await cancel(token.arjun, order.id)
    assert.equal(response.status, 404)
    assert.equal((await listOrders(token.priya)).find((o) => o.id === order.id).status, 'PENDING')
  })

  test('a malformed order id -> 400', async () => {
    assert.equal((await decide(token.meera, 'not-a-uuid', { action: 'ACCEPT' })).status, 400)
    assert.equal((await cancel(token.priya, 'not-a-uuid')).status, 400)
  })
})

describe('7. accept, decline and partial acceptance', () => {
  const partial = (order: Json, milk: number, spinach: number) => ({
    action: 'PARTIAL',
    items: [
      { itemId: itemOf(order, 'A2 Farm Milk').id, acceptedQuantity: milk },
      { itemId: itemOf(order, 'Baby Spinach').id, acceptedQuantity: spinach },
    ],
  })
  const FULL_TOTAL = 3 * 7400 + 2 * 4200

  test('ACCEPT -> ACCEPTED, every item accepted in full, final total = total', async () => {
    const order = await freshBasketOrder()
    const response = await decide(token.meera, order.id, { action: 'ACCEPT' })
    assert.equal(response.status, 200)
    const decided = response.body.order
    assert.equal(decided.status, 'ACCEPTED')
    assert.equal(decided.totalPaise, FULL_TOTAL)
    assert.equal(decided.finalTotalPaise, FULL_TOTAL)
    assert.ok(decided.items.every((item: Json) => item.acceptedQuantity === item.quantity))
    assert.deepEqual((await listOrders(token.priya)).find((o) => o.id === order.id), decided)
  })

  test('DECLINE -> DECLINED, nothing accepted, final total = 0', async () => {
    const order = await freshBasketOrder()
    const { status, body } = await decide(token.meera, order.id, { action: 'DECLINE' })
    assert.equal(status, 200)
    assert.equal(body.order.status, 'DECLINED')
    assert.equal(body.order.finalTotalPaise, 0)
    assert.equal(body.order.totalPaise, FULL_TOTAL)
    assert.ok(body.order.items.every((item: Json) => item.acceptedQuantity === 0))
  })

  test('PARTIAL with a reduced quantity (3 -> 1) and a dropped item -> price recalculated', async () => {
    const order = await freshBasketOrder()
    const { status, body } = await decide(token.meera, order.id, partial(order, 1, 0))
    assert.equal(status, 200)
    assert.equal(body.order.status, 'PARTIALLY_ACCEPTED')
    assert.equal(body.order.finalTotalPaise, 1 * 7400)
    assert.equal(body.order.totalPaise, FULL_TOTAL, 'the requested total never changes')
    assert.equal(itemOf(body.order, 'A2 Farm Milk').acceptedQuantity, 1)
    assert.equal(itemOf(body.order, 'A2 Farm Milk').quantity, 3)
    assert.equal(itemOf(body.order, 'Baby Spinach').acceptedQuantity, 0)
  })

  test('PARTIAL keeping every item but fewer of one -> PARTIALLY_ACCEPTED', async () => {
    const order = await freshBasketOrder()
    const { body } = await decide(token.meera, order.id, partial(order, 2, 2))
    assert.equal(body.order.status, 'PARTIALLY_ACCEPTED')
    assert.equal(body.order.finalTotalPaise, 2 * 7400 + 2 * 4200)
  })

  test('PARTIAL with everything in full -> ACCEPTED', async () => {
    const order = await freshBasketOrder()
    const { body } = await decide(token.meera, order.id, partial(order, 3, 2))
    assert.equal(body.order.status, 'ACCEPTED')
    assert.equal(body.order.finalTotalPaise, FULL_TOTAL)
  })

  test('PARTIAL with everything at zero -> DECLINED', async () => {
    const order = await freshBasketOrder()
    const { body } = await decide(token.meera, order.id, partial(order, 0, 0))
    assert.equal(body.order.status, 'DECLINED')
    assert.equal(body.order.finalTotalPaise, 0)
  })

  test('invalid decisions -> 400 and the order stays PENDING', async () => {
    const order = await freshBasketOrder()
    const milk = itemOf(order, 'A2 Farm Milk').id
    const spinach = itemOf(order, 'Baby Spinach').id
    const invalid: [string, unknown][] = [
      ['missing an item', { action: 'PARTIAL', items: [{ itemId: milk, acceptedQuantity: 1 }] }],
      ['more than requested', partial(order, 4, 2)],
      ['negative quantity', partial(order, -1, 2)],
      ['fractional quantity', partial(order, 1.5, 2)],
      ['item listed twice', { action: 'PARTIAL', items: [{ itemId: milk, acceptedQuantity: 1 }, { itemId: milk, acceptedQuantity: 1 }] }],
      ['item of another order', { action: 'PARTIAL', items: [{ itemId: milk, acceptedQuantity: 1 }, { itemId: randomUUID(), acceptedQuantity: 1 }] }],
      ['an extra item', { action: 'PARTIAL', items: [{ itemId: milk, acceptedQuantity: 1 }, { itemId: spinach, acceptedQuantity: 1 }, { itemId: randomUUID(), acceptedQuantity: 1 }] }],
      ['PARTIAL without items', { action: 'PARTIAL' }],
      ['empty items', { action: 'PARTIAL', items: [] }],
      ['unknown action', { action: 'REFUND' }],
      ['a client-chosen status', { status: 'ACCEPTED' }],
      ['no body', undefined],
    ]
    for (const [label, body] of invalid) {
      const response = await decide(token.meera, order.id, body)
      assert.equal(response.status, 400, label)
      assert.equal(typeof response.body.error, 'string', label)
    }
    const current = (await listOrders(token.meera)).find((o) => o.id === order.id)
    assert.deepEqual(current, order)
  })

  test('deciding twice -> 409 and the first decision stands', async () => {
    const order = await freshBasketOrder()
    assert.equal((await decide(token.meera, order.id, { action: 'ACCEPT' })).status, 200)
    for (const body of [{ action: 'DECLINE' }, { action: 'ACCEPT' }, partial(order, 1, 1)]) {
      const response = await decide(token.meera, order.id, body)
      assert.equal(response.status, 409)
      assert.equal(typeof response.body.error, 'string')
    }
    const current = (await listOrders(token.meera)).find((o) => o.id === order.id)
    assert.equal(current.status, 'ACCEPTED')
    assert.equal(current.finalTotalPaise, FULL_TOTAL)
  })

  test('two simultaneous decisions -> exactly one wins', async () => {
    const order = await freshBasketOrder()
    const responses = await Promise.all([
      decide(token.meera, order.id, { action: 'ACCEPT' }),
      decide(token.meera, order.id, { action: 'DECLINE' }),
    ])
    assert.deepEqual(responses.map((r) => r.status).sort(), [200, 409])
  })
})

describe('8. cancellation', () => {
  test('a customer can cancel while PENDING; quantities and final total stay null', async () => {
    const order = await freshBasketOrder()
    const { status, body } = await cancel(token.priya, order.id)
    assert.equal(status, 200)
    assert.equal(body.order.status, 'CANCELLED')
    assert.equal(body.order.finalTotalPaise, null)
    assert.ok(body.order.items.every((item: Json) => item.acceptedQuantity === null))
    assert.equal((await listOrders(token.meera)).find((o) => o.id === order.id).status, 'CANCELLED')
  })

  test('cancel works when the client sends a JSON content type with no body', async () => {
    const order = await freshBasketOrder()
    const response = await api('POST', `/api/orders/${order.id}/cancel`, {
      token: token.priya,
      headers: { 'content-type': 'application/json' },
    })
    assert.equal(response.status, 200)
  })

  test('cancel after a decision -> 409', async () => {
    const order = await freshBasketOrder()
    await decide(token.meera, order.id, { action: 'ACCEPT' })
    const response = await cancel(token.priya, order.id)
    assert.equal(response.status, 409)
    assert.equal((await listOrders(token.priya)).find((o) => o.id === order.id).status, 'ACCEPTED')
  })

  test('decision after cancel -> 409; cancelling twice -> 409', async () => {
    const order = await freshBasketOrder()
    await cancel(token.priya, order.id)
    assert.equal((await decide(token.meera, order.id, { action: 'ACCEPT' })).status, 409)
    assert.equal((await cancel(token.priya, order.id)).status, 409)
    assert.equal((await listOrders(token.priya)).find((o) => o.id === order.id).status, 'CANCELLED')
  })

  test('a decision racing a cancellation -> one wins, the other gets 409', async () => {
    for (let round = 0; round < 5; round++) {
      const order = await freshBasketOrder()
      const [decision, cancellation] = await Promise.all([
        decide(token.meera, order.id, { action: 'ACCEPT' }),
        cancel(token.priya, order.id),
      ])
      assert.deepEqual([decision.status, cancellation.status].sort(), [200, 409])
      const final = (await listOrders(token.priya)).find((o) => o.id === order.id)
      assert.equal(final.status, decision.status === 200 ? 'ACCEPTED' : 'CANCELLED')
    }
  })
})

describe('9. realtime order updates', () => {
  const sockets: Socket[] = []
  const received = new Map<Socket, Json[]>()

  /** Opens a socket and records every order:upsert it receives. */
  function connect(authToken: string): Promise<Socket> {
    return new Promise((resolve, reject) => {
      const socket = io(BASE_URL, { auth: { token: authToken }, transports: ['websocket'], reconnection: false })
      sockets.push(socket)
      received.set(socket, [])
      socket.on('order:upsert', (order) => received.get(socket)!.push(order))
      socket.once('connect', () => resolve(socket))
      socket.once('connect_error', reject)
    })
  }

  /** Resolves with the first recorded event that matches, waiting up to 3 seconds for it. */
  async function waitFor(socket: Socket, matches: (order: Json) => boolean): Promise<Json> {
    for (let waited = 0; waited < 3000; waited += 20) {
      const found = received.get(socket)!.find(matches)
      if (found) return found
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
    assert.fail('timed out waiting for order:upsert')
  }

  after(() => sockets.forEach((socket) => socket.close()))

  test('a socket with a bad or missing token is rejected', async () => {
    await assert.rejects(connect('not-a-token'), /Unauthorized/)
    await assert.rejects(connect(undefined as any), /Unauthorized/)
  })

  test('order events reach the right shop and customer, and nobody else', async () => {
    const [meera, rohan, priya, arjun] = await Promise.all(
      [token.meera, token.rohan, token.priya, token.arjun].map(connect),
    )

    // Priya orders from Fresh Basket: Meera (shop) and Priya (customer) are told.
    const order = await freshBasketOrder()
    assert.deepEqual(await waitFor(meera, (o) => o.id === order.id), order)
    assert.deepEqual(await waitFor(priya, (o) => o.id === order.id), order)

    // Meera partially accepts: Priya gets the recalculated order.
    const decided = (
      await decide(token.meera, order.id, {
        action: 'PARTIAL',
        items: order.items.map((item: Json) => ({ itemId: item.id, acceptedQuantity: 1 })),
      })
    ).body.order
    const pushed = await waitFor(priya, (o) => o.id === order.id && o.status !== 'PENDING')
    assert.deepEqual(pushed, decided)
    assert.equal(pushed.status, 'PARTIALLY_ACCEPTED')
    assert.equal(pushed.finalTotalPaise, 7400 + 4200)

    // A cancellation reaches the shop.
    const second = await freshBasketOrder()
    await cancel(token.priya, second.id)
    assert.equal((await waitFor(meera, (o) => o.id === second.id && o.status === 'CANCELLED')).finalTotalPaise, null)

    // Sentinels: events are delivered in order, so once Rohan and Arjun have received these
    // later orders, anything from the earlier Fresh Basket / Priya activity would already be here.
    const rohansOrder = (await placeOrder(token.priya, [{ productId: product['Sourdough Loaf'].id, quantity: 1 }])).body.orders[0]
    const arjunsOrder = (await placeOrder(token.arjun, [{ productId: product['Morning Blend'].id, quantity: 1 }])).body.orders[0]
    await waitFor(rohan, (o) => o.id === rohansOrder.id)
    await waitFor(arjun, (o) => o.id === arjunsOrder.id)

    assert.deepEqual(received.get(rohan)!.map((o) => o.id), [rohansOrder.id], 'Rohan only hears about Daily Pantry')
    assert.deepEqual(received.get(arjun)!.map((o) => o.id), [arjunsOrder.id], 'Arjun only hears about his own order')
    assert.ok(received.get(meera)!.every((o) => o.shop.name === 'Fresh Basket'))
    assert.ok(received.get(priya)!.every((o) => o.customer.id === user.priya.id))
  })

  test('a replayed checkout does not emit again', async () => {
    const meera = await connect(token.meera)
    const key = randomUUID()
    const milk = [{ productId: product['A2 Farm Milk'].id, quantity: 1 }]
    const first = (await placeOrder(token.priya, milk, key)).body.orders[0]
    await placeOrder(token.priya, milk, key)
    const sentinel = await freshBasketOrder()
    await waitFor(meera, (o) => o.id === sentinel.id)
    assert.deepEqual(received.get(meera)!.map((o) => o.id), [first.id, sentinel.id])
  })
})

describe('10. delivery details', () => {
  const milk = () => [{ productId: product['A2 Farm Milk'].id, quantity: 1 }]
  const me = async (customer: string) => (await api('GET', '/api/auth/me', { token: customer })).body.user
  const find = async (viewer: string, orderId: string) => (await listOrders(viewer)).find((o) => o.id === orderId)

  // Put Priya's seeded details back, whatever the tests above saved.
  after(async () => {
    await placeOrder(token.priya, milk())
    assert.deepEqual((await me(token.priya)).delivery, { flatNumber: 'A-402', block: 'Tower A', phone: '9000000001' })
  })

  test('missing or invalid delivery details -> 400, nothing created, profile untouched', async () => {
    const ordersBefore = (await listOrders(token.priya)).length
    const profileBefore = (await me(token.priya)).delivery
    const valid = { flatNumber: 'C-9', block: 'Tower C', phone: '9000000009', note: 'Call on arrival' }
    const invalid: [string, unknown][] = [
      ['delivery missing', undefined],
      ['delivery null', null],
      ['delivery not an object', 'A-402'],
      ['flatNumber missing', { ...valid, flatNumber: undefined }],
      ['flatNumber empty', { ...valid, flatNumber: '' }],
      ['flatNumber only spaces', { ...valid, flatNumber: '   ' }],
      ['flatNumber 21 characters', { ...valid, flatNumber: 'x'.repeat(21) }],
      ['flatNumber not a string', { ...valid, flatNumber: 402 }],
      ['phone missing', { ...valid, phone: undefined }],
      ['phone 9 digits', { ...valid, phone: '900000000' }],
      ['phone 11 digits', { ...valid, phone: '90000000011' }],
      ['phone with country code', { ...valid, phone: '+919000000009' }],
      ['phone with letters', { ...valid, phone: '90000o0009' }],
      ['phone with a space inside', { ...valid, phone: '90000 00009' }],
      ['phone as a number', { ...valid, phone: 9000000009 }],
      ['block 41 characters', { ...valid, block: 'x'.repeat(41) }],
      ['note 201 characters', { ...valid, note: 'x'.repeat(201) }],
    ]
    for (const [label, delivery] of invalid) {
      const response = await api('POST', '/api/orders', {
        token: token.priya,
        headers: { 'idempotency-key': randomUUID() },
        body: { items: milk(), delivery },
      })
      assert.equal(response.status, 400, label)
      assert.equal(typeof response.body.error, 'string', label)
    }
    assert.equal((await listOrders(token.priya)).length, ordersBefore)
    assert.deepEqual((await me(token.priya)).delivery, profileBefore)
  })

  test('values at the length limits are accepted and strings are trimmed', async () => {
    const response = await placeOrder(token.priya, milk(), randomUUID(), {
      flatNumber: `  ${'f'.repeat(20)}  `,
      block: ` ${'b'.repeat(40)} `,
      phone: ' 9000000003 ',
      note: ` ${'n'.repeat(200)} `,
    })
    assert.equal(response.status, 201)
    assert.deepEqual(response.body.orders[0].delivery, {
      flatNumber: 'f'.repeat(20),
      block: 'b'.repeat(40),
      phone: '9000000003',
      note: 'n'.repeat(200),
    })
  })

  test('optional block and note may be omitted, null or empty -> stored as null', async () => {
    for (const optional of [{}, { block: null, note: null }, { block: '', note: '' }, { block: '   ', note: '  ' }]) {
      const response = await placeOrder(token.priya, milk(), randomUUID(), {
        flatNumber: 'D-1',
        phone: '9000000004',
        ...optional,
      })
      assert.equal(response.status, 201)
      assert.deepEqual(response.body.orders[0].delivery, { flatNumber: 'D-1', block: null, phone: '9000000004', note: null })
    }
    assert.deepEqual((await me(token.priya)).delivery, { flatNumber: 'D-1', block: null, phone: '9000000004' })
  })

  test('the snapshot is on every order of the checkout and only that shop’s keeper can read it', async () => {
    const delivery = { flatNumber: 'E-55', block: 'Wing E', phone: '9000000005', note: 'Ring the bell twice' }
    const response = await placeOrder(
      token.priya,
      [...milk(), { productId: product['Sourdough Loaf'].id, quantity: 1 }],
      randomUUID(),
      delivery,
    )
    assert.equal(response.body.orders.length, 2)
    const byShop = Object.fromEntries(response.body.orders.map((order: Json) => [order.shop.name, order]))
    assert.deepEqual(byShop['Fresh Basket'].delivery, delivery)
    assert.deepEqual(byShop['Daily Pantry'].delivery, delivery)

    // Meera sees the Fresh Basket order with its address; she cannot see the Daily Pantry one, and vice versa.
    assert.deepEqual((await find(token.meera, byShop['Fresh Basket'].id)).delivery, delivery)
    assert.equal(await find(token.meera, byShop['Daily Pantry'].id), undefined)
    assert.deepEqual((await find(token.rohan, byShop['Daily Pantry'].id)).delivery, delivery)
    assert.equal(await find(token.rohan, byShop['Fresh Basket'].id), undefined)
    assert.equal(await find(token.zara, byShop['Fresh Basket'].id), undefined)

    // The only other way to obtain an Order is to act on it, and that is a 404 without any order data.
    const snoop = await decide(token.rohan, byShop['Fresh Basket'].id, { action: 'ACCEPT' })
    assert.deepEqual(snoop, { status: 404, body: { error: 'Order not found' } })
    // Another customer cannot see it either.
    assert.equal(await find(token.arjun, byShop['Fresh Basket'].id), undefined)

    // The decision response keeps the snapshot.
    const decided = await decide(token.meera, byShop['Fresh Basket'].id, { action: 'ACCEPT' })
    assert.deepEqual(decided.body.order.delivery, delivery)
  })

  test('checkout saves flat, block and phone (not the note) to the customer’s profile', async () => {
    const phone = `9${String(Date.now()).slice(-9)}` // different on every run, so the save is really observed
    const response = await placeOrder(token.arjun, milk(), randomUUID(), {
      flatNumber: 'B-17',
      block: 'Lake Wing',
      phone,
      note: 'Leave with security',
    })
    assert.equal(response.status, 201)
    assert.deepEqual((await me(token.arjun)).delivery, { flatNumber: 'B-17', block: 'Lake Wing', phone })

    // A fresh sign-in returns the saved details too.
    const signedIn = await login('arjun@example.test')
    assert.deepEqual(signedIn.body.user.delivery, { flatNumber: 'B-17', block: 'Lake Wing', phone })
  })

  test('a later checkout with a new address does not change an earlier order', async () => {
    const oldAddress = { flatNumber: 'F-1', block: 'Old Block', phone: '9000000006', note: 'first' }
    const newAddress = { flatNumber: 'G-2', block: null, phone: '9000000007', note: null }
    const earlier = (await placeOrder(token.priya, milk(), randomUUID(), oldAddress)).body.orders[0]
    const later = (await placeOrder(token.priya, milk(), randomUUID(), newAddress)).body.orders[0]

    assert.deepEqual(later.delivery, newAddress)
    assert.deepEqual(await find(token.priya, earlier.id), earlier)
    assert.deepEqual((await find(token.meera, earlier.id)).delivery, oldAddress)
    assert.deepEqual((await me(token.priya)).delivery, { flatNumber: 'G-2', block: null, phone: '9000000007' })
  })

  test('a replayed checkout with a different address changes neither the order nor the profile', async () => {
    const key = randomUUID()
    const original = { flatNumber: 'H-3', block: 'Tower H', phone: '9000000008', note: 'original' }
    const first = await placeOrder(token.priya, milk(), key, original)
    const replay = await placeOrder(token.priya, milk(), key, {
      flatNumber: 'Z-99',
      block: 'Elsewhere',
      phone: '9111111111',
      note: 'changed',
    })

    assert.equal(first.status, 201)
    assert.equal(replay.status, 200)
    assert.equal(replay.body.duplicate, true)
    assert.deepEqual(replay.body.orders, first.body.orders)
    assert.deepEqual(replay.body.orders[0].delivery, original)
    assert.deepEqual((await me(token.priya)).delivery, { flatNumber: 'H-3', block: 'Tower H', phone: '9000000008' })
  })
})

describe('11. inventory', () => {
  const freshBasketId = () => user.meera.shop.id
  const order = async (customer: string, lines: [Json, number][]) => {
    const response = await placeOrder(customer, lines.map(([item, quantity]) => ({ productId: item.id, quantity })))
    assert.equal(response.status, 201)
    return response.body.orders[0]
  }
  const statusOf = async (viewer: string, orderId: string) => (await listOrders(viewer)).find((o) => o.id === orderId).status

  test('a shopkeeper lists every product of their own shop, hidden ones included, sorted by name', async () => {
    const products = await shopProducts(token.meera)
    const names = products.map((item) => item.name)
    for (const name of ['A2 Farm Milk', 'Baby Spinach', 'Cherry Tomatoes', 'Robusta Bananas', 'Seasonal Strawberries']) {
      assert.ok(names.includes(name), name)
    }
    const seededNames = names.filter((name) => !name.startsWith(TEST_PREFIX) && !name.startsWith(TEST_PREFIX.toUpperCase()))
    assert.deepEqual(seededNames, [...seededNames].sort())
    assert.equal(products.find((item) => item.id === INACTIVE_PRODUCT_ID).active, false)
    assert.ok(!names.includes('Sourdough Loaf'), 'no products of another shop')

    const milk = products.find((item) => item.name === 'A2 Farm Milk')
    assert.deepEqual(Object.keys(milk).sort(), ['active', 'emoji', 'id', 'name', 'pricePaise', 'stock', 'unit', 'updatedAt'])
    assert.deepEqual(
      { ...milk, stock: null, updatedAt: null },
      { id: product['A2 Farm Milk'].id, name: 'A2 Farm Milk', unit: '1 L', pricePaise: 7400, emoji: '🥛', stock: null, active: true, updatedAt: null },
    )
    assert.ok(Number.isInteger(milk.stock) && milk.stock > 0 && milk.stock <= PLENTY)
    assert.ok(!Number.isNaN(Date.parse(milk.updatedAt)))
  })

  test('create, edit and hide a product; customers see each change in the catalogue', async () => {
    const name = `${TEST_PREFIX} ${RUN} Paneer`
    const response = await api('POST', '/api/shop/products', {
      token: token.meera,
      body: { name: `  ${name}  `, unit: ' 200 g ', pricePaise: 9000, emoji: ' 🧀 ', stock: 7 },
    })
    assert.equal(response.status, 201)
    const item = response.body.product
    created.push({ keeper: token.meera, id: item.id })
    assert.deepEqual({ ...item, id: null, updatedAt: null }, {
      id: null, name, unit: '200 g', pricePaise: 9000, emoji: '🧀', stock: 7, active: true, updatedAt: null,
    })
    assert.deepEqual((await shopProducts(token.meera)).find((p) => p.id === item.id), item)
    assert.deepEqual(await catalogProduct(token.priya, item.id), { id: item.id, name, unit: '200 g', pricePaise: 9000, emoji: '🧀', stock: 7 })

    // One field at a time: everything else is left alone.
    const priced = await patchProduct(token.meera, item.id, { pricePaise: 9900 })
    assert.equal(priced.status, 200)
    assert.deepEqual({ ...priced.body.product, updatedAt: null }, { ...item, pricePaise: 9900, updatedAt: null })

    const edited = await patchProduct(token.meera, item.id, { name: ` ${name} Fresh `, unit: '250 g', emoji: '🥛', stock: 12 })
    assert.deepEqual({ ...edited.body.product, updatedAt: null }, {
      id: item.id, name: `${name} Fresh`, unit: '250 g', pricePaise: 9900, emoji: '🥛', stock: 12, active: true, updatedAt: null,
    })
    assert.equal((await catalogProduct(token.arjun, item.id)).pricePaise, 9900, 'Fresh Basket also serves Arjun')

    // Hidden: gone from the catalogue, cannot be ordered, still in the shopkeeper's list.
    const hidden = await patchProduct(token.meera, item.id, { active: false })
    assert.equal(hidden.body.product.active, false)
    assert.equal(await catalogProduct(token.priya, item.id), undefined)
    const refused = await placeOrder(token.priya, [{ productId: item.id, quantity: 1 }])
    assert.equal(refused.status, 409)
    assert.deepEqual(refused.body.unavailableProductIds, [item.id])
    assert.deepEqual(refused.body.insufficientStock, [])
    assert.equal((await shopProducts(token.meera)).find((p) => p.id === item.id).active, false)

    // Listed again.
    await patchProduct(token.meera, item.id, { active: true })
    assert.equal((await placeOrder(token.priya, [{ productId: item.id, quantity: 1 }])).status, 201)
  })

  test('a product can be created hidden', async () => {
    const item = await createTestProduct(token.meera, { active: false })
    assert.equal(item.active, false)
    assert.equal(await catalogProduct(token.priya, item.id), undefined)
  })

  test('invalid products -> 400 and nothing is created or changed', async () => {
    const before = await shopProducts(token.meera)
    const valid = { name: `${TEST_PREFIX} ${RUN} invalid`, unit: '1 pc', pricePaise: 1000, emoji: '🧪', stock: 1 }
    const invalid: [string, Record<string, unknown>][] = [
      ['name empty', { name: '' }],
      ['name only spaces', { name: '   ' }],
      ['name 61 characters', { name: 'x'.repeat(61) }],
      ['name not a string', { name: 5 }],
      ['unit empty', { unit: '' }],
      ['unit 31 characters', { unit: 'x'.repeat(31) }],
      ['price below ₹1', { pricePaise: 99 }],
      ['price above ₹1,00,000', { pricePaise: 10_000_001 }],
      ['price fractional', { pricePaise: 100.5 }],
      ['price as text', { pricePaise: '1000' }],
      ['emoji empty', { emoji: '' }],
      ['emoji 9 characters', { emoji: 'abcdefghi' }],
      ['stock negative', { stock: -1 }],
      ['stock above 9999', { stock: 10_000 }],
      ['stock fractional', { stock: 1.5 }],
      ['active not a boolean', { active: 'yes' }],
    ]
    for (const [label, change] of invalid) {
      const create = await api('POST', '/api/shop/products', { token: token.meera, body: { ...valid, ...change } })
      assert.equal(create.status, 400, `create: ${label}`)
      assert.equal(typeof create.body.error, 'string')
      const patch = await patchProduct(token.meera, product['A2 Farm Milk'].id, change)
      assert.equal(patch.status, 400, `edit: ${label}`)
    }
    for (const missing of ['name', 'unit', 'pricePaise', 'emoji', 'stock']) {
      const create = await api('POST', '/api/shop/products', { token: token.meera, body: { ...valid, [missing]: undefined } })
      assert.equal(create.status, 400, `create without ${missing}`)
    }
    assert.equal((await api('POST', '/api/shop/products', { token: token.meera })).status, 400, 'create without a body')

    // PATCH needs at least one known field and a well-formed id.
    assert.equal((await patchProduct(token.meera, product['A2 Farm Milk'].id, {})).status, 400, 'empty body')
    assert.equal((await patchProduct(token.meera, product['A2 Farm Milk'].id, undefined)).status, 400, 'no body')
    assert.equal((await patchProduct(token.meera, product['A2 Farm Milk'].id, { shopId: user.rohan.shop.id })).status, 400, 'only unknown fields')
    assert.equal((await patchProduct(token.meera, 'not-a-uuid', { stock: 1 })).status, 400, 'malformed id')

    assert.deepEqual(await shopProducts(token.meera), before)
  })

  test('limits are inclusive, and a multi-part emoji counts as its characters, not its bytes', async () => {
    const item = await createTestProduct(token.meera, {
      name: `${TEST_PREFIX} ${RUN} ${'n'.repeat(60)}`.slice(0, 60),
      unit: 'u'.repeat(30),
      pricePaise: 100,
      emoji: '👩‍🍳',
      stock: 9999,
      active: false,
    })
    assert.equal(item.emoji, '👩‍🍳')
    assert.equal(item.name.length, 60)
    const top = await patchProduct(token.meera, item.id, { pricePaise: 10_000_000, stock: 0 })
    assert.equal(top.status, 200)
  })

  test('a name is unique within the shop, ignoring case -> 409; other shops may use it', async () => {
    const item = await createTestProduct(token.meera, { active: false })
    const other = await createTestProduct(token.meera, { active: false })
    const body = { unit: '1 pc', pricePaise: 1000, emoji: '🧪', stock: 1, active: false }

    for (const name of [item.name, item.name.toUpperCase(), `  ${item.name.toLowerCase()} `]) {
      const duplicate = await api('POST', '/api/shop/products', { token: token.meera, body: { ...body, name } })
      assert.equal(duplicate.status, 409, name)
      assert.equal(typeof duplicate.body.error, 'string')
    }
    const renamed = await patchProduct(token.meera, other.id, { name: item.name.toUpperCase() })
    assert.equal(renamed.status, 409)
    assert.equal((await shopProducts(token.meera)).find((p) => p.id === other.id).name, other.name)

    // Changing only the case of its own name is fine, and so is the same name in another shop.
    assert.equal((await patchProduct(token.meera, item.id, { name: item.name.toUpperCase() })).status, 200)
    const elsewhere = await api('POST', '/api/shop/products', { token: token.rohan, body: { ...body, name: item.name } })
    assert.equal(elsewhere.status, 201)
    created.push({ keeper: token.rohan, id: elsewhere.body.product.id })
  })

  test('another shop’s product -> 404 and untouched; customers -> 403; no token -> 401', async () => {
    const item = await createTestProduct(token.meera, { active: false })

    const foreign = await patchProduct(token.rohan, item.id, { pricePaise: 100, stock: 0, active: true })
    assert.deepEqual(foreign, { status: 404, body: { error: 'Product not found' } })
    assert.deepEqual(await patchProduct(token.rohan, randomUUID(), { stock: 1 }), foreign, 'same answer as a product that does not exist')
    assert.deepEqual((await shopProducts(token.meera)).find((p) => p.id === item.id), item)
    assert.ok(!(await shopProducts(token.rohan)).some((p) => p.id === item.id))

    for (const customer of [token.priya, token.arjun]) {
      assert.equal((await api('GET', '/api/shop/products', { token: customer })).status, 403)
      assert.equal((await api('POST', '/api/shop/products', { token: customer, body: { name: 'x', unit: 'x', pricePaise: 100, emoji: 'x', stock: 1 } })).status, 403)
      assert.equal((await patchProduct(customer, item.id, { stock: 1 })).status, 403)
    }
    assert.equal((await api('GET', '/api/shop/products')).status, 401)
    assert.equal((await api('PATCH', `/api/shop/products/${item.id}`, { body: { stock: 1 } })).status, 401)
  })

  test('price, name and unit changes apply to new orders; an existing order keeps its snapshot', async () => {
    const item = await createTestProduct(token.meera, { pricePaise: 5000, unit: '1 pc', emoji: '🧪' })
    const earlier = await order(token.priya, [[item, 2]])
    assert.equal(earlier.totalPaise, 10_000)

    await patchProduct(token.meera, item.id, { name: `${item.name} renamed`, unit: '2 pcs', emoji: '🎁', pricePaise: 8000 })
    const later = await order(token.priya, [[item, 2]])

    assert.equal(later.totalPaise, 16_000)
    assert.deepEqual(
      { name: later.items[0].name, unit: later.items[0].unit, emoji: later.items[0].emoji, unitPricePaise: later.items[0].unitPricePaise },
      { name: `${item.name} renamed`, unit: '2 pcs', emoji: '🎁', unitPricePaise: 8000 },
    )
    // The earlier order is byte-for-byte what it was, for the customer and for the shop.
    assert.deepEqual((await listOrders(token.priya)).find((o) => o.id === earlier.id), earlier)
    assert.equal(earlier.items[0].name, item.name)
    assert.equal(earlier.items[0].unitPricePaise, 5000)

    // ...and it is paid at the old price when accepted, even after the product is hidden.
    await patchProduct(token.meera, item.id, { active: false })
    const accepted = await decide(token.meera, earlier.id, { action: 'ACCEPT' })
    assert.equal(accepted.status, 200)
    assert.equal(accepted.body.order.finalTotalPaise, 10_000)
    assert.equal(accepted.body.order.items[0].name, item.name)
  })

  test('a sold-out product stays in the catalogue with stock 0 and cannot be ordered', async () => {
    const item = await createTestProduct(token.meera, { stock: 0 })
    assert.equal((await catalogProduct(token.priya, item.id)).stock, 0)

    const ordersBefore = (await listOrders(token.priya)).length
    const soldOut = await placeOrder(token.priya, [{ productId: item.id, quantity: 1 }])
    assert.equal(soldOut.status, 409)
    assert.equal(typeof soldOut.body.error, 'string')
    assert.deepEqual(soldOut.body.unavailableProductIds, [])
    assert.deepEqual(soldOut.body.insufficientStock, [{ productId: item.id, available: 0 }])

    // More than is left -> the response says how many are available; exactly what is left -> fine.
    await patchProduct(token.meera, item.id, { stock: 2 })
    const unknown = randomUUID()
    const tooMany = await placeOrder(token.priya, [
      { productId: item.id, quantity: 3 },
      { productId: product['A2 Farm Milk'].id, quantity: 1 },
      { productId: unknown, quantity: 1 },
    ])
    assert.equal(tooMany.status, 409)
    assert.deepEqual(tooMany.body.insufficientStock, [{ productId: item.id, available: 2 }])
    assert.deepEqual(tooMany.body.unavailableProductIds, [unknown], 'both lists are reported together')
    assert.equal((await listOrders(token.priya)).length, ordersBefore, 'nothing was created')

    assert.equal((await placeOrder(token.priya, [{ productId: item.id, quantity: 2 }])).status, 201)
  })

  test('stock is taken on acceptance only: accept and partial deduct, checkout, decline and cancel do not', async () => {
    const item = await createTestProduct(token.meera, { stock: 10 })

    const first = await order(token.priya, [[item, 3]])
    assert.equal(await stockOf(token.meera, item.id), 10, 'checkout does not reserve stock')
    assert.equal((await decide(token.meera, first.id, { action: 'ACCEPT' })).status, 200)
    assert.equal(await stockOf(token.meera, item.id), 7, 'accept takes the full quantity')

    const second = await order(token.priya, [[item, 3]])
    const partial = await decide(token.meera, second.id, {
      action: 'PARTIAL',
      items: [{ itemId: second.items[0].id, acceptedQuantity: 1 }],
    })
    assert.equal(partial.body.order.status, 'PARTIALLY_ACCEPTED')
    assert.equal(await stockOf(token.meera, item.id), 6, 'partial takes only what was accepted')

    const third = await order(token.priya, [[item, 3]])
    assert.equal((await decide(token.meera, third.id, { action: 'DECLINE' })).body.order.status, 'DECLINED')
    const fourth = await order(token.priya, [[item, 3]])
    assert.equal((await cancel(token.priya, fourth.id)).status, 200)
    const fifth = await order(token.priya, [[item, 3]])
    const allZero = await decide(token.meera, fifth.id, { action: 'PARTIAL', items: [{ itemId: fifth.items[0].id, acceptedQuantity: 0 }] })
    assert.equal(allZero.body.order.status, 'DECLINED')
    assert.equal(await stockOf(token.meera, item.id), 6, 'decline and cancel take nothing')

    assert.equal((await catalogProduct(token.priya, item.id)).stock, 6, 'customers see the remaining stock')
  })

  test('accepting more than is in stock -> 409 and nothing changes; a PARTIAL within stock then succeeds', async () => {
    const item = await createTestProduct(token.meera, { stock: 5 })
    const other = await createTestProduct(token.meera, { stock: 5 })
    const pending = await order(token.priya, [[item, 4], [other, 1]])
    const itemLine = pending.items.find((line: Json) => line.productId === item.id)
    const otherLine = pending.items.find((line: Json) => line.productId === other.id)
    await patchProduct(token.meera, item.id, { stock: 2 }) // some were sold over the counter meanwhile

    const partialOf = (quantity: number) => ({
      action: 'PARTIAL',
      items: [
        { itemId: itemLine.id, acceptedQuantity: quantity },
        { itemId: otherLine.id, acceptedQuantity: 1 },
      ],
    })
    for (const body of [{ action: 'ACCEPT' }, partialOf(3)]) {
      const response = await decide(token.meera, pending.id, body)
      assert.equal(response.status, 409)
      assert.equal(typeof response.body.error, 'string')
      assert.deepEqual(response.body.insufficientStock, [{ itemId: itemLine.id, productId: item.id, available: 2 }])
    }
    assert.deepEqual((await listOrders(token.meera)).find((o) => o.id === pending.id), pending, 'the order is untouched')
    assert.equal(await stockOf(token.meera, item.id), 2)
    assert.equal(await stockOf(token.meera, other.id), 5, 'the item that was in stock was not deducted either')

    const accepted = await decide(token.meera, pending.id, partialOf(2))
    assert.equal(accepted.status, 200)
    assert.equal(accepted.body.order.status, 'PARTIALLY_ACCEPTED')
    assert.equal(accepted.body.order.finalTotalPaise, 2 * 1000 + 1 * 1000)
    assert.equal(await stockOf(token.meera, item.id), 0)
    assert.equal(await stockOf(token.meera, other.id), 4)
  })

  test('two orders for the last unit accepted at the same moment -> exactly one succeeds, stock ends at 0', async () => {
    for (let round = 0; round < 3; round++) {
      const item = await createTestProduct(token.meera, { stock: 1 })
      // Both checkouts succeed: a pending order is a request, not a hold.
      const [priyas, arjuns] = [await order(token.priya, [[item, 1]]), await order(token.arjun, [[item, 1]])]

      const responses = await Promise.all([
        decide(token.meera, priyas.id, { action: 'ACCEPT' }),
        decide(token.meera, arjuns.id, { action: 'ACCEPT' }),
      ])
      assert.deepEqual(responses.map((r) => r.status).sort(), [200, 409])
      const loser = responses.find((r) => r.status === 409)!
      assert.equal(loser.body.insufficientStock[0].available, 0)
      assert.equal(await stockOf(token.meera, item.id), 0)
      assert.deepEqual([await statusOf(token.priya, priyas.id), await statusOf(token.arjun, arjuns.id)].sort(), ['ACCEPTED', 'PENDING'])
    }
  })

  describe('realtime', () => {
    type Heard = { event: string; data: Json }
    const sockets: Socket[] = []
    after(() => sockets.forEach((socket) => socket.close()))

    /** Opens a socket and records every inventory event it receives, in order. */
    function listen(authToken: string): Promise<Heard[]> {
      return new Promise((resolve, reject) => {
        const socket = io(BASE_URL, { auth: { token: authToken }, transports: ['websocket'], reconnection: false })
        const heard: Heard[] = []
        sockets.push(socket)
        for (const event of ['product:upsert', 'catalog:changed']) socket.on(event, (data) => heard.push({ event, data }))
        socket.once('connect', () => resolve(heard))
        socket.once('connect_error', reject)
      })
    }

    async function until(condition: () => boolean): Promise<void> {
      for (let waited = 0; waited < 3000; waited += 20) {
        if (condition()) return
        await new Promise((resolve) => setTimeout(resolve, 20))
      }
      assert.fail('timed out waiting for a realtime event')
    }

    const upserts = (heard: Heard[]) => heard.filter((h) => h.event === 'product:upsert').map((h) => h.data)
    const catalogChanges = (heard: Heard[]) => heard.filter((h) => h.event === 'catalog:changed').map((h) => h.data)

    test('product:upsert goes to the shop only; catalog:changed goes to the societies it serves only', async () => {
      const [meera, rohan, priya, arjun] = await Promise.all([token.meera, token.rohan, token.priya, token.arjun].map(listen))
      const freshBasket = { shopId: freshBasketId() }

      // 1 + 2: Meera adds two products.
      const first = await createTestProduct(token.meera, { stock: 10 })
      const second = await createTestProduct(token.meera, { stock: 10 })
      // 3: Meera edits one.
      const edited = (await patchProduct(token.meera, first.id, { pricePaise: 1500 })).body.product
      await until(() => upserts(meera).length === 3)
      assert.deepEqual(upserts(meera), [first, second, edited])

      // 4: one decision that takes stock from both products -> two product events, ONE catalogue event.
      const pending = await order(token.priya, [[first, 2], [second, 3]])
      assert.equal((await decide(token.meera, pending.id, { action: 'ACCEPT' })).status, 200)
      await until(() => upserts(meera).length === 5)
      const afterDecision = Object.fromEntries(upserts(meera).slice(3).map((item) => [item.id, item.stock]))
      assert.deepEqual(afterDecision, { [first.id]: 8, [second.id]: 7 })
      assert.deepEqual(upserts(meera)[3], (await shopProducts(token.meera)).find((p) => p.id === upserts(meera)[3].id))

      // A declined order changes no stock, so it announces nothing.
      const declined = await order(token.priya, [[first, 1]])
      await decide(token.meera, declined.id, { action: 'DECLINE' })

      // Sentinels: events arrive in order, so once these later ones are in, everything earlier is too.
      const butter = (await patchProduct(token.rohan, product['Salted Butter'].id, { stock: PLENTY })).body.product // Daily Pantry: Palm Grove only
      await patchProduct(token.zara, product['Morning Blend'].id, { stock: PLENTY }) // The Corner Deli: Lakeview only
      const dailyPantry = { shopId: user.rohan.shop.id }
      const cornerDeli = { shopId: user.zara.shop.id }
      await until(() => upserts(rohan).length >= 1)
      await until(() => catalogChanges(priya).some((c) => c.shopId === dailyPantry.shopId))
      await until(() => catalogChanges(arjun).some((c) => c.shopId === cornerDeli.shopId))

      // Fresh Basket serves both societies; Daily Pantry must not reach Arjun, nor the Deli Priya.
      assert.deepEqual(catalogChanges(priya), [freshBasket, freshBasket, freshBasket, freshBasket, dailyPantry])
      assert.deepEqual(catalogChanges(arjun), [freshBasket, freshBasket, freshBasket, freshBasket, cornerDeli])

      // Product details go to the owning shop and to nobody else.
      assert.deepEqual(upserts(rohan), [butter], 'Rohan hears only about Daily Pantry')
      assert.equal(upserts(meera).length, 5, 'Meera hears nothing about other shops, and nothing for the decline')
      assert.deepEqual(upserts(priya), [])
      assert.deepEqual(upserts(arjun), [])
      assert.deepEqual(catalogChanges(meera), [], 'shopkeepers are not in a society room')
    })
  })
})
