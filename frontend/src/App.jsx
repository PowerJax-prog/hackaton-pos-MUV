import { useCallback, useEffect, useMemo, useState } from 'react'
import { AlertCircle, CheckCircle2, ShoppingBag } from 'lucide-react'
import AppHeader from './components/AppHeader'
import Cart from './components/Cart'
import ManualCodeEntry from './components/ManualCodeEntry'
import PaymentQRModal from './components/PaymentQRModal'
import QuickCatalog from './components/QuickCatalog'
import ReceiptModal from './components/ReceiptModal'
import ScannerCard from './components/ScannerCard'
import useApiHealth from './hooks/useApiHealth'
import {
  createSale,
  getProductByBarcode,
  getSale,
  isExpired,
  isUncertainPaymentError,
  isPaid,
  normalizeProduct,
  requestCodiPayment,
} from './services/api'
import { ALL_CATEGORIES } from './utils/categories'
import { DEMO_CATALOG } from './utils/demoCatalog'
import { cartCount, cartTotalCents, formatCents, normalizeText } from './utils/format'

const MAX_RECENT = 6
const MAX_QUANTITY = 99 // contrato §2.3: quantity de 1 a 99 por línea
const DESKTOP_QUERY = '(min-width: 1024px)'
// 409 PAYMENT_PENDING_RECONCILIATION / PAYMENT_IN_PROGRESS o 503: no se reintenta en automático (§2.4, regla 6).
const UNCERTAIN_MESSAGE =
  'El banco aún no confirma si se generó el QR. Para evitar un cobro duplicado no se creará otro: verifica el estado en unos segundos o crea una venta nueva.'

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
    <div className="pointer-events-none fixed inset-x-0 top-5 z-[60] flex justify-center px-4" role="status" aria-live="polite">
      <div
        key={toast.id}
        className={`flex items-center gap-2.5 rounded-2xl bg-card px-4 py-3 text-sm font-semibold shadow-2xl ring-1 ring-white/10 animate-sheet-in ${
          ok ? 'text-white' : 'text-danger'
        }`}
      >
        {ok ? <CheckCircle2 className="h-5 w-5 text-success" /> : <AlertCircle className="h-5 w-5" />}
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
  const [category, setCategory] = useState(ALL_CATEGORIES)
  const [recent, setRecent] = useState([]) // productos reales vistos en la sesión (acceso rápido en producción)
  const [orderNumber, setOrderNumber] = useState(1)
  const [ticketOpen, setTicketOpen] = useState(false) // hoja del ticket en móvil
  const isDesktop = useIsDesktop()
  const health = useApiHealth() // GET /api/health real, compartido por sidebar y header

  const [checkoutLoading, setCheckoutLoading] = useState(false)
  const [checkoutIssue, setCheckoutIssue] = useState(null) // { message, uncertain }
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
    setCheckoutIssue(null)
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
    setCheckoutIssue(null)
    let sale = pending?.sale ?? null
    try {
      if (sale) {
        // Reintento manual / "Verificar estado": primero se consulta la venta (contrato §2.4, regla 6).
        sale = await getSale(sale.id)
        if (isPaid(sale)) {
          setReceipt(buildReceipt(sale, pending?.payment ?? null))
          return
        }
        if (isExpired(sale)) {
          sale = null // venta vencida: se crea una nueva
        } else if (sale.paymentStatus === 'pending_confirmation') {
          // Intento incierto sin conciliar: otro POST solo devolvería 409.
          setCheckoutIssue({ uncertain: true, message: UNCERTAIN_MESSAGE })
          return
        }
      }
      if (!sale) {
        sale = await createSale(items)
        setPending({ sale, payment: null })
      }
      // 201 crea el QR; 200 devuelve el vigente. `reference` queda en memoria para el recibo.
      const payment = await requestCodiPayment(sale.id)
      setPending({ sale, payment })
      setShowPayment(true)
    } catch (err) {
      if (err?.code === 'SALE_EXPIRED') {
        setPending(null)
        setCheckoutIssue({ uncertain: false, message: err.message })
      } else if (err?.code === 'SALE_NOT_PENDING' && sale) {
        // La venta ya está pagada: se muestra el recibo con los datos del servidor.
        try {
          const paid = await getSale(sale.id)
          if (isPaid(paid)) {
            setReceipt(buildReceipt(paid, pending?.payment ?? null))
            return
          }
        } catch {
          // Se informa el error original abajo.
        }
        setCheckoutIssue({ uncertain: false, message: err.message })
      } else if (isUncertainPaymentError(err)) {
        setCheckoutIssue({ uncertain: true, message: UNCERTAIN_MESSAGE })
      } else {
        setCheckoutIssue({ uncertain: false, message: err.message || 'No se pudo generar el cobro. Intenta de nuevo.' })
      }
    } finally {
      setCheckoutLoading(false)
    }
  }

  // Salida si el cobro queda bloqueado: se descarta la venta incierta (su QR nunca se mostró al cliente,
  // así que no puede pagarse) y el siguiente cobro crea una venta nueva con los mismos productos.
  const handleRestartSale = () => {
    setPending(null)
    setCheckoutIssue(null)
    notify('Listo: el siguiente cobro creará una venta nueva')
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
    setCheckoutIssue(null)
    setTicketOpen(false)
    setOrderNumber((n) => n + 1)
  }

  const count = cartCount(items)
  const totalCents = cartTotalCents(items)

  return (
    <div id="top" className="h-dvh overflow-hidden bg-bg lg:flex">
      <Toast toast={toast} />

      {/* Izquierda: área de venta */}
      <main className="h-full min-w-0 flex-1 overflow-y-auto">
        <div className="mx-auto max-w-5xl space-y-5 p-4 pb-32 sm:p-6 sm:pb-32 lg:p-8">
          <AppHeader
            health={health}
            search={<ManualCodeEntry value={query} onChange={setQuery} onSubmit={handleSearchSubmit} loading={lookupLoading} />}
          />
          <ScannerCard
            onProductScanned={handleProductScanned}
            onUnknownCode={handleUnknownCode}
            category={category}
            onCategoryChange={setCategory}
          />
          <QuickCatalog products={catalog} cartQty={cartQty} query={query} category={category} onAdd={addProduct} />
        </div>
      </main>

      {/* Barra inferior fija en móvil: abre el ticket */}
      <div className="fixed inset-x-0 bottom-0 z-30 px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-6 lg:hidden" inert={ticketOpen}>
        <div className="mx-auto flex max-w-xl items-center justify-between gap-3 rounded-2xl bg-card px-4 py-3 shadow-2xl ring-1 ring-white/10">
          <div className="min-w-0">
            <p className="num truncate text-sm text-muted">
              {count} {count === 1 ? 'producto' : 'productos'}
            </p>
            <p className="num text-xl font-bold text-white">{formatCents(totalCents)}</p>
          </div>
          <button type="button" onClick={() => setTicketOpen(true)} className="btn-primary h-12 shrink-0">
            <ShoppingBag className="h-5 w-5" /> {count > 0 ? 'Ver ticket y cobrar' : 'Ver ticket'}
          </button>
        </div>
      </div>

      {/* Derecha: ticket / checkout (hoja inferior en móvil) */}
      {ticketOpen && (
        <div
          className="fixed inset-0 z-40 bg-[#0e0d18]/70 backdrop-blur-sm animate-fade-in lg:hidden"
          onClick={() => setTicketOpen(false)}
          aria-hidden="true"
        />
      )}
      <aside
        className={`fixed inset-x-0 bottom-0 z-50 h-[90dvh] rounded-t-3xl bg-ticket shadow-2xl transition-transform duration-300 ease-out lg:static lg:z-auto lg:h-dvh lg:w-[390px] lg:shrink-0 lg:translate-y-0 lg:rounded-none lg:border-l lg:border-white/[0.06] lg:shadow-none lg:transition-none ${
          ticketOpen ? 'translate-y-0' : 'translate-y-full'
        }`}
        aria-label="Ticket de compra"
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
          onVerifyPayment={handleCheckout}
          onRestartSale={handleRestartSale}
          onCollapse={() => setTicketOpen(false)}
          checkoutLoading={checkoutLoading}
          checkoutIssue={checkoutIssue}
        />
      </aside>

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
