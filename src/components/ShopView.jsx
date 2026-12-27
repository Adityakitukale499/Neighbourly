import { useMemo } from 'react'
import { Clock3 } from 'lucide-react'
import { api } from '../api'
import { useAuth } from '../auth'
import { isToday, money, orderNumber } from '../format'
import { useToast } from '../toast'
import { useNow } from '../useNow'
import LiveIndicator from './LiveIndicator'
import ShopOrderCard from './ShopOrderCard'

function decisionMessage(order) {
  const number = orderNumber(order)
  if (order.status === 'ACCEPTED') return `Order ${number} accepted. ${order.customer.name} has been notified.`
  if (order.status === 'DECLINED') return `Order ${number} declined. ${order.customer.name} has been notified.`
  return `Order ${number} partially accepted. The total is now ${money(order.finalTotalPaise)}.`
}

// orders, inventory: the results of useOrders and useInventory (see ShopApp).
export default function ShopView({ orders: orderList, inventory }) {
  const { user } = useAuth()
  const toast = useToast()
  const now = useNow()
  const { orders, status, merge, remove, reload } = orderList

  // Current stock per product, or null until the inventory has loaded. Without
  // it the order cards do not limit anything: the server is the authority.
  const stockByProductId = useMemo(
    () =>
      inventory.status === 'ready'
        ? new Map(inventory.products.map((product) => [product.id, product.stock]))
        : null,
    [inventory.status, inventory.products],
  )

  // Oldest pending first so no customer is left waiting behind newer orders.
  const pending = orders.filter((order) => order.status === 'PENDING').reverse()
  const handled = orders.filter((order) => order.status !== 'PENDING')
  const todayCount = orders.filter((order) => isToday(order.createdAt, now)).length
  // Only accepted and partially accepted orders have a payable total above zero.
  const confirmedPaise = handled.reduce((sum, order) => sum + (order.finalTotalPaise ?? 0), 0)

  async function decide(order, decision) {
    const number = orderNumber(order)
    try {
      const result = await api(`/api/orders/${order.id}/decision`, { method: 'POST', body: decision })
      merge(result.order)
      toast(decisionMessage(result.order), result.order.status === 'DECLINED' ? 'error' : 'success')
    } catch (error) {
      const short = error.data?.insufficientStock
      if (error.status === 409 && Array.isArray(short) && short.length > 0) {
        handleInsufficientStock(order, short)
      } else if (error.status === 409) {
        toast(`Order ${number} was already handled or cancelled by the customer. It has been refreshed.`, 'error')
        reload()
      } else if (error.status === 404) {
        remove(order.id)
        toast(`Order ${number} is no longer available.`, 'error')
      } else {
        toast(error.message, 'error')
      }
    }
  }

  // The server found less stock than we tried to accept. Adopt its counts so
  // the card lowers its quantities, and let the shopkeeper confirm again.
  function handleInsufficientStock(order, short) {
    const details = short.map(({ itemId, productId, available }) => {
      inventory.setStock(productId, available)
      const name = order.items.find((item) => item.id === itemId)?.name ?? 'An item'
      return available === 0 ? `${name} is out of stock` : `only ${available} of ${name} left`
    })
    inventory.reload()
    toast(
      `Not enough stock for order ${orderNumber(order)}: ${details.join(', ')}. Nothing was saved. Check the quantities and confirm again.`,
      'error',
    )
  }

  return (
    <>
      <header className="topbar portal-header">
        <div>
          <p className="eyebrow">SHOPKEEPER PORTAL{user.shop && ` · ${user.shop.name.toUpperCase()}`}</p>
          <h1>Order desk</h1>
          <p className="subtle">Only orders sent to your shop are visible here.</p>
        </div>
        <div className="top-actions">
          <LiveIndicator loading={status === 'loading'} />
        </div>
      </header>

      <section className="shop-body">
        <div className="desk-overview">
          <div>
            <h2>
              Incoming orders <span>{pending.length}</span>
            </h2>
            <p>
              {pending.length > 0
                ? 'Review each request and confirm what you can fulfil. Accepting takes the items out of your stock.'
                : 'All caught up — no new requests.'}
            </p>
          </div>
          <div className="desk-stats">
            <div>
              <small>ORDERS TODAY</small>
              <b>{todayCount}</b>
            </div>
            <div>
              <small>CONFIRMED VALUE</small>
              <b>{money(confirmedPaise)}</b>
            </div>
          </div>
        </div>

        {status === 'loading' && <p className="empty">Loading orders…</p>}

        {status === 'error' && (
          <div className="empty">
            <h3>We couldn’t load your orders</h3>
            <p>Check your connection and try again.</p>
            <button type="button" className="button primary" onClick={reload}>
              Try again
            </button>
          </div>
        )}

        {status === 'ready' && orders.length === 0 && (
          <div className="empty">
            <Clock3 size={32} />
            <h3>No orders yet</h3>
            <p>New orders appear here the moment a customer places them.</p>
          </div>
        )}

        {pending.length > 0 && (
          <div className="orders-list">
            {pending.map((order) => (
              <ShopOrderCard
                key={order.id}
                order={order}
                now={now}
                stockByProductId={stockByProductId}
                onDecide={decide}
              />
            ))}
          </div>
        )}

        {handled.length > 0 && (
          <>
            <h3 className="list-heading">Handled orders</h3>
            <div className="orders-list">
              {handled.map((order) => (
                <ShopOrderCard key={order.id} order={order} now={now} />
              ))}
            </div>
          </>
        )}
      </section>
    </>
  )
}
