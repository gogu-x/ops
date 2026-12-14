// Only accept a standalone HTTP(S) origin returned by the ticket exchange.
function centerOrigin(value: unknown): string {
  if (typeof value !== 'string' || !/^https?:\/\/[^/?#@\\\s]+\/?$/i.test(value)) return ''
  try {
    return new URL(value).origin
  } catch {
    return ''
  }
}

export function clearSession(storage: Storage) {
  storage.removeItem('ops_access_token')
  storage.removeItem('ops_user')
}

export async function exchangeTicket(code: string, storage: Storage, request = fetch) {
  clearSession(storage)
  storage.removeItem('ops_center_url')
  storage.removeItem('ops_exchange_failed')
  try {
    const response = await request('/api/sso/exchange', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + code },
    })
    if (!response.ok) throw Error('Ticket rejected')
    const { token, user, center_url } = await response.json()
    if (typeof token !== 'string' || !token || !user?.username) throw Error('Invalid session')
    const origin = centerOrigin(center_url)
    if (origin) storage.setItem('ops_center_url', origin)
    storage.setItem('ops_user', JSON.stringify(user))
    storage.setItem('ops_access_token', token)
    return true
  } catch {
    storage.setItem('ops_exchange_failed', '1')
    return false
  }
}

export function loginState(storage: Storage) {
  const center = centerOrigin(storage.getItem('ops_center_url'))
  const failed = storage.getItem('ops_exchange_failed') === '1'
  storage.removeItem('ops_exchange_failed')
  // The router already redirects signed-in users who can access any OPS page.
  const status = storage.getItem('ops_access_token') ? 'forbidden' : failed ? 'failed' : 'signed-out'
  return { center, status }
}
