import { ScanBarcode } from 'lucide-react'
import { CATEGORY_TABS } from '../utils/categories'

/**
 * Tarjeta de cámara + filtros de categoría.
 *
 * ── INTEGRACIÓN DEL ESCÁNER DE MARTÍN (rama feature/productos-scanner) ─────────────────────────────
 * 1. Importar arriba:   import BarcodeScanner from './BarcodeScanner'
 * 2. Reemplazar `const scanner = null` (abajo) por:
 *      const scanner = <BarcodeScanner onProduct={onProductScanned} onUnknown={onUnknownCode} />
 * 3. Borrar las dos líneas `void onProductScanned` / `void onUnknownCode`.
 * El escáner se monta en el visor (h-32) en lugar del texto de ayuda; no hay que tocar App.jsx.
 * - onProductScanned(producto | código): acepta el producto de GET /products/barcode/:barcode
 *   (con priceCents o price_cents; App lo normaliza) o solo el código como string (App lo consulta).
 * - onUnknownCode(código): código sin producto registrado; App muestra el aviso.
 * ─────────────────────────────────────────────────────────────────────────────────────────────────
 */
export default function ScannerCard({ onProductScanned, onUnknownCode, category, onCategoryChange }) {
  const scanner = null
  void onProductScanned
  void onUnknownCode

  return (
    <section id="scanner" aria-label="Cámara y categorías" className="rounded-2xl bg-card p-4 shadow-card">
      <div className="relative h-32 overflow-hidden rounded-xl bg-bg">
        {scanner ?? (
          <div className="flex h-full flex-col items-center justify-center gap-2 px-4 text-center">
            <span className="grid h-11 w-11 place-items-center rounded-2xl bg-success/15 text-success">
              <ScanBarcode className="h-6 w-6" aria-hidden="true" />
            </span>
            <p className="text-sm font-medium text-muted">Coloca el código de barras frente a la cámara</p>
          </div>
        )}
      </div>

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
