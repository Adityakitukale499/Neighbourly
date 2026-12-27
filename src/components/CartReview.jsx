import { useRef, useState } from 'react'
import { AlertCircle } from 'lucide-react'
import { validateDelivery } from '../delivery'
import { money, plural } from '../format'
import { maxQuantityFor } from '../useCart'
import DeliveryForm from './DeliveryForm'
import Modal from './Modal'
import QuantityStepper from './QuantityStepper'

const FIELD_ORDER = ['flatNumber', 'block', 'phone', 'note']

// groups: [{ shop, lines: [{ product, quantity }], subtotalPaise }]
// delivery: the form values { flatNumber, block, phone, note }
export default function CartReview({
  groups,
  totalPaise,
  societyName,
  delivery,
  hasSavedDelivery,
  placing,
  error,
  onQuantityChange,
  onDeliveryChange,
  onPlaceOrder,
  onClose,
}) {
  const bodyRef = useRef(null)
  const [errors, setErrors] = useState({})
  // Saved details are shown as a summary unless they need attention.
  const [editingAddress, setEditingAddress] = useState(
    () => !hasSavedDelivery || Object.keys(validateDelivery(delivery)).length > 0,
  )

  function changeField(name, value) {
    const cleaned = name === 'phone' ? value.replace(/\D/g, '').slice(0, 10) : value
    onDeliveryChange({ ...delivery, [name]: cleaned })
    if (errors[name]) setErrors(({ [name]: _fixed, ...rest }) => rest)
  }

  function submit() {
    const found = validateDelivery(delivery)
    setErrors(found)

    const firstInvalid = FIELD_ORDER.find((name) => found[name])
    if (!firstInvalid) {
      onPlaceOrder()
      return
    }
    setEditingAddress(true)
    // The field may only exist once the summary has been replaced by the form.
    requestAnimationFrame(() => {
      bodyRef.current?.querySelector(`[data-delivery-field="${firstInvalid}"]`)?.focus()
    })
  }

  return (
    <Modal title="Review your order" onClose={onClose}>
      <div className="modal-body" ref={bodyRef}>
        <p className="review-note">
          {groups.length === 1
            ? `${groups[0].shop.name} will receive this order and confirm what it can fulfil.`
            : `Each shop receives its own order, so this checkout creates ${plural(groups.length, 'order')}. Every shop confirms what it can fulfil.`}{' '}
          If a shop accepts only part of an order, its total is recalculated.
        </p>

        {groups.map(({ shop, lines, subtotalPaise }) => (
          <section className="review-group" key={shop.id}>
            <header>
              <h3>{shop.name}</h3>
              <b>{money(subtotalPaise)}</b>
            </header>
            {lines.map(({ product, quantity }) => (
              <div className="order-line" key={product.id}>
                <span className="order-line-emoji" aria-hidden="true">
                  {product.emoji}
                </span>
                <div>
                  <b>{product.name}</b>
                  <small>
                    {product.unit} · {money(product.pricePaise)} each
                  </small>
                </div>
                <QuantityStepper
                  value={quantity}
                  max={maxQuantityFor(product)}
                  disabled={placing}
                  onChange={(next) => onQuantityChange(product.id, next)}
                  label={product.name}
                />
                <strong>{money(product.pricePaise * quantity)}</strong>
              </div>
            ))}
          </section>
        ))}

        <DeliveryForm
          societyName={societyName}
          delivery={delivery}
          errors={errors}
          editing={editingAddress}
          disabled={placing}
          onEdit={() => setEditingAddress(true)}
          onChange={changeField}
        />

        {error && (
          <p className="form-error" role="alert">
            <AlertCircle size={15} />
            {error}
          </p>
        )}
      </div>

      <footer className="modal-foot">
        <div>
          <small>Order total</small>
          <b>{money(totalPaise)}</b>
        </div>
        <button type="button" className="button primary" disabled={placing} onClick={submit}>
          {placing ? 'Placing order…' : 'Place order'}
        </button>
      </footer>
    </Modal>
  )
}
