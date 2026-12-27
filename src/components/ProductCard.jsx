import { money } from '../format'
import { LOW_STOCK } from '../products'
import { maxQuantityFor } from '../useCart'
import QuantityStepper from './QuantityStepper'

const TILE_COLOURS = ['#eef5ff', '#e7f8e9', '#fff1df', '#fff9de', '#f3ebe6', '#ffefeb']

// The same product always gets the same tile colour.
function tileColour(productId) {
  let hash = 0
  for (const character of productId) hash = (hash * 31 + character.charCodeAt(0)) >>> 0
  return TILE_COLOURS[hash % TILE_COLOURS.length]
}

export default function ProductCard({ product, shopName, quantity, onQuantityChange }) {
  // `stock` is absent on a server without stock tracking: then nothing is limited.
  const soldOut = product.stock === 0
  const runningLow = product.stock >= 1 && product.stock <= LOW_STOCK

  return (
    <article className={soldOut ? 'product-card sold-out' : 'product-card'}>
      <div className="product-image" style={{ background: tileColour(product.id) }}>
        <span aria-hidden="true">{product.emoji}</span>
        {runningLow && <b>ONLY {product.stock} LEFT</b>}
      </div>
      <div className="product-info">
        <small>{shopName}</small>
        <h3>{product.name}</h3>
        <p>{product.unit}</p>
        <div className="card-bottom">
          <b>{money(product.pricePaise)}</b>
          {soldOut ? (
            <button type="button" className="add-button" disabled>
              Out of stock
            </button>
          ) : quantity > 0 ? (
            <QuantityStepper
              value={quantity}
              max={maxQuantityFor(product)}
              onChange={onQuantityChange}
              label={product.name}
            />
          ) : (
            <button
              type="button"
              className="add-button"
              aria-label={`Add ${product.name} to cart`}
              onClick={() => onQuantityChange(1)}
            >
              Add
            </button>
          )}
        </div>
      </div>
    </article>
  )
}
