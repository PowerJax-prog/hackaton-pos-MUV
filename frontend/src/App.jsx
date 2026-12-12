import { useCallback, useEffect, useMemo, useState } from 'react'
import { AlertCircle, CheckCircle2, ChevronUp } from 'lucide-react'
import AppHeader from './components/AppHeader'
import Cart from './components/Cart'
import ManualCodeEntry from './components/ManualCodeEntry'
import PaymentQRModal from './components/PaymentQRModal'
import QuickCatalog from './components/QuickCatalog'
import ReceiptModal from './components/ReceiptModal'
import ScannerCard from './components/ScannerCard'
import {
  createSale,
  getProductByBarcode,
  getSale,
  isExpired,
  isPaid,
  normalizeProduct,
  requestCodiPayment,
} from './services/api'
import { DEMO_CATALOG } from './utils/demoCatalog'
import { cartCount, cartTotalCents, formatCents, normalizeText } from './utils/format'

const MAX_RECENT = 6
const MAX_QUANTITY = 99 // contrato §2.3: quantity de 1 a 99 por línea
const DESKTOP_QUERY = '(min-width: 1024px)'

function useIsDesktop() {
  const [match, setMatch] = useState(() => window.matchMedia(DESKTOP_QUERY).matches)
  useEffect(() => {
    const mq = window.matchMedia(DESKTOP_QUERY)
    const onChange = (e) => setMatch(e.matches)
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [])
  return match
}

function Toast({ toast }) {
  if (!toast) return null
  const ok = toast.type === 'success'
  return (
    <div
      className="pointer-events-none fixed inset-x-0 top-32 z-40 flex justify-center px-4 md:top-20"
      role="status"
      aria-live="polite"
    >
      <div
        key={toast.id}
        className={`flex items-center gap-2 rounded-full px-4 py-2.5 text-sm font-medium shadow-lg animate-toast-in ${
          ok ? 'bg-ink text-white' : 'bg-rose-600 text-white'
        }`}
      >
        {ok ? <CheckCircle2 className="h-4 w-4 text-brand" /> : <AlertCircle className="h-4 w-4" />}
        {toast.message}
      </div>
    </div>
  )
}

export default function App() {
  const [items, setItems] = useState([]) // [{ id, barcode, name, priceCents, quantity }]
  // Nombre del cliente: solo vive en el frontend para el recibo compartido (la API no lo recibe ni lo devuelve).
  const [customerName, setCustomerName] = useState('')
  const [lookupLoading, setLookupLoading] = useState(false)
  const [toast, setToast] = useState(null)
  const [query, setQuery] = useState('')
  const [recent, setRecent] = useState([]) // productos reales vistos en la sesión (acceso rápido en producción)
  const [orderNumber, setOrderNumber] = useState(1)
  const [ticketOpen, setTicketOpen] = useState(false) // hoja del ticket en móvil
  const isDesktop = useIsDesktop()

  const [checkoutLoading, setCheckoutLoading] = useState(false)
  const [checkoutError, setCheckoutError] = useState('')
  // Venta + QR vigentes para el carrito actual; se reutilizan si se cierra y reabre el cobro
  // para no crear ventas ni cobros duplicados.
  const [pending, setPending] = useState(null) // { sale, payment }
  const [showPayment, setShowPayment] = useState(false)
  const [receipt, setReceipt] = useState(null)

  const notify = useCallback((message, type = 'success') => {
    setToast({ message, type, id: Date.now() })
  }, [])

  useEffect(() => {
    if (!toast) return
    const t = setTimeout(() => setToast(null), 2200)
    return () => clearTimeout(t)
  }, [toast])

  // Cualquier cambio en el carrito invalida la venta pendiente.
  const mutateCart = useCallback((updater) => {
    setItems(updater)
    setPending(null)
    setCheckoutError('')
  }, [])

  const addProduct = useCallback(
    (product) => {
      mutateCart((prev) => {
        const existing = prev.find((it) => it.id === product.id)
        if (existing) {
          return prev.map((it) =>
            it.id === product.id ? { ...it, quantity: Math.min(MAX_QUANTITY, it.quantity + 1) } : it,
          )
        }
        return [{ ...product, quantity: 1 }, ...prev]
      })
      setRecent((prev) => [product, ...prev.filter((p) => p.id !== product.id)].slice(0, MAX_RECENT))
      notify(`${product.name} agregado`)
    },
    [mutateCart, notify],
  )

  const lookupAndAdd = useCallback(
    async (barcode) => {
      setLookupLoading(true)
      try {
        addProduct(await getProductByBarcode(barcode))
        return true
      } catch (err) {
        notify(err.message || 'No se pudo consultar el producto', 'error')
        return false
      } finally {
        setLookupLoading(false)
      }
    },
    [addProduct, notify],
  )

  // Escáner: acepta un código (string) o el producto que ya consultó el componente de escaneo.
  const handleProductScanned = useCallback(
    (payload) => {
      if (typeof payload === 'string' || typeof payload === 'number') return lookupAndAdd(String(payload))
      try {
        addProduct(normalizeProduct(payload))
        return Promise.resolve(true)
      } catch (err) {
        notify(err.message, 'error')
        return Promise.resolve(false)
      }
    },
    [lookupAndAdd, addProduct, notify],
  )

  const handleUnknownCode = useCallback(
    (barcode) => notify(`El código ${barcode} no está registrado`, 'error'),
    [notify],
  )

  // Acceso rápido: catálogo de prueba en desarrollo, recientes de la sesión en producción.
  const catalog = import.meta.env.DEV ? DEMO_CATALOG : recent

  // Omnibox: coincidencia exacta de código o única por nombre en el acceso rápido; si no, consulta el backend.
  const handleSearchSubmit = async (text) => {
    const q = normalizeText(text)
    const byCode = catalog.find((p) => p.barcode === text)
    const byName = catalog.filter((p) => normalizeText(p.name).includes(q))
    const local = byCode ?? (byName.length === 1 ? byName[0] : null)
    if (local) {
      addProduct(local)
      setQuery('')
      return
    }
    if (!/^\d+$/.test(text) && byName.length > 1) return // varias coincidencias: el usuario elige en la cuadrícula
    if (await lookupAndAdd(text)) setQuery('')
  }

  const cartQty = useMemo(() => Object.fromEntries(items.map((it) => [it.id, it.quantity])), [items])

  const increment = (id) =>
    mutateCart((prev) =>
      prev.map((it) => (it.id === id ? { ...it, quantity: Math.min(MAX_QUANTITY, it.quantity + 1) } : it)),
    )
  const decrement = (id) =>
    mutateCart((prev) => prev.map((it) => (it.id === id ? { ...it, quantity: Math.max(1, it.quantity - 1) } : it)))
  const remove = (id) => mutateCart((prev) => prev.filter((it) => it.id !== id))
  const clearCart = () => mutateCart(() => [])

  const buildReceipt = useCallback(
    (sale, payment) => ({
      id: sale.id,
      folio: sale.folio,
      paidAt: sale.paidAt,
      reference: payment?.reference ?? null,
      customerName: customerName.trim() || null,
      totalCents: sale.totalCents,
      items: sale.items.length
        ? sale.items
        : items.map((it) => ({
            productId: it.id,
            name: it.name,
            quantity: it.quantity,
            unitPriceCents: it.priceCents,
            subtotalCents: it.priceCents * it.quantity,
          })),
    }),
    [customerName, items],
  )

  const handleCheckout = async () => {
    if (items.length === 0 || checkoutLoading) return
    if (pending?.payment) {
      setShowPayment(true)
      return
    }
    setCheckoutLoading(true)
    setCheckoutError('')
    try {
      let sale = pending?.sale ?? null
      if (sale) {
        // Reintento manual tras un fallo al generar el QR: primero se consulta la venta (contrato §2.4, regla 6).
        sale = await getSale(sale.id)
        if (isPaid(sale)) {
          setReceipt(buildReceipt(sale, null))
          return
        }
        if (isExpired(sale)) sale = null // venta vencida: se crea una nueva
      }
      if (!sale) {
        sale = await createSale(items)
        setPending({ sale, payment: null })
      }
      const payment = await requestCodiPayment(sale.id)
      setPending({ sale, payment })
      setShowPayment(true)
    } catch (err) {
      if (err?.code === 'SALE_EXPIRED') setPending(null)
      setCheckoutError(err.message || 'No se pudo generar el cobro. Intenta de nuevo.')
    } finally {
      setCheckoutLoading(false)
    }
  }

  const handlePaid = useCallback(
    (sale) => {
      setReceipt(buildReceipt(sale, pending?.payment))
      setShowPayment(false)
    },
    [buildReceipt, pending],
  )

  const handleNewSale = () => {
    setReceipt(null)
    setPending(null)
    setItems([])
    setCustomerName('')
    setCheckoutError('')
    setTicketOpen(false)
    setOrderNumber((n) => n + 1)
  }

  const count = cartCount(items)
  const totalCents = cartTotalCents(items)

  const search = (
    <ManualCodeEntry value={query} onChange={setQuery} onSubmit={handleSearchSubmit} loading={lookupLoading} />
  )

  return (
    <div className="min-h-dvh bg-canvas">
      <AppHeader search={search} />
      <Toast toast={toast} />

      <main className="mx-auto grid max-w-[1600px] gap-4 px-4 pb-28 pt-4 lg:grid-cols-[minmax(0,1fr)_400px] lg:gap-5 lg:px-6 lg:py-3">
        {/* Columna izquierda · área operativa */}
        <div className="min-w-0 space-y-4 lg:space-y-5">
          <ScannerCard onProductScanned={handleProductScanned} onUnknownCode={handleUnknownCode} />
          <QuickCatalog products={catalog} cartQty={cartQty} query={query} onAdd={addProduct} />
        </div>

        {/* Columna derecha · ticket (panel fijo en escritorio, hoja inferior en móvil) */}
        {ticketOpen && (
          <div
            className="fixed inset-0 z-40 bg-slate-900/40 backdrop-blur-[2px] animate-fade-in lg:hidden"
            onClick={() => setTicketOpen(false)}
            aria-hidden="true"
          />
        )}
        <aside
          className={`fixed inset-x-0 bottom-0 z-50 h-[88dvh] transition-transform duration-300 ease-out lg:sticky lg:top-[4.75rem] lg:z-auto lg:h-[calc(100dvh-5.5rem)] lg:translate-y-0 lg:transition-none ${
            ticketOpen ? 'translate-y-0' : 'translate-y-full'
          }`}
          aria-label="Ticket de la orden"
          inert={!ticketOpen && !isDesktop}
        >
          <Cart
            items={items}
            orderNumber={orderNumber}
            customerName={customerName}
            onCustomerNameChange={setCustomerName}
            onIncrement={increment}
            onDecrement={decrement}
            onRemove={remove}
            onClear={clearCart}
            onCheckout={handleCheckout}
            onCollapse={() => setTicketOpen(false)}
            checkoutLoading={checkoutLoading}
            checkoutError={checkoutError}
          />
        </aside>
      </main>

      {/* Barra inferior móvil: abre la hoja del ticket sin tapar el escáner */}
      <div className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-surface px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 shadow-float lg:hidden">
        <div className="mx-auto flex max-w-xl items-center justify-between gap-3">
          <div>
            <p className="text-xs text-muted num">
              Orden #{String(orderNumber).padStart(3, '0')} · {count} {count === 1 ? 'pieza' : 'piezas'}
            </p>
            <p className="text-xl font-bold text-ink num">{formatCents(totalCents)}</p>
          </div>
          <button
            type="button"
            onClick={() => setTicketOpen(true)}
            className="flex h-12 items-center gap-2 rounded-xl bg-brand px-5 text-sm font-semibold text-white shadow-sm transition hover:bg-brand-hover active:scale-[0.98]"
          >
            {count > 0 ? 'Ver ticket y cobrar' : 'Ver ticket'} <ChevronUp className="h-4 w-4" />
          </button>
        </div>
      </div>

      <PaymentQRModal
        key={pending?.sale?.id ?? 'sin-venta'}
        open={showPayment && !!pending?.payment}
        sale={pending?.sale}
        payment={pending?.payment}
        onPaid={handlePaid}
        onCancel={(status) => {
          setShowPayment(false)
          // Cobro expirado/cancelado: el siguiente intento crea una venta nueva.
          if (status === 'failed') setPending(null)
        }}
      />
      <ReceiptModal open={!!receipt} receipt={receipt} onNewSale={handleNewSale} />
    </div>
  )
}
