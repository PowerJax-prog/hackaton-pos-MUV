import { useEffect, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, Loader2, PackagePlus, Pencil, Power, RotateCcw, Search } from 'lucide-react'
import BarcodeScanner from './BarcodeScanner'
import QuickProductForm from './QuickProductForm'
import { ApiError, createProduct, deactivateProduct, getProductByBarcode, listProducts } from '../services/api'
import { formatCents } from '../utils/format'

const PAGE_SIZE = 25
const SEARCH_DEBOUNCE_MS = 300

function ProductRow({ product, onEdit, onDeactivate, onReactivate, busy, index = 0, flash = false }) {
  const [confirming, setConfirming] = useState(false)
  return (
    <li
      className={`flex flex-wrap items-center justify-between gap-3 rounded-lg px-1 py-3 animate-rise ${flash ? 'animate-row-flash' : ''}`}
      style={{ animationDelay: `${Math.min(index, 8) * 30}ms` }}
    >
      <div className="min-w-0">
        <p className="truncate text-sm font-semibold text-ink">
          {product.name}
          {!product.active && <span className="ml-2 rounded-full bg-field px-2 py-0.5 text-[10px] font-bold uppercase text-muted">Inactivo</span>}
        </p>
        <p className="num text-[11px] text-muted">{product.barcode}</p>
      </div>
      <div className="flex items-center gap-2">
        <span className="num text-sm font-bold text-petrol">{formatCents(product.priceCents)}</span>
        {!product.active ? (
          <button type="button" onClick={() => onReactivate(product)} disabled={busy} className="btn-soft h-9 text-petrol">
            <RotateCcw className="h-4 w-4" aria-hidden="true" /> Reactivar
          </button>
        ) : confirming ? (
          <>
            <button type="button" onClick={() => setConfirming(false)} disabled={busy} className="btn-soft h-9 bg-white">
              No
            </button>
            <button
              type="button"
              onClick={() => {
                setConfirming(false)
                onDeactivate(product)
              }}
              disabled={busy}
              className="btn-soft h-9 bg-coral/10 font-bold text-coral hover:bg-coral/20"
            >
              Sí, desactivar
            </button>
          </>
        ) : (
          <>
            <button type="button" onClick={() => onEdit(product)} disabled={busy} aria-label={`Editar ${product.name}`} className="btn-soft h-9 w-9 px-0">
              <Pencil className="h-4 w-4" aria-hidden="true" />
            </button>
            <button type="button" onClick={() => setConfirming(true)} disabled={busy} aria-label={`Desactivar ${product.name}`} className="btn-soft h-9 w-9 px-0 text-coral">
              <Power className="h-4 w-4" aria-hidden="true" />
            </button>
          </>
        )}
      </div>
    </li>
  )
}

/**
 * Pantalla de productos: consultar por código (escrito o con cámara), registrar, editar y desactivar.
 * El catálogo se consulta al backend (GET /products, paginado y con búsqueda): no depende de lo escaneado en la sesión.
 * `onUpsert/onRemove` mantienen al día los productos frecuentes de la caja, que son una lista aparte.
 */
export default function ProductsPage({ onUpsert, onRemove, onNotify }) {
  const [code, setCode] = useState('')
  const [searching, setSearching] = useState(false)
  const [mode, setMode] = useState({ type: 'idle' }) // idle | create {barcode} | edit {product}
  const formRef = useRef(null)

  // Catálogo persistente
  const [result, setResult] = useState({ key: null, products: [], total: 0, error: '' }) // última respuesta
  const [search, setSearch] = useState('') // texto escrito
  const [debounced, setDebounced] = useState('') // texto aplicado
  const [status, setStatus] = useState('active')
  const [offset, setOffset] = useState(0)
  const [reloadKey, setReloadKey] = useState(0)
  const reload = () => setReloadKey((k) => k + 1)
  const requestKey = `${debounced}|${status}|${offset}|${reloadKey}`
  const loadState = result.key !== requestKey ? 'loading' : result.error ? 'error' : 'ready' // loading | ready | error
  const catalog = result // mientras carga se sigue mostrando la página anterior
  const loadError = result.error

  useEffect(() => {
    const t = setTimeout(() => {
      setDebounced(search.trim())
      setOffset(0)
    }, SEARCH_DEBOUNCE_MS)
    return () => clearTimeout(t)
  }, [search])

  useEffect(() => {
    const ctrl = new AbortController()
    listProducts({ q: debounced, status, limit: PAGE_SIZE, offset, signal: ctrl.signal })
      .then((res) => {
        if (res.products.length === 0 && res.total > 0 && offset > 0) {
          setOffset(Math.max(0, offset - PAGE_SIZE)) // la última página quedó vacía (p. ej. al desactivar)
          return
        }
        setResult({ key: requestKey, products: res.products, total: res.total, error: '' })
      })
      .catch((err) => {
        if (ctrl.signal.aborted || err?.status === 401) return
        setResult((prev) => ({ ...prev, key: requestKey, error: err?.message || 'No se pudo cargar el catálogo.' }))
      })
    return () => ctrl.abort()
  }, [debounced, status, offset, requestKey])
  const [error, setError] = useState('')
  const [busyId, setBusyId] = useState(null)
  const [flashId, setFlashId] = useState(null) // fila recién guardada/reactivada: resaltado breve

  const formOpen = mode.type !== 'idle'
  // En móvil el formulario queda debajo del escáner: se acerca a la vista al abrirse.
  useEffect(() => {
    if (formOpen) formRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
  }, [formOpen, mode])

  async function lookup(raw) {
    const barcode = String(raw).trim()
    if (!barcode || searching) return
    setSearching(true)
    setError('')
    try {
      const product = await getProductByBarcode(barcode)
      setMode({ type: 'edit', product }) // existente: muestra sus datos y permite editarlos
      setCode('')
    } catch (err) {
      if (err instanceof ApiError && err.code === 'PRODUCT_NOT_FOUND') {
        setMode({ type: 'create', barcode }) // desconocido: código prellenado, falta nombre y precio
        setCode('')
      }
      else if (err?.status !== 401) setError(err?.message || 'No se pudo consultar el producto.')
    } finally {
      setSearching(false)
    }
  }

  async function deactivate(product) {
    setBusyId(product.id)
    setError('')
    try {
      await deactivateProduct(product.id)
      onRemove(product.id)
      reload()
      onNotify?.(`${product.name} desactivado`)
    } catch (err) {
      if (err?.status === 404) {
        onRemove(product.id) // ya no existe o ya estaba desactivado
        reload()
      }
      if (err?.status !== 401) setError(err?.message || 'No se pudo desactivar el producto.')
    } finally {
      setBusyId(null)
    }
  }

  async function reactivate(product) {
    setBusyId(product.id)
    setError('')
    try {
      // POST con el mismo código reactiva el producto desactivado (contrato §2.2b).
      const back = await createProduct({ barcode: product.barcode, name: product.name, priceCents: product.priceCents })
      onUpsert(back)
      highlight(back.id)
      reload()
      onNotify?.(`${back.name} reactivado`)
    } catch (err) {
      if (err?.status !== 401) setError(err?.message || 'No se pudo reactivar el producto.')
    } finally {
      setBusyId(null)
    }
  }

  const highlight = (id) => {
    setFlashId(id)
    setTimeout(() => setFlashId((cur) => (cur === id ? null : cur)), 1600)
  }

  const saved = (product) => {
    onUpsert(product)
    highlight(product.id)
    reload()
    setMode({ type: 'idle' })
    onNotify?.(`${product.name} guardado`)
  }

  return (
    <div className="space-y-5">
      <section aria-labelledby="products-title" className="card">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 id="products-title" className="card-title text-mint">
              Productos
            </h2>
            <p className="card-subtitle">Consulta por código, registra, edita o desactiva</p>
          </div>
          <button type="button" onClick={() => setMode({ type: 'create', barcode: code.trim() })} className="btn-primary h-10">
            <PackagePlus className="h-4 w-4" aria-hidden="true" /> Registrar producto
          </button>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault()
            lookup(code)
          }}
          role="search"
          className="mt-4 flex gap-2"
        >
          <label htmlFor="product-lookup" className="sr-only">
            Código de barras
          </label>
          <input
            id="product-lookup"
            value={code}
            onChange={(e) => setCode(e.target.value)}
            placeholder="Código de barras"
            inputMode="numeric"
            autoComplete="off"
            maxLength={64}
            className="h-10 min-w-0 flex-1 rounded-lg border-0 bg-field px-3 text-xs text-ink placeholder:text-subtle focus:outline-none focus:ring-2 focus:ring-mint/40"
          />
          <button type="submit" disabled={searching || !code.trim()} className="btn-soft h-10">
            {searching ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Search className="h-4 w-4" aria-hidden="true" />}
            Consultar
          </button>
        </form>

        {error && (
          <p role="alert" className="mt-3 text-xs font-medium text-coral">
            {error}
          </p>
        )}

        {/* Escritorio: escáner y formulario lado a lado. Móvil: uno debajo del otro. */}
        <div className="mt-4 grid items-start gap-4 lg:grid-cols-2">
          <div className="min-w-0">
            <BarcodeScanner onCode={lookup} paused={formOpen || searching} pausedText="Cámara en pausa mientras completas el producto" />
          </div>
          <div ref={formRef} className="min-w-0 scroll-mt-24">
            {mode.type === 'create' && (
              <QuickProductForm key={`new-${mode.barcode}`} barcode={mode.barcode} barcodeEditable onSaved={saved} onCancel={() => setMode({ type: 'idle' })} />
            )}
            {mode.type === 'edit' && (
              <QuickProductForm key={mode.product.id} product={mode.product} onSaved={saved} onCancel={() => setMode({ type: 'idle' })} />
            )}
            {mode.type === 'idle' && (
              <p className="rounded-lg border border-dashed border-slate-200 bg-tile p-4 text-xs text-muted">
                Escanea o escribe un código. Si ya existe verás sus datos para editarlos; si es nuevo podrás registrar su nombre y precio.
              </p>
            )}
          </div>
        </div>
      </section>

      <section aria-labelledby="catalog-title" className="card">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 id="catalog-title" className="card-title text-ink">
              Catálogo
            </h2>
            <p className="card-subtitle">{loadState === 'ready' ? `${catalog.total} producto${catalog.total === 1 ? '' : 's'}` : 'Productos registrados'}</p>
          </div>
          <div role="group" aria-label="Estado" className="flex gap-1 rounded-xl bg-field p-1 text-xs font-semibold">
            {[
              ['active', 'Activos'],
              ['inactive', 'Inactivos'],
            ].map(([value, label]) => (
              <button
                key={value}
                type="button"
                aria-pressed={status === value}
                onClick={() => {
                  setStatus(value)
                  setOffset(0)
                }}
                className={`h-8 rounded-lg px-3 transition-colors ${status === value ? 'bg-white text-petrol shadow-sm' : 'text-muted hover:text-ink'}`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="relative mt-3">
          <label htmlFor="catalog-search" className="sr-only">
            Buscar en el catálogo por nombre o código
          </label>
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-subtle" aria-hidden="true" />
          <input
            id="catalog-search"
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar por nombre o código"
            autoComplete="off"
            maxLength={64}
            className="h-10 w-full rounded-lg border-0 bg-field pl-9 pr-3 text-xs text-ink placeholder:text-subtle focus:outline-none focus:ring-2 focus:ring-mint/40"
          />
        </div>

        {loadState === 'error' ? (
          <div role="alert" className="mt-4 flex flex-wrap items-center gap-3 rounded-lg border border-coral/30 bg-coral/5 p-3.5 text-xs text-ink">
            <p className="min-w-0 flex-1">{loadError}</p>
            <button type="button" onClick={reload} className="btn-soft h-9 bg-white">
              Reintentar
            </button>
          </div>
        ) : loadState === 'loading' && catalog.products.length === 0 ? (
          <div role="status" aria-label="Cargando catálogo" className="mt-3 space-y-3">
            <span className="sr-only">Cargando catálogo…</span>
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="flex items-center justify-between gap-4 py-1.5" aria-hidden="true">
                <div className="min-w-0 flex-1 space-y-2">
                  <div className="skeleton h-3.5 w-2/3" />
                  <div className="skeleton h-2.5 w-1/3" />
                </div>
                <div className="skeleton h-8 w-16" />
              </div>
            ))}
          </div>
        ) : catalog.products.length === 0 ? (
          <p className="mt-4 text-xs text-muted animate-rise">
            {debounced
              ? `Sin resultados para «${debounced}».`
              : status === 'inactive'
                ? 'No hay productos inactivos.'
                : 'Aún no hay productos registrados. Registra el primero con el botón de arriba.'}
          </p>
        ) : (
          <ul className={`mt-2 divide-y divide-slate-100 transition-opacity ${loadState === 'loading' ? 'opacity-60' : ''}`} aria-busy={loadState === 'loading'}>
            {catalog.products.map((p, i) => (
              <ProductRow
                key={p.id}
                index={i}
                flash={flashId === p.id}
                product={p}
                busy={busyId === p.id}
                onEdit={(prod) => setMode({ type: 'edit', product: prod })}
                onDeactivate={deactivate}
                onReactivate={reactivate}
              />
            ))}
          </ul>
        )}

        {catalog.total > PAGE_SIZE && (
          <nav aria-label="Paginación del catálogo" className="mt-3 flex items-center justify-between gap-3 text-xs text-muted">
            <button type="button" onClick={() => setOffset(Math.max(0, offset - PAGE_SIZE))} disabled={offset === 0 || loadState === 'loading'} className="btn-soft h-9">
              <ChevronLeft className="h-4 w-4" aria-hidden="true" /> Anterior
            </button>
            <span className="num">
              {offset + 1}–{Math.min(offset + PAGE_SIZE, catalog.total)} de {catalog.total}
            </span>
            <button
              type="button"
              onClick={() => setOffset(offset + PAGE_SIZE)}
              disabled={offset + PAGE_SIZE >= catalog.total || loadState === 'loading'}
              className="btn-soft h-9"
            >
              Siguiente <ChevronRight className="h-4 w-4" aria-hidden="true" />
            </button>
          </nav>
        )}
      </section>
    </div>
  )
}
