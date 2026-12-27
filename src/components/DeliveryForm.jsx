import { useId } from 'react'
import { MapPin } from 'lucide-react'
import { DELIVERY_LIMITS, formatAddress } from '../delivery'

// The "Deliver to" part of checkout. With saved details it starts as a one-line
// summary; `editing` reveals the address fields. The note is asked every time
// because it belongs to a single checkout.
export default function DeliveryForm({ societyName, delivery, errors, editing, disabled, onEdit, onChange }) {
  const id = useId()

  function field(name, label, { optional = false, ...inputProps } = {}) {
    const error = errors[name]
    return (
      <label className="field">
        <span>
          {label}
          {optional && <em> (optional)</em>}
        </span>
        <input
          id={`${id}-${name}`}
          data-delivery-field={name}
          value={delivery[name]}
          maxLength={DELIVERY_LIMITS[name]}
          disabled={disabled}
          aria-invalid={error ? 'true' : undefined}
          aria-describedby={error ? `${id}-${name}-error` : undefined}
          onChange={(event) => onChange(name, event.target.value)}
          {...inputProps}
        />
        {error && (
          <small className="field-error" id={`${id}-${name}-error`}>
            {error}
          </small>
        )}
      </label>
    )
  }

  return (
    <section className="deliver-form" aria-labelledby={`${id}-heading`}>
      <header>
        <h3 id={`${id}-heading`}>Deliver to</h3>
        {societyName && (
          <span className="deliver-society">
            <MapPin size={13} aria-hidden="true" />
            {societyName}
          </span>
        )}
      </header>

      {editing ? (
        <div className="deliver-fields">
          {field('flatNumber', 'Flat / house number', { autoComplete: 'address-line1', placeholder: 'A-402' })}
          {field('block', 'Tower / wing / block', {
            optional: true,
            autoComplete: 'address-line2',
            placeholder: 'Tower A',
          })}
          {field('phone', 'Mobile number', {
            type: 'tel',
            inputMode: 'numeric',
            autoComplete: 'tel-national',
            placeholder: '10-digit number',
          })}
        </div>
      ) : (
        <div className="deliver-summary">
          <p>
            <b>{formatAddress(delivery)}</b> · {delivery.phone}
          </p>
          <button type="button" className="text-button" disabled={disabled} onClick={onEdit}>
            Change
          </button>
        </div>
      )}

      {field('note', 'Note for the shop', { optional: true, placeholder: 'Ring the bell twice' })}
    </section>
  )
}
