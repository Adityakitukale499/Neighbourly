import { Minus, Plus } from 'lucide-react'

// − value + control. `label` names the thing being counted for screen readers.
export default function QuantityStepper({ value, min = 0, max, onChange, label, disabled = false, suffix }) {
  return (
    <div className="quantity" role="group" aria-label={`Quantity of ${label}`}>
      <button
        type="button"
        aria-label={`Decrease ${label}`}
        disabled={disabled || value <= min}
        onClick={() => onChange(value - 1)}
      >
        <Minus size={14} />
      </button>
      <b aria-live="polite">
        {value}
        {suffix}
      </b>
      <button
        type="button"
        aria-label={`Increase ${label}`}
        disabled={disabled || value >= max}
        onClick={() => onChange(value + 1)}
      >
        <Plus size={14} />
      </button>
    </div>
  )
}
