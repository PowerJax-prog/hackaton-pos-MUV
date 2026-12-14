import { useState } from 'react'
import { Lock, PackagePlus, ScanBarcode, X } from 'lucide-react'
import { CATEGORY_TABS } from '../utils/categories'

/**
 * Tarjeta de cámara + filtros de categoría.
 *
 * ── INTEGRACIÓN DEL ESCÁNER DE MARTÍN (rama feature/productos-scanner) ─────────────────────────────
 * 1. Importar arriba:   import BarcodeScanner from './BarcodeScanner'
 * 2. Reemplazar `const scanner = null` (abajo) por:
 *      const scanner = <BarcodeScanner onProduct={onProductScanned} onUnknown={onUnknownCode} />
 * 3. Borrar la línea `void onUnknownCode`.
 * El visor tiene altura mínima (min-h-56) y crece con el contenido del escáner; no recorta sus controles.
 * - onProductScanned(producto | código): acepta el producto de GET /products/barcode/:barcode
 *   (con priceCents o price_cents; App lo normaliza) o solo el código como string (App lo consulta).
 * - onUnknownCode(código): código sin producto registrado; App lo muestra en el aviso de abajo.
 * - Con un cobro activo (`paused`) App ignora las lecturas, así que no se agregan productos por accidente.
 *
 * ── ALTA RÁPIDA (QuickProductForm de Martín) ──────────────────────────────────────────────────────
 * 1. Importar arriba:   import QuickProductForm from './QuickProductForm'
 * 2. Reemplazar `const QuickForm = null` por `const QuickForm = QuickProductForm`.
 * Se mostrará al pulsar "Registrar producto" con props { barcode, onSaved, onCancel }; al guardar, el
 * producto nuevo se agrega al ticket mediante onProductScanned.
 * Nota: POST /api/products también exige el token (Authorization: Bearer); api/products.js debe enviarlo.
 * ─────────────────────────────────────────────────────────────────────────────────────────────────
 */
const QuickForm = null

function UnknownCodeNotice({ code, onDismiss, onSaved }) {
  const [registering, setRegistering] = useState(false)
  if (registering && QuickForm) {
    return (
      <div className="mt-4 animate-fade-in">
        <QuickForm barcode={code} onSaved={onSaved} onCancel={onDismiss} />
      </div>
    )
  }
  return (
    <div role="alert" className="mt-4 flex flex-wrap items-center gap-3 rounded-2xl bg-cat-grocery/10 p-3.5 text-sm text-cat-grocery animate-fade-in">
      <p className="min-w-0 flex-1">
        El código <span className="num font-semibold">{code}</span> no está registrado.
        {!QuickForm && <span className="block text-muted">El alta rápida se habilitará al integrar el formulario de productos.</span>}
      </p>
      <div className="flex shrink-0 gap-2">
        {QuickForm && (
          <button type="button" onClick={() => setRegistering(true)} className="btn-soft h-10 text-cat-grocery">
            <PackagePlus className="h-4 w-4" /> Registrar producto
          </button>
        )}
        <button type="button" onClick={onDismiss} aria-label="Descartar aviso" className="btn-soft h-10 w-10 px-0">
          <X className="h-4 w-4" />
        </button>
      </div>
    </div>
  )
}

export default function ScannerCard({
  onProductScanned,
  onUnknownCode,
  unknownCode = null,
  onDismissUnknown,
  paused = false,
  category,
  onCategoryChange,
}) {
  const scanner = null
  void onUnknownCode

  return (
    <section id="scanner" aria-label="Cámara y categorías" className="rounded-2xl bg-card p-4 shadow-card">
      <div className="relative min-h-56 rounded-xl bg-bg">
        {scanner ?? (
          <div className="flex min-h-56 flex-col items-center justify-center gap-2 px-4 text-center">
            <span className="grid h-11 w-11 place-items-center rounded-2xl bg-success/15 text-success">
              <ScanBarcode className="h-6 w-6" aria-hidden="true" />
            </span>
            <p className="text-sm font-medium text-muted">Coloca el código de barras frente a la cámara</p>
          </div>
        )}
        {paused && (
          <div className="absolute inset-0 grid place-items-center rounded-xl bg-bg/85 px-4 text-center backdrop-blur-sm animate-fade-in">
            <p className="flex items-center gap-2 text-sm font-semibold text-price">
              <Lock className="h-4 w-4" aria-hidden="true" /> Escáner en pausa: hay un cobro CoDi activo
            </p>
          </div>
        )}
      </div>

      {unknownCode && !paused && (
        <UnknownCodeNotice
          key={unknownCode}
          code={unknownCode}
          onDismiss={onDismissUnknown}
          onSaved={(product) => {
            onDismissUnknown?.()
            onProductScanned?.(product)
          }}
        />
      )}

      <div className="mt-4 flex gap-2 overflow-x-auto pb-0.5" role="tablist" aria-label="Filtrar por categoría">
        {CATEGORY_TABS.map((c) => {
          const active = c === category
          return (
            <button
              key={c}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => onCategoryChange(c)}
              className={`h-10 shrink-0 rounded-full px-5 text-sm font-semibold transition-all duration-200 active:scale-[0.96] ${
                active ? 'bg-primary text-white shadow-lg shadow-blue-500/25' : 'bg-white/[0.06] text-muted hover:bg-white/[0.12] hover:text-white'
              }`}
            >
              {c}
            </button>
          )
        })}
      </div>
    </section>
  )
}
