import { useState } from 'react'
import { PackageCheck } from 'lucide-react'
import { formatAddress } from '../delivery'
import { orderNumber, relativeTime } from '../format'
import { useSocketConnected } from '../socket'
import { OrderLine, OrderTotal } from './OrderSummary'
import StatusBadge from './StatusBadge'

const STATUS_COPY = {
  PENDING: 'The shop is reviewing your order.',
  ACCEPTED: 'The shop accepted everything you asked for.',
  PARTIALLY_ACCEPTED: 'The shop could fulfil only part of this order. You pay the revised total.',
  DECLINED: 'The shop could not fulfil this order. Nothing is payable.',
  CANCELLED: 'You cancelled this order.',
}

export default function CustomerOrders({ orders, status, now, onCancel, onRetry }) {
  const connected = useSocketConnected()

  return (
    <section className="your-orders" aria-labelledby="your-orders-heading">
      <div className="section-head">
        <h3 id="your-orders-heading">Your orders</h3>
        {status === 'ready' && !connected && <span className="live offline">Reconnecting…</span>}
      </div>

      {status === 'loading' && <p className="rail-message">Loading your orders…</p>}

      {status === 'error' && (
        <div className="rail-message">
          <p>We couldn’t load your orders.</p>
          <button type="button" className="text-button" onClick={onRetry}>
            Try again
          </button>
        </div>
      )}

      {status === 'ready' && orders.length === 0 && (
        <div className="rail-message">
          <PackageCheck size={26} />
          <p>No orders yet. Add a few essentials and they will show up here.</p>
        </div>
      )}

      {orders.map((order) => (
        <CustomerOrderCard key={order.id} order={order} now={now} onCancel={onCancel} />
      ))}
    </section>
  )
}

function CustomerOrderCard({ order, now, onCancel }) {
  const [confirming, setConfirming] = useState(false)
  const [cancelling, setCancelling] = useState(false)
  const isPending = order.status === 'PENDING'

  async function cancel() {
    setCancelling(true)
    await onCancel(order)
    setCancelling(false)
    setConfirming(false)
  }

  return (
    <article className={isPending ? 'order-card unread' : 'order-card'}>
      <div className="order-card-top">
        <div>
          <b>{orderNumber(order)}</b>
          <p>
            {order.shop.name} · {relativeTime(order.createdAt, now)}
          </p>
        </div>
        <StatusBadge status={order.status} role="CUSTOMER" />
      </div>

      <div className="order-lines">
        {order.items.map((item) => (
          <OrderLine key={item.id} item={item} />
        ))}
      </div>

      <OrderTotal
        label={order.finalTotalPaise === null ? 'Total' : 'Total to pay'}
        requestedPaise={order.totalPaise}
        payablePaise={order.finalTotalPaise}
      />
      {order.delivery && (
        <p className="deliver-to">
          Deliver to {formatAddress(order.delivery)}
          {order.delivery.note && <span> · “{order.delivery.note}”</span>}
        </p>
      )}
      <p className="status-copy">{STATUS_COPY[order.status]}</p>

      {isPending && !confirming && (
        <div className="order-actions">
          <button type="button" className="decline" onClick={() => setConfirming(true)}>
            Cancel order
          </button>
        </div>
      )}

      {isPending && confirming && (
        <div className="order-actions">
          <span className="confirm-question">Cancel this order?</span>
          <button type="button" className="keep" disabled={cancelling} onClick={() => setConfirming(false)}>
            Keep it
          </button>
          <button type="button" className="decline" disabled={cancelling} onClick={cancel}>
            {cancelling ? 'Cancelling…' : 'Yes, cancel'}
          </button>
        </div>
      )}
    </article>
  )
}
