import { useState } from 'react'
import BarcodeScanner from './BarcodeScanner'
import QuickProductForm from './QuickProductForm'
import { formatPrice } from '../api/products'
import './scanner.css'

/** Pantalla de registro: escanea; si el código no existe, ofrece registrarlo. */
export default function ProductRegisterPage() {
  const [unknownCode, setUnknownCode] = useState(null)
  const [product, setProduct] = useState(null)

  return (
    <div className="pos-register">
      <h2>Registro de productos</h2>
      <BarcodeScanner
        onProduct={(p) => { setProduct(p); setUnknownCode(null) }}
        onUnknown={(code) => { setUnknownCode(code); setProduct(null) }}
      />
      {product && (
        <div className="pos-card">
          <strong>{product.name}</strong>
          <div>{product.barcode} · {formatPrice(product.price_cents)}</div>
        </div>
      )}
      {unknownCode && (
        <QuickProductForm
          key={unknownCode}
          barcode={unknownCode}
          onSaved={(p) => { setProduct(p); setUnknownCode(null) }}
          onCancel={() => setUnknownCode(null)}
        />
      )}
    </div>
  )
}
