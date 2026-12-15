import { useRef, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { createProduct, updateProduct, MAX_SALE_TOTAL_CENTS } from '../services/api'
import { formatCents, pesosToCents } from '../utils/format'

const MAX_PRICE_CENTS = 100_000_000 // backend: routes/products.js
const FIELD =
  'h-10 w-full rounded-lg border-0 bg-field px-3 text-xs text-ink placeholder:text-subtle focus:outline-none focus:ring-2 focus:ring-mint/40 read-only:text-muted'

/**
 * Alta rápida de un producto (código ya capturado), alta con código editable o edición.
 *  - `product` presente → edita (PUT /products/:id); si no, crea (POST /products).
 *  - `barcodeEditable`: permite escribir el código (pantalla de productos).
 * onSaved(producto normalizado) · onCancel()
 */
export default function QuickProductForm({ barcode = '', product = null, barcodeEditable = false, onSaved, onCancel }) {
  const editing = !!product
  const [code, setCode] = useState(product?.barcode ?? barcode)
  const [name, setName] = useState(product?.name ?? '')
  const [price, setPrice] = useState(product ? (product.priceCents / 100).toFixed(2) : '')
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const busy = useRef(false) // evita doble envío aunque el estado aún no se haya repintado

  const cents = pesosToCents(price)
  const overSaleLimit = cents != null && cents > MAX_SALE_TOTAL_CENTS && cents <= MAX_PRICE_CENTS

  async function submit(e) {
    e.preventDefault()
    if (busy.current) return
    const cleanCode = code.trim()
    if (!cleanCode || cleanCode.length > 64) return setError('El código debe tener de 1 a 64 caracteres.')
    if (!name.trim() || name.trim().length > 120) return setError('El nombre debe tener de 1 a 120 caracteres.')
    if (!cents || cents < 1 || cents > MAX_PRICE_CENTS) return setError('Precio inválido (ej. 18.50).')

    busy.current = true
    setSaving(true)
    setError('')
    try {
      const data = { barcode: cleanCode, name: name.trim(), priceCents: cents }
      const saved = editing ? await updateProduct(product.id, data) : await createProduct(data)
      onSaved?.(saved)
    } catch (err) {
      if (err?.status === 401) return // la sesión se cerró: la app vuelve al login
      setError(err?.message || 'No se pudo guardar el producto.')
    } finally {
      busy.current = false
      setSaving(false)
    }
  }

  return (
    <form onSubmit={submit} className="space-y-3 rounded-lg border border-slate-100 bg-tile p-4 animate-rise" aria-label={editing ? 'Editar producto' : 'Nuevo producto'}>
      <p className="text-xs font-extrabold uppercase tracking-[0.05em] text-petrol">{editing ? 'Editar producto' : 'Nuevo producto'}</p>
      <div>
        <label htmlFor="pf-code" className="mb-1 block text-[11px] font-semibold text-muted">
          Código de barras
        </label>
        <input id="pf-code" value={code} onChange={(e) => setCode(e.target.value)} readOnly={!barcodeEditable && !editing} maxLength={64} className={`${FIELD} num`} autoComplete="off" />
      </div>
      <div>
        <label htmlFor="pf-name" className="mb-1 block text-[11px] font-semibold text-muted">
          Nombre
        </label>
        <input id="pf-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={120} className={FIELD} autoFocus={!barcodeEditable} autoComplete="off" />
      </div>
      <div>
        <label htmlFor="pf-price" className="mb-1 block text-[11px] font-semibold text-muted">
          Precio (pesos)
        </label>
        <input id="pf-price" value={price} onChange={(e) => setPrice(e.target.value)} inputMode="decimal" placeholder="18.50" className={`${FIELD} num`} autoComplete="off" />
        {overSaleLimit && (
          <p className="mt-1 text-[11px] font-medium text-sun">
            Supera el máximo por venta ({formatCents(MAX_SALE_TOTAL_CENTS)}): se podrá guardar pero no vender.
          </p>
        )}
      </div>
      {error && (
        <p role="alert" className="text-xs font-medium text-coral">
          {error}
        </p>
      )}
      <div className="grid grid-cols-2 gap-2">
        <button type="button" onClick={onCancel} disabled={saving} className="btn-soft h-10 bg-white">
          Cancelar
        </button>
        <button type="submit" disabled={saving} className="btn-primary h-10">
          {saving ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : null}
          {saving ? 'Guardando…' : editing ? 'Guardar cambios' : 'Guardar producto'}
        </button>
      </div>
    </form>
  )
}
