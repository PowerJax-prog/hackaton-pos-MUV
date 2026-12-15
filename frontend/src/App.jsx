import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AlertCircle, CheckCircle2, Home, ScanBarcode, ShoppingBag, Star, X } from 'lucide-react'
import AppHeader from './components/AppHeader'
import BrandLogo from './components/BrandLogo'
import Modal from './components/Modal'
import Cart from './components/Cart'
import ForbiddenScreen from './components/ForbiddenScreen'
import ManualCodeEntry from './components/ManualCodeEntry'
import NotificationsPanel from './components/NotificationsPanel'
import PaymentQRModal from './components/PaymentQRModal'
import ProductsPage from './components/ProductsPage'
import QuickCatalog from './components/QuickCatalog'
import ReceiptModal from './components/ReceiptModal'
import ScannerCard from './components/ScannerCard'
import useApiHealth from './hooks/useApiHealth'
import usePaymentAlerts from './hooks/usePaymentAlerts'
import useSaleWatcher from './hooks/useSaleWatcher'
import {
  createSale,
  getProductByBarcode,
  getSale,
  isAuthError,
  isExpired,
  isUncertainPaymentError,
  isPaid,
  MAX_SALE_LINES,
  MAX_SALE_TOTAL_CENTS,
  normalizeProduct,
  requestCodiPayment,
} from './services/api'
import { subscribeForbidden } from './services/supabase'
import { reconcileTotals } from './utils/totals'
import { clearUserData, loadCheckout, saveCheckout } from './utils/userStorage'
import { ALL_CATEGORIES } from './utils/categories'
import { DEMO_CATALOG } from './utils/demoCatalog'
import { cartCount, cartTotalCents, formatCents, normalizeText } from './utils/format'

const MAX_RECENT = 24 // productos reales vistos o registrados en la sesión (acceso rápido y pantalla de productos)
const MAX_QUANTITY = 99 // contrato §2.3: quantity de 1 a 99 por línea
// 409 PAYMENT_PENDING_RECONCILIATION / PAYMENT_IN_PROGRESS o 503: no se reintenta en automático (§2.4, regla 6).
const UNCERTAIN_MESSAGE =
  'El banco aún no confirma si se generó el QR. Para evitar un cobro duplicado no se creará otro: verifica el estado en unos segundos o crea una venta nueva.'
// Con un QR vigente el carrito queda bloqueado: si se edita, el cliente podría pagar la venta vieja y la nueva.
const LOCKED_MESSAGE = 'Hay un cobro CoDi activo. Cancela la venta pendiente para modificar el ticket.'

function Toast({ toast }) {
  if (!toast) return null
  const ok = toast.type === 'success'
  return (
    <div className="pointer-events-none fixed inset-x-0 top-5 z-[60] flex justify-center px-4" role="status" aria-live="polite">
      <div
        key={toast.id}
        className={`flex items-center gap-2.5 rounded-xl bg-white px-4 py-3 text-xs font-semibold shadow-xl shadow-topbar/10 ring-1 animate-sheet-in ${
          ok ? 'text-ink ring-mint/30' : 'text-coral ring-coral/30'
        }`}
      >
        {ok ? <CheckCircle2 className="h-5 w-5 shrink-0 text-mint" /> : <AlertCircle className="h-5 w-5 shrink-0" />}
        {toast.message}
      </div>
    </div>
  )
}

export default function App({ userId, userEmail = null, onSignOut }) {
  // Respaldo tras F5 / recarga (sessionStorage, POR CAJERO): carrito y venta pendiente; la venta se verifica con GET /sales/:id.
  const [restored] = useState(() => loadCheckout(userId))
  const [items, setItems] = useState(() => restored?.items ?? []) // [{ id, barcode, name, priceCents, quantity }]
  // Nombre del cliente: solo vive en el frontend para el recibo compartido (la API no lo recibe ni lo devuelve).
  const [customerName, setCustomerName] = useState(() => restored?.customerName ?? '')
  const [lookupLoading, setLookupLoading] = useState(false)
  const [toast, setToast] = useState(null)
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState(ALL_CATEGORIES)
  const [recent, setRecent] = useState([]) // productos reales vistos en la sesión (acceso rápido en producción)
  const [orderNumber, setOrderNumber] = useState(() => restored?.orderNumber ?? 1)
  const [menuOpen, setMenuOpen] = useState(false) // sidebar en móvil
  const [confirmSignOut, setConfirmSignOut] = useState(false)
  const [view, setView] = useState('pos') // pos | products
  const [forbidden, setForbidden] = useState(false) // 403: usuario no autorizado
  const [notificationsOpen, setNotificationsOpen] = useState(false)
  const health = useApiHealth() // GET /api/health real, compartido por sidebar y header

  const [checkoutLoading, setCheckoutLoading] = useState(false)
  const [checkoutIssue, setCheckoutIssue] = useState(null) // { message, uncertain }
  // Venta + QR vigentes para el carrito actual; se reutilizan si se cierra y reabre el cobro
  // para no crear ventas ni cobros duplicados.
  const [pending, setPending] = useState(() => restored?.pending ?? null) // { sale, payment }
  const [showPayment, setShowPayment] = useState(false)
  const [receipt, setReceipt] = useState(null)
  const [unknownCode, setUnknownCode] = useState(null) // código escaneado sin producto registrado

  // QR vigente generado para el carrito: bloquea la edición y el escáner hasta pagar, vencer o cancelar.
  const qrActive = !!pending?.payment
  const cartLocked = qrActive || checkoutLoading || !!receipt
  // Lecturas accidentales del escáner con el modal de pago o el recibo abiertos se ignoran en silencio.
  const scanIgnored = showPayment || checkoutLoading || !!receipt

  const signingOut = useRef(false) // tras cerrar sesión voluntariamente no se vuelve a guardar nada
  useEffect(() => {
    if (!signingOut.current) saveCheckout(userId, { items, customerName, orderNumber, pending })
  }, [userId, items, customerName, orderNumber, pending])

  useEffect(() => subscribeForbidden(() => setForbidden(true)), [])

  const notify = useCallback((message, type = 'success', ms = 2200) => {
    setToast({ message, type, id: Date.now(), ms })
  }, [])

  useEffect(() => {
    if (!toast) return
    const t = setTimeout(() => setToast(null), toast.ms ?? 2200)
    return () => clearTimeout(t)
  }, [toast])

  // Cualquier cambio en el carrito invalida la venta pendiente (solo posible si aún no hay QR vigente).
  const mutateCart = useCallback(
    (updater) => {
      if (cartLocked) return false
      setItems(updater)
      setPending(null)
      setCheckoutIssue(null)
      return true
    },
    [cartLocked],
  )

  const addProduct = useCallback(
    (product) => {
      if (cartLocked) {
        notify(LOCKED_MESSAGE, 'error')
        return
      }
      setUnknownCode(null)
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
    [cartLocked, mutateCart, notify],
  )

  // Una consulta a la vez: una lectura de cámara mientras otra está en curso se ignora.
  const lookupBusy = useRef(false)
  const lookupAndAdd = useCallback(
    async (barcode, { scanned = false } = {}) => {
      if (cartLocked) {
        notify(LOCKED_MESSAGE, 'error')
        return false
      }
      if (lookupBusy.current) return false
      lookupBusy.current = true
      setLookupLoading(true)
      try {
        addProduct(await getProductByBarcode(barcode))
        return true
      } catch (err) {
        if (err?.code === 'PRODUCT_NOT_FOUND') {
          // Una lectura de cámara siempre es un código: se ofrece el alta rápida. Un texto escrito solo si parece código.
          if (scanned || (/^\S+$/.test(barcode) && /\d/.test(barcode))) setUnknownCode(barcode)
          else notify(`No se encontró «${barcode}» por nombre ni como código.`, 'error')
          return false
        }
        if (err?.status !== 401) notify(err.message || 'No se pudo consultar el producto', 'error')
        return false
      } finally {
        lookupBusy.current = false
        setLookupLoading(false)
      }
    },
    [cartLocked, addProduct, notify],
  )

  const upsertProduct = useCallback(
    (product) => setRecent((prev) => [product, ...prev.filter((p) => p.id !== product.id)].slice(0, MAX_RECENT)),
    [],
  )
  const removeProduct = useCallback((id) => setRecent((prev) => prev.filter((p) => p.id !== id)), [])

  // Escáner: acepta un código (string) o el producto que ya consultó el componente de escaneo.
  const handleProductScanned = useCallback(
    (payload, opts) => {
      if (scanIgnored) return Promise.resolve(false)
      if (typeof payload === 'string' || typeof payload === 'number') return lookupAndAdd(String(payload), opts)
      try {
        addProduct(normalizeProduct(payload))
        return Promise.resolve(true)
      } catch (err) {
        notify(err.message, 'error')
        return Promise.resolve(false)
      }
    },
    [scanIgnored, lookupAndAdd, addProduct, notify],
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

  // Recibo: SOLO con datos de una venta que el backend confirmó como pagada. Importes, artículos y fecha salen de
  // la respuesta del servidor; nunca se rellenan con precios locales. `reference` es la del cobro en memoria.
  const buildReceipt = useCallback(
    (sale, payment, { withCustomer = true } = {}) => ({
      id: sale.id,
      folio: sale.folio,
      paidAt: sale.paidAt,
      reference: payment?.reference ?? null,
      customerName: withCustomer ? customerName.trim() || null : null,
      totalCents: sale.totalCents,
      paymentSummary: sale.paymentSummary,
      items: sale.items,
    }),
    [customerName],
  )

  // Ventas con QR emitido que se siguen consultando aunque se cierre el modal o se cancele en caja.
  const handleWatchedPaid = useCallback(
    (sale) => {
      if (pending?.sale?.id === sale.id) {
        // La venta de este ticket se pagó con el modal cerrado: se muestra el recibo igual que con el modal abierto.
        setReceipt(buildReceipt(sale, pending.payment))
        setShowPayment(false)
        notify(`Pago confirmado · folio ${sale.folio ?? ''}`, 'success', 6000)
        return true
      }
      notify(`Se pagó la venta ${sale.folio ?? ''} (${formatCents(sale.totalCents)}). Revisa «Avisos de pago».`, 'success', 9000)
      return false
    },
    [pending, buildReceipt, notify],
  )
  const watcher = useSaleWatcher({ userId, onPaid: handleWatchedPaid })
  const alerts = usePaymentAlerts({ userId })

  // Mientras el modal consulta la venta, el seguimiento de fondo no la consulta por duplicado.
  const { unwatch } = watcher
  useEffect(() => {
    if (showPayment && pending?.sale?.id) unwatch(pending.sale.id)
  }, [showPayment, pending?.sale?.id, unwatch])

  // Ventas y cobros en curso: una sola ejecución a la vez, aunque el estado de React aún no se haya repintado.
  const checkoutBusy = useRef(false)

  /**
   * Compara el total del ticket con el que calculó el backend (precios vigentes en la BD). Si difiere, NO se
   * genera el QR: se actualizan los precios del ticket y se exige que el cajero revise el importe nuevo.
   * Devuelve true si hubo diferencia.
   */
  const reviewTotalDifference = (sale) => {
    const result = reconcileTotals(items, sale)
    if (result.status === 'match') return false
    if (result.status === 'repriced') {
      setItems(result.items)
      setPending({ sale, payment: null })
      setCheckoutIssue({
        uncertain: false,
        message: `El importe cambió: el ticket mostraba ${formatCents(result.localCents)} y el servidor calculó ${formatCents(result.serverCents)} con los precios vigentes. Se actualizaron los precios; revisa el ticket y pulsa «Cobrar» de nuevo para generar el QR.`,
      })
    } else {
      setPending(null)
      setCheckoutIssue({
        uncertain: false,
        message: `El total del servidor (${formatCents(result.serverCents)}) no coincide con el del ticket (${formatCents(result.localCents)}). Revisa los productos y vuelve a cobrar.`,
      })
    }
    return true
  }

  const handleCheckout = async () => {
    if (items.length === 0 || checkoutBusy.current) return
    if (pending?.payment) {
      setShowPayment(true)
      return
    }
    // Prevalidación de límites del contrato (§2.3) antes de crear la venta.
    if (!pending?.sale) {
      if (items.length > MAX_SALE_LINES) {
        setCheckoutIssue({
          uncertain: false,
          message: `El ticket tiene ${items.length} productos distintos; el máximo por venta es ${MAX_SALE_LINES}. Divide la compra en dos ventas.`,
        })
        return
      }
      if (cartTotalCents(items) > MAX_SALE_TOTAL_CENTS) {
        setCheckoutIssue({
          uncertain: false,
          message: `El total supera el máximo por venta (${formatCents(MAX_SALE_TOTAL_CENTS)}). Divide la compra en dos ventas.`,
        })
        return
      }
    }
    checkoutBusy.current = true
    setCheckoutLoading(true)
    setCheckoutIssue(null)
    let sale = pending?.sale ?? null
    try {
      if (sale) {
        // Reintento manual / "Verificar estado": primero se consulta la venta (contrato §2.4, regla 6).
        sale = await getSale(sale.id)
        if (isPaid(sale)) {
          watcher.unwatch(sale.id)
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
      // El importe del servidor manda: si no coincide con el ticket, el cajero lo revisa antes de generar el QR.
      if (reviewTotalDifference(sale)) return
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
      } else if (isAuthError(err)) {
        // 401: la sesión se cerró y el carrito/venta quedan respaldados (se recuperan al volver a entrar).
        // 403: se muestra la pantalla de acceso denegado.
      } else if (isUncertainPaymentError(err)) {
        setCheckoutIssue({ uncertain: true, message: UNCERTAIN_MESSAGE })
      } else {
        setCheckoutIssue({ uncertain: false, message: err.message || 'No se pudo generar el cobro. Intenta de nuevo.' })
      }
    } finally {
      checkoutBusy.current = false
      setCheckoutLoading(false)
    }
  }

  // Salida si el cobro queda bloqueado: se descarta la venta incierta y el siguiente cobro crea una venta nueva.
  // Aunque su QR no se mostró, pudo crearse en el servidor: la venta se sigue consultando por si llega un pago.
  const handleRestartSale = () => {
    if (pending?.sale) watcher.watch(pending.sale)
    setPending(null)
    setCheckoutIssue(null)
    notify('Listo: el siguiente cobro creará una venta nueva')
  }

  // Cancelar en caja NO invalida el QR (no existe cancelación en el backend): solo libera el ticket.
  // La venta queda en seguimiento y, si el cliente paga, la caja avisa.
  const handleCancelPending = async () => {
    const current = pending
    if (!current || checkoutBusy.current) return
    checkoutBusy.current = true
    setCheckoutLoading(true)
    setCheckoutIssue(null)
    try {
      const sale = await getSale(current.sale.id)
      if (isPaid(sale)) {
        setShowPayment(false)
        watcher.unwatch(sale.id)
        setReceipt(buildReceipt(sale, current.payment))
        return
      }
      watcher.watch(sale)
      setPending(null)
      setShowPayment(false)
      const until = current.payment?.expiresAt ? new Date(current.payment.expiresAt) : null
      const clock = until && !Number.isNaN(until.getTime()) ? until.toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' }) : null
      notify(
        `Ticket liberado. El QR sigue siendo pagable${clock ? ` hasta las ${clock}` : ' mientras esté vigente'}; si el cliente paga, la caja te avisará.`,
        'success',
        9000,
      )
    } catch (err) {
      if (err?.status === 404) {
        setPending(null)
        setShowPayment(false)
      } else if (!isAuthError(err)) {
        setCheckoutIssue({
          uncertain: false,
          message: 'No se pudo verificar si el cliente ya pagó. Revisa la conexión e intenta cancelar de nuevo.',
        })
      }
    } finally {
      checkoutBusy.current = false
      setCheckoutLoading(false)
    }
  }

  // Cierre del modal de cobro: el QR sigue vigente, así que la venta pasa al seguimiento de fondo.
  const handleModalClose = (status) => {
    setShowPayment(false)
    if (!pending?.sale) return
    if (status === 'failed') {
      // Venció sin pago visto: el cobro se descarta pero se sigue consultando por si llega un pago tardío.
      watcher.watch(pending.sale)
      setPending(null)
    } else if (status !== 'paid') {
      watcher.watch(pending.sale)
    }
  }

  // Recuperación tras F5: se consulta el estado real de la venta respaldada (una sola vez).
  const restoreStarted = useRef(false)
  useEffect(() => {
    const saved = restored?.pending
    if (restoreStarted.current || !saved) return
    restoreStarted.current = true
    getSale(saved.sale.id)
      .then((sale) => {
        if (isPaid(sale)) {
          setReceipt(buildReceipt(sale, saved.payment))
        } else if (isExpired(sale)) {
          setPending(null)
          if (saved.payment) notify('El cobro anterior venció sin pago. Puedes cobrar de nuevo.', 'error')
        } else {
          setPending({ sale, payment: saved.payment })
          if (saved.payment) setShowPayment(true) // el modal sigue consultando el pago
        }
      })
      .catch((err) => {
        if (isAuthError(err)) return // al volver a iniciar sesión se reintenta con el respaldo
        if (err?.status === 404) {
          setPending(null)
          return
        }
        // Sin red o servidor despertando: se conserva la venta; el modal sigue consultando el estado.
        if (saved.payment) setShowPayment(true)
      })
    // Solo al montar: `restored` es el respaldo leído en el primer render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const handlePaid = useCallback(
    (sale) => {
      watcher.unwatch(sale.id)
      setReceipt(buildReceipt(sale, pending?.payment))
      setShowPayment(false)
    },
    [buildReceipt, pending, watcher],
  )

  // "Ver recibo" de una venta pagada fuera de la pantalla de cobro: se vuelve a consultar al servidor.
  const handleViewOffscreenReceipt = async (entry) => {
    try {
      const sale = await getSale(entry.id)
      if (!isPaid(sale)) {
        notify('El servidor ya no la reporta como pagada. Revisa el estado antes de entregar nada.', 'error', 6000)
        return
      }
      setNotificationsOpen(false)
      setReceipt(buildReceipt(sale, null, { withCustomer: false }))
      watcher.dismissPaid(entry.id)
    } catch (err) {
      if (!isAuthError(err)) notify(err.message || 'No se pudo consultar la venta.', 'error')
    }
  }

  const handleNewSale = () => {
    setReceipt(null)
    setPending(null)
    setShowPayment(false)
    setUnknownCode(null)
    setItems([])
    setCustomerName('')
    setCheckoutIssue(null)
    setMenuOpen(false)
    setOrderNumber((n) => n + 1)
  }

  // Cierre de sesión VOLUNTARIO: borra carrito, QR, recibos y avisos de este cajero. (Una sesión vencida por 401
  // no pasa por aquí: sus datos se conservan para recuperar la venta pendiente al volver a entrar.)
  const handleSignOut = () => {
    if (pending?.payment && !window.confirm('Hay un cobro CoDi activo. Si cierras sesión se pierde su seguimiento en esta caja (el QR sigue siendo pagable hasta que venza). ¿Cerrar sesión de todos modos?')) return
    signingOut.current = true
    clearUserData(userId)
    onSignOut?.()
  }

  const count = cartCount(items)
  const totalCents = cartTotalCents(items)

  const codiState = checkoutLoading ? 'GENERANDO' : qrActive ? 'EN PAGO' : receipt ? 'PAGADO' : 'LISTO'
  const metrics = [
    { label: 'Artículos en caja', value: count, hint: 'Piezas agregadas', bg: 'bg-coral' },
    { label: 'Subtotal venta', value: formatCents(totalCents), hint: 'Importe acumulado', bg: 'bg-sun' },
    { label: 'Estado CoDi', value: codiState, hint: 'Pasarela digital', bg: 'bg-mint' },
    { label: 'Orden actual', value: `#${String(orderNumber).padStart(3, '0')}`, hint: 'Folio de caja', bg: 'bg-petrol' },
  ]
  // Navegación: «Caja» y «Escáner» muestran la caja (el segundo baja al escáner); «Productos» abre la gestión de productos.
  const goTo = (target) => (e) => {
    setMenuOpen(false)
    if (target === 'products') {
      e.preventDefault()
      setView('products')
      window.scrollTo({ top: 0 })
      return
    }
    if (view !== 'pos') {
      e.preventDefault()
      setView('pos')
      requestAnimationFrame(() => (target === 'top' ? window.scrollTo({ top: 0 }) : document.getElementById(target)?.scrollIntoView()))
    }
  }
  const navItems = [
    { label: 'Caja', icon: Home, href: '#top', target: 'top', active: view === 'pos' },
    { label: 'Escáner', icon: ScanBarcode, href: '#scanner', target: 'scanner', active: false },
    { label: 'Productos', icon: Star, href: '#products', target: 'products', active: view === 'products' },
  ]
  const terminalItems = ['Caja 01', 'CoDi activo', 'Turno local']

  if (forbidden) return <ForbiddenScreen userEmail={userEmail} onSignOut={handleSignOut} />

  return (
    <div id="top" className="min-h-dvh bg-bg">
      <Toast toast={toast} />

      <AppHeader
        health={health}
        userEmail={userEmail}
        onSignOut={() => setConfirmSignOut(true)}
        onToggleMenu={() => setMenuOpen(true)}
        search={view === 'pos' ? <ManualCodeEntry value={query} onChange={setQuery} onSubmit={handleSearchSubmit} loading={lookupLoading} /> : null}
        notifications={
          <NotificationsPanel
            open={notificationsOpen}
            onToggle={() => setNotificationsOpen((v) => !v)}
            onClose={() => setNotificationsOpen(false)}
            alerts={alerts.alerts}
            seen={alerts.seen}
            unseenCount={alerts.unseenCount}
            paidOffscreen={watcher.paidOffscreen}
            status={alerts.status}
            error={alerts.error}
            truncated={alerts.truncated}
            updatedAt={alerts.updatedAt}
            onMarkSeen={alerts.markSeen}
            onMarkAllSeen={alerts.markAllSeen}
            onRefresh={alerts.refresh}
            onViewReceipt={handleViewOffscreenReceipt}
            onDismissPaid={watcher.dismissPaid}
          />
        }
      />

      <div className="flex">
        {/* Sidebar: fijo en escritorio, panel deslizable en móvil */}
        <div
          className={`fixed inset-0 z-40 bg-topbar/60 transition-opacity duration-300 lg:hidden ${menuOpen ? 'opacity-100' : 'pointer-events-none opacity-0'}`}
          onClick={() => setMenuOpen(false)}
          aria-hidden="true"
        />
        <aside
          className={`fixed inset-y-0 left-0 z-50 flex w-52 flex-col justify-between bg-sidebar py-4 transition-transform duration-300 ease-out lg:sticky lg:top-16 lg:z-auto lg:h-[calc(100dvh-4rem)] lg:translate-x-0 lg:transition-none ${
            menuOpen ? 'translate-x-0' : '-translate-x-full'
          }`}
          aria-label="Navegación"
        >
          <div>
            <div className="flex items-center justify-between px-5 pb-3 lg:hidden">
              <BrandLogo />
              <button
                type="button"
                onClick={() => setMenuOpen(false)}
                aria-label="Cerrar menú"
                className="grid h-8 w-8 place-items-center rounded-lg text-mint hover:bg-white/10"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <nav className="border-t border-sidebar-line lg:border-t-0">
              {navItems.map(({ label, icon: Icon, href, target, active }) => (
                <a
                  key={label}
                  href={href}
                  onClick={goTo(target)}
                  aria-current={active ? 'page' : undefined}
                  className={`relative flex items-center gap-3 border-b border-sidebar-line px-5 py-3.5 text-[11px] font-semibold uppercase tracking-[0.12em] transition-all duration-200 hover:bg-white/[0.04] active:scale-[0.98] ${
                    active ? 'bg-white/[0.04] text-sun' : 'text-mint-text hover:text-white'
                  }`}
                >
                  {/* Indicador de la sección activa: barra que crece desde el centro */}
                  <span
                    className={`absolute inset-y-2 left-0 w-[3px] origin-center rounded-r bg-sun transition-transform duration-300 ease-out ${active ? 'scale-y-100' : 'scale-y-0'}`}
                    aria-hidden="true"
                  />
                  <Icon className={`h-[18px] w-[18px] transition-colors duration-200 ${active ? 'text-sun' : 'text-mint'}`} aria-hidden="true" /> {label}
                </a>
              ))}
            </nav>
          </div>
          <div className="px-5 pb-4 pt-6">
            <p className="mb-3 text-[11px] font-bold uppercase tracking-[0.12em] text-mint">Terminal</p>
            <ul>
              {terminalItems.map((t) => (
                <li key={t} className="py-2 text-[10px] font-semibold uppercase tracking-[0.12em] text-mint-soft">
                  {t}
                </li>
              ))}
            </ul>
          </div>
        </aside>

        {/* Área central de trabajo */}
        <main className="min-w-0 flex-1 overflow-y-auto bg-bg p-4 pb-28 sm:p-6 sm:pb-28 lg:pb-6">
          <p key={`crumb-${view}`} className="mb-4 text-[11px] font-bold uppercase tracking-[0.1em] animate-view-in">
            <span className="text-ink">{view === 'products' ? 'Productos' : 'Caja'}</span>{' '}
            <span className="text-muted">/ {view === 'products' ? 'Catálogo' : 'Punto de venta'}</span>
          </p>

          {view === 'products' && (
            <div key="products" className="animate-view-in">
              <ProductsPage onUpsert={upsertProduct} onRemove={removeProduct} onNotify={notify} />
            </div>
          )}

          {view === 'pos' && (
          <div key="pos" className="animate-view-in">
          <section aria-label="Resumen de la venta" className="mb-5 grid grid-cols-2 gap-4 lg:grid-cols-4">
            {metrics.map((m) => (
              <div key={m.label} className={`flex flex-col items-center justify-center rounded-xl px-4 py-4 text-center text-white shadow-sm ${m.bg}`}>
                <p className="text-xs font-medium text-white/90">{m.label}</p>
                <p className="num mt-1 max-w-full truncate text-[26px] font-bold leading-tight text-white lg:text-[28px]" aria-live="polite">
                  {m.value}
                </p>
                <p className="mt-0.5 text-[9px] text-white/75">{m.hint}</p>
              </div>
            ))}
          </section>

          <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-12">
            <div className="space-y-5 lg:col-span-7">
              <ScannerCard
                onProductScanned={handleProductScanned}
                unknownCode={unknownCode}
                onDismissUnknown={() => setUnknownCode(null)}
                paused={qrActive || showPayment}
              />
              <QuickCatalog
                products={catalog}
                cartQty={cartQty}
                query={query}
                category={category}
                onCategoryChange={setCategory}
                onAdd={addProduct}
              />
            </div>

            <div className="lg:col-span-5">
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
                onCancelPending={handleCancelPending}
                qrActive={qrActive}
                serverWaking={health.status === 'waking'}
                checkoutLoading={checkoutLoading}
                checkoutIssue={checkoutIssue}
              />
            </div>
          </div>
          </div>
          )}
        </main>
      </div>

      {/* Barra inferior en móvil: total y acceso directo al ticket */}
      {view === 'pos' && (
      <div className="fixed inset-x-0 bottom-0 z-30 px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-6 lg:hidden">
        <div className="mx-auto flex max-w-xl items-center justify-between gap-3 rounded-xl bg-topbar px-4 py-3 text-white shadow-2xl shadow-topbar/30">
          <div className="min-w-0">
            <p className="num truncate text-[10px] font-semibold uppercase tracking-[0.12em] text-mint">
              {count} {count === 1 ? 'producto' : 'productos'}
            </p>
            <p className="num text-xl font-extrabold">{formatCents(totalCents)}</p>
          </div>
          <a href="#ticket" className="btn-primary h-11 shrink-0">
            <ShoppingBag className="h-4 w-4" /> {count > 0 ? 'Ver ticket y cobrar' : 'Ver ticket'}
          </a>
        </div>
      </div>
      )}

      <PaymentQRModal
        key={pending?.sale?.id ?? 'sin-venta'}
        open={showPayment && !!pending?.payment}
        sale={pending?.sale}
        payment={pending?.payment}
        onPaid={handlePaid}
        onCancel={handleModalClose}
      />
      <Modal open={confirmSignOut} onClose={() => setConfirmSignOut(false)} labelledBy="signout-title">
        <div className="p-6">
          <h2 id="signout-title" className="text-sm font-extrabold uppercase tracking-[0.05em] text-ink">
            ¿Cerrar sesión?
          </h2>
          <p className="mt-2 text-xs leading-relaxed text-muted">
            {qrActive
              ? 'Hay un cobro CoDi pendiente. Cerrar sesión no invalida el QR: el cliente aún puede pagarlo. Revisa el estado al volver a entrar.'
              : 'Se cerrará tu sesión en este dispositivo y se limpiarán los datos locales de la caja.'}
          </p>
          <div className="mt-5 grid grid-cols-2 gap-2">
            <button type="button" autoFocus onClick={() => setConfirmSignOut(false)} className="btn-soft h-11">
              Cancelar
            </button>
            <button
              type="button"
              onClick={() => {
                setConfirmSignOut(false)
                handleSignOut()
              }}
              className="btn-primary h-11 !bg-coral hover:!bg-coral/90"
            >
              Cerrar sesión
            </button>
          </div>
        </div>
      </Modal>
      <ReceiptModal open={!!receipt} receipt={receipt} onNewSale={handleNewSale} />
    </div>
  )
}
