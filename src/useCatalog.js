import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from './api'
import { useSocketEvent } from './socket'

// The shops (with products and stock) that serve the signed-in customer's
// society. Refreshed quietly, without a loading state, whenever the server
// says a shop's products changed and after every (re)connect.
export function useCatalog() {
  const [shops, setShops] = useState([])
  const [status, setStatus] = useState('loading') // 'loading' | 'ready' | 'error'
  const latestRequest = useRef(0)

  const load = useCallback(async () => {
    const request = ++latestRequest.current
    try {
      const result = await api('/api/catalog')
      // Refreshes can overlap; only the most recent one may win.
      if (request !== latestRequest.current) return
      setShops(result)
      setStatus('ready')
    } catch {
      // Keep an already loaded catalog on screen if a refresh fails.
      if (request === latestRequest.current) setStatus((current) => (current === 'ready' ? current : 'error'))
    }
  }, [])

  useEffect(() => {
    load()
  }, [load])
  useSocketEvent('connect', load)
  useSocketEvent('catalog:changed', load)

  const retry = useCallback(() => {
    setStatus('loading')
    load()
  }, [load])

  return { shops, status, reload: load, retry }
}
