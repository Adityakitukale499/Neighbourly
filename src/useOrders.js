import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from './api'
import { useSocketEvent } from './socket'

function newestFirst(a, b) {
  return Date.parse(b.createdAt) - Date.parse(a.createdAt) || b.orderNumber - a.orderNumber
}

// The signed-in user's orders, kept current over Socket.IO.
//
// Every source of orders (the list fetch, `order:upsert` events and the
// responses to our own actions) goes through one merge keyed by order id, and
// a copy only replaces what we hold when it is not older (by updatedAt). The
// sources race each other, so this keeps a slow list response from undoing a
// newer live event. Orders are never deleted on the server and the list is
// scoped to one user, so a union is always correct.
//
// onChange(order, previous) is called for every order that is new or changed
// after the first load; previous is undefined for a new order.
export function useOrders(onChange) {
  const [orders, setOrders] = useState([])
  const [status, setStatus] = useState('loading') // 'loading' | 'ready' | 'error'

  const ordersRef = useRef([])
  const loadedRef = useRef(false)
  const onChangeRef = useRef(onChange)
  useEffect(() => {
    onChangeRef.current = onChange
  })

  const merge = useCallback((incoming) => {
    const byId = new Map(ordersRef.current.map((order) => [order.id, order]))
    const changes = []

    for (const order of [incoming].flat()) {
      const previous = byId.get(order.id)
      if (previous && Date.parse(order.updatedAt) < Date.parse(previous.updatedAt)) continue
      byId.set(order.id, order)
      changes.push([order, previous])
    }
    if (changes.length === 0) return

    ordersRef.current = [...byId.values()].sort(newestFirst)
    setOrders(ordersRef.current)
    if (loadedRef.current) changes.forEach(([order, previous]) => onChangeRef.current?.(order, previous))
  }, [])

  const remove = useCallback((orderId) => {
    ordersRef.current = ordersRef.current.filter((order) => order.id !== orderId)
    setOrders(ordersRef.current)
  }, [])

  const reload = useCallback(async () => {
    try {
      merge(await api('/api/orders'))
      loadedRef.current = true
      setStatus('ready')
    } catch {
      // Keep showing what we have if a refresh fails; a 401 signs out in api().
      setStatus((current) => (current === 'ready' ? current : 'error'))
    }
  }, [merge])

  // Load straight away so the list does not depend on the socket coming up,
  // and again on every (re)connect: only a request made after the server has
  // put us in our room is guaranteed to cover events sent while we were away.
  useEffect(() => {
    reload()
  }, [reload])
  useSocketEvent('connect', reload)
  useSocketEvent('order:upsert', merge)

  return { orders, status, merge, remove, reload }
}
