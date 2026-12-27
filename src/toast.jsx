import { createContext, useCallback, useContext, useRef, useState } from 'react'
import { AlertCircle, Check, X } from 'lucide-react'

const DISMISS_AFTER_MS = { success: 4500, error: 8000 }
const MAX_VISIBLE = 4

const ToastContext = createContext(() => {})

// const toast = useToast(); toast('Saved') or toast('Could not save', 'error')
export function useToast() {
  return useContext(ToastContext)
}

export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([])
  const nextId = useRef(1)

  const dismiss = useCallback((id) => {
    setToasts((current) => current.filter((toast) => toast.id !== id))
  }, [])

  const show = useCallback(
    (message, type = 'success') => {
      const id = nextId.current++
      setToasts((current) => [...current, { id, message, type }].slice(-MAX_VISIBLE))
      setTimeout(() => dismiss(id), DISMISS_AFTER_MS[type])
    },
    [dismiss],
  )

  return (
    <ToastContext.Provider value={show}>
      {children}
      {/* Always rendered so screen readers announce toasts as they are added. */}
      <div className="toast-stack" role="status" aria-live="polite">
        {toasts.map((toast) => (
          <div className={`toast ${toast.type}`} key={toast.id}>
            {toast.type === 'error' ? <AlertCircle size={17} /> : <Check size={17} />}
            <span>{toast.message}</span>
            <button type="button" aria-label="Dismiss notification" onClick={() => dismiss(toast.id)}>
              <X size={14} />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  )
}
