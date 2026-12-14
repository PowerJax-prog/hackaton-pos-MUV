import { useState } from 'react'
import { Lock, PackagePlus, ScanBarcode, X } from 'lucide-react'

/**
 * Tarjeta del escáner de cámara (los filtros de categoría viven en QuickCatalog).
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
    <div role="alert" className="mt-4 flex flex-wrap items-center gap-3 rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-sm text-amber-800 animate-fade-in">
      <p className="min-w-0 flex-1">
        El código <span className="num font-bold">{code}</span> no está registrado.
        {!QuickForm && <span className="block text-xs text-amber-700/80">El alta rápida se habilitará al integrar el formulario de productos.</span>}
      </p>
      <div className="flex shrink-0 gap-2">
        {QuickForm && (
          <button type="button" onClick={() => setRegistering(true)} className="btn-soft h-10 bg-white text-brand">
            <PackagePlus className="h-4 w-4" /> Registrar producto
          </button>
        )}
        <button type="button" onClick={onDismiss} aria-label="Descartar aviso" className="btn-soft h-10 w-10 bg-white px-0">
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
}) {
  const scanner = null
  void onUnknownCode

  return (
    <section id="scanner" aria-labelledby="scanner-title" className="scroll-mt-24 rounded-2xl border border-sky-100 bg-white p-5 shadow-sm">
      <div className="mb-4 flex items-center justify-between gap-3">
        <h2 id="scanner-title" className="flex items-center gap-2 text-base font-bold text-brand">
          <ScanBarcode className="h-5 w-5" aria-hidden="true" /> Escáner de Código
        </h2>
        <span className="text-[11px] font-bold uppercase tracking-wider text-ink/40">Cámara</span>
      </div>

      <div className="relative min-h-56 overflow-hidden rounded-xl border-2 border-dashed border-sky-200 bg-[#F5F9FE]">
        {scanner ?? (
          <div className="flex min-h-56 flex-col items-center justify-center gap-3 px-4 text-center">
            <span className="grid h-14 w-14 place-items-center rounded-2xl bg-sky-100 text-brand">
              <ScanBarcode className="h-7 w-7" aria-hidden="true" />
            </span>
            <p className="text-sm font-medium text-muted">Coloca el código de barras frente a la cámara</p>
          </div>
        )}
        {paused && (
          <div className="absolute inset-0 grid place-items-center bg-white/85 px-4 text-center backdrop-blur-sm animate-fade-in">
            <p className="flex items-center gap-2 rounded-full bg-sky-50 px-4 py-2 text-sm font-semibold text-brand ring-1 ring-sky-200">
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
    </section>
  )
}
