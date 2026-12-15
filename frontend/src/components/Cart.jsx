import { useEffect, useState } from 'react'
import { AlertTriangle, Loader2, Lock, Minus, Plus, QrCode, RefreshCw, ShoppingBag, Trash2 } from 'lucide-react'
import { cartTotalCents, formatCents } from '../utils/format'

function RoundButton({ onClick, disabled, label, danger = false, children }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      className={`grid h-8 w-8 place-items-center rounded-lg bg-white text-ink ring-1 ring-slate-200 transition-all duration-200 active:scale-90 disabled:cursor-not-allowed disabled:opacity-40 ${
        danger ? 'hover:bg-coral/10 hover:text-coral hover:ring-coral/40' : 'hover:bg-mint/10 hover:text-petrol hover:ring-mint/40'
      }`}
    >
      {children}
    </button>
  )
}

const EXIT_MS = 200

/** Fila de un producto ya quitado: solo animación de salida, sin controles ni lectura para accesibilidad. */
function GhostItem({ item }) {
  return (
    <li className="pointer-events-none py-3 animate-item-out" aria-hidden="true">
      <div className="flex items-start justify-between gap-3">
        <p className="min-w-0 text-xs font-semibold leading-snug text-ink">{item.name}</p>
        <p className="num shrink-0 text-sm font-bold text-petrol">{formatCents(item.priceCents * item.quantity)}</p>
      </div>
      <div className="mt-2 h-8" />
    </li>
  )
}

function CartItem({ item, onIncrement, onDecrement, onRemove, locked }) {
  const last = item.quantity <= 1
  return (
    <li className="py-3 animate-item-in">
      <div className="flex items-start justify-between gap-3">
        <p className="min-w-0 text-xs font-semibold leading-snug text-ink">{item.name}</p>
        <p className="num shrink-0 text-sm font-bold text-petrol">{formatCents(item.priceCents * item.quantity)}</p>
      </div>
      <div className="mt-2 flex items-center justify-between gap-3">
        <div className="flex items-center gap-1.5">
          <RoundButton
            onClick={last ? onRemove : onDecrement}
            disabled={locked}
            danger={last}
            label={last ? `Quitar ${item.name}` : `Restar una unidad de ${item.name}`}
          >
            {last ? <Trash2 className="h-3.5 w-3.5" /> : <Minus className="h-3.5 w-3.5" />}
          </RoundButton>
          <span key={item.quantity} className="num w-8 text-center text-sm font-bold text-ink animate-pop" aria-live="polite">
            {item.quantity}
          </span>
          <RoundButton onClick={onIncrement} disabled={locked} label={`Sumar una unidad de ${item.name}`}>
            <Plus className="h-3.5 w-3.5" />
          </RoundButton>
        </div>
        <p className="num text-[11px] text-subtle">{formatCents(item.priceCents)} c/u</p>
      </div>
    </li>
  )
}

/**
 * Ticket de compra y cobro CoDi (tarjeta blanca de la columna derecha).
 * `checkoutIssue`: { message, uncertain } — si `uncertain`, el cobro quedó con resultado incierto
 * (409 PAYMENT_PENDING_RECONCILIATION / PAYMENT_IN_PROGRESS o 503) y se ofrecen las dos salidas.
 */
export default function Cart({
  items,
  orderNumber = 1,
  customerName,
  onCustomerNameChange,
  onIncrement,
  onDecrement,
  onRemove,
  onClear,
  onCheckout,
  onVerifyPayment,
  onRestartSale,
  onCancelPending,
  checkoutLoading = false,
  checkoutIssue = null,
  qrActive = false,
  serverWaking = false,
}) {
  const total = cartTotalCents(items)
  const isEmpty = items.length === 0
  const blocked = !!checkoutIssue?.uncertain
  // Con un QR vigente no se puede editar el ticket: evita que el cliente pague una venta vieja y otra nueva.
  const locked = checkoutLoading || blocked || qrActive
  const [confirmCancel, setConfirmCancel] = useState(false)

  // Salida animada: los productos que desaparecen del ticket se dibujan unos 200 ms como "fantasmas".
  // El ticket real y el total ya no los incluyen desde el primer render: la animación no retrasa ningún cálculo.
  const [prevItems, setPrevItems] = useState(items)
  const [ghosts, setGhosts] = useState([]) // [{ item, index }]
  if (items !== prevItems) {
    setPrevItems(items)
    const removed = prevItems
      .map((item, index) => ({ item, index }))
      .filter(({ item }) => !items.some((it) => it.id === item.id))
    if (removed.length) setGhosts((g) => [...g, ...removed])
  }
  useEffect(() => {
    if (!ghosts.length) return
    const t = setTimeout(() => setGhosts([]), EXIT_MS)
    return () => clearTimeout(t)
  }, [ghosts])
  const rows = items.map((item) => ({ item, ghost: false }))
  for (const g of [...ghosts].sort((a, b) => a.index - b.index)) rows.splice(Math.min(g.index, rows.length), 0, { item: g.item, ghost: true })
  const showConfirm = confirmCancel && qrActive

  return (
    <section
      id="ticket"
      aria-labelledby="ticket-title"
      className="card flex scroll-mt-24 flex-col justify-between lg:sticky lg:top-24 lg:max-h-[calc(100dvh-7.5rem)]"
    >
      <div className="flex shrink-0 items-start justify-between gap-3">
        <div>
          <h2 id="ticket-title" className="text-sm font-extrabold uppercase tracking-[0.05em] text-mint">
            Ticket de compra
          </h2>
          <p className="num card-subtitle">Orden #{String(orderNumber).padStart(3, '0')}</p>
        </div>
        {!isEmpty && (
          <button
            type="button"
            onClick={onClear}
            disabled={checkoutLoading || qrActive}
            title={qrActive ? 'Hay un cobro CoDi activo' : undefined}
            className="h-8 rounded-lg px-2.5 text-[11px] font-bold uppercase tracking-wider text-coral transition-colors hover:bg-coral/10 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent"
          >
            Vaciar
          </button>
        )}
      </div>

      <div className="mt-4 shrink-0">
        <label className="sr-only" htmlFor="customer-name">
          Cliente (opcional)
        </label>
        <input
          id="customer-name"
          type="text"
          value={customerName}
          onChange={(e) => onCustomerNameChange(e.target.value)}
          placeholder="Cliente (opcional)"
          maxLength={80}
          autoComplete="off"
          disabled={checkoutLoading}
          className="h-9 w-full rounded-lg border-0 bg-field px-3 text-xs text-slate-700 placeholder:text-subtle focus:outline-none focus:ring-2 focus:ring-mint/40"
        />
      </div>

      <div className="mt-2 min-h-0 flex-1 overflow-y-auto">
        {isEmpty && ghosts.length === 0 ? (
          <div className="flex min-h-40 flex-col items-center justify-center py-8 text-center animate-rise">
            <span className="grid h-14 w-14 place-items-center rounded-full bg-mint/15 text-mint">
              <ShoppingBag className="h-7 w-7" aria-hidden="true" />
            </span>
            <p className="mt-4 text-sm font-semibold text-ink">Aún no hay productos</p>
            <p className="mt-1 text-xs text-muted">Escanea o toca un producto para agregarlo.</p>
          </div>
        ) : (
          <ul className="divide-y divide-slate-100">
            {rows.map(({ item, ghost }) =>
              ghost ? (
                <GhostItem key={`out-${item.id}`} item={item} />
              ) : (
                <CartItem
                  key={item.id}
                  item={item}
                  locked={locked}
                  onIncrement={() => onIncrement(item.id)}
                  onDecrement={() => onDecrement(item.id)}
                  onRemove={() => onRemove(item.id)}
                />
              ),
            )}
          </ul>
        )}
      </div>

      <div className="mt-2 shrink-0 border-t border-slate-100 pt-4">
        <dl className="space-y-1.5">
          <div className="flex items-center justify-between text-xs">
            <dt className="text-muted">Subtotal</dt>
            <dd className="num font-semibold text-ink">{formatCents(total)}</dd>
          </div>
          <div className="flex items-center justify-between text-[11px]">
            <dt className="text-subtle">IVA incluido</dt>
            <dd className="text-subtle">Sí</dd>
          </div>
          <div className="flex items-center justify-between pt-2">
            <dt className="text-sm font-bold uppercase tracking-[0.05em] text-ink">Total</dt>
            <dd className="num text-2xl font-extrabold text-ink" aria-live="polite">
              {/* key = total: al cambiar el importe el texto se remonta con un pulso breve (el valor ya es el real) */}
              <span key={total} className="inline-block origin-right animate-tick">
                {formatCents(total)}
              </span>
            </dd>
          </div>
        </dl>

        <p className="mt-3 flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-mint">
          <QrCode className="h-4 w-4" aria-hidden="true" /> Pago digital con CoDi
        </p>

        {qrActive && (
          <div role="status" className="mt-3 rounded-lg border border-mint/30 bg-mint/10 p-3.5 text-xs text-ink animate-fade-in">
            <p className="flex gap-2">
              <Lock className="mt-0.5 h-4 w-4 shrink-0 text-petrol" aria-hidden="true" />
              <span>
                {showConfirm
                  ? 'Cancelar solo libera el ticket en caja: el QR NO se invalida y el cliente aún puede pagarlo hasta que venza. Si paga, la caja te avisará en «Avisos de pago». ¿Cancelar de todos modos?'
                  : 'Cobro CoDi activo: el ticket está bloqueado hasta que se pague o venza. Cancelarlo en caja no invalida el QR.'}
              </span>
            </p>
            {showConfirm ? (
              <div className="mt-3 grid grid-cols-2 gap-2">
                <button type="button" onClick={() => setConfirmCancel(false)} disabled={checkoutLoading} className="btn-soft h-10 bg-white">
                  No, mantener
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setConfirmCancel(false)
                    onCancelPending?.()
                  }}
                  disabled={checkoutLoading}
                  className="btn-soft h-10 bg-coral/10 font-bold text-coral hover:bg-coral/20"
                >
                  {checkoutLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                  Sí, cancelar
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmCancel(true)}
                disabled={checkoutLoading}
                className="btn-soft mt-3 h-10 w-full bg-white font-bold uppercase tracking-wider text-coral hover:bg-coral/10"
              >
                {checkoutLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                Cancelar en caja (el QR sigue vigente)
              </button>
            )}
          </div>
        )}

        {checkoutIssue && (
          <div
            role="alert"
            className={`mt-3 rounded-lg border p-3.5 text-xs animate-fade-in ${
              blocked ? 'border-sun/40 bg-sun/10 text-ink' : 'border-coral/30 bg-coral/10 font-medium text-coral'
            }`}
          >
            <p className="flex gap-2">
              <AlertTriangle className={`mt-0.5 h-4 w-4 shrink-0 ${blocked ? 'text-sun' : ''}`} aria-hidden="true" />
              <span>{checkoutIssue.message}</span>
            </p>
            {blocked && (
              <div className="mt-3 grid grid-cols-2 gap-2">
                <button type="button" onClick={onVerifyPayment} disabled={checkoutLoading} className="btn-soft h-10 bg-white">
                  {checkoutLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
                  Verificar estado
                </button>
                <button type="button" onClick={onRestartSale} disabled={checkoutLoading} className="btn-soft h-10 bg-white">
                  Nueva venta
                </button>
              </div>
            )}
          </div>
        )}

        <button type="button" onClick={onCheckout} disabled={isEmpty || checkoutLoading || blocked} className="btn-primary mt-4 h-11 w-full">
          {checkoutLoading && !blocked ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" /> {serverWaking ? 'Despertando servidor…' : 'Generando cobro…'}
            </>
          ) : qrActive ? (
            <>
              <QrCode className="h-4 w-4" /> Ver QR de cobro · <span className="num">{formatCents(total)}</span>
            </>
          ) : (
            <>
              Cobrar con CoDi · <span className="num">{formatCents(total)}</span>
            </>
          )}
        </button>
      </div>
    </section>
  )
}
