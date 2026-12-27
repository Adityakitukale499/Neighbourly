import { pool } from './db.js'

export type CatalogShop = {
  id: string
  name: string
  category: string
  ownerName: string
  products: { id: string; name: string; unit: string; pricePaise: number; emoji: string; stock: number }[]
}

/** Shops that serve the given society, each with its listed products (sold-out ones included, with stock 0). */
export async function getCatalog(societyId: string): Promise<CatalogShop[]> {
  const { rows } = await pool.query<CatalogShop>(
    `SELECT s.id, s.name, s.category, owner.name AS "ownerName",
            COALESCE((SELECT json_agg(json_build_object(
                               'id', p.id,
                               'name', p.name,
                               'unit', p.unit,
                               'pricePaise', p.price_paise,
                               'emoji', p.emoji,
                               'stock', p.stock_quantity
                             ) ORDER BY lower(p.name), p.id)
                        FROM products p
                       WHERE p.shop_id = s.id AND p.active), '[]'::json) AS products
       FROM shops s
       JOIN shop_societies ss ON ss.shop_id = s.id
       JOIN shopkeepers sk ON sk.shop_id = s.id
       JOIN users owner ON owner.id = sk.user_id
      WHERE ss.society_id = $1
      ORDER BY s.name`,
    [societyId],
  )
  return rows
}
