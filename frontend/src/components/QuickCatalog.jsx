import { LayoutGrid, SearchX, ShoppingBasket } from 'lucide-react'
import { ALL_CATEGORIES, CATEGORY_TABS, categoryMeta } from '../utils/categories'
import { formatCents, normalizeText } from '../utils/format'

function ProductCard({ product, qty, onAdd }) {
  const { icon: Icon, color } = categoryMeta(product.category)
  return (
    <button
      type="button"
      onClick={() => onAdd(product)}
      aria-label={`Agregar ${product.name}, ${formatCents(product.priceCents)}${qty ? `, ${qty} en el ticket` : ''}`}
      className={`relative flex min-h-32 flex-col rounded-xl border bg-tile p-4 text-left transition-all duration-200 hover:-translate-y-0.5 hover:border-[#0066CC] hover:bg-white hover:shadow-md hover:shadow-sky-900/5 active:scale-[0.98] ${
        qty > 0 ? 'border-[#0066CC] bg-white' : 'border-slate-200/80'
      }`}
    >
      <span className={`grid h-10 w-10 place-items-center rounded-xl bg-white ring-1 ring-slate-200/80 ${color}`}>
        <Icon className="h-5 w-5" aria-hidden="true" />
      </span>
      <span className="mt-3 line-clamp-2 text-sm font-semibold leading-snug text-ink">{product.name}</span>
      <span className="num mt-auto pt-2 text-base font-bold text-brand">{formatCents(product.priceCents)}</span>
      {qty > 0 && (
        <span
          key={qty}
          className="num absolute right-2.5 top-2.5 grid h-6 min-w-6 place-items-center rounded-full bg-cerulean px-1.5 text-xs font-bold text-white shadow-md shadow-sky-600/30 animate-pop"
        >
          {qty}
        </span>
      )}
    </button>
  )
}

/**
 * Tarjeta "Acceso Rápido": pestañas de categoría y cuadrícula de productos. En desarrollo usa el
 * catálogo de prueba; en producción, los productos escaneados en la sesión. Filtra por `category` y `query`.
 */
export default function QuickCatalog({ products, cartQty, query, category = ALL_CATEGORIES, onCategoryChange, onAdd }) {
  const q = normalizeText(query)
  const visible = products.filter(
    (p) =>
      (category === ALL_CATEGORIES || p.category === category) &&
      (!q || normalizeText(p.name).includes(q) || p.barcode.includes(q)),
  )
  const noProducts = products.length === 0
  const EmptyIcon = noProducts ? ShoppingBasket : SearchX

  return (
    <section id="catalog" aria-labelledby="catalog-title" className="scroll-mt-24 rounded-2xl border border-sky-100 bg-white p-5 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="catalog-title" className="flex items-center gap-2 text-base font-bold text-ink">
          <LayoutGrid className="h-5 w-5 text-brand" aria-hidden="true" /> Acceso Rápido
        </h2>
      </div>

      <div className="mt-4 flex gap-1 overflow-x-auto border-b border-slate-200/80" role="tablist" aria-label="Filtrar por categoría">
        {CATEGORY_TABS.map((c) => {
          const active = c === category
          return (
            <button
              key={c}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => onCategoryChange?.(c)}
              className={`-mb-px h-10 shrink-0 border-b-2 px-4 text-sm font-semibold transition-colors duration-200 ${
                active ? 'border-[#0066CC] text-brand' : 'border-transparent text-muted hover:text-ink'
              }`}
            >
              {c}
            </button>
          )
        })}
      </div>

      {visible.length === 0 ? (
        <div className="flex flex-col items-center px-6 py-10 text-center">
          <span className="grid h-14 w-14 place-items-center rounded-full bg-sky-50 text-brand">
            <EmptyIcon className="h-7 w-7" aria-hidden="true" />
          </span>
          <p className="mt-4 text-base font-semibold text-ink">{noProducts ? 'Escanea tu primer producto' : 'No encontramos productos'}</p>
          <p className="mt-1 max-w-72 text-sm text-muted">
            {noProducts
              ? 'Los productos que escanees aparecerán aquí para venderlos de nuevo con un toque.'
              : 'Prueba otra categoría o presiona Enter para buscar el código de barras.'}
          </p>
        </div>
      ) : (
        <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3" aria-label="Productos">
          {visible.map((p) => (
            <ProductCard key={p.id} product={p} qty={cartQty[p.id] ?? 0} onAdd={onAdd} />
          ))}
        </div>
      )}
    </section>
  )
}
