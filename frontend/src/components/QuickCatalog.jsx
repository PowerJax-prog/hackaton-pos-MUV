import { SearchX, ShoppingBasket } from 'lucide-react'
import { ALL_CATEGORIES, categoryMeta } from '../utils/categories'
import { formatCents, normalizeText } from '../utils/format'

function ProductCard({ product, qty, onAdd }) {
  const { icon: Icon, color, bg } = categoryMeta(product.category)
  return (
    <button
      type="button"
      onClick={() => onAdd(product)}
      aria-label={`Agregar ${product.name}, ${formatCents(product.priceCents)}${qty ? `, ${qty} en el ticket` : ''}`}
      className={`relative flex min-h-40 flex-col rounded-2xl bg-card p-5 text-left shadow-card transition-all duration-200 hover:-translate-y-0.5 hover:bg-card-hover active:scale-[0.98] ${
        qty > 0 ? 'ring-2 ring-primary/60' : ''
      }`}
    >
      <span className={`grid h-12 w-12 place-items-center rounded-2xl ${bg} ${color}`}>
        <Icon className="h-6 w-6" aria-hidden="true" />
      </span>
      <span className="mt-4 line-clamp-2 text-base font-semibold leading-snug text-white">{product.name}</span>
      <span className="num mt-auto pt-2 text-lg font-bold text-price">{formatCents(product.priceCents)}</span>
      {qty > 0 && (
        <span
          key={qty}
          className="num absolute right-3 top-3 grid h-7 min-w-7 place-items-center rounded-full bg-primary px-2 text-sm font-bold text-white shadow-lg shadow-blue-500/30 animate-pop"
        >
          {qty}
        </span>
      )}
    </button>
  )
}

/**
 * Cuadrícula de productos. En desarrollo usa el catálogo de prueba; en producción, los productos
 * escaneados en la sesión. Filtra por `category` y por `query` (nombre o código).
 */
export default function QuickCatalog({ products, cartQty, query, category = ALL_CATEGORIES, onAdd }) {
  const q = normalizeText(query)
  const visible = products.filter(
    (p) =>
      (category === ALL_CATEGORIES || p.category === category) &&
      (!q || normalizeText(p.name).includes(q) || p.barcode.includes(q)),
  )

  if (visible.length === 0) {
    const noProducts = products.length === 0
    const Icon = noProducts ? ShoppingBasket : SearchX
    return (
      <section id="catalog" className="flex flex-col items-center rounded-2xl bg-card/60 px-6 py-12 text-center">
        <span className="grid h-14 w-14 place-items-center rounded-full bg-white/[0.06] text-subtle">
          <Icon className="h-7 w-7" aria-hidden="true" />
        </span>
        <p className="mt-4 text-base font-semibold text-white">
          {noProducts ? 'Escanea tu primer producto' : 'No encontramos productos'}
        </p>
        <p className="mt-1 max-w-72 text-sm text-muted">
          {noProducts
            ? 'Los productos que escanees aparecerán aquí para venderlos de nuevo con un toque.'
            : 'Prueba otra categoría o presiona Enter para buscar el código de barras.'}
        </p>
      </section>
    )
  }

  return (
    <section id="catalog" aria-label="Productos" className="grid grid-cols-2 gap-4 sm:grid-cols-3">
      {visible.map((p) => (
        <ProductCard key={p.id} product={p} qty={cartQty[p.id] ?? 0} onAdd={onAdd} />
      ))}
    </section>
  )
}
