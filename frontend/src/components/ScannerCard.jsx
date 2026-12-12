import { Camera } from 'lucide-react'

const CORNERS = [
  'left-4 top-4 rounded-tl-lg border-l-[3px] border-t-[3px]',
  'right-4 top-4 rounded-tr-lg border-r-[3px] border-t-[3px]',
  'bottom-4 left-4 rounded-bl-lg border-b-[3px] border-l-[3px]',
  'bottom-4 right-4 rounded-br-lg border-b-[3px] border-r-[3px]',
]

/**
 * Tarjeta del escáner de cámara (visor para el módulo de Martín, rama feature/productos-scanner).
 * Integración cuando su componente llegue a esta rama:
 *   import BarcodeScanner from './BarcodeScanner'
 *   const scanner = <BarcodeScanner onProduct={onProductScanned} onUnknown={onUnknownCode} />
 * - onProductScanned(producto): recibe el producto tal como lo devuelve GET /products/barcode/:barcode
 *   (App lo normaliza a { id, barcode, name, priceCents }). También acepta un código (string).
 * - onUnknownCode(barcode): código sin producto registrado.
 */
export default function ScannerCard({ onProductScanned, onUnknownCode }) {
  const scanner = null
  void onProductScanned
  void onUnknownCode
  return (
    <section aria-labelledby="scanner-title" className="card p-4 sm:p-5">
      <div className="mb-3 flex items-center justify-between gap-3">
        <h2 id="scanner-title" className="text-[15px] font-semibold text-ink">
          Escáner de cámara
        </h2>
        <span className="flex items-center gap-1.5 rounded-full bg-mint px-2.5 py-1 text-xs font-medium text-mint-ink">
          <span className="h-1.5 w-1.5 rounded-full bg-brand animate-soft-pulse" aria-hidden="true" />
          Listo para leer
        </span>
      </div>

      <div className="relative h-48 overflow-hidden rounded-xl bg-viewfinder sm:h-56">
        {scanner ?? (
          <div className="absolute inset-0 grid place-items-center">
            <div className="flex flex-col items-center gap-2 text-center">
              <Camera className="h-6 w-6 text-slate-500" strokeWidth={1.75} aria-hidden="true" />
              <p className="text-sm text-slate-400">Apunta el código de barras al centro</p>
            </div>
            <span
              className="pointer-events-none absolute inset-x-10 h-px bg-brand shadow-[0_0_12px_2px_rgba(0,168,107,0.55)] animate-scan-line"
              aria-hidden="true"
            />
          </div>
        )}
        {CORNERS.map((pos) => (
          <span key={pos} className={`viewfinder-corner ${pos}`} aria-hidden="true" />
        ))}
      </div>
    </section>
  )
}
