import { createContext, useContext, useEffect, useRef, useState } from 'react'
import { io } from 'socket.io-client'
import { api } from './api'

const AUTH_RETRY_MS = 5000

const SocketContext = createContext({ socket: null, connected: false })

// One Socket.IO connection for the signed-in user, shared by every hook that
// listens for live events.
export function SocketProvider({ token, children }) {
  const [socket, setSocket] = useState(null)
  const [connected, setConnected] = useState(false)

  useEffect(() => {
    const next = io({ auth: { token }, autoConnect: false })
    let retryTimer

    next.on('connect', () => setConnected(true))
    next.on('disconnect', () => setConnected(false))
    next.on('connect_error', () => {
      setConnected(false)
      // Socket.IO retries network failures itself but gives up when the server
      // refuses the handshake. Check the session over HTTP (an expired token
      // signs out there) and try again in case the refusal was temporary.
      if (!next.active) {
        api('/api/auth/me').catch(() => {})
        clearTimeout(retryTimer)
        retryTimer = setTimeout(() => next.connect(), AUTH_RETRY_MS)
      }
    })
    setSocket(next)

    return () => {
      clearTimeout(retryTimer)
      next.close()
    }
  }, [token])

  // Connecting is a separate step on purpose: effects of children run before
  // this one, so every useSocketEvent below has subscribed by now and none of
  // them can miss the first 'connect'.
  useEffect(() => {
    socket?.connect()
  }, [socket])

  return <SocketContext.Provider value={{ socket, connected }}>{children}</SocketContext.Provider>
}

export function useSocketConnected() {
  return useContext(SocketContext).connected
}

// Calls handler for a server event. Use the event 'connect' to (re)load data:
// it fires on the first connection and after every reconnect.
export function useSocketEvent(event, handler) {
  const { socket } = useContext(SocketContext)
  const handlerRef = useRef(handler)
  useEffect(() => {
    handlerRef.current = handler
  })

  useEffect(() => {
    if (!socket) return undefined
    const listener = (payload) => handlerRef.current(payload)
    socket.on(event, listener)
    return () => socket.off(event, listener)
  }, [socket, event])
}
