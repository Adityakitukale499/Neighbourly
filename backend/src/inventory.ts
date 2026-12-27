import { pool } from './db.js'
import { HttpError } from './errors.js'

export type ShopProduct = {
  id: string
  name: string
  unit: string
  pricePaise: number
  emoji: string
  stock: number
  active: boolean
  updatedAt: Date
}

export type ProductInput = Omit<ShopProduct, 'id' | 'updatedAt'>

/** Column list that turns a `products` row into a ShopProduct. Also used by RETURNING clauses. */
export const SHOP_PRODUCT_COLUMNS = `
  id, name, unit, price_paise AS "pricePaise", emoji, stock_quantity AS stock, active, updated_at AS "updatedAt"`

/** Every product of the shop, hidden ones included. */
export async function listShopProducts(shopId: string): Promise<ShopProduct[]> {
  const { rows } = await pool.query<ShopProduct>(
    `SELECT ${SHOP_PRODUCT_COLUMNS} FROM products WHERE shop_id = $1 ORDER BY lower(name), id`,
    [shopId],
  )
  return rows
}

export async function createProduct(shopId: string, input: ProductInput): Promise<ShopProduct> {
  const { rows } = await uniqueName(input.name, () =>
    pool.query<ShopProduct>(
      `INSERT INTO products (shop_id, name, unit, price_paise, emoji, stock_quantity, active)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING ${SHOP_PRODUCT_COLUMNS}`,
      [shopId, input.name, input.unit, input.pricePaise, input.emoji, input.stock, input.active],
    ),
  )
  return rows[0]
}

/** Changes only the fields that were sent. Scoped by shop, so another shop's product is simply not found. */
export async function updateProduct(shopId: string, productId: string, changes: Partial<ProductInput>): Promise<ShopProduct> {
  const { rows } = await uniqueName(changes.name, () =>
    pool.query<ShopProduct>(
      `UPDATE products
          SET name = COALESCE($3, name),
              unit = COALESCE($4, unit),
              price_paise = COALESCE($5, price_paise),
              emoji = COALESCE($6, emoji),
              stock_quantity = COALESCE($7, stock_quantity),
              active = COALESCE($8, active),
              updated_at = now()
        WHERE id = $1 AND shop_id = $2
        RETURNING ${SHOP_PRODUCT_COLUMNS}`,
      [
        productId,
        shopId,
        changes.name ?? null,
        changes.unit ?? null,
        changes.pricePaise ?? null,
        changes.emoji ?? null,
        changes.stock ?? null,
        changes.active ?? null,
      ],
    ),
  )
  if (rows.length === 0) throw new HttpError(404, 'Product not found')
  return rows[0]
}

/** Societies whose customers can see this shop's catalogue. */
export async function servedSocietyIds(shopId: string): Promise<string[]> {
  const { rows } = await pool.query<{ society_id: string }>('SELECT society_id FROM shop_societies WHERE shop_id = $1', [shopId])
  return rows.map((row) => row.society_id)
}

// Names are unique per shop, ignoring case. The unique index is the check: unlike a
// "look first, then write", it cannot be beaten by two requests arriving together.
async function uniqueName<T>(name: string | undefined, write: () => Promise<T>): Promise<T> {
  try {
    return await write()
  } catch (error) {
    if ((error as { code?: string }).code !== '23505') throw error
    throw new HttpError(409, `Your shop already has a product named "${name}"`)
  }
}
