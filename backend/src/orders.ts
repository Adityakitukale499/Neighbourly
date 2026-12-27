import type { PoolClient } from 'pg'
import { pool, transaction } from './db.js'
import { HttpError } from './errors.js'
import { SHOP_PRODUCT_COLUMNS, type ShopProduct } from './inventory.js'

export type Order = {
  id: string
  orderNumber: number
  status: 'PENDING' | 'ACCEPTED' | 'PARTIALLY_ACCEPTED' | 'DECLINED' | 'CANCELLED'
  customer: { id: string; name: string }
  society: { id: string; name: string }
  shop: { id: string; name: string }
  delivery: Delivery
  items: {
    id: string
    productId: string
    name: string
    unit: string
    emoji: string
    quantity: number
    acceptedQuantity: number | null
    unitPricePaise: number
  }[]
  totalPaise: number
  finalTotalPaise: number | null
  createdAt: Date
  updatedAt: Date
}

export type Delivery = { flatNumber: string; block: string | null; phone: string; note: string | null }

export type CartLine = { productId: string; quantity: number }

export type Decision =
  | { action: 'ACCEPT' }
  | { action: 'DECLINE' }
  | { action: 'PARTIAL'; items: { itemId: string; acceptedQuantity: number }[] }

type Actor = { id: string }

// ---- Reading ------------------------------------------------------------------------------

// The one place an Order DTO is built: every endpoint and the realtime event go through here.
const ORDER_SQL = `
  SELECT o.id,
         o.order_number::int AS "orderNumber",
         o.status,
         json_build_object('id', c.id, 'name', c.name) AS customer,
         json_build_object('id', so.id, 'name', so.name) AS society,
         json_build_object('id', sh.id, 'name', sh.name) AS shop,
         json_build_object(
           'flatNumber', o.delivery_flat_number,
           'block', o.delivery_block,
           'phone', o.delivery_phone,
           'note', o.delivery_note
         ) AS delivery,
         (SELECT json_agg(json_build_object(
                   'id', oi.id,
                   'productId', oi.product_id,
                   'name', oi.product_name,
                   'unit', oi.unit,
                   'emoji', oi.emoji,
                   'quantity', oi.quantity,
                   'acceptedQuantity', oi.accepted_quantity,
                   'unitPricePaise', oi.unit_price_paise
                 ) ORDER BY oi.product_name, oi.id)
            FROM order_items oi
           WHERE oi.order_id = o.id) AS items,
         o.total_paise AS "totalPaise",
         o.final_total_paise AS "finalTotalPaise",
         o.created_at AS "createdAt",
         o.updated_at AS "updatedAt"
  FROM orders o
  JOIN users c ON c.id = o.customer_id
  JOIN societies so ON so.id = o.society_id
  JOIN shops sh ON sh.id = o.shop_id`

async function selectOrders(where: string, params: unknown[]): Promise<Order[]> {
  const { rows } = await pool.query<Order>(
    `${ORDER_SQL} WHERE ${where} ORDER BY o.created_at DESC, o.order_number DESC`,
    params,
  )
  return rows
}

export const listCustomerOrders = (customerId: string) => selectOrders('o.customer_id = $1', [customerId])

export const listShopOrders = (shopId: string) => selectOrders('o.shop_id = $1', [shopId])

const listCheckoutOrders = (customerId: string, idempotencyKey: string) =>
  selectOrders('o.customer_id = $1 AND o.idempotency_key = $2', [customerId, idempotencyKey])

async function getOrder(id: string): Promise<Order> {
  const [order] = await selectOrders('o.id = $1', [id])
  return order
}

// ---- Checkout -----------------------------------------------------------------------------

/**
 * Turns a cart into one order per shop, all or nothing.
 * The delivery details are copied onto each order and saved as the customer's default.
 * Replaying the same idempotency key returns the original orders and changes nothing.
 */
export async function checkout(
  customer: { id: string; societyId: string },
  idempotencyKey: string,
  cart: CartLine[],
  delivery: Delivery,
): Promise<{ orders: Order[]; duplicate: boolean }> {
  let created: boolean
  try {
    created = await transaction((client) => insertOrders(client, customer, idempotencyKey, cart, delivery))
  } catch (error) {
    // Backstop: the unique constraint on (customer, key, shop) caught a duplicate the lock
    // below should already have prevented. Nothing was written, so answer as a replay.
    if ((error as { code?: string }).code !== '23505') throw error
    created = false
  }
  return { orders: await listCheckoutOrders(customer.id, idempotencyKey), duplicate: !created }
}

/** Returns false, writing nothing, if this checkout already happened. */
async function insertOrders(
  client: PoolClient,
  customer: { id: string; societyId: string },
  idempotencyKey: string,
  cart: CartLine[],
  delivery: Delivery,
): Promise<boolean> {
  // Serialise requests that carry the same customer + key. A double click or a client retry
  // waits here until the first request commits, then finds its orders in the check below.
  await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [
    `checkout:${customer.id}:${idempotencyKey}`,
  ])
  const existing = await client.query('SELECT 1 FROM orders WHERE customer_id = $1 AND idempotency_key = $2 LIMIT 1', [
    customer.id,
    idempotencyKey,
  ])
  if (existing.rowCount) return false

  // Only listed products from shops that serve the customer's society can be bought.
  // FOR SHARE keeps those rows unchanged until we commit, so what we read is what we snapshot.
  const { rows: products } = await client.query<{
    id: string
    shop_id: string
    price_paise: number
    stock_quantity: number
  }>(
    `SELECT p.id, p.shop_id, p.price_paise, p.stock_quantity
       FROM products p
       JOIN shop_societies ss ON ss.shop_id = p.shop_id AND ss.society_id = $2
      WHERE p.id = ANY($1::uuid[]) AND p.active
        FOR SHARE OF p`,
    [cart.map((line) => line.productId), customer.societyId],
  )
  const productById = new Map(products.map((product) => [product.id, product]))

  const unavailableProductIds = cart.map((line) => line.productId).filter((id) => !productById.has(id))
  // Stock is only checked here, not reserved: it is taken when the shopkeeper accepts.
  const insufficientStock = cart.flatMap((line) => {
    const available = productById.get(line.productId)?.stock_quantity
    return available !== undefined && line.quantity > available ? [{ productId: line.productId, available }] : []
  })
  if (unavailableProductIds.length > 0 || insufficientStock.length > 0) {
    throw new HttpError(409, 'Some items are unavailable or low on stock. Update your cart and try again.', {
      unavailableProductIds,
      insufficientStock,
    })
  }

  const linesByShop = new Map<string, (CartLine & { unitPricePaise: number })[]>()
  for (const line of cart) {
    const product = productById.get(line.productId)!
    const lines = linesByShop.get(product.shop_id) ?? []
    lines.push({ ...line, unitPricePaise: product.price_paise })
    linesByShop.set(product.shop_id, lines)
  }

  for (const [shopId, lines] of linesByShop) {
    const totalPaise = lines.reduce((sum, line) => sum + line.quantity * line.unitPricePaise, 0)
    const { rows } = await client.query<{ id: string }>(
      `INSERT INTO orders (customer_id, society_id, shop_id, idempotency_key, total_paise,
                           delivery_flat_number, delivery_block, delivery_phone, delivery_note)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       RETURNING id`,
      [
        customer.id,
        customer.societyId,
        shopId,
        idempotencyKey,
        totalPaise,
        delivery.flatNumber,
        delivery.block,
        delivery.phone,
        delivery.note,
      ],
    )
    const orderId = rows[0].id
    await client.query(
      `INSERT INTO order_items (order_id, product_id, quantity, unit_price_paise, product_name, unit, emoji)
       SELECT $1, p.id, line.quantity, p.price_paise, p.name, p.unit, p.emoji
         FROM unnest($2::uuid[], $3::int[]) AS line(product_id, quantity)
         JOIN products p ON p.id = line.product_id`,
      [orderId, lines.map((line) => line.productId), lines.map((line) => line.quantity)],
    )
    await recordStatus(client, orderId, customer)
  }

  // Remember the address for next time (the note belongs to this checkout only).
  await client.query('UPDATE users SET flat_number = $2, block = $3, phone = $4 WHERE id = $1', [
    customer.id,
    delivery.flatNumber,
    delivery.block,
    delivery.phone,
  ])
  return true
}

// ---- Decision and cancellation ------------------------------------------------------------

/**
 * Accept, decline or partially accept a pending order of the shopkeeper's own shop.
 * Accepted quantities are taken from stock in the same transaction; the products whose
 * stock changed are returned so the caller can announce them.
 */
export async function decideOrder(
  shopkeeper: Actor & { shopId: string },
  orderId: string,
  decision: Decision,
): Promise<{ order: Order; products: ShopProduct[] }> {
  const products = await transaction(async (client) => {
    await lockPendingOrder(client, orderId, 'shop_id', shopkeeper.shopId)

    const { rows: items } = await client.query<OrderItemRow>(
      'SELECT id, product_id, quantity FROM order_items WHERE order_id = $1',
      [orderId],
    )
    const lines = acceptedQuantities(items, decision)
    const changedProducts = await takeFromStock(
      client,
      lines.filter((line) => line.accepted > 0),
    )

    await client.query(
      `UPDATE order_items oi
          SET accepted_quantity = d.accepted
         FROM unnest($2::uuid[], $3::int[]) AS d(item_id, accepted)
        WHERE oi.id = d.item_id AND oi.order_id = $1`,
      [orderId, lines.map((line) => line.itemId), lines.map((line) => line.accepted)],
    )

    // Status and payable total are derived from the stored quantities, never taken from the client.
    await client.query(
      `UPDATE orders o
          SET status = CASE WHEN t.accepted = t.requested THEN 'ACCEPTED'
                            WHEN t.accepted = 0 THEN 'DECLINED'
                            ELSE 'PARTIALLY_ACCEPTED' END::order_status,
              final_total_paise = t.final_total,
              updated_at = now()
         FROM (SELECT sum(accepted_quantity) AS accepted,
                      sum(quantity) AS requested,
                      sum(accepted_quantity * unit_price_paise)::int AS final_total
                 FROM order_items
                WHERE order_id = $1) t
        WHERE o.id = $1`,
      [orderId],
    )
    await recordStatus(client, orderId, shopkeeper)
    return changedProducts
  })
  return { order: await getOrder(orderId), products }
}

/** A customer may withdraw their own order until the shopkeeper has decided. Stock is not involved. */
export async function cancelOrder(customer: Actor, orderId: string) {
  await transaction(async (client) => {
    await lockPendingOrder(client, orderId, 'customer_id', customer.id)
    await client.query(`UPDATE orders SET status = 'CANCELLED', updated_at = now() WHERE id = $1`, [orderId])
    await recordStatus(client, orderId, customer)
  })
  return getOrder(orderId)
}

/**
 * Locks the order row for the rest of the transaction. A decision and a cancellation racing
 * on the same order queue up here: the first one commits, the second then sees a status
 * that is no longer PENDING and gets 409.
 * Scoping by owner means someone else's order looks exactly like one that does not exist.
 */
async function lockPendingOrder(
  client: PoolClient,
  orderId: string,
  ownerColumn: 'shop_id' | 'customer_id',
  ownerId: string,
): Promise<void> {
  const { rows } = await client.query<{ status: Order['status'] }>(
    `SELECT status FROM orders WHERE id = $1 AND ${ownerColumn} = $2 FOR UPDATE`,
    [orderId, ownerId],
  )
  if (rows.length === 0) throw new HttpError(404, 'Order not found')
  if (rows[0].status !== 'PENDING') {
    throw new HttpError(409, `This order is already ${rows[0].status.toLowerCase().replace('_', ' ')}`)
  }
}

type OrderItemRow = { id: string; product_id: string; quantity: number }
type AcceptedLine = { itemId: string; productId: string; accepted: number }

/** How many of each item the shopkeeper is accepting. Rejects a PARTIAL list that does not match the order. */
function acceptedQuantities(items: OrderItemRow[], decision: Decision): AcceptedLine[] {
  if (decision.action !== 'PARTIAL') {
    return items.map((item) => ({
      itemId: item.id,
      productId: item.product_id,
      accepted: decision.action === 'ACCEPT' ? item.quantity : 0,
    }))
  }

  // The route has already rejected repeated item ids, so equal sizes + every id found = exact match.
  const itemById = new Map(items.map((item) => [item.id, item]))
  if (decision.items.length !== items.length || decision.items.some((line) => !itemById.has(line.itemId))) {
    throw new HttpError(400, 'A partial decision must list every item of the order exactly once')
  }
  return decision.items.map((line) => {
    const item = itemById.get(line.itemId)!
    if (line.acceptedQuantity > item.quantity) {
      throw new HttpError(400, 'Accepted quantity cannot be more than the quantity ordered')
    }
    return { itemId: item.id, productId: item.product_id, accepted: line.acceptedQuantity }
  })
}

/**
 * Deducts the accepted quantities from stock, or fails with 409 without changing anything.
 * The product rows are locked first, so two orders can never both take the last unit: the
 * second decision waits here and then sees the reduced stock. Locking in id order means two
 * decisions that share several products cannot deadlock each other.
 */
async function takeFromStock(client: PoolClient, accepted: AcceptedLine[]): Promise<ShopProduct[]> {
  if (accepted.length === 0) return []

  const { rows: stock } = await client.query<{ id: string; stock_quantity: number }>(
    'SELECT id, stock_quantity FROM products WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE',
    [accepted.map((line) => line.productId)],
  )
  const availableById = new Map(stock.map((product) => [product.id, product.stock_quantity]))

  const insufficientStock = accepted.flatMap((line) => {
    const available = availableById.get(line.productId)!
    return line.accepted > available ? [{ itemId: line.itemId, productId: line.productId, available }] : []
  })
  if (insufficientStock.length > 0) {
    throw new HttpError(409, 'Not enough stock to accept this order. Lower the quantities or restock, then try again.', {
      insufficientStock,
    })
  }

  const { rows } = await client.query<ShopProduct>(
    `UPDATE products
        SET stock_quantity = stock_quantity - taken.quantity, updated_at = now()
       FROM unnest($1::uuid[], $2::int[]) AS taken(product_id, quantity)
      WHERE products.id = taken.product_id
      RETURNING ${SHOP_PRODUCT_COLUMNS}`,
    [accepted.map((line) => line.productId), accepted.map((line) => line.accepted)],
  )
  return rows
}

/** Appends the order's current status to its audit trail. */
async function recordStatus(client: PoolClient, orderId: string, actor: Actor): Promise<void> {
  await client.query(
    `INSERT INTO order_status_history (order_id, status, actor_id)
     SELECT id, status, $2 FROM orders WHERE id = $1`,
    [orderId, actor.id],
  )
}
