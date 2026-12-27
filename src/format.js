const wholeRupees = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  maximumFractionDigits: 0,
})
const rupeesAndPaise = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  minimumFractionDigits: 2,
})

// 7400 -> "₹74", 7450 -> "₹74.50"
export function money(paise) {
  return (paise % 100 === 0 ? wholeRupees : rupeesAndPaise).format(paise / 100)
}

export function orderNumber(order) {
  return `NO-${order.orderNumber}`
}

export function initials(name) {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word[0].toUpperCase())
    .join('')
}

export function plural(count, word) {
  return `${count} ${word}${count === 1 ? '' : 's'}`
}

const STATUS_LABELS = {
  ACCEPTED: 'Accepted',
  PARTIALLY_ACCEPTED: 'Partially accepted',
  DECLINED: 'Declined',
  CANCELLED: 'Cancelled',
}

export function statusLabel(status, role) {
  if (status === 'PENDING') return role === 'SHOPKEEPER' ? 'Needs review' : 'Awaiting shop'
  return STATUS_LABELS[status] ?? status
}

export function isDecided(order) {
  return ['ACCEPTED', 'PARTIALLY_ACCEPTED', 'DECLINED'].includes(order.status)
}

const MINUTE = 60 * 1000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

const dateTime = new Intl.DateTimeFormat('en-IN', {
  day: 'numeric',
  month: 'short',
  hour: 'numeric',
  minute: '2-digit',
})

export function relativeTime(isoString, now) {
  const then = new Date(isoString)
  const elapsed = now - then.getTime()
  // A device clock that runs behind the server yields a negative value.
  if (elapsed < MINUTE) return 'just now'
  if (elapsed < HOUR) return `${Math.floor(elapsed / MINUTE)} min ago`
  if (elapsed < DAY) return `${Math.floor(elapsed / HOUR)} hr ago`
  return dateTime.format(then)
}

export function isToday(isoString, now) {
  return new Date(isoString).toDateString() === new Date(now).toDateString()
}
