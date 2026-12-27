// Thin fetch wrapper for the JSON API described in docs/API.md.

const TOKEN_KEY = 'neighbourly.token'
const REQUEST_TIMEOUT_MS = 15000

const FALLBACK_MESSAGES = {
  400: 'That request was not valid. Please check and try again.',
  401: 'Your session has expired. Please sign in again.',
  403: 'Your account is not allowed to do that.',
  404: 'That item is no longer available.',
  409: 'This was changed in the meantime. Please review and try again.',
  429: 'Too many requests. Please wait a moment and try again.',
}

// The token is kept per tab (sessionStorage) so two demo accounts can be open
// side by side and each survives a reload. localStorage remembers the most
// recent sign-in for tabs opened later.
export function getToken() {
  return sessionStorage.getItem(TOKEN_KEY) ?? localStorage.getItem(TOKEN_KEY)
}

export function setToken(token) {
  sessionStorage.setItem(TOKEN_KEY, token)
  localStorage.setItem(TOKEN_KEY, token)
}

export function clearToken() {
  const token = sessionStorage.getItem(TOKEN_KEY)
  sessionStorage.removeItem(TOKEN_KEY)
  // Leave another tab's newer sign-in alone.
  if (localStorage.getItem(TOKEN_KEY) === token) localStorage.removeItem(TOKEN_KEY)
}

let onSessionExpired = () => {}

export function setSessionExpiredHandler(handler) {
  onSessionExpired = handler
}

// status is the HTTP status, or 0 when no response arrived (offline, timeout).
// data is the parsed error body, e.g. { error, unavailableProductIds }.
export class ApiError extends Error {
  constructor(message, status, data = {}) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.data = data
  }
}

export async function api(path, { method = 'GET', body, headers = {}, auth = true } = {}) {
  const token = auth ? getToken() : null

  let response
  try {
    response = await fetch(path, {
      method,
      headers: {
        Accept: 'application/json',
        ...(body !== undefined && { 'Content-Type': 'application/json' }),
        ...(token && { Authorization: `Bearer ${token}` }),
        ...headers,
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })
  } catch {
    throw new ApiError('Could not reach the server. Check your connection and try again.', 0)
  }

  // A proxy or crash page may answer with something that is not JSON.
  const data = await response.json().catch(() => null)

  if (response.ok && data !== null) return data

  if (response.status === 401 && auth) {
    // Ignore a late 401 that belongs to a session this tab has already left.
    if (token === getToken()) onSessionExpired()
    throw new ApiError(FALLBACK_MESSAGES[401], 401)
  }

  const serverMessage = response.status < 500 && typeof data?.error === 'string' ? data.error : null
  const message =
    serverMessage ?? FALLBACK_MESSAGES[response.status] ?? 'Something went wrong on our side. Please try again.'
  // A 2xx without a JSON body is as unusable as a server error.
  throw new ApiError(message, response.ok ? 500 : response.status, data ?? {})
}
