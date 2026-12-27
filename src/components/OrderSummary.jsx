import { money } from '../format'

// Read-only pieces of an order, shared by the customer's order list and the
// shopkeeper's handled orders.

export function OrderLine({ item }) {
  const { quantity, acceptedQuantity: accepted, unitPricePaise } = item
  const decided = accepted !== null
  const reduced = decided && accepted < quantity
  const payableQuantity = decided ? accepted : quantity

  return (
    <div className={decided && accepted === 0 ? 'order-line rejected' : 'order-line'}>
      <span className="order-line-emoji" aria-hidden="true">
        {item.emoji}
      </span>
      <div>
        <b>{item.name}</b>
        <small>
          {item.unit} · {quantity} × {money(unitPricePaise)}
        </small>
        {reduced && (
          <small className="accepted-note">
            {accepted} of {quantity} accepted
          </small>
        )}
      </div>
      <strong>{money(payableQuantity * unitPricePaise)}</strong>
    </div>
  )
}

// Shows the requested total struck through next to the payable total whenever
// the two differ.
export function OrderTotal({ label, requestedPaise, payablePaise }) {
  const revised = payablePaise !== null && payablePaise !== requestedPaise

  return (
    <div className="order-total">
      <span>{label}</span>
      {revised && (
        <s>
          <span className="visually-hidden">Requested total </span>
          {money(requestedPaise)}
        </s>
      )}
      <b>{money(revised ? payablePaise : requestedPaise)}</b>
    </div>
  )
}
