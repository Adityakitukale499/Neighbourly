// Product rules from the Inventory section of docs/API.md.

export const MAX_STOCK = 9999
// At or below this many units a product is flagged as running low.
export const LOW_STOCK = 5

const MIN_PRICE_PAISE = 100
const MAX_PRICE_PAISE = 10000000
const NAME_MAX = 60
const UNIT_MAX = 30
const EMOJI_MAX = 8

export const EMOJI_CHOICES = [
  '🥛', '🍞', '🥚', '🧀', '🧈', '🍅', '🥬', '🥕', '🧅', '🥔', '🍌', '🍎',
  '🍋', '🍚', '🌾', '🥜', '🧂', '🍯', '☕', '🍵', '🍪', '🧃', '🧼', '🧻',
]

// "74" -> 7400, "74.5" -> 7450, "74.50" -> 7450; null for anything else,
// including more than two decimals. Works on the digits, so no float rounding.
export function parseRupees(text) {
  const match = /^(\d{1,7})(?:\.(\d{1,2}))?$/.exec(text.trim())
  if (!match) return null
  return Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0'))
}

// 7400 -> "74", 7450 -> "74.50"
export function rupeesInput(paise) {
  return paise % 100 === 0 ? String(paise / 100) : (paise / 100).toFixed(2)
}

// The product form as strings, for a new product or an existing one.
export function productDraft(product) {
  return {
    name: product?.name ?? '',
    unit: product?.unit ?? '',
    price: product ? rupeesInput(product.pricePaise) : '',
    emoji: product?.emoji ?? EMOJI_CHOICES[0],
    stock: product ? String(product.stock) : '',
  }
}

// Returns { errors: { field: message }, values } where values is the product
// as the API expects it (only meaningful when there are no errors).
export function validateProduct(draft) {
  const errors = {}
  const values = {
    name: draft.name.trim(),
    unit: draft.unit.trim(),
    pricePaise: parseRupees(draft.price),
    emoji: draft.emoji.trim(),
    stock: /^\d{1,4}$/.test(draft.stock.trim()) ? Number(draft.stock.trim()) : null,
  }

  if (!values.name) errors.name = 'Enter a product name.'
  else if (values.name.length > NAME_MAX) errors.name = `Keep the name to ${NAME_MAX} characters or fewer.`

  if (!values.unit) errors.unit = 'Enter the unit, for example “500 g” or “Pack of 6”.'
  else if (values.unit.length > UNIT_MAX) errors.unit = `Keep the unit to ${UNIT_MAX} characters or fewer.`

  if (values.pricePaise === null) errors.price = 'Enter a price in rupees, like 74 or 74.50.'
  else if (values.pricePaise < MIN_PRICE_PAISE || values.pricePaise > MAX_PRICE_PAISE) {
    errors.price = 'The price must be between ₹1 and ₹1,00,000.'
  }

  if (!values.emoji) errors.emoji = 'Choose a picture for the product.'
  else if (values.emoji.length > EMOJI_MAX) errors.emoji = 'Use a single emoji.'

  if (values.stock === null) errors.stock = `Enter a whole number from 0 to ${MAX_STOCK}.`

  return { errors, values }
}
