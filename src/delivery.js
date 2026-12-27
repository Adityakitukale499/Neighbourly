// Delivery details as described in docs/API.md. The society is never part of
// them: the server takes it from the customer's account.

export const DELIVERY_LIMITS = { flatNumber: 20, block: 40, phone: 10, note: 200 }

// The checkout form's starting point: the customer's saved details, no note.
export function deliveryDraft(saved) {
  return {
    flatNumber: saved?.flatNumber ?? '',
    block: saved?.block ?? '',
    phone: saved?.phone ?? '',
    note: '',
  }
}

// Returns { field: message } for every field that the server would reject.
export function validateDelivery(draft) {
  const errors = {}
  const flatNumber = draft.flatNumber.trim()

  if (!flatNumber) errors.flatNumber = 'Enter your flat or house number.'
  else if (flatNumber.length > DELIVERY_LIMITS.flatNumber) {
    errors.flatNumber = `Keep this to ${DELIVERY_LIMITS.flatNumber} characters or fewer.`
  }
  if (draft.block.trim().length > DELIVERY_LIMITS.block) {
    errors.block = `Keep this to ${DELIVERY_LIMITS.block} characters or fewer.`
  }
  if (!/^\d{10}$/.test(draft.phone)) errors.phone = 'Enter a 10-digit mobile number.'
  if (draft.note.trim().length > DELIVERY_LIMITS.note) {
    errors.note = `Keep the note to ${DELIVERY_LIMITS.note} characters or fewer.`
  }
  return errors
}

// The `delivery` object for POST /api/orders.
export function deliveryPayload(draft) {
  return {
    flatNumber: draft.flatNumber.trim(),
    block: draft.block.trim() || null,
    phone: draft.phone,
    note: draft.note.trim() || null,
  }
}

// "A-402, Tower A"
export function formatAddress(delivery) {
  return [delivery.flatNumber, delivery.block].filter(Boolean).join(', ')
}
