import { useCallback, useEffect, useState } from 'react'

export const MAX_QUANTITY = 20
export const MAX_LINES = 50

// The most of a product one checkout may ask for. A catalogue from a server
// without stock tracking has no `stock`, which means no stock limit.
export function maxQuantityFor(product) {
  return Math.min(MAX_QUANTITY, product.stock ?? MAX_QUANTITY)
}

const EMPTY_CART = { items: {}, delivery: null, idempotencyKey: null }
const DELIVERY_FIELDS = ['flatNumber', 'block', 'phone', 'note']

// crypto.randomUUID only exists on secure origins (https or localhost).
function newIdempotencyKey() {
  if (crypto.randomUUID) return crypto.randomUUID()
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  bytes[6] = (bytes[6] & 0x0f) | 0x40
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  const hex = [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

function loadCart(storageKey) {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey))
    const items = Object.fromEntries(
      Object.entries(saved.items).filter(
        ([, quantity]) => Number.isInteger(quantity) && quantity >= 1 && quantity <= MAX_QUANTITY,
      ),
    )
    if (Object.keys(items).length === 0) return EMPTY_CART
    const delivery = saved.delivery
    return {
      items,
      delivery: delivery && DELIVERY_FIELDS.every((field) => typeof delivery[field] === 'string') ? delivery : null,
      idempotencyKey: typeof saved.idempotencyKey === 'string' ? saved.idempotencyKey : newIdempotencyKey(),
    }
  } catch {
    return EMPTY_CART
  }
}

// The checkout in progress, saved per user: the cart ({ productId: quantity }),
// the delivery form as typed (null until the customer edits it) and the
// Idempotency-Key for the request.
//
// The key identifies "this exact checkout": every change to the items or to
// the delivery details creates a new key, and nothing else does. A retry of
// the same checkout (double click, timeout, lost connection, reload while the
// request was in flight) therefore sends the same key and the server returns
// the original orders instead of creating new ones. An edited cart, or an
// address corrected after a failed attempt, is a new request and must not be
// answered as a replay of the old one.
export function useCart(userId) {
  const storageKey = `neighbourly.cart.${userId}`
  const [cart, setCart] = useState(() => loadCart(storageKey))

  useEffect(() => {
    try {
      localStorage.setItem(storageKey, JSON.stringify(cart))
    } catch {
      // Storage full or blocked: the cart still works for this page view.
    }
  }, [storageKey, cart])

  // changes: { productId: quantity }; a quantity of 0 removes the line.
  const setQuantities = useCallback((changes) => {
    setCart((current) => {
      const items = { ...current.items }
      for (const [productId, quantity] of Object.entries(changes)) {
        const next = Math.max(0, Math.min(MAX_QUANTITY, quantity))
        if (next === 0) delete items[productId]
        else items[productId] = next
      }
      const unchanged =
        Object.keys(items).length === Object.keys(current.items).length &&
        Object.entries(items).every(([productId, quantity]) => current.items[productId] === quantity)
      if (unchanged) return current

      // An emptied cart keeps the delivery form in case the customer carries on.
      const empty = Object.keys(items).length === 0
      return { ...current, items, idempotencyKey: empty ? null : newIdempotencyKey() }
    })
  }, [])

  const setDelivery = useCallback((delivery) => {
    setCart((current) => ({
      ...current,
      delivery,
      idempotencyKey: Object.keys(current.items).length === 0 ? null : newIdempotencyKey(),
    }))
  }, [])

  const clear = useCallback(() => setCart(EMPTY_CART), [])

  return { ...cart, setQuantities, setDelivery, clear }
}
