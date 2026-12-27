import { useState } from 'react'
import { AlertCircle, Leaf } from 'lucide-react'
import { useAuth } from '../auth'
import { initials } from '../format'

// The seeded accounts listed in docs/API.md.
const DEMO_PASSWORD = 'demo1234'
const DEMO_ACCOUNTS = [
  {
    title: 'Customers',
    accounts: [
      { name: 'Priya Nair', email: 'priya@example.test', detail: 'Lives in Palm Grove' },
      { name: 'Arjun Kapoor', email: 'arjun@example.test', detail: 'Lives in Lakeview Residency' },
    ],
  },
  {
    title: 'Shopkeepers',
    accounts: [
      { name: 'Meera Shah', email: 'meera@example.test', detail: 'Fresh Basket · serves both societies' },
      { name: 'Rohan Mehta', email: 'rohan@example.test', detail: 'Daily Pantry · serves Palm Grove' },
      { name: 'Zara Khan', email: 'zara@example.test', detail: 'The Corner Deli · serves Lakeview Residency' },
    ],
  },
]

export default function LoginScreen() {
  const { login, notice } = useAuth()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState(null)
  // Email of the sign-in in flight, so the right button shows progress.
  const [pendingEmail, setPendingEmail] = useState(null)

  async function signIn(withEmail, withPassword) {
    if (pendingEmail) return
    setPendingEmail(withEmail)
    setError(null)
    try {
      await login(withEmail, withPassword)
    } catch (failure) {
      setError(failure.message)
      setPendingEmail(null)
    }
  }

  function handleSubmit(event) {
    event.preventDefault()
    signIn(email.trim(), password)
  }

  const busy = pendingEmail !== null

  return (
    <main className="login-page">
      <div className="login-card">
        <section className="login-form-side">
          <div className="brand">
            <span className="brand-mark">
              <Leaf size={20} />
            </span>
            <span>Neighbourly</span>
          </div>
          <h1>Welcome back</h1>
          <p className="subtle">Order from the shops that serve your society, or run your shop’s order desk.</p>

          {notice && !error && <p className="notice">{notice}</p>}

          <form onSubmit={handleSubmit}>
            <label className="field">
              <span>Email</span>
              <input
                type="email"
                autoComplete="username"
                required
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                placeholder="you@example.test"
              />
            </label>
            <label className="field">
              <span>Password</span>
              <input
                type="password"
                autoComplete="current-password"
                required
                value={password}
                onChange={(event) => setPassword(event.target.value)}
              />
            </label>

            {error && (
              <p className="form-error" role="alert">
                <AlertCircle size={15} />
                {error}
              </p>
            )}

            <button type="submit" className="button primary wide" disabled={busy}>
              {busy ? 'Signing in…' : 'Sign in'}
            </button>
          </form>
        </section>

        <section className="demo-panel" aria-labelledby="demo-heading">
          <p className="eyebrow">TRY IT OUT</p>
          <h2 id="demo-heading">Demo accounts</h2>
          <p className="subtle">
            Choose an account to sign in straight away. Every account uses the password <code>{DEMO_PASSWORD}</code>.
          </p>

          {DEMO_ACCOUNTS.map((group) => (
            <div className="demo-group" key={group.title}>
              <h3>{group.title}</h3>
              {group.accounts.map((account) => (
                <button
                  type="button"
                  className="demo-account"
                  key={account.email}
                  disabled={busy}
                  onClick={() => signIn(account.email, DEMO_PASSWORD)}
                >
                  <span className="avatar">{initials(account.name)}</span>
                  <span>
                    <b>{account.name}</b>
                    <small>{account.detail}</small>
                  </span>
                  <em>{pendingEmail === account.email ? 'Signing in…' : 'Sign in'}</em>
                </button>
              ))}
            </div>
          ))}

          <p className="fine-print">All people, shops, products and prices here are fictional demo data.</p>
        </section>
      </div>
    </main>
  )
}
