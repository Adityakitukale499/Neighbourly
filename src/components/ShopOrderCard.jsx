import { useState } from 'react'
import { Ban, Check, MapPin, Phone, StickyNote, X } from 'lucide-react'
import { formatAddress } from '../delivery'
import { initials, money, orderNumber, relativeTime } from '../format'
import { OrderLine, OrderTotal } from './OrderSummary'
import QuantityStepper from './QuantityStepper'
import StatusBadge from './StatusBadge'

const OUTCOME_COPY = {
  ACCEPTED: 'Accepted — customer has been notified',
  PARTIALLY_ACCEPTED: 'Partially accepted — revised total sent to the customer',
  DECLINED: 'Declined — customer has been notified',
  CANCELLED: 'Cancelled by the customer before you responded',
}

// stockByProductId (Map or null) and onDecide are only needed while the order
// is pending.
export default function ShopOrderCard({ order, now, stockByProductId = null, onDecide }) {
  const isPending = order.status === 'PENDING'

  return (
    <article className={isPending ? 'order-card unread' : 'order-card'}>
      <div className="order-card-top">
        <div className="customer-dot" aria-hidden="true">
          {initials(order.customer.name)}
        </div>
        <div>
          <b>{order.customer.name}</b>
          <p>
            {orderNumber(order)} · {order.society.name} · {relativeTime(order.createdAt, now)}
          </p>
        </div>
        <StatusBadge status={order.status} role="SHOPKEEPER" />
      </div>

      {order.delivery && <DeliveryBlock delivery={order.delivery} societyName={order.society.name} />}

      {isPending ? (
        <DecisionForm order={order} stockByProductId={stockByProductId} onDecide={onDecide} />
      ) : (
        <Outcome order={order} />
      )}
    </article>
  )
}

// Everything the shopkeeper needs to get the order to the customer's door.
function DeliveryBlock({ delivery, societyName }) {
  return (
    <div className="delivery-block">
      <p>
        <MapPin size={14} aria-hidden="true" />
        <span>
          <span className="visually-hidden">Deliver to </span>
          <b>{formatAddress(delivery)}</b> · {societyName}
        </span>
      </p>
      <p>
        <Phone size={14} aria-hidden="true" />
        <a href={`tel:+91${delivery.phone}`} aria-label={`Call ${delivery.phone}`}>
          {delivery.phone}
        </a>
      </p>
      {delivery.note && (
        <p className="delivery-note">
          <StickyNote size={14} aria-hidden="true" />
          <span>
            <span className="visually-hidden">Note from the customer: </span>
            {delivery.note}
          </span>
        </p>
      )}
    </div>
  )
}

function Outcome({ order }) {
  const positive = order.status === 'ACCEPTED' || order.status === 'PARTIALLY_ACCEPTED'

  return (
    <>
      <div className="order-lines">
        {order.items.map((item) => (
          <OrderLine key={item.id} item={item} />
        ))}
      </div>
      <OrderTotal
        label={order.finalTotalPaise === null ? 'Requested total' : 'Final total'}
        requestedPaise={order.totalPaise}
        payablePaise={order.finalTotalPaise}
      />
      <div className={positive ? 'handled' : 'handled muted'}>
        {positive ? <Check size={16} /> : <Ban size={15} />}
        {OUTCOME_COPY[order.status]}
      </div>
    </>
  )
}

// Lets the shopkeeper choose how many of each line to accept and turns that
// choice into the matching decision.
//
// A line can never be set above what is in stock right now, so an order that
// asks for more than the shop has starts out as a partial acceptance. `wanted`
// keeps the shopkeeper's own choice (everything, by default) and the shown
// quantity is that choice limited by stock, which makes the card follow live
// stock changes in both directions.
function DecisionForm({ order, stockByProductId, onDecide }) {
  const [wanted, setWanted] = useState(() => Object.fromEntries(order.items.map((item) => [item.id, item.quantity])))
  const [confirmingDecline, setConfirmingDecline] = useState(false)
  const [sending, setSending] = useState(false)

  // Unknown stock (inventory not loaded) limits nothing; the server decides.
  const limits = Object.fromEntries(
    order.items.map((item) => [item.id, Math.min(item.quantity, stockByProductId?.get(item.productId) ?? item.quantity)]),
  )
  const accepted = Object.fromEntries(order.items.map((item) => [item.id, Math.min(wanted[item.id], limits[item.id])]))

  const acceptedTotalPaise = order.items.reduce((sum, item) => sum + accepted[item.id] * item.unitPricePaise, 0)
  const everything = order.items.every((item) => accepted[item.id] === item.quantity)
  const nothing = order.items.every((item) => accepted[item.id] === 0)

  async function send(decision) {
    setSending(true)
    await onDecide(order, decision)
    // Only reached with the card still pending when the request failed.
    setSending(false)
    setConfirmingDecline(false)
  }

  function sendSelection() {
    if (everything) return send({ action: 'ACCEPT' })
    if (nothing) return send({ action: 'DECLINE' })
    return send({
      action: 'PARTIAL',
      items: order.items.map((item) => ({ itemId: item.id, acceptedQuantity: accepted[item.id] })),
    })
  }

  return (
    <>
      <div className="order-lines">
        {order.items.map((item) => (
          <div className={accepted[item.id] === 0 ? 'order-line rejected' : 'order-line'} key={item.id}>
            <span className="order-line-emoji" aria-hidden="true">
              {item.emoji}
            </span>
            <div>
              <b>{item.name}</b>
              <small>
                {item.unit} · {item.quantity} × {money(item.unitPricePaise)}
              </small>
              {limits[item.id] < item.quantity && (
                <small className="stock-note">
                  {limits[item.id] === 0 ? 'Out of stock' : `Only ${limits[item.id]} in stock`}
                </small>
              )}
            </div>
            <QuantityStepper
              value={accepted[item.id]}
              max={limits[item.id]}
              suffix={` of ${item.quantity}`}
              disabled={sending}
              onChange={(quantity) => setWanted((current) => ({ ...current, [item.id]: quantity }))}
              label={`${item.name} to accept`}
            />
            <strong>{money(accepted[item.id] * item.unitPricePaise)}</strong>
          </div>
        ))}
      </div>

      <OrderTotal label="Recalculated total" requestedPaise={order.totalPaise} payablePaise={acceptedTotalPaise} />

      {confirmingDecline ? (
        <div className="order-actions">
          <span className="confirm-question">Decline the whole order?</span>
          <button type="button" className="keep" disabled={sending} onClick={() => setConfirmingDecline(false)}>
            Keep it
          </button>
          <button type="button" className="decline" disabled={sending} onClick={() => send({ action: 'DECLINE' })}>
            {sending ? 'Declining…' : 'Yes, decline'}
          </button>
        </div>
      ) : (
        <div className="order-actions">
          {!nothing && (
            <button type="button" className="decline" disabled={sending} onClick={() => setConfirmingDecline(true)}>
              <X size={16} />
              Decline
            </button>
          )}
          <button
            type="button"
            className={everything ? 'accept' : nothing ? 'decline' : 'partial'}
            disabled={sending}
            onClick={sendSelection}
          >
            {everything && <Check size={16} />}
            {nothing && <X size={16} />}
            {sending
              ? 'Sending…'
              : everything
                ? 'Accept order'
                : nothing
                  ? 'Decline order'
                  : `Accept partially — ${money(acceptedTotalPaise)}`}
          </button>
        </div>
      )}
    </>
  )
}
