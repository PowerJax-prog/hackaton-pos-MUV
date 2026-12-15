import test from 'node:test'
import assert from 'node:assert/strict'

function fakeStorage() {
  const m = new Map()
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), keys: () => [...m.keys()] }
}
globalThis.window = { sessionStorage: fakeStorage(), localStorage: fakeStorage() }
const store = await import('../userStorage.js')

const item = { id: 'p1', priceCents: 1000, quantity: 2 }

test('un cajero nunca recupera el carrito ni los avisos de otro', () => {
  store.saveCheckout('ana', { items: [item], customerName: 'X', orderNumber: 3, pending: { sale: { id: 'S1' }, payment: null } })
  store.saveWatched('ana', [{ id: 'S1', until: Date.now() + 60_000 }])
  assert.equal(store.loadCheckout('ana').items.length, 1)
  assert.equal(store.loadCheckout('ana').pending.sale.id, 'S1')
  assert.equal(store.loadCheckout('beto'), null)
  assert.deepEqual(store.loadWatched('beto'), [])
  assert.equal(store.loadCheckout(undefined), null)
})

test('el respaldo descarta líneas inválidas (cantidad fuera de 1-99, importes no enteros)', () => {
  store.saveCheckout('ana', { items: [item, { id: 'p2', priceCents: 10.5, quantity: 1 }, { id: 'p3', priceCents: 10, quantity: 100 }], orderNumber: -4 })
  const c = store.loadCheckout('ana')
  assert.deepEqual(c.items.map((i) => i.id), ['p1'])
  assert.equal(c.orderNumber, 1)
})

test('las ventas vigiladas vencidas no se recuperan', () => {
  store.saveWatched('ana', [{ id: 'viejo', until: Date.now() - 1 }, { id: 'vigente', until: Date.now() + 60_000 }])
  assert.deepEqual(store.loadWatched('ana').map((w) => w.id), ['vigente'])
})

test('cerrar sesión voluntariamente borra carrito, seguimiento, avisos vistos y pagos fuera de pantalla', () => {
  store.saveCheckout('ana', { items: [item], pending: null })
  store.saveWatched('ana', [{ id: 'S1', until: Date.now() + 60_000 }])
  store.saveSeenAlerts('ana', new Set(['extra_payment:T1']))
  store.savePaidOffscreen('ana', [{ id: 'S9' }])
  store.saveCheckout('beto', { items: [item], pending: null })
  store.clearUserData('ana')
  assert.equal(store.loadCheckout('ana'), null)
  assert.deepEqual(store.loadWatched('ana'), [])
  assert.equal(store.loadSeenAlerts('ana').size, 0)
  assert.deepEqual(store.loadPaidOffscreen('ana'), [])
  assert.equal(store.loadCheckout('beto').items.length, 1) // otro cajero intacto
})
