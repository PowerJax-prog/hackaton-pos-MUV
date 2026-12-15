import test from 'node:test'
import assert from 'node:assert/strict'
import { toImageSrc } from '../qrImage.js'
import { parseRetryAfterMs, MAX_RETRY_MS } from '../retry.js'
import { normalizePaymentSummary, summaryNotices } from '../paymentSummary.js'
import { alertKey, countUnseen, normalizeAlerts } from '../alerts.js'
import { addWatched, classifyWatched, pruneWatched, sanitizeWatched, LATE_WINDOW_MS, MAX_WATCHED } from '../watchedSales.js'
import { dedupeScan } from '../scanDedupe.js'
import { reconcileTotals } from '../totals.js'

const PNG = 'iVBORw0KGgo' + 'A'.repeat(120)

test('qrImage: data URI, base64 sin prefijo, URL https y entradas inválidas', () => {
  assert.equal(toImageSrc(`data:image/png;base64,${PNG}`), `data:image/png;base64,${PNG}`)
  assert.equal(toImageSrc(PNG), `data:image/png;base64,${PNG}`)
  assert.equal(toImageSrc(`${PNG.slice(0, 50)}\n${PNG.slice(50)}`), `data:image/png;base64,${PNG}`) // saltos de línea
  assert.equal(toImageSrc('/9j/' + 'A'.repeat(120)), `data:image/jpeg;base64,/9j/${'A'.repeat(120)}`)
  assert.equal(toImageSrc('https://cdn.example.com/qr.png'), 'https://cdn.example.com/qr.png')
  assert.equal(toImageSrc('http://inseguro.example.com/qr.png'), null)
  assert.equal(toImageSrc('data:text/html;base64,PHNjcmlwdD4='), null)
  assert.equal(toImageSrc('javascript:alert(1)'), null)
  assert.equal(toImageSrc('corto'), null)
  assert.equal(toImageSrc(null), null)
})

test('Retry-After: segundos, fecha HTTP, límites e inválidos', () => {
  assert.equal(parseRetryAfterMs('30'), 30_000)
  assert.equal(parseRetryAfterMs('0'), 1000) // mínimo 1 s
  assert.equal(parseRetryAfterMs('99999'), MAX_RETRY_MS)
  const now = Date.parse('2026-12-14T10:00:00Z')
  assert.equal(parseRetryAfterMs('Mon, 14 Dec 2026 10:00:20 GMT', now), 20_000)
  assert.equal(parseRetryAfterMs('basura'), null)
  assert.equal(parseRetryAfterMs(null), null)
})

test('paymentSummary: normaliza, rechaza importes inválidos y deriva requiresReview', () => {
  assert.equal(normalizePaymentSummary(undefined).requiresReview, false)
  const s = normalizePaymentSummary({ receivedCents: 200, extraPaymentCents: 100, extraPaymentCount: 1, paidLate: true })
  assert.equal(s.requiresReview, true) // derivado de extraPaymentCount
  assert.equal(s.paidLate, true)
  assert.equal(normalizePaymentSummary({ requiresReview: false, extraPaymentCount: 1 }).requiresReview, false) // manda el backend
  assert.throws(() => normalizePaymentSummary({ extraPaymentCents: 1.5 }))
  assert.throws(() => normalizePaymentSummary({ receivedCents: -1 }))
  assert.throws(() => normalizePaymentSummary('x'))
})

test('paymentSummary: avisos separados por situación, sin sumar excedente con importe distinto', () => {
  const fmt = (c) => `$${c / 100}`
  const s = normalizePaymentSummary({
    extraPaymentCount: 2, extraPaymentCents: 300, mismatchedPaymentCount: 1, mismatchedPaymentCents: 50, pendingReconciliationCount: 1, requiresReview: true,
  })
  const kinds = summaryNotices(s, fmt).map((n) => n.kind)
  assert.deepEqual(kinds, ['extra', 'mismatch', 'pending'])
  assert.deepEqual(summaryNotices(normalizePaymentSummary({ paidLate: true }), fmt), []) // paidLate no es alerta
})

test('alertas: clave estable, contador de no vistas y normalización defensiva', () => {
  const a = { type: 'extra_payment', transactionId: 'T1', saleId: 'S1', amountCents: 100 }
  const b = { type: 'pending_reconciliation', transactionId: null, saleId: 'S2', amountCents: null }
  assert.equal(alertKey(a), 'extra_payment:T1')
  assert.equal(alertKey(b), 'pending_reconciliation:S2')
  assert.equal(countUnseen([a, b], new Set([alertKey(a)])), 1)
  const n = normalizeAlerts({ alerts: [a, { type: 'x', amountCents: 1.5 }, null, { nada: 1 }], truncated: true })
  assert.equal(n.alerts.length, 1) // importes no enteros y entradas mal formadas se descartan
  assert.equal(n.truncated, true)
  assert.equal(n.alerts[0].transactionId, 'T1')
  assert.deepEqual(normalizeAlerts(null).alerts, [])
})

test('ventas vigiladas: ventana tras expiresAt, límite, poda y clasificación', () => {
  const now = Date.parse('2026-12-14T10:00:00Z')
  const sale = { id: 'S1', folio: '000001', totalCents: 500, expiresAt: '2026-12-14T10:06:00Z' }
  let list = addWatched([], sale, now)
  assert.equal(list[0].until, Date.parse(sale.expiresAt) + LATE_WINDOW_MS)
  list = addWatched(list, { ...sale, expiresAt: '2026-12-14T10:10:00Z' }, now)
  assert.equal(list.length, 1) // misma venta: se actualiza, no se duplica
  for (let i = 0; i < 15; i++) list = addWatched(list, { id: `X${i}`, expiresAt: sale.expiresAt }, now)
  assert.equal(list.length, MAX_WATCHED)
  assert.equal(addWatched([], { id: 'S2', expiresAt: null }, now)[0].until, now + LATE_WINDOW_MS) // sin expiresAt
  assert.equal(pruneWatched([{ id: 'v', until: now - 1 }, { id: 'ok', until: now + 1 }], now).length, 1)
  assert.deepEqual(sanitizeWatched('basura'), [])
  const entry = { id: 'S1', until: now + 1000 }
  assert.equal(classifyWatched({ status: 'paid' }, entry, now), 'paid') // pago tardío tras expirar también
  assert.equal(classifyWatched({ status: 'pending' }, entry, now), 'keep')
  assert.equal(classifyWatched({ status: 'expired' }, entry, now), 'keep') // aún dentro de la ventana de pagos tardíos
  assert.equal(classifyWatched({ status: 'expired' }, entry, now + 2000), 'done')
})

test('escáner: mismo código no se repite mientras siga a la vista; otro código sí', () => {
  let r = dedupeScan(null, '750100', 0)
  assert.equal(r.accept, true)
  r = dedupeScan(r.next, '750100', 500)
  assert.equal(r.accept, false)
  r = dedupeScan(r.next, '750100', 2400) // sigue a la vista: la ventana se desliza
  assert.equal(r.accept, false)
  r = dedupeScan(r.next, '750100', 4500) // estuvo fuera de la vista ≥ 2 s
  assert.equal(r.accept, true)
  r = dedupeScan(r.next, '999', 4600)
  assert.equal(r.accept, true)
})

test('importes: coincide, repricing explicable y diferencia inexplicable', () => {
  const items = [{ id: 'a', priceCents: 1000, quantity: 2 }, { id: 'b', priceCents: 500, quantity: 1 }]
  const sale = (total, lines) => ({ totalCents: total, items: lines })
  assert.equal(reconcileTotals(items, sale(2500, [])).status, 'match')
  const re = reconcileTotals(items, sale(2900, [{ productId: 'a', unitPriceCents: 1200 }, { productId: 'b', unitPriceCents: 500 }]))
  assert.equal(re.status, 'repriced')
  assert.equal(re.items[0].priceCents, 1200)
  assert.equal(re.localCents, 2500)
  assert.equal(re.serverCents, 2900)
  assert.equal(reconcileTotals(items, sale(9999, [{ productId: 'a', unitPriceCents: 1000 }])).status, 'mismatch')
})
