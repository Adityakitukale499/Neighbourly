import { useId, useState } from 'react'
import { AlertCircle } from 'lucide-react'
import { api } from '../api'
import { EMOJI_CHOICES, productDraft, validateProduct } from '../products'
import Modal from './Modal'

const FIELD_ORDER = ['name', 'unit', 'price', 'stock', 'emoji']

// Dialog to add a product (product = null) or edit one.
// onSaved(product) receives the server's copy; onGone() is called when the
// product being edited no longer exists.
export default function ProductForm({ product, onSaved, onGone, onClose }) {
  const id = useId()
  const [draft, setDraft] = useState(() => productDraft(product))
  const [errors, setErrors] = useState({})
  const [formError, setFormError] = useState(null)
  const [saving, setSaving] = useState(false)

  function change(name, value) {
    setDraft((current) => ({ ...current, [name]: value }))
    if (errors[name]) setErrors(({ [name]: _fixed, ...rest }) => rest)
  }

  function showErrors(found) {
    setErrors(found)
    const firstInvalid = FIELD_ORDER.find((name) => found[name])
    document.getElementById(`${id}-${firstInvalid}`)?.focus()
  }

  async function submit(event) {
    event.preventDefault()
    if (saving) return

    const { errors: found, values } = validateProduct(draft)
    if (Object.keys(found).length > 0) {
      showErrors(found)
      return
    }

    // An edit sends only what changed.
    const body = product
      ? Object.fromEntries(Object.entries(values).filter(([field, value]) => product[field] !== value))
      : values
    if (Object.keys(body).length === 0) {
      onClose()
      return
    }

    setSaving(true)
    setFormError(null)
    try {
      const result = product
        ? await api(`/api/shop/products/${product.id}`, { method: 'PATCH', body })
        : await api('/api/shop/products', { method: 'POST', body })
      onSaved(result.product)
    } catch (error) {
      setSaving(false)
      if (error.status === 409) showErrors({ name: 'You already have a product with this name.' })
      else if (error.status === 404 && product) onGone()
      else setFormError(error.message)
    }
  }

  function field(name, label, inputProps = {}) {
    const error = errors[name]
    return (
      <label className="field">
        <span>{label}</span>
        <input
          id={`${id}-${name}`}
          value={draft[name]}
          disabled={saving}
          aria-invalid={error ? 'true' : undefined}
          aria-describedby={error ? `${id}-${name}-error` : undefined}
          onChange={(event) => change(name, event.target.value)}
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
    <Modal title={product ? 'Edit product' : 'Add product'} onClose={saving ? () => {} : onClose}>
      <form onSubmit={submit} noValidate>
        <div className="modal-body product-form">
          {field('name', 'Name', { maxLength: 60, placeholder: 'A2 Farm Milk', autoComplete: 'off' })}
          <div className="form-row">
            {field('unit', 'Unit', { maxLength: 30, placeholder: '500 g, 1 L, Pack of 6', autoComplete: 'off' })}
            {field('price', 'Price (₹)', { inputMode: 'decimal', placeholder: '74 or 74.50', autoComplete: 'off' })}
            {field('stock', 'In stock', { inputMode: 'numeric', maxLength: 4, placeholder: '0', autoComplete: 'off' })}
          </div>

          <fieldset className="emoji-field">
            <legend>Picture</legend>
            <div className="emoji-grid">
              {EMOJI_CHOICES.map((emoji) => (
                <button
                  type="button"
                  key={emoji}
                  className={draft.emoji === emoji ? 'selected' : undefined}
                  aria-pressed={draft.emoji === emoji}
                  aria-label={`Use ${emoji}`}
                  disabled={saving}
                  onClick={() => change('emoji', emoji)}
                >
                  {emoji}
                </button>
              ))}
            </div>
            {field('emoji', 'Or type another emoji', { maxLength: 8, autoComplete: 'off' })}
          </fieldset>

          <p className="form-hint">
            Changes to the name, unit or price apply to new orders only. Orders already placed keep what the customer
            saw.
          </p>

          {formError && (
            <p className="form-error" role="alert">
              <AlertCircle size={15} />
              {formError}
            </p>
          )}
        </div>

        <footer className="modal-foot">
          <button type="button" className="button" disabled={saving} onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="button primary" disabled={saving}>
            {saving ? 'Saving…' : product ? 'Save changes' : 'Add product'}
          </button>
        </footer>
      </form>
    </Modal>
  )
}
