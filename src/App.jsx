import { Leaf } from 'lucide-react'
import { AuthProvider, useAuth } from './auth'
import { SocketProvider } from './socket'
import { ToastProvider } from './toast'
import CustomerView from './components/CustomerView'
import LoginScreen from './components/LoginScreen'
import ShopApp from './components/ShopApp'
import Sidebar from './components/Sidebar'

export default function App() {
  return (
    <AuthProvider>
      <Root />
    </AuthProvider>
  )
}

function Root() {
  const { status, user, token, retry, logout } = useAuth()

  if (status === 'loading') {
    return (
      <div className="splash" role="status">
        <span className="brand-mark">
          <Leaf size={20} />
        </span>
        <p>Loading Neighbourly…</p>
      </div>
    )
  }

  if (status === 'unreachable') {
    return (
      <div className="splash">
        <span className="brand-mark">
          <Leaf size={20} />
        </span>
        <h2>We can’t reach Neighbourly right now</h2>
        <p>Check your connection and try again.</p>
        <div className="splash-actions">
          <button type="button" className="button primary" onClick={retry}>
            Try again
          </button>
          <button type="button" className="button" onClick={logout}>
            Sign out
          </button>
        </div>
      </div>
    )
  }

  if (status === 'signedOut') return <LoginScreen />

  // Keyed by user so nothing (orders, cart, toasts, socket) outlives a session.
  return (
    <SocketProvider token={token} key={user.id}>
      <ToastProvider>
        <div className="app-shell">
          {user.role === 'SHOPKEEPER' ? (
            <ShopApp />
          ) : (
            <>
              <Sidebar />
              <main className="main-content">
                <CustomerView />
              </main>
            </>
          )}
        </div>
      </ToastProvider>
    </SocketProvider>
  )
}
