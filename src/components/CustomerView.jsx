import { useEffect, useMemo, useRef, useState } from 'react'
import { MapPin, Search, Store } from 'lucide-react'
import { api } from '../api'
import { useAuth } from '../auth'
import { deliveryDraft, deliveryPayload } from '../delivery'
import { isDecided, money, orderNumber, plural } from '../format'
import { useToast } from '../toast'
import { MAX_LINES, maxQuantityFor, useCart } from '../useCart'
import { useCatalog } from '../useCatalog'
import { useNow } from '../useNow'
import { useOrders } from '../useOrders'
import CartBar from './CartBar'
import CartReview from './CartReview'
import CustomerOrders from './CustomerOrders'
import ProductCard from './ProductCard'

function greeting() {
  const hour = new Date().getHours()
  if (hour < 12) return 'GOOD MORNING'
  if (hour < 17) return 'GOOD AFTERNOON'
  return 'GOOD EVENING'
}

function decisionMessage(order) {
  const shop = order.shop.name
  const number = orderNumber(order)
  if (order.status === 'ACCEPTED') return `${shop} accepted order ${number}.`
  if (order.status === 'DECLINED') return `${shop} declined order ${number}.`
  return `${shop} partially accepted order ${number}. New total ${money(order.finalTotalPaise)}.`
}

function listNames(names) {
  return new Intl.ListFormat('en', { type: 'conjunction' }).format(names)
}

// Says what was changed in the cart and why.
// changes: [{ productId, quantity, gone }] where quantity is the new quantity
// (0 = removed) and gone marks a product that is no longer sold at all.
function describeCartChanges(changes, productsById) {
  const nameOf = (change) => productsById.get(change.productId)?.product.name
  const gone = changes.filter((change) => change.gone)
  const soldOut = changes.filter((change) => !change.gone && change.quantity === 0)
  const lowered = changes.filter((change) => !change.gone && change.quantity > 0)
  const parts = []

  const goneNames = gone.map(nameOf).filter(Boolean)
  if (goneNames.length > 0) parts.push(`No longer available: ${listNames(goneNames)}.`)
  if (gone.length > goneNames.length) {
    const unnamed = gone.length - goneNames.length
    parts.push(`${plural(unnamed, 'item')} ${unnamed === 1 ? 'is' : 'are'} no longer available.`)
  }
  if (soldOut.length > 0) {
    parts.push(`Out of stock: ${listNames(soldOut.map((change) => nameOf(change) ?? 'an item'))}.`)
  }
  if (lowered.length > 0) {
    const details = lowered.map((change) => `${nameOf(change) ?? 'an item'} (now ${change.quantity})`)
    parts.push(`Lowered to what is in stock: ${listNames(details)}.`)
  }
  return parts.join(' ')
}

export default function CustomerView() {
  const { user, updateUser } = useAuth()
  const toast = useToast()
  const now = useNow()
  const catalog = useCatalog()
  const cart = useCart(user.id)

  const orders = useOrders((order, previous) => {
    // Only a shopkeeper's decision is news; our own actions report themselves.
    if (previous?.status === 'PENDING' && isDecided(order)) {
      toast(decisionMessage(order), order.status === 'DECLINED' ? 'error' : 'success')
    }
  })

  // Until the customer edits the form, it shows their saved details.
  const delivery = cart.delivery ?? deliveryDraft(user.delivery)

  const [query, setQuery] = useState('')
  const [reviewOpen, setReviewOpen] = useState(false)
  const [placing, setPlacing] = useState(false)
  const [checkoutError, setCheckoutError] = useState(null)
  const placingRef = useRef(false)
  const ordersSectionRef = useRef(null)

  const productsById = useMemo(() => {
    const index = new Map()
    for (const shop of catalog.shops) {
      for (const product of shop.products) index.set(product.id, { product, shop })
    }
    return index
  }, [catalog.shops])

  // Cart lines grouped by shop, in catalog order.
  const cartGroups = useMemo(() => {
    const groups = []
    for (const shop of catalog.shops) {
      const lines = shop.products
        .filter((product) => cart.items[product.id])
        .map((product) => ({ product, quantity: cart.items[product.id] }))
      if (lines.length === 0) continue
      const subtotalPaise = lines.reduce((sum, line) => sum + line.product.pricePaise * line.quantity, 0)
      groups.push({ shop, lines, subtotalPaise })
    }
    return groups
  }, [catalog.shops, cart.items])

  const cartLines = cartGroups.flatMap((group) => group.lines)
  const cartTotalPaise = cartGroups.reduce((sum, group) => sum + group.subtotalPaise, 0)

  // Keep the cart orderable: on load and after every catalogue refresh, drop
  // what is no longer sold or out of stock and lower what exceeds the stock.
  const { items: cartItems, setQuantities } = cart
  useEffect(() => {
    if (catalog.status !== 'ready') return
    const changes = []
    for (const [productId, quantity] of Object.entries(cartItems)) {
      const entry = productsById.get(productId)
      const max = entry ? maxQuantityFor(entry.product) : 0
      if (quantity > max) changes.push({ productId, quantity: max, gone: !entry })
    }
    if (changes.length === 0) return
    setQuantities(Object.fromEntries(changes.map((change) => [change.productId, change.quantity])))
    toast(`Your cart was updated. ${describeCartChanges(changes, productsById)}`, 'error')
  }, [catalog.status, productsById, cartItems, setQuantities, toast])

  // Emptying the cart from inside the review closes it for good.
  const cartIsEmpty = cartLines.length === 0
  useEffect(() => {
    if (cartIsEmpty) setReviewOpen(false)
  }, [cartIsEmpty])

  const search = query.trim().toLowerCase()
  const visibleShops = catalog.shops
    .map((shop) => {
      if (!search || shop.name.toLowerCase().includes(search)) return shop
      return { ...shop, products: shop.products.filter((product) => product.name.toLowerCase().includes(search)) }
    })
    .filter((shop) => shop.products.length > 0)

  function changeQuantity(productId, quantity) {
    if (!cart.items[productId] && cartLines.length >= MAX_LINES) {
      toast(`One checkout can hold up to ${MAX_LINES} different items.`, 'error')
      return
    }
    const entry = productsById.get(productId)
    setCheckoutError(null)
    cart.setQuantities({ [productId]: Math.min(quantity, entry ? maxQuantityFor(entry.product) : 0) })
  }

  function changeDelivery(nextDelivery) {
    setCheckoutError(null)
    cart.setDelivery(nextDelivery)
  }

  async function placeOrder() {
    // The ref closes the gap before React re-renders the disabled button. Even
    // if two requests did get out, they would carry the same Idempotency-Key.
    if (placingRef.current) return
    placingRef.current = true
    setPlacing(true)
    setCheckoutError(null)

    const checkoutDelivery = deliveryPayload(delivery)

    try {
      const result = await api('/api/orders', {
        method: 'POST',
        headers: { 'Idempotency-Key': cart.idempotencyKey },
        body: {
          items: cartLines.map((line) => ({ productId: line.product.id, quantity: line.quantity })),
          delivery: checkoutDelivery,
        },
      })

      orders.merge(result.orders)
      // The server saved these as the customer's default (the note is per
      // checkout), so the next checkout is prefilled without asking it again.
      const { flatNumber, block, phone } = checkoutDelivery
      updateUser({ delivery: { flatNumber, block, phone } })
      cart.clear()
      setReviewOpen(false)
      if (result.duplicate) {
        toast('This order was already placed. You can track it under Your orders.')
      } else if (result.orders.length === 1) {
        toast(`Order sent to ${result.orders[0].shop.name}.`)
      } else {
        toast(`${result.orders.length} orders sent, one to each shop.`)
      }
      ordersSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
    } catch (error) {
      const unavailable = [error.data?.unavailableProductIds].flat().filter(Boolean)
      const insufficient = [error.data?.insufficientStock].flat().filter(Boolean)
      if (error.status === 409 && unavailable.length + insufficient.length > 0) {
        handleRejectedItems(unavailable, insufficient)
      } else if (error.status === 0 || error.status >= 500) {
        // The cart and its key are untouched, so a retry cannot order twice.
        setCheckoutError(`${error.message} Your cart is saved and it is safe to try again: you will not be ordered twice.`)
      } else {
        setCheckoutError(error.message)
      }
    } finally {
      placingRef.current = false
      setPlacing(false)
    }
  }

  // The server refused the checkout because of these lines and created
  // nothing. Bring the cart in line with what it reported and say what changed.
  function handleRejectedItems(unavailableProductIds, insufficientStock) {
    const changes = [
      ...unavailableProductIds.map((productId) => ({ productId, quantity: 0, gone: true })),
      ...insufficientStock.map(({ productId, available }) => ({ productId, quantity: Math.max(0, available) })),
    ]
    const message = describeCartChanges(changes, productsById)
    const removed = new Set(changes.filter((change) => change.quantity === 0).map((change) => change.productId))

    cart.setQuantities(Object.fromEntries(changes.map((change) => [change.productId, change.quantity])))
    catalog.reload()

    if (cartLines.every((line) => removed.has(line.product.id))) {
      setReviewOpen(false)
      toast(`Nothing was ordered. ${message}`, 'error')
    } else {
      setCheckoutError(`${message} Nothing was ordered yet. Review your cart and place the order again.`)
    }
  }

  async function cancelOrder(order) {
    const number = orderNumber(order)
    try {
      const result = await api(`/api/orders/${order.id}/cancel`, { method: 'POST' })
      orders.merge(result.order)
      toast(`Order ${number} cancelled.`)
    } catch (error) {
      if (error.status === 409) {
        toast(`Order ${number} can no longer be cancelled because ${order.shop.name} has already responded.`, 'error')
        orders.reload()
      } else if (error.status === 404) {
        orders.remove(order.id)
        toast(`Order ${number} is no longer available.`, 'error')
      } else {
        toast(error.message, 'error')
      }
    }
  }

  function closeReview() {
    if (placing) return
    setReviewOpen(false)
    setCheckoutError(null)
  }

  const firstName = user.name.split(' ')[0].toUpperCase()

  return (
    <>
      <header className="topbar">
        <div>
          <p className="eyebrow">
            {greeting()}, {firstName}
          </p>
          <h1>Your neighbourhood, at your door.</h1>
        </div>
        {user.society && (
          <div className="top-actions">
            <span className="location">
              <MapPin size={16} />
              {user.society.name}
            </span>
          </div>
        )}
      </header>

      <section className="hero-banner">
        <div>
          <span className="pill">
            <span /> LOCAL SHOPS
          </span>
          <h2>
            Little things. <em>Big difference.</em>
          </h2>
          <p>Fresh essentials from people who know your street.</p>
        </div>
        <div className="hero-illustration" aria-hidden="true">
          <div className="sun" />
          <div className="bag">
            N<span>✦</span>
          </div>
          <div className="orange">🍊</div>
          <div className="leaf-shape">🌿</div>
        </div>
      </section>

      <div className="content-grid">
        <section className="products" aria-labelledby="products-heading">
          <div className="section-head">
            <div>
              <p className="eyebrow">FROM SHOPS THAT SERVE YOUR SOCIETY</p>
              <h2 id="products-heading">Today’s essentials</h2>
            </div>
          </div>

          <label className="search">
            <Search size={18} />
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search products or shops"
              aria-label="Search products or shops"
            />
          </label>

          {catalog.status === 'loading' && <p className="empty">Loading today’s essentials…</p>}

          {catalog.status === 'error' && (
            <div className="empty">
              <h3>We couldn’t load the shops</h3>
              <p>Check your connection and try again.</p>
              <button type="button" className="button primary" onClick={catalog.retry}>
                Try again
              </button>
            </div>
          )}

          {catalog.status === 'ready' && catalog.shops.length === 0 && (
            <div className="empty">
              <Store size={32} />
              <h3>No shops serve your society yet</h3>
              <p>Products will appear here as soon as a shop starts serving it.</p>
            </div>
          )}

          {catalog.status === 'ready' && catalog.shops.length > 0 && visibleShops.length === 0 && (
            <div className="empty">
              <h3>Nothing matches “{query.trim()}”</h3>
              <p>Try a different product or shop name.</p>
              <button type="button" className="button" onClick={() => setQuery('')}>
                Clear search
              </button>
            </div>
          )}

          {visibleShops.map((shop) => (
            <section className="shop-group" key={shop.id} aria-label={shop.name}>
              <header className="shop-group-head">
                <h3>{shop.name}</h3>
                <p>
                  {shop.category} · run by {shop.ownerName}
                </p>
              </header>
              <div className="product-grid">
                {shop.products.map((product) => (
                  <ProductCard
                    key={product.id}
                    product={product}
                    shopName={shop.name}
                    quantity={cart.items[product.id] ?? 0}
                    onQuantityChange={(quantity) => changeQuantity(product.id, quantity)}
                  />
                ))}
              </div>
            </section>
          ))}
        </section>

        <aside className="right-rail" ref={ordersSectionRef}>
          <CustomerOrders
            orders={orders.orders}
            status={orders.status}
            now={now}
            onCancel={cancelOrder}
            onRetry={orders.reload}
          />
        </aside>
      </div>

      {!cartIsEmpty && (
        <CartBar
          lines={cartLines}
          shopCount={cartGroups.length}
          totalPaise={cartTotalPaise}
          onReview={() => setReviewOpen(true)}
        />
      )}

      {reviewOpen && !cartIsEmpty && (
        <CartReview
          groups={cartGroups}
          totalPaise={cartTotalPaise}
          societyName={user.society?.name}
          delivery={delivery}
          hasSavedDelivery={Boolean(user.delivery)}
          onDeliveryChange={changeDelivery}
          placing={placing}
          error={checkoutError}
          onQuantityChange={changeQuantity}
          onPlaceOrder={placeOrder}
          onClose={closeReview}
        />
      )}
    </>
  )
}
