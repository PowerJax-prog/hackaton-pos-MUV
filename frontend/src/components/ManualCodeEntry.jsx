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
      <input
        ref={inputRef}
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder="Buscar producto o escanear código..."
        aria-label="Buscar producto o escribir código de barras"
        autoComplete="off"
        spellCheck={false}
        enterKeyHint="search"
        className="h-10 w-full rounded-full border border-search-line bg-search pl-4 pr-20 text-sm text-slate-100 transition-colors duration-200 placeholder:text-slate-400 focus:border-sky focus:outline-none"
      />
      <div className="absolute right-1.5 top-1/2 flex -translate-y-1/2 items-center gap-0.5">
        {value && !loading && (
          <button
            type="button"
            onClick={() => onChange('')}
            aria-label="Limpiar búsqueda"
            className="grid h-7 w-7 place-items-center rounded-full text-slate-400 transition-colors hover:bg-white/10 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        )}
        <button
          type="submit"
          aria-label="Buscar"
          disabled={loading}
          className="grid h-7 w-7 place-items-center rounded-full text-sky transition-colors hover:bg-white/10"
        >
          {loading ? <Loader2 className="h-4 w-4 animate-spin" aria-label="Buscando" /> : <Search className="h-4 w-4" />}
        </button>
      </div>
    </form>
  )
}
