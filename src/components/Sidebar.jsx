import { Building2, Leaf, LogOut, Store } from 'lucide-react'
import { useAuth } from '../auth'
import { formatAddress } from '../delivery'
import { initials } from '../format'

// children: optional navigation, shown between the place label and the account.
export default function Sidebar({ children }) {
  const { user, logout } = useAuth()
  const isShopkeeper = user.role === 'SHOPKEEPER'
  const PlaceIcon = isShopkeeper ? Store : Building2

  return (
    <aside className="sidebar">
      <div className="brand">
        <span className="brand-mark">
          <Leaf size={20} />
        </span>
        <span>Neighbourly</span>
      </div>

      <div className="workspace-label">{isShopkeeper ? 'YOUR SHOP' : 'YOUR SOCIETY'}</div>
      <div className="society-switch">
        <PlaceIcon size={17} />
        <span>
          {isShopkeeper ? user.shop?.name : user.society?.name}
          {user.delivery && <small>{formatAddress(user.delivery)}</small>}
        </span>
      </div>

      {children}

      <div className="side-bottom">
        <div className="profile">
          <span className="avatar">{initials(user.name)}</span>
          <span>
            <b>{user.name}</b>
            <small>{isShopkeeper ? 'Shopkeeper' : 'Resident'}</small>
          </span>
        </div>
        <button type="button" className="sign-out" onClick={logout}>
          <LogOut size={15} />
          Sign out
        </button>
      </div>
    </aside>
  )
}
