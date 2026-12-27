import { useEffect, useRef, useState } from 'react'
import { Minus, Plus } from 'lucide-react'
import { MAX_STOCK } from '../products'

const COMMIT_AFTER_MS = 600

// − [number] + for a stock count. Changes are collected here and reported once
// through onCommit(stock): shortly after the last − / + press, or when a typed
// number is confirmed with Enter or by leaving the field. Holding + therefore
// sends one request with the final count, not one per press.
export default function StockControl({ value, label, onCommit }) {
  // The number being edited, as text; null while showing the saved value.
  const [draft, setDraft] = useState(null)
  const timerRef = useRef(null)
  const latestRef = useRef({ draft, value, onCommit })
  useEffect(() => {
    latestRef.current = { draft, value, onCommit }
  })

  function commit() {
    clearTimeout(timerRef.current)
    timerRef.current = null
    const current = latestRef.current
    if (current.draft === null) return
    setDraft(null)
    // An emptied field goes back to the saved value.
    if (current.draft === '') return
    const stock = Math.min(MAX_STOCK, Number(current.draft))
    if (stock !== current.value) current.onCommit(stock)
  }

  // A change still waiting for its timer is sent when the row goes away.
  const commitRef = useRef(commit)
  useEffect(() => {
    commitRef.current = commit
  })
  useEffect(() => () => timerRef.current && commitRef.current(), [])

  const shown = draft ?? String(value)
  const number = shown === '' ? value : Number(shown)

  function step(amount) {
    const next = Math.max(0, Math.min(MAX_STOCK, number + amount))
    setDraft(String(next))
    clearTimeout(timerRef.current)
    timerRef.current = setTimeout(() => commitRef.current(), COMMIT_AFTER_MS)
  }

  function type(event) {
    clearTimeout(timerRef.current)
    timerRef.current = null
    setDraft(event.target.value.replace(/\D/g, '').slice(0, 4))
  }

  return (
    <div className="quantity stock-control" role="group" aria-label={`Stock of ${label}`}>
      <button type="button" aria-label={`Decrease stock of ${label}`} disabled={number <= 0} onClick={() => step(-1)}>
        <Minus size={14} />
      </button>
      <input
        type="text"
        inputMode="numeric"
        aria-label={`Units of ${label} in stock`}
        value={shown}
        onChange={type}
        onBlur={commit}
        onKeyDown={(event) => event.key === 'Enter' && commit()}
      />
      <button
        type="button"
        aria-label={`Increase stock of ${label}`}
        disabled={number >= MAX_STOCK}
        onClick={() => step(1)}
      >
        <Plus size={14} />
      </button>
    </div>
  )
}
