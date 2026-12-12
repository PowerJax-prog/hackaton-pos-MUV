import { useMemo, useState } from 'react'
import { PackageSearch, Plus } from 'lucide-react'
import { formatCents, normalizeText } from '../utils/format'

const ALL = 'Todos'
const DEFAULT_CATEGORIES = ['Bebidas', 'Abarrotes', 'Botanas']

function ProductTile({ product, qty, onAdd }) {
  const inCart = qty > 0
  return (
    <button
      type="button"
      onClick={() => onAdd(product)}
      aria-label={`Agregar ${product.name}, ${formatCents(product.priceCents)}`}
      className={`group relative flex min-h-[7.5rem] flex-col rounded-xl border p-3 text-left transition hover:border-brand hover:bg-brand-tint focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-brand/15 active:scale-[0.98] ${
        inCart ? 'border-brand bg-brand-tint' : 'border-line bg-surface'
      }`}
    >
      <span className="text-[11px] font-medium text-faint">{product.category ?? 'Reciente'}</span>
      <span className="mt-0.5 line-clamp-2 text-sm font-semibold leading-snug text-slate-900">{product.name}</span>
      <span className="mt-auto flex items-end justify-between gap-2 pt-3">
        <span className="text-[15px] font-bold text-ink num">{formatCents(product.priceCents)}</span>
        <span className="grid h-8 w-8 place-items-center rounded-full bg-brand text-white shadow-sm transition group-hover:bg-brand-hover">
          <Plus className="h-4 w-4" strokeWidth={2.5} aria-hidden="true" />
        </span>
      </span>
      {inCart && (
        <span className="absolute right-2 top-2 min-w-5 rounded-full bg-brand px-1.5 text-center text-[11px] font-bold leading-5 text-white num">
          {qty}
        </span>
      )}
    </button>
  )
}

/**
 * Acceso rápido. En desarrollo muestra el catálogo de prueba; en producción, los últimos
 * productos escaneados en la sesión. `query` (del omnibox) filtra por nombre o código.
 */
export default function QuickCatalog({ products, cartQty, query, onAdd }) {
  const [category, setCategory] = useState(ALL)

  const categories = useMemo(() => {
    const found = [...new Set(products.map((p) => p.category).filter(Boolean))]
    return [ALL, ...(found.length ? found.sort((a, b) => DEFAULT_CATEGORIES.indexOf(a) - DEFAULT_CATEGORIES.indexOf(b)) : [])]
  }, [products])

  const q = normalizeText(query)
  const visible = products.filter(
    (p) =>
      (category === ALL || p.category === category) &&
      (!q || normalizeText(p.name).includes(q) || p.barcode.includes(q)),
  )

  return (
    <section aria-labelledby="catalog-title" className="card p-4 sm:p-5">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h2 id="catalog-title" className="text-[15px] font-semibold text-ink">
          Acceso rápido
        </h2>
        {categories.length > 1 && (
          <div className="-mx-1 flex gap-1.5 overflow-x-auto px-1" role="tablist" aria-label="Filtrar por categoría">
            {categories.map((c) => {
              const active = c === category
              return (
                <button
                  key={c}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setCategory(c)}
                  className={`h-8 shrink-0 rounded-full px-3.5 text-xs font-semibold transition ${
                    active ? 'bg-mint text-mint-ink' : 'text-muted hover:bg-canvas hover:text-ink'
                  }`}
                >
                  {c}
                </button>
              )
            })}
          </div>
        )}
      </div>

      {visible.length > 0 ? (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {visible.map((p) => (
            <ProductTile key={p.id} product={p} qty={cartQty[p.id] ?? 0} onAdd={onAdd} />
          ))}
        </div>
      ) : (
        <div className="flex flex-col items-center gap-2 rounded-xl bg-subtle px-6 py-10 text-center">
          <div className="grid h-11 w-11 place-items-center rounded-full bg-canvas text-faint">
            <PackageSearch className="h-5 w-5" aria-hidden="true" />
          </div>
          <p className="text-sm font-medium text-ink">
            {products.length === 0 ? 'Sin productos recientes' : 'Sin coincidencias'}
          </p>
          <p className="max-w-64 text-xs text-muted">
            {products.length === 0
              ? 'Los productos que escanees aparecerán aquí para venderlos con un toque.'
              : 'Presiona Enter para buscar el código en el catálogo.'}
          </p>
        </div>
      )}
    </section>
  )
}
