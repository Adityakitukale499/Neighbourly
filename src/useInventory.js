import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from './api'
import { useSocketEvent } from './socket'

function byName(a, b) {
  return a.name.localeCompare(b.name, 'en', { sensitivity: 'base' })
}

// Every product of the signed-in shopkeeper's shop, kept current over
// Socket.IO. Like orders, all sources (list fetch, `product:upsert` events,
// responses to our own saves) pass through one merge by id that ignores a copy
// older than the one held, so a slow response can never undo newer stock.
export function useInventory() {
  const [products, setProducts] = useState([])
  const [status, setStatus] = useState('loading') // 'loading' | 'ready' | 'error'
  const productsRef = useRef([])

  const replaceAll = useCallback((next) => {
    productsRef.current = next
    setProducts(next)
  }, [])

  const merge = useCallback(
    (incoming) => {
      const byId = new Map(productsRef.current.map((product) => [product.id, product]))
      for (const product of [incoming].flat()) {
        const held = byId.get(product.id)
        if (held && Date.parse(product.updatedAt) < Date.parse(held.updatedAt)) continue
        byId.set(product.id, product)
      }
      replaceAll([...byId.values()].sort(byName))
    },
    [replaceAll],
  )

  const remove = useCallback(
    (productId) => replaceAll(productsRef.current.filter((product) => product.id !== productId)),
    [replaceAll],
  )

  // For stock counts the server reports outside a ShopProduct (a 409 on a
  // decision). The next event or fetch for the product supersedes it.
  const setStock = useCallback(
    (productId, stock) =>
      replaceAll(productsRef.current.map((product) => (product.id === productId ? { ...product, stock } : product))),
    [replaceAll],
  )

  const reload = useCallback(async () => {
    try {
      merge(await api('/api/shop/products'))
      setStatus('ready')
    } catch {
      setStatus((current) => (current === 'ready' ? current : 'error'))
    }
  }, [merge])

  useEffect(() => {
    reload()
  }, [reload])
  useSocketEvent('connect', reload)
  useSocketEvent('product:upsert', merge)

  const retry = useCallback(() => {
    setStatus('loading')
    reload()
  }, [reload])

  return { products, status, merge, remove, setStock, reload, retry }
}
