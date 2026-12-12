import { CornerDownLeft, Loader2, ScanBarcode, X } from 'lucide-react'

/**
 * Omnibox del header: busca en el acceso rápido por nombre o captura un código de barras.
 * Controlado desde App para que la versión móvil y la de escritorio compartan valor.
 */
export default function ManualCodeEntry({ value, onChange, onSubmit, loading, className = '' }) {
  const submit = (e) => {
    e.preventDefault()
    const text = value.trim()
    if (!text || loading) return
    onSubmit(text)
  }

  return (
    <form onSubmit={submit} role="search" className={`relative w-full ${className}`}>
      <ScanBarcode
        className="pointer-events-none absolute left-3.5 top-1/2 h-[18px] w-[18px] -translate-y-1/2 text-faint"
        aria-hidden="true"
      />
      <input
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder="Buscar o escribir código de barras..."
        aria-label="Buscar producto o escribir código de barras"
        autoComplete="off"
        enterKeyHint="search"
        className="h-10 w-full rounded-xl border border-transparent bg-canvas pl-11 pr-28 text-sm text-ink placeholder:text-faint transition focus:border-brand/40 focus:bg-surface focus:outline-none focus:ring-4 focus:ring-brand/10"
      />
      <div className="absolute right-1.5 top-1/2 flex -translate-y-1/2 items-center gap-1">
        {value && !loading && (
          <button
            type="button"
            onClick={() => onChange('')}
            aria-label="Limpiar búsqueda"
            className="grid h-7 w-7 place-items-center rounded-lg text-faint transition hover:bg-line-subtle hover:text-muted"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        )}
        <button
          type="submit"
          disabled={!value.trim() || loading}
          className="flex h-7 items-center gap-1 rounded-lg border border-line bg-surface px-2.5 text-xs font-semibold text-muted shadow-card transition hover:border-brand hover:text-brand disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:border-line disabled:hover:text-muted"
        >
          {loading ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-label="Buscando" />
          ) : (
            <>
              Enter <CornerDownLeft className="h-3 w-3" aria-hidden="true" />
            </>
          )}
        </button>
      </div>
    </form>
  )
}
