import { money, plural } from '../format'

export default function CartBar({ lines, shopCount, totalPaise, onReview }) {
  const units = lines.reduce((sum, line) => sum + line.quantity, 0)

  return (
    <div className="cart-bar">
      <div className="cart-count" aria-label={`${plural(units, 'unit')} in cart`}>
        {units}
      </div>
      <div>
        <b>
          {plural(lines.length, 'item')} from {plural(shopCount, 'shop')}
        </b>
        <small>Each shop confirms what it can fulfil</small>
      </div>
      <strong>{money(totalPaise)}</strong>
      <button type="button" onClick={onReview}>
        Review order <span aria-hidden="true">→</span>
      </button>
    </div>
  )
}
