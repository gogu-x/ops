import test from 'node:test'
import assert from 'node:assert/strict'
import { clearSession, exchangeTicket, loginState } from '../src/utils/sso.ts'
import { hasUserPermission } from '../src/utils/permissions.ts'

function tab() {
  const entries = new Map()
  return {
    getItem: key => entries.get(key) ?? null,
    setItem: (key, value) => entries.set(key, String(value)),
    removeItem: key => entries.delete(key),
  }
}

const session = { token: 'session', user: { username: 'viewer' }, center_url: 'https://center.example:8443' }

test('only the exchange response supplies the return link, local to the current tab', async () => {
  const storage = tab()
  const request = async (url, options) => {
    assert.equal(url, '/api/sso/exchange')
    assert.equal(options.method, 'POST')
    assert.equal(options.headers.Authorization, 'Bearer ticket')
    return Response.json(session)
  }
  assert.equal(await exchangeTicket('ticket', storage, request), true)
  assert.equal(storage.getItem('ops_access_token'), session.token)
  assert.deepEqual(JSON.parse(storage.getItem('ops_user')), session.user)
  assert.deepEqual(loginState(storage), { center: session.center_url, status: 'forbidden' })
  clearSession(storage)
  assert.equal(storage.getItem('ops_user'), null)
  assert.equal(storage.getItem('ops_access_token'), null)
  assert.deepEqual(loginState(storage), { center: session.center_url, status: 'signed-out' })
  assert.deepEqual(loginState(tab()), { center: '', status: 'signed-out' })
})

test('center permissions preserve administrator and scoped module access', () => {
  assert.equal(hasUserPermission({ role: 'admin' }, 'dashboard.view'), true)
  assert.equal(hasUserPermission({ permissions: ['hosts.create'] }, 'hosts.view'), true)
  assert.equal(hasUserPermission({ permissions: ['hosts.create'] }, 'hosts.delete'), false)
  assert.equal(hasUserPermission({ permissions: ['service_types.manage'] }, 'service_types.edit'), true)
  assert.equal(hasUserPermission({ permissions: ['service_types.manage'] }, 'services.edit'), false)
  assert.equal(hasUserPermission(null, 'projects.view'), false)
})

test('missing or invalid origins clear the previous link without breaking an authenticated session', async () => {
  const storage = tab()
  const exchange = center_url => exchangeTicket('ticket', storage, async () => Response.json({ ...session, center_url }))
  for (const value of [undefined, null, '', 42, 'not a URL', '//center.example', 'javascript:alert(1)',
    'ftp://center.example', 'http://user@center.example', 'https://center.example/login',
    'https://center.example?next=/', 'https://center.example/#token']) {
    await exchange('http://localhost:7101/')
    assert.equal(loginState(storage).center, 'http://localhost:7101')
    assert.equal(await exchange(value), true)
    assert.equal(storage.getItem('ops_center_url'), null)
    assert.equal(storage.getItem('ops_access_token'), session.token)
  }
})

test('failed exchange clears stale data and explains the failure once on the login page', async () => {
  for (const request of [
    async () => Response.json(session, { status: 401 }),
    async () => Response.json({ ...session, token: '' }),
    async () => { throw new Error('offline') },
  ]) {
    const storage = tab()
    await exchangeTicket('ticket', storage, async () => Response.json(session))
    assert.equal(await exchangeTicket('expired', storage, request), false)
    assert.equal(storage.getItem('ops_access_token'), null)
    assert.equal(storage.getItem('ops_user'), null)
    assert.deepEqual(loginState(storage), { center: '', status: 'failed' })
    assert.deepEqual(loginState(storage), { center: '', status: 'signed-out' })
  }
})
