import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import { api, clearToken, getToken, setSessionExpiredHandler, setToken } from './api'

const AuthContext = createContext(null)

export function useAuth() {
  return useContext(AuthContext)
}

// status: 'loading' (restoring a saved session) | 'unreachable' | 'signedOut' | 'signedIn'
export function AuthProvider({ children }) {
  const [session, setSession] = useState(() => ({
    status: getToken() ? 'loading' : 'signedOut',
    user: null,
    token: null,
    notice: null,
  }))

  const signOut = useCallback((notice = null) => {
    clearToken()
    setSession({ status: 'signedOut', user: null, token: null, notice })
  }, [])

  const restore = useCallback(async () => {
    try {
      const { user } = await api('/api/auth/me')
      setSession({ status: 'signedIn', user, token: getToken(), notice: null })
    } catch (error) {
      // A 401 has already signed us out through the session-expired handler.
      if (error.status !== 401) setSession((current) => ({ ...current, status: 'unreachable' }))
    }
  }, [])

  useEffect(() => {
    setSessionExpiredHandler(() => signOut('Your session has expired. Please sign in again.'))
    if (getToken()) restore()
  }, [signOut, restore])

  const login = useCallback(async (email, password) => {
    const { token, user } = await api('/api/auth/login', {
      method: 'POST',
      body: { email, password },
      auth: false,
    })
    setToken(token)
    setSession({ status: 'signedIn', user, token, notice: null })
  }, [])

  const retry = useCallback(() => {
    setSession((current) => ({ ...current, status: 'loading' }))
    restore()
  }, [restore])

  const logout = useCallback(() => signOut(), [signOut])

  // For values the server has just saved, so they need no extra /me request.
  const updateUser = useCallback((changes) => {
    setSession((current) => ({ ...current, user: { ...current.user, ...changes } }))
  }, [])

  const value = useMemo(
    () => ({ ...session, login, logout, retry, updateUser }),
    [session, login, logout, retry, updateUser],
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}
