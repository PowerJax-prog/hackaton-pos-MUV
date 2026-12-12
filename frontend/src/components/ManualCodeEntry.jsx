import { useEffect, useRef } from 'react'
import { Loader2, Search, X } from 'lucide-react'

/**
 * Barra de búsqueda: filtra los productos por nombre o consulta un código de barras con Enter.
 * Ctrl/⌘ + K o F2 enfocan el campo (útil con lector USB). Controlado desde App.
 */
export default function ManualCodeEntry({ value, onChange, onSubmit, loading }) {
  const inputRef = useRef(null)

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'F2' || ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k')) {
        e.preventDefault()
        inputRef.current?.focus()
        inputRef.current?.select()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const submit = (e) => {
    e.preventDefault()
    const text = value.trim()
    if (!text || loading) return
    onSubmit(text)
  }

  return (
    <form onSubmit={submit} role="search" className="relative">
      <Search className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-subtle" aria-hidden="true" />
      <input
        ref={inputRef}
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder="Buscar producto o escribir código de barras..."
        aria-label="Buscar producto o escribir código de barras"
        autoComplete="off"
        spellCheck={false}
        enterKeyHint="search"
        className="h-12 w-full rounded-2xl bg-card pl-12 pr-12 text-base text-white shadow-card transition-colors duration-200 placeholder:text-subtle hover:bg-card-hover focus:bg-card-hover focus:outline-none focus-visible:outline-2 focus-visible:outline-primary"
      />
      <div className="absolute right-3 top-1/2 -translate-y-1/2">
        {loading ? (
          <Loader2 className="h-5 w-5 animate-spin text-price" aria-label="Buscando" />
        ) : (
          value && (
            <button
              type="button"
              onClick={() => onChange('')}
              aria-label="Limpiar búsqueda"
              className="grid h-8 w-8 place-items-center rounded-full text-subtle transition-colors hover:bg-white/10 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          )
        )}
      </div>
    </form>
  )
}
