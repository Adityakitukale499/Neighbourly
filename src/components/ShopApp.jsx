import { useEffect, useState } from 'react'
import { Boxes, Store } from 'lucide-react'
import { orderNumber } from '../format'
import { useToast } from '../toast'
import { useInventory } from '../useInventory'
import { useOrders } from '../useOrders'
import InventoryView from './InventoryView'
import ShopView from './ShopView'
import Sidebar from './Sidebar'

const DEFAULT_TITLE = document.title
const PAGES = {
  orders: { label: 'Order desk', icon: Store },
  inventory: { label: 'Inventory', icon: Boxes },
}

function pageFromHash() {
  const name = window.location.hash.slice(1)
  return name in PAGES ? name : 'orders'
}

// The current page lives in location.hash so a reload and the back button work.
function usePage() {
  const [page, setPage] = useState(pageFromHash)

  useEffect(() => {
    const sync = () => setPage(pageFromHash())
    window.addEventListener('hashchange', sync)
    return () => window.removeEventListener('hashchange', sync)
  }, [])

  return [
    page,
    (next) => {
      window.location.hash = next
    },
  ]
}

// Everything a shopkeeper sees. Orders and inventory are loaded here, above
// the pages, so both stay live (and new orders are announced) whichever page
// is open, and the order desk can check requests against current stock.
export default function ShopApp() {
  const toast = useToast()
  const [page, goTo] = usePage()
  const inventory = useInventory()

  const orders = useOrders((order, previous) => {
    if (!previous && order.status === 'PENDING') {
      toast(`New order ${orderNumber(order)} from ${order.customer.name}.`)
    } else if (previous?.status === 'PENDING' && order.status === 'CANCELLED') {
      toast(`${order.customer.name} cancelled order ${orderNumber(order)}.`, 'error')
    }
  })

  const pendingCount = orders.orders.filter((order) => order.status === 'PENDING').length

  useEffect(() => {
    const prefix = pendingCount > 0 ? `(${pendingCount}) ` : ''
    document.title = `${prefix}${PAGES[page].label} — Neighbourly`
    return () => {
      document.title = DEFAULT_TITLE
    }
  }, [pendingCount, page])

  return (
    <>
      <Sidebar>
        <nav aria-label="Shop pages">
          {Object.entries(PAGES).map(([name, { label, icon: Icon }]) => (
            <button
              type="button"
              key={name}
              className={page === name ? 'nav-item active' : 'nav-item'}
              aria-current={page === name ? 'page' : undefined}
              onClick={() => goTo(name)}
            >
              <Icon size={18} />
              {label}
              {name === 'orders' && pendingCount > 0 && (
                <span className="nav-count" aria-label={`${pendingCount} pending`}>
                  {pendingCount}
                </span>
              )}
            </button>
          ))}
        </nav>
      </Sidebar>

      <main className="main-content">
        {page === 'inventory' ? (
          <InventoryView inventory={inventory} />
        ) : (
          <ShopView orders={orders} inventory={inventory} />
        )}
      </main>
    </>
  )
}
