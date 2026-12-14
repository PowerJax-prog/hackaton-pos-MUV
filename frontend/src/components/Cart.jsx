import { useState } from 'react'
import { AlertTriangle, Loader2, Lock, Minus, Plus, QrCode, ReceiptText, RefreshCw, ShoppingBag, Trash2 } from 'lucide-react'
import { cartTotalCents, formatCents } from '../utils/format'

function RoundButton({ onClick, disabled, label, danger = false, children }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      className={`grid h-9 w-9 place-items-center rounded-lg bg-white text-ink ring-1 ring-slate-200 transition-all duration-200 active:scale-90 disabled:cursor-not-allowed disabled:opacity-40 ${
        danger ? 'hover:bg-red-50 hover:text-red-600 hover:ring-red-200' : 'hover:bg-sky-50 hover:text-brand hover:ring-sky-200'
      }`}
    >
      {children}
    </button>
  )
}

function CartItem({ item, onIncrement, onDecrement, onRemove, locked }) {
  const last = item.quantity <= 1
  return (
    <li className="py-3.5 animate-item-in">
      <div className="flex items-start justify-between gap-3">
        <p className="min-w-0 text-sm font-semibold leading-snug text-ink">{item.name}</p>
        <p className="num shrink-0 text-sm font-bold text-brand">{formatCents(item.priceCents * item.quantity)}</p>
      </div>
      <div className="mt-2.5 flex items-center justify-between gap-3">
        <div className="flex items-center gap-1.5">
          <RoundButton
            onClick={last ? onRemove : onDecrement}
            disabled={locked}
            danger={last}
            label={last ? `Quitar ${item.name}` : `Restar una unidad de ${item.name}`}
          >
            {last ? <Trash2 className="h-4 w-4" /> : <Minus className="h-4 w-4" />}
          </RoundButton>
          <span key={item.quantity} className="num w-8 text-center text-sm font-bold text-ink animate-pop" aria-live="polite">
            {item.quantity}
          </span>
          <RoundButton onClick={onIncrement} disabled={locked} label={`Sumar una unidad de ${item.name}`}>
            <Plus className="h-4 w-4" />
          </RoundButton>
        </div>
        <p className="num text-xs text-subtle">{formatCents(item.priceCents)} c/u</p>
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
  const showConfirm = confirmCancel && qrActive

  return (
    <section
      id="ticket"
      aria-labelledby="ticket-title"
      className="flex scroll-mt-24 flex-col justify-between rounded-2xl border border-sky-100 bg-white p-6 shadow-sm lg:sticky lg:top-24 lg:max-h-[calc(100dvh-7.5rem)]"
    >
      <div className="flex shrink-0 items-start justify-between gap-3">
        <div>
          <h2 id="ticket-title" className="flex items-center gap-2 text-lg font-bold text-ink">
            <ReceiptText className="h-5 w-5 text-brand" aria-hidden="true" /> Ticket de Compra
          </h2>
          <p className="num mt-0.5 text-xs font-semibold text-subtle">Orden #{String(orderNumber).padStart(3, '0')}</p>
        </div>
        {!isEmpty && !qrActive && (
          <button
            type="button"
            onClick={onClear}
            disabled={checkoutLoading}
            className="h-8 rounded-lg px-3 text-xs font-bold text-red-500 transition-colors hover:bg-red-50 disabled:opacity-40"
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
          className="h-10 w-full rounded-xl border-0 bg-field px-3 text-sm text-slate-700 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-brand/30"
        />
      </div>

      <div className="mt-2 min-h-0 flex-1 overflow-y-auto">
        {isEmpty ? (
          <div className="flex min-h-40 flex-col items-center justify-center py-8 text-center">
            <span className="grid h-14 w-14 place-items-center rounded-full bg-sky-50 text-brand">
              <ShoppingBag className="h-7 w-7" aria-hidden="true" />
            </span>
            <p className="mt-4 text-sm font-semibold text-ink">Aún no hay productos</p>
            <p className="mt-1 text-xs text-muted">Escanea o toca un producto para agregarlo.</p>
          </div>
        ) : (
          <ul className="divide-y divide-slate-100">
            {items.map((item) => (
              <CartItem
                key={item.id}
                item={item}
                locked={locked}
                onIncrement={() => onIncrement(item.id)}
                onDecrement={() => onDecrement(item.id)}
                onRemove={() => onRemove(item.id)}
              />
            ))}
          </ul>
        )}
      </div>

      <div className="mt-2 shrink-0 border-t border-slate-100 pt-4">
        <dl className="space-y-1.5">
          <div className="flex items-center justify-between text-sm">
            <dt className="text-muted">Subtotal</dt>
            <dd className="num font-semibold text-ink">{formatCents(total)}</dd>
          </div>
          <div className="flex items-center justify-between text-xs">
            <dt className="text-subtle">IVA incluido</dt>
            <dd className="text-subtle">Sí</dd>
          </div>
          <div className="flex items-center justify-between pt-2">
            <dt className="text-base font-bold text-ink">Total</dt>
            <dd className="num text-2xl font-extrabold text-ink" aria-live="polite">
              {formatCents(total)}
            </dd>
          </div>
        </dl>

        <p className="mt-3 flex items-center gap-2 text-xs font-semibold text-cerulean">
          <QrCode className="h-4 w-4" aria-hidden="true" /> Pago digital con CoDi
        </p>

        {qrActive && (
          <div role="status" className="mt-3 rounded-xl border border-sky-200 bg-sky-50 p-3.5 text-sm text-[#0B3359] animate-fade-in">
            <p className="flex gap-2">
              <Lock className="mt-0.5 h-4 w-4 shrink-0 text-brand" aria-hidden="true" />
              <span>
                {showConfirm
                  ? 'Si el cliente ya escaneó el QR, podría pagarlo hasta que venza. ¿Seguro que quieres cancelar esta venta?'
                  : 'Cobro CoDi activo: el ticket está bloqueado hasta que se pague, venza o se cancele.'}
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
                  className="btn-soft h-10 bg-red-50 text-red-600 hover:bg-red-100"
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
                className="btn-soft mt-3 h-10 w-full bg-white text-red-600 hover:bg-red-50"
              >
                {checkoutLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                Cancelar venta pendiente
              </button>
            )}
          </div>
        )}

        {checkoutIssue && (
          <div
            role="alert"
            className={`mt-3 rounded-xl border p-3.5 text-sm animate-fade-in ${
              blocked ? 'border-amber-200 bg-amber-50 text-amber-800' : 'border-red-200 bg-red-50 text-red-700'
            }`}
          >
            <p className="flex gap-2">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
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

        <button type="button" onClick={onCheckout} disabled={isEmpty || checkoutLoading || blocked} className="btn-primary mt-4 h-12 w-full">
          {checkoutLoading && !blocked ? (
            <>
              <Loader2 className="h-5 w-5 animate-spin" /> {serverWaking ? 'Despertando servidor…' : 'Generando cobro…'}
            </>
          ) : qrActive ? (
            <>
              <QrCode className="h-5 w-5" /> Ver QR de cobro · <span className="num">{formatCents(total)}</span>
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
