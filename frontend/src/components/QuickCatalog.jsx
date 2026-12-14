import { SearchX, ShoppingBasket } from 'lucide-react'
import { ALL_CATEGORIES, CATEGORY_TABS, categoryMeta } from '../utils/categories'
import { formatCents, normalizeText } from '../utils/format'

function ProductCard({ product, qty, onAdd }) {
  const { icon: Icon, color } = categoryMeta(product.category)
  return (
    <button
      type="button"
      onClick={() => onAdd(product)}
      aria-label={`Agregar ${product.name}, ${formatCents(product.priceCents)}${qty ? `, ${qty} en el ticket` : ''}`}
      className={`relative flex min-h-28 flex-col rounded-lg border bg-tile p-3.5 text-left transition-all duration-200 hover:-translate-y-0.5 hover:border-mint hover:bg-white hover:shadow-card active:scale-[0.98] ${
        qty > 0 ? 'border-mint bg-white' : 'border-slate-100'
      }`}
    >
      <span className={`grid h-9 w-9 place-items-center rounded-lg bg-white ring-1 ring-slate-100 ${color}`}>
        <Icon className="h-[18px] w-[18px]" aria-hidden="true" />
      </span>
      <span className="mt-2.5 line-clamp-2 text-xs font-semibold leading-snug text-ink">{product.name}</span>
      <span className="num mt-auto pt-2 text-sm font-bold text-petrol">{formatCents(product.priceCents)}</span>
      {qty > 0 && (
        <span
          key={qty}
          className="num absolute right-2.5 top-2.5 grid h-6 min-w-6 place-items-center rounded-full bg-coral px-1.5 text-[11px] font-bold text-white shadow-sm animate-pop"
        >
          {qty}
        </span>
      )}
    </button>
  )
}

/**
 * Tarjeta "Productos frecuentes": pestañas de categoría y cuadrícula de productos. En desarrollo usa el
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
    <section id="catalog" aria-labelledby="catalog-title" className="card scroll-mt-24">
      <div>
        <h2 id="catalog-title" className="card-title text-sun">
          Productos frecuentes
        </h2>
        <p className="card-subtitle">Toca para agregar al ticket</p>
      </div>

      <div className="mt-4 flex gap-1 overflow-x-auto border-b border-slate-100" role="tablist" aria-label="Filtrar por categoría">
        {CATEGORY_TABS.map((c) => {
          const active = c === category
          return (
            <button
              key={c}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => onCategoryChange?.(c)}
              className={`-mb-px h-9 shrink-0 border-b-2 px-3.5 text-xs font-semibold transition-colors duration-200 ${
                active ? 'border-sun text-ink' : 'border-transparent text-subtle hover:text-ink'
              }`}
            >
              {c}
            </button>
          )
        })}
      </div>

      {visible.length === 0 ? (
        <div className="flex flex-col items-center px-6 py-10 text-center">
          <span className="grid h-14 w-14 place-items-center rounded-full bg-sun/15 text-sun">
            <EmptyIcon className="h-7 w-7" aria-hidden="true" />
          </span>
          <p className="mt-4 text-sm font-semibold text-ink">{noProducts ? 'Escanea tu primer producto' : 'No encontramos productos'}</p>
          <p className="mt-1 max-w-72 text-xs text-muted">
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
