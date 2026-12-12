import { useState } from 'react'
import { createProduct, pesosToCents } from '../api/products'
import './scanner.css'

/** Registro rápido de un producto desconocido. El código llega ya capturado. */
export default function QuickProductForm({ barcode, onSaved, onCancel }) {
  const [name, setName] = useState('')
  const [price, setPrice] = useState('')
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)

  async function submit(e) {
    e.preventDefault()
    if (saving) return
    const cents = pesosToCents(price)
    if (!name.trim()) return setError('Escribe el nombre')
    if (!cents) return setError('Precio inválido (ej. 18.50)')

    setSaving(true)
    setError('')
    try {
      const product = await createProduct({ barcode, name: name.trim(), price_cents: cents })
      onSaved?.(product)
    } catch (err) {
      setError(err.message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <form className="pos-form pos-card" onSubmit={submit}>
      <strong>Nuevo producto</strong>
      <input value={barcode} readOnly aria-label="Código de barras" />
      <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Nombre" maxLength={120} autoFocus />
      <input value={price} onChange={(e) => setPrice(e.target.value)} placeholder="Precio en pesos (18.50)" inputMode="decimal" />
      {error && <p className="pos-msg pos-msg--error" role="alert">{error}</p>}
      <div className="pos-row">
        <button type="submit" disabled={saving}>{saving ? 'Guardando…' : 'Guardar'}</button>
        {onCancel && <button type="button" onClick={onCancel}>Cancelar</button>}
      </div>
    </form>
  )
}
