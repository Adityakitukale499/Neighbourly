import { useRef, useState } from 'react'
import { PackageOpen, Pencil, Plus, Search } from 'lucide-react'
import { api } from '../api'
import { useAuth } from '../auth'
import { money } from '../format'
import { LOW_STOCK } from '../products'
import { useToast } from '../toast'
import LiveIndicator from './LiveIndicator'
import ProductForm from './ProductForm'
import StockControl from './StockControl'

const FILTERS = [
  { id: 'all', label: 'All', matches: () => true },
  { id: 'out', label: 'Out of stock', matches: (product) => product.stock === 0 },
  { id: 'hidden', label: 'Hidden', matches: (product) => !product.active },
]

// inventory: the result of useInventory (see ShopApp).
export default function InventoryView({ inventory }) {
  const { user } = useAuth()
  const toast = useToast()
  const [query, setQuery] = useState('')
  const [filterId, setFilterId] = useState('all')
  // null (closed), 'new', or the product being edited.
  const [formTarget, setFormTarget] = useState(null)

  // Stock and listing changes show at once: while a save is on its way its
  // values are laid over the server's copy. Dropping the overlay when the save
  // settles reveals the truth, which is also how a failed save rolls back.
  const [unsaved, setUnsaved] = useState({})
  // Saves for one product run one after another, so the server applies them
  // in the order they were made and the last one wins.
  const saveQueues = useRef(new Map())

  function save(product, changes) {
    const { id } = product
    setUnsaved((current) => ({ ...current, [id]: { ...current[id], ...changes } }))

    const request = (saveQueues.current.get(id) ?? Promise.resolve())
      .then(() => api(`/api/shop/products/${id}`, { method: 'PATCH', body: changes }))
      .then(
        (result) => inventory.merge(result.product),
        (error) => {
          if (error.status === 404) {
            inventory.remove(id)
            toast(`${product.name} is no longer available.`, 'error')
          } else {
            toast(`${product.name} was not updated. ${error.message}`, 'error')
          }
        },
      )
      .then(() => {
        if (saveQueues.current.get(id) !== request) return
        saveQueues.current.delete(id)
        setUnsaved(({ [id]: _settled, ...rest }) => rest)
      })
    saveQueues.current.set(id, request)
  }

  const products = inventory.products.map((product) =>
    unsaved[product.id] ? { ...product, ...unsaved[product.id] } : product,
  )
  const listedCount = products.filter((product) => product.active).length
  const outOfStockCount = products.filter((product) => product.stock === 0).length

  const search = query.trim().toLowerCase()
  const filter = FILTERS.find((candidate) => candidate.id === filterId)
  const visible = products.filter((product) => filter.matches(product) && product.name.toLowerCase().includes(search))

  function handleSaved(product) {
    inventory.merge(product)
    toast(formTarget === 'new' ? `${product.name} added.` : `${product.name} updated.`)
    setFormTarget(null)
  }

  function handleGone() {
    inventory.remove(formTarget.id)
    toast(`${formTarget.name} is no longer available.`, 'error')
    setFormTarget(null)
  }

  return (
    <>
      <header className="topbar portal-header">
        <div>
          <p className="eyebrow">SHOPKEEPER PORTAL{user.shop && ` · ${user.shop.name.toUpperCase()}`}</p>
          <h1>Inventory</h1>
          <p className="subtle">
            What customers can order from your shop. Hidden products disappear for customers straight away; orders
            already placed are not affected.
          </p>
        </div>
        <div className="top-actions">
          <LiveIndicator loading={inventory.status === 'loading'} />
        </div>
      </header>

      <section className="shop-body">
        <div className="desk-overview">
          <div className="desk-stats">
            <div>
              <small>LISTED</small>
              <b>{listedCount}</b>
            </div>
            <div>
              <small>OUT OF STOCK</small>
              <b>{outOfStockCount}</b>
            </div>
            <div>
              <small>HIDDEN</small>
              <b>{products.length - listedCount}</b>
            </div>
          </div>
          <button type="button" className="button primary with-icon" onClick={() => setFormTarget('new')}>
            <Plus size={16} />
            Add product
          </button>
        </div>

        {inventory.status === 'loading' && <p className="empty">Loading your products…</p>}

        {inventory.status === 'error' && (
          <div className="empty">
            <h3>We couldn’t load your products</h3>
            <p>Check your connection and try again.</p>
            <button type="button" className="button primary" onClick={inventory.retry}>
              Try again
            </button>
          </div>
        )}

        {inventory.status === 'ready' && products.length === 0 && (
          <div className="empty">
            <PackageOpen size={32} />
            <h3>No products yet</h3>
            <p>Add your first product and it becomes available to the societies you serve.</p>
          </div>
        )}

        {products.length > 0 && (
          <>
            <div className="inventory-tools">
              <label className="search">
                <Search size={18} />
                <input
                  type="search"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder="Search your products"
                  aria-label="Search your products"
                />
              </label>
              <div className="filter-chips" role="group" aria-label="Filter products">
                {FILTERS.map(({ id, label }) => (
                  <button
                    type="button"
                    key={id}
                    className={filterId === id ? 'selected' : undefined}
                    aria-pressed={filterId === id}
                    onClick={() => setFilterId(id)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            {visible.length === 0 ? (
              <div className="empty">
                <h3>No products match</h3>
                <button
                  type="button"
                  className="button"
                  onClick={() => {
                    setQuery('')
                    setFilterId('all')
                  }}
                >
                  Show all products
                </button>
              </div>
            ) : (
              <ul className="inventory-list">
                {visible.map((product) => (
                  <InventoryRow
                    key={product.id}
                    product={product}
                    onSave={(changes) => save(product, changes)}
                    onEdit={() => setFormTarget(product)}
                  />
                ))}
              </ul>
            )}
          </>
        )}
      </section>

      {formTarget && (
        <ProductForm
          product={formTarget === 'new' ? null : formTarget}
          onSaved={handleSaved}
          onGone={handleGone}
          onClose={() => setFormTarget(null)}
        />
      )}
    </>
  )
}

function InventoryRow({ product, onSave, onEdit }) {
  return (
    <li className={product.active ? 'inventory-row' : 'inventory-row unlisted'}>
      <span className="inventory-emoji" aria-hidden="true">
        {product.emoji}
      </span>
      <div className="inventory-name">
        <b>{product.name}</b>
        <small>
          {product.unit} · {money(product.pricePaise)}
        </small>
      </div>

      <div className="inventory-stock">
        {product.stock === 0 && <span className="stock-flag out">Out of stock</span>}
        {product.stock > 0 && product.stock <= LOW_STOCK && <span className="stock-flag low">Low stock</span>}
        <StockControl value={product.stock} label={product.name} onCommit={(stock) => onSave({ stock })} />
      </div>

      <button
        type="button"
        className="switch"
        role="switch"
        aria-checked={product.active}
        aria-label={`${product.name} is listed for customers`}
        onClick={() => onSave({ active: !product.active })}
      >
        <span className="switch-track">
          <i />
        </span>
        {product.active ? 'Listed' : 'Hidden'}
      </button>

      <button type="button" className="icon-button" aria-label={`Edit ${product.name}`} onClick={onEdit}>
        <Pencil size={15} />
      </button>
    </li>
  )
}
